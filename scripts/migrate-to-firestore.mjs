#!/usr/bin/env node
/**
 * One-way migration: Supabase Postgres -> Firestore.
 *
 * Reads through PostgREST with the service-role key and writes with the Firebase
 * Admin SDK, which bypasses the security rules.
 *
 * Relational tables become documents and subcollections to match the shapes the
 * app now reads:
 *
 *   categories            -> categories/{id}
 *   products              -> products/{id}
 *   reviews               -> products/{productId}/reviews/{id}
 *   profiles              -> profiles/{uid}
 *   addresses             -> profiles/{uid}/addresses/{id}
 *   cart_items            -> profiles/{uid}/cart_items/{productId__variant}
 *   orders                -> orders/{id}
 *   order_items           -> orders/{orderId}/order_items/{id}
 *   payments              -> orders/{orderId}/payments/{id}
 *   shipments             -> orders/{orderId}/shipments/{id}
 *   order_timeline_events -> orders/{orderId}/timeline_events/{id}
 *   coupons               -> coupons/{id}
 *   contact_messages      -> contact_messages/{id}
 *   admin_roles           -> admin_roles/{uid}
 *
 * Document ids reuse the Postgres uuids, so every foreign key keeps pointing at
 * the right record. Run migrate-users.mjs FIRST so auth uids line up.
 *
 * Usage:
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   GOOGLE_APPLICATION_CREDENTIALS=./service-account.json \
 *   node scripts/migrate-to-firestore.mjs [--dry-run] [--only=products,orders]
 */

import { initializeApp, cert, applicationDefault } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'

const DRY_RUN = process.argv.includes('--dry-run')
const ONLY = (process.argv.find((arg) => arg.startsWith('--only=')) ?? '')
  .replace('--only=', '')
  .split(',')
  .filter(Boolean)

const SUPABASE_URL = process.env.SUPABASE_URL
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.')
  process.exit(1)
}

function initFirebase() {
  const keyPath = process.env.GOOGLE_APPLICATION_CREDENTIALS

  if (keyPath) {
    return initializeApp({ credential: cert(JSON.parse(readFileSync(keyPath, 'utf8'))) })
  }

  return initializeApp({ credential: applicationDefault() })
}

initFirebase()
const db = getFirestore()

/** Page through a PostgREST table. */
async function fetchTable(table, { select = '*', pageSize = 1000 } = {}) {
  const rows = []

  for (let offset = 0; ; offset += pageSize) {
    const url = `${SUPABASE_URL}/rest/v1/${table}?select=${encodeURIComponent(select)}&limit=${pageSize}&offset=${offset}`
    const response = await fetch(url, {
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        Accept: 'application/json',
      },
    })

    if (!response.ok) {
      throw new Error(`${table}: ${response.status} ${await response.text()}`)
    }

    const page = await response.json()
    rows.push(...page)

    if (page.length < pageSize) break
  }

  return rows
}

/** Postgres timestamps arrive as ISO strings; Firestore stores them as Dates. */
function coerce(row) {
  const out = {}

  Object.entries(row).forEach(([key, value]) => {
    if (value === null || value === undefined) {
      out[key] = null
      return
    }

    if (
      typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value) &&
      !Number.isNaN(Date.parse(value))
    ) {
      out[key] = new Date(value)
      return
    }

    out[key] = value
  })

  return out
}

/** Firestore batches cap at 500 writes. */
async function writeAll(label, entries) {
  if (DRY_RUN) {
    console.log(`  [dry-run] ${label}: would write ${entries.length}`)
    return entries.length
  }

  let written = 0

  for (let i = 0; i < entries.length; i += 450) {
    const batch = db.batch()
    entries.slice(i, i + 450).forEach(({ ref, data }) => batch.set(ref, data, { merge: true }))
    await batch.commit()
    written += Math.min(450, entries.length - i)
    process.stdout.write(`\r  ${label}: ${written}/${entries.length}`)
  }

  process.stdout.write(`\r  ${label}: ${written}/${entries.length}\n`)
  return written
}

function wanted(name) {
  return ONLY.length === 0 || ONLY.includes(name)
}

async function migrateFlat(table, collection, idField = 'id') {
  if (!wanted(collection)) return

  const rows = await fetchTable(table)
  const entries = rows.map((row) => {
    const { [idField]: id, ...rest } = row
    return { ref: db.collection(collection).doc(String(id)), data: coerce(rest) }
  })

  await writeAll(collection, entries)
}

async function migrateChild(table, parentCollection, parentKey, childCollection) {
  if (!wanted(parentCollection)) return

  const rows = await fetchTable(table)
  const entries = rows
    .filter((row) => row[parentKey])
    .map((row) => {
      const { id, ...rest } = row
      return {
        ref: db
          .collection(parentCollection)
          .doc(String(row[parentKey]))
          .collection(childCollection)
          .doc(String(id)),
        data: coerce(rest),
      }
    })

  await writeAll(`${parentCollection}/*/${childCollection}`, entries)
}

async function migrateCartItems() {
  if (!wanted('profiles')) return

  const rows = await fetchTable('cart_items')
  const entries = rows
    .filter((row) => row.user_id && row.product_id)
    .map((row) => {
      const { id, ...rest } = row
      // Matches the deterministic id addCartItem now writes.
      const docId = `${row.product_id}__${row.variant_label ?? '200g'}`

      return {
        ref: db.collection('profiles').doc(String(row.user_id)).collection('cart_items').doc(docId),
        data: coerce(rest),
      }
    })

  await writeAll('profiles/*/cart_items', entries)
}

async function migrateAdminRoles() {
  if (!wanted('admin_roles')) return

  const rows = await fetchTable('admin_roles')
  const entries = rows.map((row) => ({
    // Document id is the uid, which is what syncAdminClaim expects.
    ref: db.collection('admin_roles').doc(String(row.user_id)),
    data: coerce({ role: row.role, created_at: row.created_at }),
  }))

  await writeAll('admin_roles', entries)
}

async function main() {
  console.log(DRY_RUN ? 'DRY RUN - nothing will be written\n' : 'Migrating to Firestore\n')

  await migrateFlat('categories', 'categories')
  await migrateFlat('products', 'products')
  await migrateChild('reviews', 'products', 'product_id', 'reviews')

  await migrateFlat('profiles', 'profiles')
  await migrateChild('addresses', 'profiles', 'user_id', 'addresses')
  await migrateCartItems()

  await migrateFlat('orders', 'orders')
  await migrateChild('order_items', 'orders', 'order_id', 'order_items')
  await migrateChild('payments', 'orders', 'order_id', 'payments')
  await migrateChild('shipments', 'orders', 'order_id', 'shipments')
  await migrateChild('order_timeline_events', 'orders', 'order_id', 'timeline_events')

  await migrateFlat('coupons', 'coupons')
  await migrateFlat('contact_messages', 'contact_messages')
  await migrateAdminRoles()

  console.log('\nDone.')
  console.log('Admin claims are applied by syncAdminClaim when each admin_roles')
  console.log('document is written; deploy functions before this script to catch them.')
}

main().catch((error) => {
  console.error('\nMigration failed:', error.message)
  process.exit(1)
})
