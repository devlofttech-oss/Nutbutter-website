import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit as fsLimit,
  orderBy,
  query,
  where,
} from 'firebase/firestore'
import { requireDb } from '../lib/firebaseClient.js'
import { COLLECTIONS } from '../lib/firebase/collections.js'

function formatCurrency(value) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number(value) || 0)
}

function toPlain(snapshot) {
  if (!snapshot.exists()) return null

  const data = snapshot.data()

  // Firestore Timestamps are not plain values; the UI expects something Date can parse.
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
 * Firestore has no joins, so the category each product belongs to is resolved
 * from a single categories fetch and attached in the shape the UI already
 * expects from the Supabase embedded select.
 */
let categoryCache = null

async function getCategoryMap() {
  if (categoryCache) return categoryCache

  const categories = await fetchCategories()
  categoryCache = new Map(categories.map((category) => [category.id, category]))
  return categoryCache
}

export function clearCategoryCache() {
  categoryCache = null
}

export function normalizeProduct(product) {
  if (!product) return null

  const price = Number(product.sale_price ?? product.price ?? 0)
  const categoryRecord = Array.isArray(product.categories) ? product.categories[0] : product.categories
  const galleryImages = normalizeGalleryImages(product.image_url, product.gallery_urls)

  return {
    ...product,
    category: categoryRecord?.name ?? 'Nut Butter',
    categoryRecord,
    categoryName: categoryRecord?.name ?? 'Nut Butter',
    categorySlug: categoryRecord?.slug ?? '',
    image: galleryImages[0] ?? product.image_url,
    galleryImages,
    price,
    priceLabel: formatCurrency(price),
    originalPrice: product.sale_price ? Number(product.price) : null,
    rating: Number(product.rating ?? 0).toFixed(1),
    reviews: product.reviews_count ?? 0,
    badgeStyle: product.badge_style,
  }
}

function normalizeGalleryImages(primaryImage, galleryUrls = []) {
  const secondaryImages = Array.isArray(galleryUrls) ? galleryUrls : []

  return [primaryImage, ...secondaryImages]
    .map((url) => (typeof url === 'string' ? url.trim() : ''))
    .filter(Boolean)
    .filter((url, index, urls) => urls.indexOf(url) === index)
}

async function attachCategories(products) {
  const categories = await getCategoryMap()

  return products.map((product) => ({
    ...product,
    categories: product.category_id ? categories.get(product.category_id) ?? null : null,
  }))
}

async function normalizeProducts(products = []) {
  const withCategories = await attachCategories(products)
  return withCategories.map(normalizeProduct).filter(Boolean)
}

function getProductOrders(sort = 'featured') {
  if (sort === 'price-asc') return [orderBy('price', 'asc')]
  if (sort === 'price-desc') return [orderBy('price', 'desc')]
  if (sort === 'newest') return [orderBy('created_at', 'desc')]

  return [orderBy('is_featured', 'desc'), orderBy('rating', 'desc'), orderBy('created_at', 'desc')]
}

export async function fetchCategories() {
  const db = requireDb()
  const snapshot = await getDocs(
    query(collection(db, COLLECTIONS.categories), where('is_active', '==', true), orderBy('sort_order', 'asc')),
  )

  return toPlainList(snapshot)
}

export async function fetchProducts(options = {}) {
  const db = requireDb()
  const constraints = [where('is_active', '==', true)]

  if (options.categoryId) {
    constraints.push(where('category_id', '==', options.categoryId))
  }

  if (options.featuredOnly) {
    constraints.push(where('is_featured', '==', true))
  }

  constraints.push(...getProductOrders(options.sort))

  if (options.limit) {
    constraints.push(fsLimit(options.limit))
  }

  const snapshot = await getDocs(query(collection(db, COLLECTIONS.products), ...constraints))
  let rows = toPlainList(snapshot)

  // Firestore has no case-insensitive LIKE and no "not equal to this id" that
  // composes with the other filters, so these two are applied client-side.
  if (options.search) {
    const term = options.search.toLowerCase()
    rows = rows.filter((row) => String(row.name ?? '').toLowerCase().includes(term))
  }

  if (options.excludeId) {
    rows = rows.filter((row) => row.id !== options.excludeId)
  }

  return { data: await normalizeProducts(rows), count: rows.length }
}

export async function fetchFeaturedProducts(limit = 4) {
  return fetchProducts({ featuredOnly: true, limit })
}

export async function fetchProductBySlugOrId(slugOrId) {
  const db = requireDb()

  // Try the document id first, then fall back to a slug lookup.
  const byId = await getDoc(doc(db, COLLECTIONS.products, String(slugOrId)))

  if (byId.exists() && byId.data()?.is_active !== false) {
    const [product] = await normalizeProducts([toPlain(byId)])
    return product ?? null
  }

  const snapshot = await getDocs(
    query(
      collection(db, COLLECTIONS.products),
      where('slug', '==', slugOrId),
      where('is_active', '==', true),
      fsLimit(1),
    ),
  )

  const rows = toPlainList(snapshot)
  if (rows.length === 0) return null

  const [product] = await normalizeProducts(rows)
  return product ?? null
}

export async function fetchRelatedProducts(product, limit = 3) {
  if (!product) return { data: [], count: 0 }

  return fetchProducts({
    categoryId: product.category_id,
    excludeId: product.id,
    limit: limit + 1,
  }).then((result) => ({
    data: result.data.slice(0, limit),
    count: Math.min(result.count, limit),
  }))
}

export async function fetchProductReviews(productId) {
  const db = requireDb()
  const snapshot = await getDocs(
    query(
      collection(db, COLLECTIONS.products, productId, COLLECTIONS.reviews),
      where('is_published', '==', true),
      orderBy('created_at', 'desc'),
    ),
  )

  return toPlainList(snapshot)
}
