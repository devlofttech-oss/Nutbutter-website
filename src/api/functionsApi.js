import { httpsCallable } from 'firebase/functions'
import { requireFunctions } from '../lib/firebaseClient.js'

/**
 * Replaces supabase.functions.invoke. Callable functions pass the Firebase ID
 * token automatically, so the server sees the signed-in user the way the
 * Supabase Edge Functions did via the Authorization header.
 */
export async function callFunction(name, payload = {}) {
  const functions = requireFunctions()
  const callable = httpsCallable(functions, name)

  try {
    const result = await callable(payload)
    const data = result?.data

    if (data?.error) throw new Error(data.error)

    return data
  } catch (error) {
    // Callable errors carry the server message on error.message already.
    throw new Error(error?.message || `Function ${name} failed.`)
  }
}
