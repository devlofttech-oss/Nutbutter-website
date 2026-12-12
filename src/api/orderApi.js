import { collection, doc, getDoc, getDocs, orderBy, query, where } from 'firebase/firestore'
import { requireAuth, requireDb } from '../lib/firebaseClient.js'
import { COLLECTIONS } from '../lib/firebase/collections.js'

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

/** Order line items, payments, shipments and timeline live in subcollections. */
async function withRelations(db, order) {
  const [items, shipments, timeline] = await Promise.all([
    getDocs(collection(db, COLLECTIONS.orders, order.id, COLLECTIONS.orderItems)),
    getDocs(collection(db, COLLECTIONS.orders, order.id, COLLECTIONS.shipments)),
    getDocs(
      query(
        collection(db, COLLECTIONS.orders, order.id, COLLECTIONS.timelineEvents),
        orderBy('occurred_at', 'asc'),
      ),
    ),
  ])

  return {
    ...order,
    order_items: toPlainList(items),
    shipments: toPlainList(shipments),
    order_timeline_events: toPlainList(timeline),
  }
}

export async function fetchMyOrders() {
  const db = requireDb()
  const auth = requireAuth()
  const user = auth.currentUser

  if (!user) return []

  const snapshot = await getDocs(
    query(
      collection(db, COLLECTIONS.orders),
      where('user_id', '==', user.uid),
      orderBy('created_at', 'desc'),
    ),
  )

  return Promise.all(toPlainList(snapshot).map((order) => withRelations(db, order)))
}

export async function fetchOrderById(orderId) {
  const db = requireDb()
  const snapshot = await getDoc(doc(db, COLLECTIONS.orders, orderId))
  const order = toPlain(snapshot)

  if (!order) return null

  return withRelations(db, order)
}
