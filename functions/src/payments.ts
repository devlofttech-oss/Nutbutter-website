import { onCall, onRequest, HttpsError, CallableRequest } from 'firebase-functions/v2/https'
import { logger } from 'firebase-functions'
import { FieldValue } from 'firebase-admin/firestore'
import { db } from './firebase.js'
import {
  fetchPhonePeOrderStatus,
  getPhonePeAccessToken,
  getPhonePeBaseUrl,
  getPhonePeCheckoutSessionId,
  getPhonePeMerchantOrderId,
  getPhonePeProviderState,
  getPhonePeTransactionId,
  isPhonePePaymentSuccess,
  verifyPhonePeWebhookSignature,
} from './phonepe.js'
import { finalizePaidCheckoutSession } from './finalizeCheckout.js'
import { syncOrderToShiprocket, sendOrderConfirmationEmail } from './fulfillment.js'

/**
 * Port of create-phonepe-payment, verify-phonepe-payment and phonepe-webhook.
 *
 * Payments move from a top-level table to a subcollection of the checkout
 * session; the idempotency key that was a unique column is now the document id,
 * which gives the same "one payment attempt per session" guarantee.
 */

function paymentsRef(sessionId: string) {
  return db.collection('checkout_sessions').doc(sessionId).collection('payments')
}

export const createPhonePePayment = onCall(async (request: CallableRequest) => {
  const uid = request.auth?.uid
  if (!uid) throw new HttpsError('unauthenticated', 'Authentication required.')

  const sessionId = String(request.data?.checkoutSessionId ?? '')
  if (!sessionId) throw new HttpsError('invalid-argument', 'Checkout session id is required.')

  const sessionRef = db.collection('checkout_sessions').doc(sessionId)
  const sessionSnap = await sessionRef.get()
  const session: any = sessionSnap.exists ? sessionSnap.data() : null

  if (!session || session.user_id !== uid) {
    throw new HttpsError('not-found', 'Checkout session not found.')
  }

  if (!['draft', 'payment_failed', 'payment_pending'].includes(session.status)) {
    throw new HttpsError('failed-precondition', 'Checkout session is not payable.')
  }

  if (session.expires_at && new Date(session.expires_at).getTime() < Date.now()) {
    await sessionRef.update({ status: 'expired' })
    throw new HttpsError(
      'failed-precondition',
      'Checkout session has expired. Please refresh shipping and try again.',
    )
  }

  // Reuse an in-flight payment rather than creating a second one.
  const idempotencyKey = `phonepe_${sessionId}`
  const existingRef = paymentsRef(sessionId).doc(idempotencyKey)
  const existingSnap = await existingRef.get()
  const existing: any = existingSnap.exists ? existingSnap.data() : null

  if (existing?.payment_url && ['created', 'pending'].includes(existing.status)) {
    return {
      checkoutSessionId: sessionId,
      merchantOrderId: existing.merchant_order_id,
      redirectUrl: existing.payment_url,
      reused: true,
    }
  }

  const merchantOrderId = `SAT-${Date.now()}-${sessionId.slice(0, 8).toUpperCase()}`
  const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:5173'
  const redirectUrl = `${frontendUrl}/payment/success?checkout_session_id=${sessionId}&merchant_order_id=${merchantOrderId}`
  const callbackUrl = process.env.PHONEPE_CALLBACK_URL
  const amountPaise = Math.round(Number(session.total_amount) * 100)

  const requestBody = {
    merchantOrderId,
    amount: amountPaise,
    expireAfter: 1200,
    metaInfo: { udf1: sessionId, udf2: uid },
    paymentFlow: {
      type: 'PG_CHECKOUT',
      message: 'Payment for Satvegik order',
      merchantUrls: { redirectUrl, ...(callbackUrl ? { callbackUrl } : {}) },
    },
  }

  const token = await getPhonePeAccessToken()
  const phonePeResponse = await fetch(`${getPhonePeBaseUrl()}/checkout/v2/pay`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `O-Bearer ${token}` },
    body: JSON.stringify(requestBody),
  })
  const phonePePayload: any = await phonePeResponse.json().catch(() => ({}))
  const paymentUrl =
    phonePePayload?.redirectUrl ?? phonePePayload?.data?.instrumentResponse?.redirectInfo?.url

  await existingRef.set({
    checkout_session_id: sessionId,
    provider: 'phonepe',
    merchant_order_id: merchantOrderId,
    idempotency_key: idempotencyKey,
    amount: session.total_amount,
    currency: session.currency ?? 'INR',
    status: phonePeResponse.ok ? 'pending' : 'failed',
    payment_url: paymentUrl ?? null,
    raw_request: requestBody,
    raw_response: phonePePayload,
    created_at: FieldValue.serverTimestamp(),
  })

  await sessionRef.update({
    status: phonePeResponse.ok ? 'payment_pending' : 'payment_failed',
    merchant_order_id: merchantOrderId,
    updated_at: FieldValue.serverTimestamp(),
  })

  if (!phonePeResponse.ok || !paymentUrl) {
    throw new HttpsError('unavailable', 'PhonePe payment could not be created.')
  }

  return { checkoutSessionId: sessionId, merchantOrderId, redirectUrl: paymentUrl }
})

/**
 * Shared settlement path. Both the success page and the webhook land here, and
 * finalizePaidCheckoutSession is idempotent, so a race produces one order.
 */
