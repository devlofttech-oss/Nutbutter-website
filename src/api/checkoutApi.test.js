import { beforeEach, describe, expect, it, vi } from 'vitest'

const callFunction = vi.fn()

vi.mock('./functionsApi.js', () => ({ callFunction }))

const { createCheckoutSession, estimateShipping } = await import('./checkoutApi.js')

describe('checkoutApi', () => {
  beforeEach(() => {
    callFunction.mockReset()
  })

  it('estimates shipping through the callable function', async () => {
    callFunction.mockResolvedValue({ amount: 60 })

    await expect(estimateShipping('411001')).resolves.toEqual({ amount: 60 })
    expect(callFunction).toHaveBeenCalledWith('estimateShipping', { pincode: '411001' })
  })

  it('creates a checkout session with the supplied payload', async () => {
    callFunction.mockResolvedValue({ checkoutSessionId: 'cs-1' })

    const payload = { items: [{ productId: 'p1', quantity: 2 }] }
    await expect(createCheckoutSession(payload)).resolves.toEqual({ checkoutSessionId: 'cs-1' })
    expect(callFunction).toHaveBeenCalledWith('createCheckoutSession', payload)
  })
})
