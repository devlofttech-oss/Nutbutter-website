import { callFunction } from './functionsApi.js'

export async function createPhonePePayment(checkoutSessionId) {
  return callFunction('createPhonePePayment', { checkoutSessionId })
}

export async function verifyPhonePePayment(checkoutSessionId, merchantOrderId) {
  return callFunction('verifyPhonePePayment', { checkoutSessionId, merchantOrderId })
}