async function settlePayment(sessionId: string, merchantOrderId: string, source: string) {
  const { ok, payload } = await fetchPhonePeOrderStatus(merchantOrderId)
  const state = getPhonePeProviderState(payload)
  const sessionRef = db.collection('checkout_sessions').doc(sessionId)

  if (!ok || !isPhonePePaymentSuccess(payload)) {
    await sessionRef.update({
      status: 'payment_failed',
      payment_state: state,
      updated_at: FieldValue.serverTimestamp(),
    })

    await paymentsRef(sessionId)
      .doc(`phonepe_${sessionId}`)
      .set(
        { status: 'failed', provider_state: state, raw_status: payload },
        { merge: true },
      )

    return { success: false, state, orderId: null }
  }

  await paymentsRef(sessionId)
    .doc(`phonepe_${sessionId}`)
    .set(
      {
        status: 'paid',
        provider_state: state,
        transaction_id: getPhonePeTransactionId(payload),
        raw_status: payload,
        paid_at: FieldValue.serverTimestamp(),
      },
      { merge: true },
    )

  await sessionRef.update({
    status: 'paid',
    payment_state: state,
    updated_at: FieldValue.serverTimestamp(),
  })

  const orderId = await finalizePaidCheckoutSession(sessionId, merchantOrderId, source)

  // Confirmation email is idempotent via its dedupe key, so the success page
  // and the webhook racing here still send exactly one.
  try {
    await sendOrderConfirmationEmail(orderId)
  } catch (error: any) {
    logger.error(`Order confirmation email failed for ${orderId}`, error)
  }

  // Fulfilment must never fail the payment: the order stays confirmed and the
  // failure is recorded for the retry job, as in the Supabase version.
  try {
    await syncOrderToShiprocket(orderId)
  } catch (error: any) {
    logger.error(`Shiprocket sync failed for order ${orderId}`, error)
    await db.collection('orders').doc(orderId).update({
      shiprocket_sync_status: 'failed',
      shiprocket_failure_reason: error?.message ?? 'Shiprocket sync failed.',
      shiprocket_retry_count: FieldValue.increment(1),
    })
  }

  return { success: true, state, orderId }
}

export const verifyPhonePePayment = onCall(async (request: CallableRequest) => {
  const uid = request.auth?.uid
  if (!uid) throw new HttpsError('unauthenticated', 'Authentication required.')

  const sessionId = String(request.data?.checkoutSessionId ?? '')
  const merchantOrderId = String(request.data?.merchantOrderId ?? '')

  if (!sessionId || !merchantOrderId) {
    throw new HttpsError('invalid-argument', 'Checkout session and merchant order id are required.')
  }

  const sessionSnap = await db.collection('checkout_sessions').doc(sessionId).get()
  const session: any = sessionSnap.exists ? sessionSnap.data() : null

  if (!session || session.user_id !== uid) {
    throw new HttpsError('not-found', 'Checkout session not found.')
  }

  // Already settled.
  if (session.converted_order_id) {
    return { success: true, orderId: session.converted_order_id, state: 'COMPLETED' }
  }

  return settlePayment(sessionId, merchantOrderId, 'payment_verification')
})

/**
 * Raw HTTP endpoint, because PhonePe posts a signed body — a callable function
 * would not receive it. Point PHONEPE_CALLBACK_URL at this function's URL.
 */
export const phonePeWebhook = onRequest(async (request, response) => {
  if (request.method !== 'POST') {
    response.status(405).json({ error: 'Method not allowed.' })
    return
  }

  const rawBody = request.rawBody ? request.rawBody.toString('utf8') : JSON.stringify(request.body)
  const signature = verifyPhonePeWebhookSignature(
    request.headers as Record<string, string | undefined>,
    rawBody,
  )

  if (!signature.ok) {
    logger.warn('Rejected PhonePe webhook with an invalid signature.')
    response.status(401).json({ error: 'Invalid signature.' })
    return
  }

  const payload = request.body ?? {}
  const merchantOrderId = getPhonePeMerchantOrderId(payload)
  const sessionId = getPhonePeCheckoutSessionId(payload)

  if (!merchantOrderId || !sessionId) {
    response.status(400).json({ error: 'Webhook payload is missing identifiers.' })
    return
  }

  // Idempotency: the event id is the document id, so a redelivery is a no-op.
  const eventId = `${merchantOrderId}_${getPhonePeProviderState(payload)}`
  const eventRef = db.collection('phonepe_webhook_events').doc(eventId)
  const eventSnap = await eventRef.get()

  if (eventSnap.exists && eventSnap.data()?.status === 'processed') {
    response.status(200).json({ ok: true, deduplicated: true })
    return
  }

  await eventRef.set(
    {
      merchant_order_id: merchantOrderId,
      checkout_session_id: sessionId,
      signature_mode: signature.mode,
      payload,
      status: 'processing',
      attempts: FieldValue.increment(1),
      received_at: FieldValue.serverTimestamp(),
    },
    { merge: true },
  )

  try {
    const result = await settlePayment(sessionId, merchantOrderId, 'webhook')

    await eventRef.update({
      status: 'processed',
      order_id: result.orderId,
      processed_at: FieldValue.serverTimestamp(),
      failure_reason: null,
    })

    response.status(200).json({ ok: true, orderId: result.orderId })
  } catch (error: any) {
    logger.error('PhonePe webhook processing failed', error)

    await eventRef.update({
      status: 'failed',
      failure_reason: error?.message ?? 'Webhook processing failed.',
    })

    // 200 keeps PhonePe from hammering the endpoint; the retry job picks it up.
    response.status(200).json({ ok: false, error: error?.message })
  }
})
