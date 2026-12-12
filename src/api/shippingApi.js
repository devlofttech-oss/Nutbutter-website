import { callFunction } from './functionsApi.js'

export async function trackShipment(orderId) {
  return callFunction('trackShipment', { orderId })
}
