import {
  addDoc,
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
  where,
} from 'firebase/firestore'
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage'
import { requireAuth, requireDb, requireStorage } from '../lib/firebaseClient.js'
import { COLLECTIONS } from '../lib/firebase/collections.js'
import { clearCategoryCache } from './productApi.js'

function toPlain(snapshot) {
  if (!snapshot.exists()) return null

  const data = snapshot.data()

  Object.keys(data).forEach((key) => {
    if (data[key] && typeof data[key].toDate === 'function') {
      data[key] = data[key].toDate().toISOString()
    }
  })

  return { id: snapshot.id, ...data }
}

function toPlainList(querySnapshot) {
  return querySnapshot.docs.map(toPlain).filter(Boolean)
}

/**
 * Replaces public.is_admin(). The authoritative check lives in the custom auth
 * claim that the syncAdminClaim Cloud Function maintains from admin_roles, so
 * this reads the token rather than a document.
 */
export async function isCurrentUserAdmin(userId) {
  if (!userId) return false

  const auth = requireAuth()
  const user = auth.currentUser

  if (!user || user.uid !== userId) return false

  // force refresh so a just-granted role is picked up without re-login
  const token = await user.getIdTokenResult(true)

  return token.claims.admin === true
}

export async function fetchAdminStats() {
  const db = requireDb()

  const [products, orders, messages, coupons] = await Promise.all([
    getDocs(collection(db, COLLECTIONS.products)),
    getDocs(query(collection(db, COLLECTIONS.orders), orderBy('created_at', 'desc'))),
    getDocs(query(collection(db, COLLECTIONS.contactMessages), where('status', '==', 'open'))),
    getDocs(query(collection(db, COLLECTIONS.coupons), where('is_active', '==', true))),
  ])

  const orderRows = toPlainList(orders)

  // Firestore has no SUM, so revenue is aggregated client-side. If the order
  // count grows large this should move to a counter document maintained by a
  // Cloud Function trigger.
  const revenue = orderRows.reduce((sum, order) => sum + Number(order.total_amount ?? 0), 0)

  return {
    productCount: products.size,
    orderCount: orders.size,
    openMessages: messages.size,
    activeCoupons: coupons.size,
    revenue,
    recentOrders: orderRows.slice(0, 5),
  }
}

export async function fetchAdminProducts() {
  const db = requireDb()
  const snapshot = await getDocs(query(collection(db, COLLECTIONS.products), orderBy('created_at', 'desc')))

  return toPlainList(snapshot)
}

export async function saveAdminProduct(product) {
  const db = requireDb()
  const payload = {
    name: product.name,
    slug: product.slug,
    sku: product.sku,
    category_id: product.category_id || null,
    price: Number(product.price),
    stock_quantity: Number(product.stock_quantity ?? 0),
    description: product.description,
    image_url: product.image_url,
    gallery_urls: normalizeGalleryUrls(product.gallery_urls),
    badge: product.badge || null,
    is_featured: Boolean(product.is_featured),
    is_active: Boolean(product.is_active),
    updated_at: serverTimestamp(),
  }

  if (product.id) {
    await updateDoc(doc(db, COLLECTIONS.products, product.id), payload)
    clearCategoryCache()
    return toPlain(await getDoc(doc(db, COLLECTIONS.products, product.id)))
  }

  const created = await addDoc(collection(db, COLLECTIONS.products), {
    ...payload,
    rating: 0,
    reviews_count: 0,
    created_at: serverTimestamp(),
  })

  clearCategoryCache()
  return toPlain(await getDoc(created))
}

function normalizeGalleryUrls(galleryUrls = []) {
  if (!galleryUrls) return []

  const urls = Array.isArray(galleryUrls) ? galleryUrls : String(galleryUrls).split(/\r?\n|,/)

  return urls
    .map((url) => url.trim())
    .filter(Boolean)
    .filter((url, index, allUrls) => allUrls.indexOf(url) === index)
}

export async function deleteAdminProduct(productId) {
  const db = requireDb()
  await deleteDoc(doc(db, COLLECTIONS.products, productId))
}

