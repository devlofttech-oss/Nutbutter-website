import { initializeApp, getApps, getApp } from 'firebase/app'
import { getFirestore } from 'firebase/firestore'
import { getAuth } from 'firebase/auth'
import { getStorage } from 'firebase/storage'
import { getFunctions } from 'firebase/functions'
import { env, isFirebaseConfigured } from '../config/env.js'

const firebaseConfig = {
  apiKey: env.firebaseApiKey,
  authDomain: env.firebaseAuthDomain,
  projectId: env.firebaseProjectId,
  storageBucket: env.firebaseStorageBucket,
  messagingSenderId: env.firebaseMessagingSenderId,
  appId: env.firebaseAppId,
}

const app = isFirebaseConfigured ? (getApps().length ? getApp() : initializeApp(firebaseConfig)) : null

export const firebaseApp = app
export const db = app ? getFirestore(app) : null
export const firebaseAuth = app ? getAuth(app) : null
export const storage = app ? getStorage(app) : null
export const functions = app ? getFunctions(app, env.functionsRegion) : null

if (!isFirebaseConfigured && env.isDevelopment) {
  console.warn(
    'Firebase is not configured. Add the VITE_FIREBASE_* variables to .env to enable backend features.',
  )
}

function require(value, name) {
  if (!value) {
    throw new Error(
      `Firebase is not configured. Add VITE_FIREBASE_API_KEY, VITE_FIREBASE_PROJECT_ID and VITE_FIREBASE_APP_ID to your environment (missing: ${name}).`,
    )
  }

  return value
}

export function requireDb() {
  return require(db, 'Firestore')
}

export function requireAuth() {
  return require(firebaseAuth, 'Auth')
}

export function requireStorage() {
  return require(storage, 'Storage')
}

export function requireFunctions() {
  return require(functions, 'Functions')
}
