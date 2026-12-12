import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore'
import { requireDb } from '../lib/firebaseClient.js'
import { COLLECTIONS } from '../lib/firebase/collections.js'
import { normalizeProduct } from './productApi.js'

/**
 * Cart items live at profiles/{uid}/cart_items so the security rules can scope
 * them to the owner by path, replacing the Supabase
 * "Users can manage their cart" policy on auth.uid() = user_id.
 *
 * Firestore cannot join the product in, so each item's product document is
 * fetched alongside and normalised into the same shape the UI expects.
 */
function cartCollection(db, userId) {
  return collection(db, COLLECTIONS.profiles, userId, COLLECTIONS.cartItems)
}

function toCartItem(row, product) {
  const normalized = normalizeProduct(product)

  return {
    id: row.id,
    productId: row.product_id,
    name: normalized?.name ?? row.product_name ?? '',
    variant: row.variant_label,
    price: normalized?.price ?? Number(row.unit_price ?? 0),
    quantity: row.quantity,
    image: normalized?.image ?? null,
    product: normalized,
  }
}

export async function fetchCartItems(userId) {
  if (!userId) return []

  const db = requireDb()
  const snapshot = await getDocs(query(cartCollection(db, userId), orderBy('updated_at', 'desc')))
  const rows = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }))

  const items = await Promise.all(
    rows.map(async (row) => {
      const productSnap = await getDoc(doc(db, COLLECTIONS.products, row.product_id))
      const product = productSnap.exists() ? { id: productSnap.id, ...productSnap.data() } : null

      return toCartItem(row, product)
    }),
  )

  return items.filter((item) => item.product)
}

export async function addCartItem(userId, productId, quantity = 1, variantLabel = '200g') {
  const db = requireDb()

  // One document per product+variant, so adding the same item twice increments
  // rather than duplicating — the behaviour of the old unique constraint.
  const itemId = `${productId}__${variantLabel}`
  const itemRef = doc(cartCollection(db, userId), itemId)
  const existing = await getDoc(itemRef)

  const nextQuantity = existing.exists() ? Number(existing.data().quantity ?? 0) + quantity : quantity

  await setDoc(
    itemRef,
    {
      user_id: userId,
      product_id: productId,
      variant_label: variantLabel,
      quantity: nextQuantity,
      updated_at: serverTimestamp(),
      ...(existing.exists() ? {} : { created_at: serverTimestamp() }),
    },
    { merge: true },
  )

  return { id: itemId, product_id: productId, quantity: nextQuantity, variant_label: variantLabel }
}

export async function updateCartItemQuantity(userId, cartItemId, quantity) {
  const db = requireDb()

  if (quantity <= 0) {
    return removeCartItem(userId, cartItemId)
  }

  await updateDoc(doc(cartCollection(db, userId), cartItemId), {
    quantity,
    updated_at: serverTimestamp(),
  })

  return { id: cartItemId, quantity }
}

export async function removeCartItem(userId, cartItemId) {
  const db = requireDb()
  await deleteDoc(doc(cartCollection(db, userId), cartItemId))

  return { id: cartItemId }
}