export async function uploadProductImage(file) {
  const storage = requireStorage()
  const extension = file.name.split('.').pop()
  const path = `product-images/${Date.now()}-${crypto.randomUUID()}.${extension}`
  const storageRef = ref(storage, path)

  await uploadBytes(storageRef, file)

  return getDownloadURL(storageRef)
}

export async function fetchAdminOrders(search = '') {
  const db = requireDb()
  const snapshot = await getDocs(query(collection(db, COLLECTIONS.orders), orderBy('created_at', 'desc')))
  const orders = toPlainList(snapshot)

  // Each order's items live in a subcollection; fetch them alongside.
  const withItems = await Promise.all(
    orders.map(async (order) => {
      const items = await getDocs(collection(db, COLLECTIONS.orders, order.id, COLLECTIONS.orderItems))
      const shipments = await getDocs(collection(db, COLLECTIONS.orders, order.id, COLLECTIONS.shipments))

      return {
        ...order,
        order_items: toPlainList(items),
        shipments: toPlainList(shipments),
      }
    }),
  )

  if (!search) return withItems

  const term = search.toLowerCase()
  return withItems.filter((order) =>
    [order.order_number, order.customer_email, order.customer_phone]
      .filter(Boolean)
      .some((field) => String(field).toLowerCase().includes(term)),
  )
}

export async function updateAdminOrderStatus(orderId, status) {
  const db = requireDb()

  await updateDoc(doc(db, COLLECTIONS.orders, orderId), {
    status,
    updated_at: serverTimestamp(),
  })

  // Port of add_order_timeline_event.
  await addDoc(collection(db, COLLECTIONS.orders, orderId, COLLECTIONS.timelineEvents), {
    status,
    label: `Order ${status}`,
    description: `Status changed to ${status} by an administrator.`,
    occurred_at: serverTimestamp(),
    metadata: { source: 'admin' },
  })
}

export async function fetchAdminCustomers() {
  const db = requireDb()
  const [profiles, orders] = await Promise.all([
    getDocs(collection(db, COLLECTIONS.profiles)),
    getDocs(collection(db, COLLECTIONS.orders)),
  ])

  const orderRows = toPlainList(orders)

  return toPlainList(profiles).map((profile) => {
    const theirOrders = orderRows.filter((order) => order.user_id === profile.id)

    return {
      ...profile,
      order_count: theirOrders.length,
      total_spend: theirOrders.reduce((sum, order) => sum + Number(order.total_amount ?? 0), 0),
    }
  })
}

export async function fetchContactMessages() {
  const db = requireDb()
  const snapshot = await getDocs(
    query(collection(db, COLLECTIONS.contactMessages), orderBy('created_at', 'desc')),
  )

  return toPlainList(snapshot)
}

export async function resolveContactMessage(messageId) {
  const db = requireDb()

  await updateDoc(doc(db, COLLECTIONS.contactMessages, messageId), {
    status: 'resolved',
    resolved_at: serverTimestamp(),
  })
}

export async function createContactMessage(payload) {
  const db = requireDb()

  const created = await addDoc(collection(db, COLLECTIONS.contactMessages), {
    ...payload,
    status: 'open',
    created_at: serverTimestamp(),
  })

  return toPlain(await getDoc(created))
}

export async function fetchCoupons() {
  const db = requireDb()
  const snapshot = await getDocs(query(collection(db, COLLECTIONS.coupons), orderBy('created_at', 'desc')))

  return toPlainList(snapshot)
}

export async function saveCoupon(coupon) {
  const db = requireDb()
  const payload = {
    code: String(coupon.code ?? '').toUpperCase(),
    discount_type: coupon.discount_type,
    discount_value: Number(coupon.discount_value),
    expires_at: coupon.expires_at || null,
    usage_limit: coupon.usage_limit ? Number(coupon.usage_limit) : null,
    is_active: Boolean(coupon.is_active),
    updated_at: serverTimestamp(),
  }

  if (coupon.id) {
    await updateDoc(doc(db, COLLECTIONS.coupons, coupon.id), payload)
    return toPlain(await getDoc(doc(db, COLLECTIONS.coupons, coupon.id)))
  }

  const created = await addDoc(collection(db, COLLECTIONS.coupons), {
    ...payload,
    used_count: 0,
    created_at: serverTimestamp(),
  })

  return toPlain(await getDoc(created))
}
