import { createHash, timingSafeEqual as nodeTimingSafeEqual } from 'node:crypto'

/**
 * Port of supabase/functions/_shared/phonepe.ts.
 * Deno.env -> process.env, Web Crypto -> node:crypto, btoa -> Buffer.
 * The provider protocol and payload shapes are unchanged.
 */

type PhonePeTokenResponse = {
  access_token?: string
  token_type?: string
  expires_at?: number
  code?: string
  message?: string
  error?: string
  error_description?: string
}

export type PhonePeStatusPayload = Record<string, any> & {
  state?: string
  status?: string
  code?: string
  merchantOrderId?: string
  transactionId?: string
  paymentDetails?: Array<Record<string, any>>
  metaInfo?: Record<string, any>
}

export function getPhonePeBaseUrl(): string {
  return process.env.PHONEPE_BASE_URL ?? 'https://api-preprod.phonepe.com/apis/pg-sandbox'
}

export function getPhonePeAuthBaseUrl(): string {
  return process.env.PHONEPE_AUTH_BASE_URL ?? getPhonePeBaseUrl()
}

export async function getPhonePeAccessToken(): Promise<string> {
  const clientId = process.env.PHONEPE_CLIENT_ID
  const clientSecret = process.env.PHONEPE_CLIENT_SECRET
  const clientVersion = process.env.PHONEPE_CLIENT_VERSION ?? '1'
  const tokenUrl = process.env.PHONEPE_TOKEN_URL ?? `${getPhonePeAuthBaseUrl()}/v1/oauth/token`

  if (!clientId || !clientSecret) {
    throw new Error('PhonePe credentials are not configured.')
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    client_version: clientVersion,
    grant_type: 'client_credentials',
  })

  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })

  const payload = (await response.json().catch(() => ({}))) as PhonePeTokenResponse

  if (!response.ok || !payload.access_token) {
    const providerMessage =
      payload.message ?? payload.error_description ?? payload.error ?? payload.code
    throw new Error(
      providerMessage
        ? `Unable to authenticate with PhonePe: ${providerMessage}`
        : 'Unable to authenticate with PhonePe.',
    )
  }

  return payload.access_token
}

function getHeader(headers: Record<string, string | undefined>, name: string): string {
  return headers[name] ?? headers[name.toLowerCase()] ?? ''
}

function timingSafeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')

  // nodeTimingSafeEqual throws on length mismatch, so compare lengths first in a
  // way that still does the full comparison when they match.
  if (left.length !== right.length) return false

  return nodeTimingSafeEqual(left, right)
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

export function verifyPhonePeWebhookSignature(
  headers: Record<string, string | undefined>,
  rawBody: string,
): { ok: boolean; mode: string } {
  const callbackUsername = process.env.PHONEPE_CALLBACK_USERNAME
  const callbackPassword = process.env.PHONEPE_CALLBACK_PASSWORD
  const authorization = getHeader(headers, 'authorization')

  if (callbackUsername && callbackPassword) {
    const expected = `Basic ${Buffer.from(`${callbackUsername}:${callbackPassword}`).toString('base64')}`
    if (timingSafeEqual(authorization, expected)) {
      return { ok: true, mode: 'basic_authorization' }
    }
  }

  const saltKey = process.env.PHONEPE_SALT_KEY
  const saltIndex = process.env.PHONEPE_SALT_INDEX
  const xVerify = getHeader(headers, 'x-verify')

  if (saltKey && saltIndex && xVerify) {
    const expected = `${sha256Hex(`${rawBody}${saltKey}`)}###${saltIndex}`
    if (timingSafeEqual(xVerify, expected)) {
      return { ok: true, mode: 'x_verify' }
    }
  }

  return { ok: false, mode: 'none' }
}

function getData(payload: PhonePeStatusPayload): Record<string, any> {
  return (payload.data ?? {}) as Record<string, any>
}

function getDataMetaInfo(payload: PhonePeStatusPayload): Record<string, any> {
  return (getData(payload).metaInfo ?? {}) as Record<string, any>
}

export function getPhonePeMerchantOrderId(payload: PhonePeStatusPayload): string {
  const data = getData(payload)

  return String(
    payload.merchantOrderId ?? data.merchantOrderId ?? data.merchantTransactionId ?? data.orderId ?? '',
  )
}

export function getPhonePeCheckoutSessionId(payload: PhonePeStatusPayload): string {
  const data = getData(payload)
  const dataMetaInfo = getDataMetaInfo(payload)

  return String(payload.metaInfo?.udf1 ?? dataMetaInfo.udf1 ?? data.udf1 ?? '')
}

export function getPhonePeProviderState(payload: PhonePeStatusPayload): string {
  const data = getData(payload)
  return String(
    payload.state ?? payload.status ?? payload.code ?? data.state ?? data.status ?? '',
  ).toUpperCase()
}

export function isPhonePePaymentSuccess(payload: PhonePeStatusPayload): boolean {
  return ['COMPLETED', 'SUCCESS', 'PAYMENT_SUCCESS'].includes(getPhonePeProviderState(payload))
}

export function getPhonePeTransactionId(payload: PhonePeStatusPayload): string {
  const data = getData(payload)

  return String(
    payload.transactionId ??
      data.transactionId ??
      payload.paymentDetails?.[0]?.transactionId ??
      payload.paymentDetails?.[0]?.paymentId ??
      '',
  )
}

export async function fetchPhonePeOrderStatus(
  merchantOrderId: string,
): Promise<{ ok: boolean; payload: PhonePeStatusPayload }> {
  const token = await getPhonePeAccessToken()
  const statusResponse = await fetch(
    `${getPhonePeBaseUrl()}/checkout/v2/order/${merchantOrderId}/status`,
    {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `O-Bearer ${token}`,
      },
    },
  )
  const payload = (await statusResponse.json().catch(() => ({}))) as PhonePeStatusPayload

  return { ok: statusResponse.ok, payload }
}
