import { beforeEach, describe, expect, it, vi } from 'vitest'

const signInWithEmailAndPassword = vi.fn()
const sendPasswordResetEmail = vi.fn()
const setDoc = vi.fn()

vi.mock('firebase/auth', () => ({
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  createUserWithEmailAndPassword: vi.fn(),
  signInWithPopup: vi.fn(),
  GoogleAuthProvider: class {},
  updatePassword: vi.fn(),
  signOut: vi.fn(),
  updateProfile: vi.fn(),
}))

vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => 'profile-ref'),
  setDoc,
  serverTimestamp: () => 'ts',
}))

vi.mock('../lib/firebaseClient.js', () => ({
  requireAuth: () => ({ currentUser: null }),
  requireDb: () => ({}),
}))

vi.mock('../config/env.js', () => ({
  env: { appUrl: 'https://satvegik.test' },
}))

const { sendPasswordReset, signInWithEmail } = await import('./authApi.js')

describe('authApi', () => {
  beforeEach(() => {
    signInWithEmailAndPassword.mockReset()
    sendPasswordResetEmail.mockReset()
  })

  it('signs in with email and password', async () => {
    signInWithEmailAndPassword.mockResolvedValue({ user: { uid: 'user-1' } })

    await expect(signInWithEmail({ email: 'a@test.com', password: 'secret' })).resolves.toEqual({
      user: { uid: 'user-1' },
    })
    expect(signInWithEmailAndPassword).toHaveBeenCalledWith(
      { currentUser: null },
      'a@test.com',
      'secret',
    )
  })

  it('uses the branded reset-password route for password reset links', async () => {
    sendPasswordResetEmail.mockResolvedValue(undefined)

    await sendPasswordReset('a@test.com')
    expect(sendPasswordResetEmail).toHaveBeenCalledWith({ currentUser: null }, 'a@test.com', {
      url: 'https://satvegik.test/reset-password',
    })
  })
})
