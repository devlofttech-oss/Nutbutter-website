import { onCall, HttpsError, CallableRequest } from 'firebase-functions/v2/https'
import { FieldValue } from 'firebase-admin/firestore'
import { db } from './firebase.js'
import { getDefaultPackageWeightKg, getServiceabilityEstimate } from './shiprocket.js'

/**
 * Port of supabase/functions/create-checkout-session and estimate-shipping.
 *
 * Auth: the Supabase version read the Authorization header and called
 * auth.getUser(); a callable function gets the verified uid on request.auth,
 * so the check is request.auth?.uid.
 *
 * Writes use the Admin SDK, which bypasses the security rules — the same
 * privilege the service-role key carried.
 */

type CheckoutAddress = {
  fullName: string
  email: string
  phone: string
  address: string
  addressLine2?: string
  city: string
  state: string
  pincode: string
  country?: string
}

const requiredAddressFields: Array<keyof CheckoutAddress> = [
  'fullName',
  'email',
  'phone',
  'address',
  'city',
  'state',
  'pincode',
]

function assertAddress(address: CheckoutAddress, label: string): void {
  const missingField = requiredAddressFields.find((field) => !String(address?.[field] ?? '').trim())
  if (missingField) throw new HttpsError('invalid-argument', `${label} ${missingField} is required.`)
  if (!/^\d{6}$/.test(String(address.pincode))) {
    throw new HttpsError('invalid-argument', `${label} pincode must be 6 digits.`)
  }
}

function money(value: number): number {
  return Math.round(value * 100) / 100
}

function addDays(days: number | null): string | null {
  if (!days) return null
  const date = new Date()
  date.setDate(date.getDate() + days)
  return date.toISOString().slice(0, 10)
}

function addressRecord(address: CheckoutAddress) {
  return {
    full_name: address.fullName,
    email: address.email,
    phone: address.phone,
    address_line1: address.address,
    address_line2: address.addressLine2 || null,
    city: address.city,
    state: address.state,
    pincode: address.pincode,
    country: address.country || 'India',
  }
}

export const estimateShipping = onCall(async (request: CallableRequest) => {
  const pincode = String(request.data?.pincode ?? '')

  if (!/^\d{6}$/.test(pincode)) {
    throw new HttpsError('invalid-argument', 'Pincode must be 6 digits.')
  }

  const estimate = await getServiceabilityEstimate({
    deliveryPincode: pincode,
    cod: false,
    weightKg: getDefaultPackageWeightKg(),
    orderAmount: 1,
  })

  return {
    couriers: estimate.couriers,
    cheapest: estimate.couriers[0] ?? null,
  }
})

