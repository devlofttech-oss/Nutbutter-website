import { FieldValue } from 'firebase-admin/firestore'
import { db } from './firebase.js'
import {
  queueAndSendEmail,
  renderOrderConfirmationEmail,
  renderShippingConfirmationEmail,
} from './email.js'
import {
  assignShiprocketAwb,
  createShiprocketOrder,
  getShiprocketPickupLocation,
  shouldAssignShiprocketAwb,
} from './shiprocket.js'

/**
 * Port of supabase/functions/_shared/fulfillment.ts.
 *
 * The relational joins in ORDER_DETAIL_COLUMNS become explicit subcollection
 * reads, and add_order_timeline_event (a Postgres RPC) becomes a document write.
 */

function splitName(fullName: string) {
  const parts = String(fullName ?? '').trim().split(/\s+/)
  return {
    firstName: parts[0] || fullName,
    lastName: parts.slice(1).join(' ') || '-',
  }
}

function getShipmentValue(payload: Record<string, any>, key: string): any {
  const response = payload.response as Record<string, any> | undefined
  const data = response?.data as Record<string, any> | undefined
  return payload[key] ?? data?.[key]
}

export async function addTimelineEvent(
  orderId: string,
  status: string,
  label: string,
  description?: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await db.collection('orders').doc(orderId).collection('timeline_events').add({
    status,
    label,
    description: description ?? null,
    metadata,
    occurred_at: FieldValue.serverTimestamp(),
  })
}

export async function fetchOrderDetails(orderId: string): Promise<any> {
  const orderRef = db.collection('orders').doc(orderId)
  const [orderSnap, itemsSnap, shipmentsSnap] = await Promise.all([
    orderRef.get(),
    orderRef.collection('order_items').get(),
    orderRef.collection('shipments').get(),
  ])

  if (!orderSnap.exists) throw new Error('Order not found.')

  return {
    id: orderSnap.id,
    ...orderSnap.data(),
    order_items: itemsSnap.docs.map((entry) => ({ id: entry.id, ...entry.data() })),
    shipments: shipmentsSnap.docs.map((entry) => ({ id: entry.id, ...entry.data() })),
  }
}

export async function sendOrderConfirmationEmail(orderId: string) {
  const order = await fetchOrderDetails(orderId)

  if (!order.customer_email) return { skipped: true }

  const html = renderOrderConfirmationEmail(order)

  return queueAndSendEmail({
    eventType: 'order_confirmation',
    dedupeKey: `order_confirmation_${orderId}`,
    to: String(order.customer_email),
    subject: `Satvegik order ${String(order.order_number)} is confirmed`,
    html,
    text: `Your Satvegik order ${String(order.order_number)} is confirmed.`,
    payload: { orderId },
  })
}

export async function sendShippingConfirmationEmail(orderId: string, shipment: Record<string, any>) {
  const order = await fetchOrderDetails(orderId)

  if (!order.customer_email) return { skipped: true }

  const html = renderShippingConfirmationEmail(order, shipment)

  return queueAndSendEmail({
    eventType: 'shipping_confirmation',
    // The original keyed this on the AWB too, so a reshipment sends again.
    dedupeKey: `shipping_confirmation_${orderId}_${String(shipment.awb_code ?? shipment.id)}`,
    to: String(order.customer_email),
    subject: `Satvegik order ${String(order.order_number)} is on the way`,
    html,
    text: `Your Satvegik order ${String(order.order_number)} has shipped. Tracking: ${String(shipment.awb_code ?? '')}`,
    payload: { orderId, shipmentId: shipment.id },
  })
}

