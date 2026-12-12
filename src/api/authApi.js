import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  updatePassword as fbUpdatePassword,
  signOut,
  updateProfile,
} from 'firebase/auth'
import { doc, serverTimestamp, setDoc } from 'firebase/firestore'
import { requireAuth, requireDb } from '../lib/firebaseClient.js'
import { COLLECTIONS } from '../lib/firebase/collections.js'
import { env } from '../config/env.js'

/**
 * Replaces the Supabase create_profile_for_new_user trigger: Firebase Auth has
 * no database trigger on the client, so the profile document is written here
 * immediately after the account is created.
 */
async function createProfileDocument(user, metadata = {}) {
  const db = requireDb()

  await setDoc(
    doc(db, COLLECTIONS.profiles, user.uid),
    {
      email: user.email ?? null,
      full_name: metadata.full_name ?? user.displayName ?? null,
      phone: metadata.phone ?? user.phoneNumber ?? null,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    },
    { merge: true },
  )
}

export async function signUpWithEmail({ email, password, metadata = {} }) {
  const auth = requireAuth()
  const credential = await createUserWithEmailAndPassword(auth, email, password)

  if (metadata.full_name) {
    await updateProfile(credential.user, { displayName: metadata.full_name })
  }

  await createProfileDocument(credential.user, metadata)

  return { user: credential.user }
}

export async function signInWithEmail({ email, password }) {
  const auth = requireAuth()
  const credential = await signInWithEmailAndPassword(auth, email, password)

  return { user: credential.user }
}

export async function signInWithGoogle() {
  const auth = requireAuth()
  const provider = new GoogleAuthProvider()
  const credential = await signInWithPopup(auth, provider)

  await createProfileDocument(credential.user)

  return { user: credential.user }
}

export async function sendPasswordReset(email) {
  const auth = requireAuth()

  await sendPasswordResetEmail(auth, email, {
    url: `${env.appUrl}/reset-password`,
  })

  return true
}

export async function updatePassword(password) {
  const auth = requireAuth()
  const user = auth.currentUser

  if (!user) throw new Error('You must be signed in to change your password.')

  await fbUpdatePassword(user, password)

  return true
}

export async function signOutUser() {
  const auth = requireAuth()
  await signOut(auth)

  return true
}
