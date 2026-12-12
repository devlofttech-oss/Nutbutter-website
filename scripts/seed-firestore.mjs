#!/usr/bin/env node
/**
 * Seeds Firestore with the starter catalogue, equivalent to supabase/seed.sql.
 *
 * Use this to get the storefront working on a fresh Firebase project without
 * migrating anything. The data lives in scripts/seed-data.json, extracted from
 * the original SQL seed.
 *
 * Idempotent: documents are keyed by slug, so re-running updates in place.
 *
 * Usage:
 *   GOOGLE_APPLICATION_CREDENTIALS=./service-account.json \
 *   node scripts/seed-firestore.mjs [--dry-run]
 */

import { initializeApp, cert, applicationDefault } from 'firebase-admin/app'
import { getFirestore, FieldValue } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DRY_RUN = process.argv.includes('--dry-run')
const here = dirname(fileURLToPath(import.meta.url))
const seed = JSON.parse(readFileSync(join(here, 'seed-data.json'), 'utf8'))

function initFirebase() {
  const keyPath = process.env.GOOGLE_APPLICATION_CREDENTIALS

  if (keyPath) {
    return initializeApp({ credential: cert(JSON.parse(readFileSync(keyPath, 'utf8'))) })
  }

  return initializeApp({ credential: applicationDefault() })
}

initFirebase()
const db = getFirestore()

async function main() {
  console.log(DRY_RUN ? 'DRY RUN - nothing will be written\n' : 'Seeding Firestore\n')

  // Categories are keyed by slug so products can reference them deterministically.
  const categoryIds = new Map()

  for (const category of seed.categories) {
    const ref = db.collection('categories').doc(category.slug)
    categoryIds.set(category.slug, ref.id)

    const data = {
      ...category,
      is_active: true,
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    }

    if (DRY_RUN) {
      console.log(`  [dry-run] categories/${ref.id}`)
    } else {
      await ref.set(data, { merge: true })
      console.log(`  categories/${ref.id}`)
    }
  }

  for (const product of seed.products) {
    const { category_slug: categorySlug, ...rest } = product
    const ref = db.collection('products').doc(product.slug)

    const data = {
      ...rest,
      category_id: categoryIds.get(categorySlug) ?? null,
      currency: 'INR',
      sale_price: null,
      gallery_urls: [],
      low_stock_threshold: 5,
      is_active: true,
      metadata: {},
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    }

    if (DRY_RUN) {
      console.log(`  [dry-run] products/${ref.id} (${product.name})`)
    } else {
      await ref.set(data, { merge: true })
      console.log(`  products/${ref.id} (${product.name})`)
    }
  }

  console.log(
    `\n${DRY_RUN ? 'Would seed' : 'Seeded'} ${seed.categories.length} categories and ${seed.products.length} products.`,
  )
}

main().catch((error) => {
  console.error('\nSeeding failed:', error.message)
  process.exit(1)
})
