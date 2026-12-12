import { beforeEach, describe, expect, it, vi } from 'vitest'

const callFunction = vi.fn()

vi.mock('./functionsApi.js', () => ({ callFunction }))

const { createPhonePePayment, verifyPhonePePayment } = await import('./paymentApi.js')

describe('paymentApi', () => {
  beforeEach(() => {
    callFunction.mockReset()
  })

  it('starts a PhonePe payment for a checkout session', async () => {
    callFunction.mockResolvedValue({ redirectUrl: 'https://phonepe.test/pay' })

    await expect(createPhonePePayment('cs-1')).resolves.toEqual({
      redirectUrl: 'https://phonepe.test/pay',
    })
    expect(callFunction).toHaveBeenCalledWith('createPhonePePayment', { checkoutSessionId: 'cs-1' })
  })

  it('verifies a PhonePe payment with the merchant order id', async () => {
    callFunction.mockResolvedValue({ orderId: 'order-1' })

    await expect(verifyPhonePePayment('cs-1', 'mo-1')).resolves.toEqual({ orderId: 'order-1' })
    expect(callFunction).toHaveBeenCalledWith('verifyPhonePePayment', {
      checkoutSessionId: 'cs-1',
      merchantOrderId: 'mo-1',
    })
  })
})