export const createCheckoutSession = onCall(async (request: CallableRequest) => {
  const uid = request.auth?.uid

  if (!uid) throw new HttpsError('unauthenticated', 'Authentication required.')

  const {
    shippingAddress,
    billingSameAsShipping = true,
    billingAddress,
    selectedCourierId,
  } = (request.data ?? {}) as {
    shippingAddress: CheckoutAddress
    billingSameAsShipping?: boolean
    billingAddress?: CheckoutAddress
    selectedCourierId?: number
  }

  assertAddress(shippingAddress, 'Shipping')
  if (!billingSameAsShipping) assertAddress(billingAddress!, 'Billing')

  // Cart items live under the user's profile document.
  const cartSnap = await db
    .collection('profiles')
    .doc(uid)
    .collection('cart_items')
    .get()

  if (cartSnap.empty) throw new HttpsError('failed-precondition', 'Your cart is empty.')

  const cartRows = cartSnap.docs.map((entry) => ({ id: entry.id, ...entry.data() })) as unknown as Array<{
    product_id: string
    variant_label: string
    quantity: number
  }>

  // Firestore cannot join, so each product is fetched explicitly.
  const productSnaps = await db.getAll(
    ...cartRows.map((row) => db.collection('products').doc(row.product_id)),
  )

  const normalizedItems = cartRows.map((row, index) => {
    const snap = productSnaps[index]
    const product: any = snap.exists ? { id: snap.id, ...snap.data() } : null

    if (!product?.is_active) {
      throw new HttpsError('failed-precondition', `${product?.name ?? 'A product'} is no longer available.`)
    }

    if (Number(product.stock_quantity) < Number(row.quantity)) {
      throw new HttpsError('failed-precondition', `${product.name} does not have enough stock.`)
    }

    const unitPrice = Number(product.sale_price ?? product.price ?? 0)
    const quantity = Number(row.quantity)
    const weightGrams = Number(product.weight_grams ?? getDefaultPackageWeightKg() * 1000)

    return {
      product,
      variantLabel: row.variant_label,
      quantity,
      unitPrice,
      lineTotal: money(unitPrice * quantity),
      weightGrams,
    }
  })

  const subtotal = money(normalizedItems.reduce((sum, item) => sum + item.lineTotal, 0))
  const totalWeightKg = Math.max(
    normalizedItems.reduce((sum, item) => sum + (item.weightGrams * item.quantity) / 1000, 0),
    getDefaultPackageWeightKg(),
  )

  const serviceability = await getServiceabilityEstimate({
    deliveryPincode: shippingAddress.pincode,
    cod: false,
    weightKg: totalWeightKg,
    orderAmount: subtotal,
  })

  const selectedCourier =
    serviceability.couriers.find((courier) => courier.courierId === Number(selectedCourierId)) ??
    serviceability.couriers[0]

  const codQuote = await getServiceabilityEstimate({
    deliveryPincode: shippingAddress.pincode,
    cod: true,
    weightKg: totalWeightKg,
    orderAmount: subtotal,
  }).catch(() => null)

  const shippingAmount = 0
  const discount = 0
  const tax = money(Math.round((subtotal - discount) * 0.05))
  const total = money(Math.max(subtotal - discount + shippingAmount + tax, 0))

  // Addresses are stored on the user's profile, matching the security rules.
  const addressesRef = db.collection('profiles').doc(uid).collection('addresses')
  const shippingRef = await addressesRef.add({
    ...addressRecord(shippingAddress),
    created_at: FieldValue.serverTimestamp(),
  })

  let billingRef = shippingRef
  if (!billingSameAsShipping) {
    billingRef = await addressesRef.add({
      ...addressRecord(billingAddress!),
      created_at: FieldValue.serverTimestamp(),
    })
  }

  const sessionRef = db.collection('checkout_sessions').doc()

  await sessionRef.set({
    user_id: uid,
    status: 'payment_pending',
    shipping_address_id: shippingRef.id,
    billing_address_id: billingRef.id,
    shipping_address: addressRecord(shippingAddress),
    billing_address: billingSameAsShipping
      ? addressRecord(shippingAddress)
      : addressRecord(billingAddress!),
    customer_email: shippingAddress.email,
    customer_phone: shippingAddress.phone,
    subtotal,
    shipping_amount: shippingAmount,
    tax_amount: tax,
    discount_amount: discount,
    total_amount: total,
    currency: 'INR',
    billing_same_as_shipping: billingSameAsShipping,
    shiprocket_courier_id: selectedCourier.courierId,
    shiprocket_courier_name: selectedCourier.courierName,
    cod_available: Boolean(codQuote?.couriers?.some((courier) => courier.codAvailable)),
    estimated_delivery_days: selectedCourier.estimatedDeliveryDays,
    estimated_delivery_date:
      selectedCourier.estimatedDeliveryDate ?? addDays(selectedCourier.estimatedDeliveryDays),
    shipping_quote: {
      selectedCourier,
      serviceability: serviceability.raw,
      codServiceability: codQuote?.raw ?? null,
      package: { weightKg: totalWeightKg },
    },
    converted_order_id: null,
    finalization_error: null,
    created_at: FieldValue.serverTimestamp(),
    updated_at: FieldValue.serverTimestamp(),
  })

  const batch = db.batch()

  normalizedItems.forEach((item) => {
    batch.set(sessionRef.collection('items').doc(), {
      checkout_session_id: sessionRef.id,
      product_id: item.product.id,
      product_name: item.product.name,
      product_slug: item.product.slug ?? null,
      sku: item.product.sku ?? null,
      variant_label: item.variantLabel,
      quantity: item.quantity,
      unit_price: item.unitPrice,
      line_total: item.lineTotal,
      image_url: item.product.image_url ?? null,
      weight_grams: item.weightGrams,
      metadata: item.product.metadata ?? {},
    })
  })

  await batch.commit()

  return {
    checkoutSessionId: sessionRef.id,
    totals: { subtotal, shipping: shippingAmount, tax, discount, total },
    selectedCourier,
    couriers: serviceability.couriers,
    codAvailable: Boolean(codQuote?.couriers?.some((courier) => courier.codAvailable)),
    estimatedDeliveryDate:
      selectedCourier.estimatedDeliveryDate ?? addDays(selectedCourier.estimatedDeliveryDays),
  }
})
