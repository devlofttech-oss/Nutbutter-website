import { onDocumentWritten } from 'firebase-functions/v2/firestore'
import { logger } from 'firebase-functions'
import { auth } from './firebase.js'

/**
 * Replaces the Postgres `public.is_admin()` function.
 *
 * Firestore security rules cannot run a join, so admin status is mirrored from
 * the admin_roles collection into a custom auth claim. The rules then read
 * request.auth.token.admin instead of fetching a document on every evaluation.
 *
 * The document id is the user's uid, matching admin_roles.user_id in the
 * Supabase schema. The role field accepts 'admin' or 'manager', as the original
 * CHECK constraint did.
 */
export const syncAdminClaim = onDocumentWritten('admin_roles/{userId}', async (event) => {
  const userId = event.params.userId
  const after = event.data?.after
  const role = after?.exists ? (after.data()?.role as string | undefined) : undefined
  const isAdmin = role === 'admin' || role === 'manager'

  try {
    const user = await auth.getUser(userId)
    const claims = { ...(user.customClaims ?? {}) }

    if (isAdmin) {
      claims.admin = true
      claims.role = role
    } else {
      delete claims.admin
      delete claims.role
    }

    await auth.setCustomUserClaims(userId, claims)
    logger.info(`Admin claim for ${userId} set to ${isAdmin ? role : 'none'}`)
  } catch (error) {
    logger.error(`Failed to sync admin claim for ${userId}`, error)
    throw error
  }
})
