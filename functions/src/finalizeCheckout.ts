import { HttpsError } from 'firebase-functions/v2/https'
import { FieldValue, Transaction } from 'firebase-admin/firestore'
import { db } from './firebase.js'

/**
 * Port of public.finalize_paid_checkout_session (202605130002_production_reliability.sql).
 *
 * Invariants preserved from the Postgres original:
 *   1. Idempotent — if the session already converted, return the existing order
 *      id rather than creating a second order. Both the PhonePe success page and
 *      the webhook call this, and they can race.
 *   2. The session must be in 'paid' or 'payment_pending'.
 *   3. Stock is decremented only when the product is active and has enough on
 *      hand; otherwise the whole thing aborts with the product name, and the
 *      failure reason is recorded on the session.
 *   4. Exactly one order per checkout session.
 *
 * Firestore transactions require every read to happen before any write, so the
 * session, its items and the product documents are all read up front. The
 * transaction retries automatically on contention, which is what gives us the
 * equivalent of SELECT ... FOR UPDATE.
 */
export async function finalizePaidCheckoutSession(
  checkoutSessionId: string,
  merchantOrderId: string,
  source: string = 'payment_verification',
): Promise<string> {
  const sessionRef = db.collection('checkout_sessions').doc(checkoutSessionId)

  return db.runTransaction(async (tx: Transaction) => {
    const sessionSnap = await tx.get(sessionRef)

    if (!sessionSnap.exists) {
      throw new HttpsError('not-found', 'Checkout session not found.')
    }

    const session = sessionSnap.data()!

    // (1) Already finalised — return the order that exists.
    if (session.converted_order_id) {
      return session.converted_order_id as string
    }

    // (2) Guard the status.
    if (session.status !== 'paid' && session.status !== 'payment_pending') {
      throw new HttpsError('failed-precondition', 'Checkout session is not ready to finalize.')
    }

    const itemsSnap = await tx.get(sessionRef.collection('items').orderBy('product_id'))
    const items = itemsSnap.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as Array<{
      id: string
      product_id: string
      product_name: string
      quantity: number
      unit_price: number
      line_total: number
      variant_label?: string
    }>

    if (items.length === 0) {
      throw new HttpsError('failed-precondition', 'Checkout session has no items.')
    }

    // Read every product before writing anything.
    const productRefs = items.map((item) => db.collection('products').doc(item.product_id))
    const productSnaps = await Promise.all(productRefs.map((ref) => tx.get(ref)))

    // (3) Validate stock across the whole basket before mutating any of it.
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]
      const snap = productSnaps[i]
      const product = snap.exists ? snap.data()! : null

      const available = Number(product?.stock_quantity ?? 0)
      const active = product?.is_active === true

      if (!product || !active || available < item.quantity) {
        tx.update(sessionRef, {
          finalization_error: `Insufficient stock for ${item.product_name}`,
          updated_at: FieldValue.serverTimestamp(),
        })
        throw new HttpsError('failed-precondition', `Insufficient stock for ${item.product_name}.`)
      }
    }

    // All checks passed — now the writes.
    for (let i = 0; i < items.length; i += 1) {
      tx.update(productRefs[i], {
        stock_quantity: FieldValue.increment(-items[i].quantity),
        updated_at: FieldValue.serverTimestamp(),
      })
    }

    // (4) Create exactly one order.
    const orderRef = db.collection('orders').doc()
    const orderNumber = buildOrderNumber()

    tx.set(orderRef, {
      order_number: orderNumber,
      user_id: session.user_id ?? null,
      checkout_session_id: checkoutSessionId,
      shipping_address: session.shipping_address ?? null,
      billing_address: session.billing_address ?? null,
      customer_email: session.customer_email ?? null,
      customer_phone: session.customer_phone ?? null,
      status: 'confirmed',
      payment_status: 'paid',
      subtotal: session.subtotal ?? 0,
      shipping_amount: session.shipping_amount ?? 0,
      tax_amount: session.tax_amount ?? 0,
      discount_amount: session.discount_amount ?? 0,
      total_amount: session.total_amount ?? 0,
      currency: session.currency ?? 'INR',
      delivery_method: session.delivery_method ?? null,
      billing_same_as_shipping: session.billing_same_as_shipping ?? true,
      shiprocket_courier_id: session.shiprocket_courier_id ?? null,
      shiprocket_courier_name: session.shiprocket_courier_name ?? null,
      merchant_order_id: merchantOrderId,
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    })

    items.forEach((item) => {
      tx.set(orderRef.collection('order_items').doc(), {
        product_id: item.product_id,
        product_name: item.product_name,
        quantity: item.quantity,
        unit_price: item.unit_price,
        line_total: item.line_total,
        variant_label: item.variant_label ?? null,
        created_at: FieldValue.serverTimestamp(),
      })
    })

    // Equivalent of add_order_timeline_event.
    tx.set(orderRef.collection('timeline_events').doc(), {
      status: 'confirmed',
      label: 'Order confirmed',
      description: 'Payment received and order created.',
      occurred_at: FieldValue.serverTimestamp(),
      metadata: { source, merchant_order_id: merchantOrderId },
    })

    tx.update(sessionRef, {
      status: 'converted',
      converted_order_id: orderRef.id,
      finalization_error: null,
      finalized_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    })

    return orderRef.id
  })
}

/** Port of public.create_order_number. */
function buildOrderNumber(): string {
  const now = new Date()
  const stamp = [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    String(now.getUTCDate()).padStart(2, '0'),
  ].join('')
  const random = Math.floor(Math.random() * 100000).toString().padStart(5, '0')
  return `SV-${stamp}-${random}`
}
