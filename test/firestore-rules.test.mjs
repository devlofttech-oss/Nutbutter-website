/**
 * Security-rules suite for firestore.rules — the port of the Supabase RLS
 * policies. Requires the Firestore emulator:
 *
 *   npx firebase emulators:start --only firestore --project demo-satvegik
 *   npm run test:rules
 *
 * Not part of `npm run test`, which must run without an emulator.
 */
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing'
import { readFileSync } from 'node:fs'
import { doc, getDoc, setDoc, collection, getDocs } from 'firebase/firestore'

const env = await initializeTestEnvironment({
  projectId: 'demo-rules',
  firestore: { host: '127.0.0.1', port: 8080, rules: readFileSync('firestore.rules', 'utf8') },
})

// Seed past the rules.
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore()
  await setDoc(doc(db, 'products/active-1'), { name: 'Almond', is_active: true })
  await setDoc(doc(db, 'products/hidden-1'), { name: 'Secret', is_active: false })
  await setDoc(doc(db, 'profiles/userA'), { email: 'a@test.com' })
  await setDoc(doc(db, 'profiles/userA/cart_items/i1'), { quantity: 1 })
  await setDoc(doc(db, 'orders/o1'), { user_id: 'userA', total_amount: 100 })
  await setDoc(doc(db, 'coupons/c1'), { code: 'SAVE10' })
  await setDoc(doc(db, 'checkout_sessions/s1'), { user_id: 'userA' })
})

const anon = env.unauthenticatedContext().firestore()
const userA = env.authenticatedContext('userA').firestore()
const userB = env.authenticatedContext('userB').firestore()
const admin = env.authenticatedContext('adminUser', { admin: true }).firestore()

const results = []
async function check(label, promise) {
  try { await promise; results.push(['PASS', label]) }
  catch (e) { results.push(['FAIL', label + ' -> ' + e.message.slice(0, 60)]) }
}

await check('anon reads active product', assertSucceeds(getDoc(doc(anon, 'products/active-1'))))
await check('anon CANNOT read inactive product', assertFails(getDoc(doc(anon, 'products/hidden-1'))))
await check('anon CANNOT write product', assertFails(setDoc(doc(anon, 'products/active-1'), { name: 'x' })))
await check('admin CAN write product', assertSucceeds(setDoc(doc(admin, 'products/active-1'), { name: 'ok', is_active: true })))
await check('owner reads own profile', assertSucceeds(getDoc(doc(userA, 'profiles/userA'))))
await check('other user CANNOT read profile', assertFails(getDoc(doc(userB, 'profiles/userA'))))
await check('admin CAN read any profile', assertSucceeds(getDoc(doc(admin, 'profiles/userA'))))
await check('owner reads own cart', assertSucceeds(getDocs(collection(userA, 'profiles/userA/cart_items'))))
await check('other user CANNOT read cart', assertFails(getDocs(collection(userB, 'profiles/userA/cart_items'))))
await check('owner reads own order', assertSucceeds(getDoc(doc(userA, 'orders/o1'))))
await check('other user CANNOT read order', assertFails(getDoc(doc(userB, 'orders/o1'))))
await check('client CANNOT create order', assertFails(setDoc(doc(userA, 'orders/o2'), { user_id: 'userA' })))
await check('non-admin CANNOT read coupons', assertFails(getDoc(doc(userA, 'coupons/c1'))))
await check('admin CAN read coupons', assertSucceeds(getDoc(doc(admin, 'coupons/c1'))))
await check('nobody reads checkout_sessions', assertFails(getDoc(doc(userA, 'checkout_sessions/s1'))))
await check('even admin cannot read checkout_sessions', assertFails(getDoc(doc(admin, 'checkout_sessions/s1'))))
await check('anon can submit contact message', assertSucceeds(setDoc(doc(anon, 'contact_messages/m' + Date.now()), { name: 'N', email: 'e@t.com', message: 'hi', status: 'open' })))
await check('non-admin CANNOT read contact messages', assertFails(getDoc(doc(userA, 'contact_messages/m1'))))

results.forEach(([s, l]) => console.log(`${s}  ${l}`))
const failed = results.filter(([s]) => s === 'FAIL').length
console.log(`\n${results.length - failed}/${results.length} rules checks passed`)
await env.cleanup()
process.exit(failed ? 1 : 0)
