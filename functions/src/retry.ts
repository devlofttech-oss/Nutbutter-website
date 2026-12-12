import { onSchedule, ScheduledEvent } from 'firebase-functions/v2/scheduler'
import { logger } from 'firebase-functions'
import { FieldValue } from 'firebase-admin/firestore'
import { db } from './firebase.js'
import {
  fetchPhonePeOrderStatus,
  getPhonePeProviderState,
  getPhonePeTransactionId,
  isPhonePePaymentSuccess,
} from './phonepe.js'
import { finalizePaidCheckoutSession } from './finalizeCheckout.js'
import { syncOrderToShiprocket, sendOrderConfirmationEmail } from './fulfillment.js'

/**
 * Port of supabase/functions/retry-failed-operations.
 *
 * The Supabase version was an HTTP endpoint guarded by a CRON_SECRET header and
 * driven by an external scheduler. Cloud Scheduler invokes this directly, so the
 * shared secret is no longer needed — only Google can trigger it.
 */
export const retryFailedOperations = onSchedule('every 15 minutes', async (_event: ScheduledEvent) => {
  const now = new Date().toISOString()
  const results = {
    phonepe: { processed: 0, failed: 0 },
    shiprocket: { processed: 0, failed: 0 },
    email: { processed: 0, failed: 0 },
  }

  // 1. Webhook events that failed to process.
  const failedEvents = await db
    .collection('phonepe_webhook_events')
    .where('status', '==', 'failed')
    .limit(10)
    .get()

  for (const eventDoc of failedEvents.docs) {
    const event: any = eventDoc.data()

    if (event.next_retry_at && new Date(event.next_retry_at).getTime() > Date.now()) continue

    try {
      if (!event.merchant_order_id) throw new Error('Missing merchant order id.')

      const statusCheck = await fetchPhonePeOrderStatus(event.merchant_order_id)
      const success = statusCheck.ok && isPhonePePaymentSuccess(statusCheck.payload)
      const checkoutSessionId = String(event.checkout_session_id)

      await db
        .collection('checkout_sessions')
        .doc(checkoutSessionId)
        .collection('payments')
        .doc(`phonepe_${checkoutSessionId}`)
        .set(
          {
            status: success ? 'paid' : 'failed',
            transaction_id: getPhonePeTransactionId(statusCheck.payload) || null,
            provider_state: getPhonePeProviderState(statusCheck.payload) || null,
            raw_status: statusCheck.payload,
            verified_at: now,
            attempt_count: FieldValue.increment(1),
          },
          { merge: true },
        )

      if (!success) {
        throw new Error(getPhonePeProviderState(statusCheck.payload) || 'Payment is not successful.')
      }

      await db.collection('checkout_sessions').doc(checkoutSessionId).update({ status: 'paid' })

      const orderId = await finalizePaidCheckoutSession(
        checkoutSessionId,
        event.merchant_order_id,
        'retry_worker',
      )

      await eventDoc.ref.update({
        status: 'processed',
        order_id: orderId,
        processed_at: now,
        failure_reason: null,
        next_retry_at: null,
      })

      results.phonepe.processed += 1
    } catch (error: any) {
      const retryCount = Number(event.retry_count ?? 0) + 1

      await eventDoc.ref.update({
        retry_count: retryCount,
        failure_reason: error?.message ?? 'Retry failed.',
        next_retry_at: new Date(Date.now() + Math.min(retryCount, 6) * 10 * 60 * 1000).toISOString(),
      })

      results.phonepe.failed += 1
    }
  }

  // 2. Orders whose Shiprocket sync failed.
  const failedSyncs = await db
    .collection('orders')
    .where('shiprocket_sync_status', '==', 'failed')
    .limit(10)
    .get()

  for (const orderDoc of failedSyncs.docs) {
    try {
      await syncOrderToShiprocket(orderDoc.id)
      await orderDoc.ref.update({
        shiprocket_sync_status: 'synced',
        shiprocket_failure_reason: null,
      })
      results.shiprocket.processed += 1
    } catch (error: any) {
      await orderDoc.ref.update({
        shiprocket_failure_reason: error?.message ?? 'Shiprocket retry failed.',
        shiprocket_retry_count: FieldValue.increment(1),
      })
      results.shiprocket.failed += 1
    }
  }

  // 3. Emails that failed to send.
  const failedEmails = await db
    .collection('email_events')
    .where('status', '==', 'failed')
    .limit(20)
    .get()

  for (const emailDoc of failedEmails.docs) {
    const email: any = emailDoc.data()

    if (email.next_retry_at && new Date(email.next_retry_at).getTime() > Date.now()) continue

    try {
      const orderId = email.payload?.orderId

      if (email.event_type === 'order_confirmation' && orderId) {
        await emailDoc.ref.update({ status: 'pending' })
        await sendOrderConfirmationEmail(orderId)
        results.email.processed += 1
      } else {
        results.email.failed += 1
      }
    } catch (error: any) {
      await emailDoc.ref.update({
        last_error: error?.message ?? 'Email retry failed.',
        next_retry_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      })
      results.email.failed += 1
    }
  }

  logger.info('retryFailedOperations finished', results)
})
