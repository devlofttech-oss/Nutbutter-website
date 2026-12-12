#!/usr/bin/env node
/**
 * Migrates Supabase Auth users into Firebase Auth, PRESERVING THE UID.
 *
 * This is the step that makes the rest of the migration work. Firebase normally
 * mints a new uid per user, which would orphan every user_id in orders, profiles
 * and cart items. importUsers lets us pass the uid explicitly, so each Firebase
 * account keeps its Supabase uuid and all foreign keys stay valid.
 *
 * Supabase stores bcrypt password hashes, which Firebase can import directly, so
 * existing passwords keep working. Google-federated accounts have no password
 * hash — they are created without one and sign in through Google as before.
 *
 * Run this BEFORE migrate-to-firestore.mjs.
 *
 * Reading auth.users requires the Postgres connection, not PostgREST, since the
 * auth schema is not exposed over REST. Export it first:
 *
 *   psql "$DATABASE_URL" -At -c \
 *     "select json_agg(row_to_json(u)) from (
 *        select id, email, encrypted_password, email_confirmed_at, phone,
 *               raw_user_meta_data, created_at
 *        from auth.users) u;" > users.json
 *
 * Then:
 *   GOOGLE_APPLICATION_CREDENTIALS=./service-account.json \
 *   node scripts/migrate-users.mjs users.json [--dry-run]
 */

import { initializeApp, cert, applicationDefault } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { readFileSync } from 'node:fs'

const DRY_RUN = process.argv.includes('--dry-run')
const inputPath = process.argv[2]

if (!inputPath || inputPath.startsWith('--')) {
  console.error('Usage: node scripts/migrate-users.mjs <users.json> [--dry-run]')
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
const auth = getAuth()

const rows = JSON.parse(readFileSync(inputPath, 'utf8')) ?? []

const users = rows
  .filter((row) => row.id && row.email)
  .map((row) => {
    const meta = row.raw_user_meta_data ?? {}
    const record = {
      uid: String(row.id),
      email: String(row.email),
      emailVerified: Boolean(row.email_confirmed_at),
      displayName: meta.full_name ?? meta.name ?? undefined,
      phoneNumber: undefined, // Supabase phone format rarely matches E.164; set later
      metadata: {
        creationTime: row.created_at ? new Date(row.created_at).toUTCString() : undefined,
      },
    }

    // Supabase bcrypt hashes start with $2a$ / $2b$ / $2y$.
    if (typeof row.encrypted_password === 'string' && row.encrypted_password.startsWith('$2')) {
      record.passwordHash = Buffer.from(row.encrypted_password, 'utf8')
    }

    return record
  })

const withPasswords = users.filter((user) => user.passwordHash).length

console.log(`Parsed ${users.length} users (${withPasswords} with bcrypt passwords).`)

if (DRY_RUN) {
  console.log('[dry-run] Nothing imported. Sample:')
  console.log(
    users.slice(0, 3).map((user) => ({ uid: user.uid, email: user.email, hasPassword: Boolean(user.passwordHash) })),
  )
  process.exit(0)
}

async function main() {
  let imported = 0
  let failed = 0

  // importUsers caps at 1000 per call.
  for (let i = 0; i < users.length; i += 1000) {
    const chunk = users.slice(i, i + 1000)
    const result = await auth.importUsers(chunk, {
      hash: { algorithm: 'BCRYPT' },
    })

    imported += result.successCount
    failed += result.failureCount

    result.errors.forEach((error) => {
      console.error(`  ${chunk[error.index]?.email}: ${error.error.message}`)
    })
  }

  console.log(`\nImported ${imported}, failed ${failed}.`)

  if (failed > 0) {
    console.log('Failures are usually duplicate emails or an already-present uid.')
  }
}

main().catch((error) => {
  console.error('User import failed:', error.message)
  process.exit(1)
})