export async function syncOrderToShiprocket(orderId: string): Promise<any> {
  const order = await fetchOrderDetails(orderId)
  const existingShipment = (order.shipments ?? [])[0]

  // Already fulfilled.
  if (existingShipment?.awb_code) return existingShipment

  const shippingAddress = order.shipping_address ?? {}
  const billingAddress = order.billing_address ?? shippingAddress
  const items = order.order_items ?? []
  const billingName = splitName(String(billingAddress.full_name ?? ''))
  const shippingName = splitName(String(shippingAddress.full_name ?? ''))
  const weightKg = Math.max(
    items.reduce(
      (sum: number, item: any) =>
        sum + (Number(item.weight_grams ?? 500) * Number(item.quantity ?? 1)) / 1000,
      0,
    ),
    Number(process.env.SHIPROCKET_DEFAULT_WEIGHT_KG ?? '0.5'),
  )

  const requestBody = {
    order_id: order.order_number,
    order_date: new Date().toISOString().slice(0, 10),
    pickup_location: getShiprocketPickupLocation(),
    channel_id: process.env.SHIPROCKET_CHANNEL_ID || '',
    billing_customer_name: billingName.firstName,
    billing_last_name: billingName.lastName,
    billing_address: billingAddress.address_line1,
    billing_address_2: billingAddress.address_line2 || '',
    billing_city: billingAddress.city,
    billing_pincode: billingAddress.pincode,
    billing_state: billingAddress.state,
    billing_country: billingAddress.country || 'India',
    billing_email: billingAddress.email,
    billing_phone: billingAddress.phone,
    shipping_is_billing: Boolean(order.billing_same_as_shipping),
    shipping_customer_name: shippingName.firstName,
    shipping_last_name: shippingName.lastName,
    shipping_address: shippingAddress.address_line1,
    shipping_address_2: shippingAddress.address_line2 || '',
    shipping_city: shippingAddress.city,
    shipping_pincode: shippingAddress.pincode,
    shipping_state: shippingAddress.state,
    shipping_country: shippingAddress.country || 'India',
    shipping_email: shippingAddress.email,
    shipping_phone: shippingAddress.phone,
    order_items: items.map((item: any) => ({
      name: item.product_name,
      sku: item.sku || item.product_slug || item.product_id,
      units: item.quantity,
      selling_price: item.unit_price,
      discount: 0,
      tax: 0,
    })),
    payment_method: 'Prepaid',
    shipping_charges: order.shipping_amount,
    giftwrap_charges: 0,
    transaction_charges: 0,
    total_discount: order.discount_amount,
    sub_total: order.subtotal,
    length: Number(process.env.SHIPROCKET_PACKAGE_LENGTH_CM ?? '12'),
    breadth: Number(process.env.SHIPROCKET_PACKAGE_BREADTH_CM ?? '12'),
    height: Number(process.env.SHIPROCKET_PACKAGE_HEIGHT_CM ?? '8'),
    weight: weightKg,
  }

  const shipmentsRef = db.collection('orders').doc(orderId).collection('shipments')
  const shipmentRef = existingShipment?.id
    ? shipmentsRef.doc(existingShipment.id)
    : shipmentsRef.doc()

  if (existingShipment?.id) {
    await shipmentRef.update({
      status: existingShipment.status === 'failed' ? 'pending' : existingShipment.status,
      raw_request: requestBody,
      retry_count: FieldValue.increment(1),
      last_sync_attempt_at: FieldValue.serverTimestamp(),
      failure_reason: null,
    })
  } else {
    await shipmentRef.set({
      order_id: orderId,
      provider: 'shiprocket',
      status: 'pending',
      courier_company_id: order.shiprocket_courier_id ?? null,
      courier_name: order.shiprocket_courier_name ?? null,
      estimated_delivery_date: order.estimated_delivery_date ?? null,
      freight_charge: order.shipping_amount ?? 0,
      raw_request: requestBody,
      retry_count: 0,
      last_sync_attempt_at: FieldValue.serverTimestamp(),
      created_at: FieldValue.serverTimestamp(),
    })
  }

  const shipmentSnap = await shipmentRef.get()
  const shipment: any = { id: shipmentRef.id, ...shipmentSnap.data() }

  try {
    const shiprocketOrder = await createShiprocketOrder(requestBody)
    const shiprocketOrderId =
      getShipmentValue(shiprocketOrder, 'order_id') ?? getShipmentValue(shiprocketOrder, 'id')
    const shiprocketShipmentId = getShipmentValue(shiprocketOrder, 'shipment_id')

    await shipmentRef.update({
      status: 'synced',
      shiprocket_order_id: shiprocketOrderId
        ? String(shiprocketOrderId)
        : shipment.shiprocket_order_id ?? null,
      shiprocket_shipment_id: shiprocketShipmentId
        ? String(shiprocketShipmentId)
        : shipment.shiprocket_shipment_id ?? null,
      raw_response: shiprocketOrder,
      synced_at: FieldValue.serverTimestamp(),
      failure_reason: null,
      next_retry_at: null,
    })

    const shipmentIdForAwb = shiprocketShipmentId ?? shipment.shiprocket_shipment_id
    if (!shipmentIdForAwb) return shipment

    // order_only mode creates the Shiprocket order without charging the wallet.
    if (!shouldAssignShiprocketAwb()) {
      return {
        ...shipment,
        status: 'synced',
        shiprocket_shipment_id: String(shipmentIdForAwb),
      }
    }

    const awbResponse = await assignShiprocketAwb(
      String(shipmentIdForAwb),
      Number(order.shiprocket_courier_id) || null,
    )
    const awbCode = getShipmentValue(awbResponse, 'awb_code')
    const courierName =
      getShipmentValue(awbResponse, 'courier_name') ?? order.shiprocket_courier_name
    const trackingUrl = awbCode ? `https://shiprocket.co/tracking/${awbCode}` : null

    await shipmentRef.update({
      status: awbCode ? 'awb_assigned' : 'synced',
      awb_code: awbCode ? String(awbCode) : shipment.awb_code ?? null,
      courier_name: courierName ? String(courierName) : shipment.courier_name ?? null,
      tracking_url: trackingUrl,
      raw_response: { shiprocketOrder, awbResponse },
      awb_assigned_at: awbCode ? FieldValue.serverTimestamp() : shipment.awb_assigned_at ?? null,
      failure_reason: null,
      next_retry_at: null,
    })

    const updatedSnap = await shipmentRef.get()
    const updatedShipment: any = { id: shipmentRef.id, ...updatedSnap.data() }

    if (awbCode) {
      await addTimelineEvent(
        orderId,
        'shipped',
        'Shipped',
        'Your order has been handed to the courier.',
        { shiprocketOrderId, shiprocketShipmentId, awbCode },
      )
      await sendShippingConfirmationEmail(orderId, updatedShipment)
    }

    return updatedShipment
  } catch (error: any) {
    const retryCount = Number(shipment.retry_count ?? 0) + 1

    await shipmentRef.update({
      status: 'failed',
      retry_count: retryCount,
      failure_reason: error?.message ?? 'Shiprocket sync failed.',
      raw_response: { error: error?.message ?? 'Shiprocket sync failed.' },
      next_retry_at: new Date(
        Date.now() + Math.min(retryCount, 6) * 10 * 60 * 1000,
      ).toISOString(),
    })

    throw error
  }
}
