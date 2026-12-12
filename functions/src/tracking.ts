import { onCall, HttpsError, CallableRequest } from 'firebase-functions/v2/https'
import { FieldValue } from 'firebase-admin/firestore'
import { db } from './firebase.js'
import { trackShiprocketAwb } from './shiprocket.js'
import { addTimelineEvent } from './fulfillment.js'

/** Port of supabase/functions/track-shipment. */

function getTrackingStatus(payload: Record<string, any>): string {
  const trackingData = payload.tracking_data as Record<string, any> | undefined
  const shipmentTrack = trackingData?.shipment_track as Array<Record<string, any>> | undefined
  const current = shipmentTrack?.[0] ?? trackingData ?? payload
  const status = String(
    current.current_status ?? current.shipment_status ?? current.status ?? '',
  ).toLowerCase()

  if (status.includes('delivered')) return 'delivered'
  if (status.includes('out for delivery') || status.includes('ofd')) return 'out_for_delivery'
  if (status.includes('transit') || status.includes('shipped') || status.includes('pickup')) {
    return 'in_transit'
  }

  return ''
}

export const trackShipment = onCall(async (request: CallableRequest) => {
  const uid = request.auth?.uid
  if (!uid) throw new HttpsError('unauthenticated', 'Authentication required.')

  const orderId = String(request.data?.orderId ?? '')
  if (!orderId) throw new HttpsError('invalid-argument', 'Order id is required.')

  const orderRef = db.collection('orders').doc(orderId)
  const orderSnap = await orderRef.get()
  const order: any = orderSnap.exists ? orderSnap.data() : null

  if (!order || order.user_id !== uid) {
    throw new HttpsError('not-found', 'Order not found.')
  }

  const shipmentsSnap = await orderRef.collection('shipments').limit(1).get()

  if (shipmentsSnap.empty) {
    throw new HttpsError('not-found', 'Shipment has not been created yet.')
  }

  const shipmentDoc = shipmentsSnap.docs[0]
  const shipment: any = { id: shipmentDoc.id, ...shipmentDoc.data() }

  if (!shipment.awb_code) return { shipment, tracking: null }

  const tracking = await trackShiprocketAwb(shipment.awb_code)
  const nextStatus = getTrackingStatus(tracking)

  await shipmentDoc.ref.update({
    ...(nextStatus ? { status: nextStatus } : {}),
    tracking_response: tracking,
    last_tracked_at: FieldValue.serverTimestamp(),
    failure_reason: null,
  })

  if (nextStatus === 'out_for_delivery') {
    await addTimelineEvent(
      orderId,
      'out_for_delivery',
      'Out For Delivery',
      'Your order is out for delivery.',
      { awbCode: shipment.awb_code },
    )
  }

  if (nextStatus === 'delivered') {
    await addTimelineEvent(orderId, 'delivered', 'Delivered', 'Your order has been delivered.', {
      awbCode: shipment.awb_code,
    })
    await orderRef.update({ status: 'delivered', updated_at: FieldValue.serverTimestamp() })
  }

  return { shipment: { ...shipment, status: nextStatus || shipment.status }, tracking }
})
