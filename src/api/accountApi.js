import { doc, getDoc } from 'firebase/firestore'
import { requireDb } from '../lib/firebaseClient.js'
import { COLLECTIONS } from '../lib/firebase/collections.js'

export async function fetchMyProfile(userId) {
  if (!userId) return null

  const db = requireDb()
  const snapshot = await getDoc(doc(db, COLLECTIONS.profiles, userId))

  if (!snapshot.exists()) return null

  return { id: snapshot.id, ...snapshot.data() }
}
