import { callFunction } from './functionsApi.js'

export async function estimateShipping(pincode) {
  return callFunction('estimateShipping', { pincode })
}

export async function createCheckoutSession(payload) {
  return callFunction('createCheckoutSession', payload)
}
