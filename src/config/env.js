const viteEnv = import.meta.env ?? {}

export const env = {
  firebaseApiKey: viteEnv.VITE_FIREBASE_API_KEY ?? '',
  firebaseAuthDomain: viteEnv.VITE_FIREBASE_AUTH_DOMAIN ?? '',
  firebaseProjectId: viteEnv.VITE_FIREBASE_PROJECT_ID ?? '',
  firebaseStorageBucket: viteEnv.VITE_FIREBASE_STORAGE_BUCKET ?? '',
  firebaseMessagingSenderId: viteEnv.VITE_FIREBASE_MESSAGING_SENDER_ID ?? '',
  firebaseAppId: viteEnv.VITE_FIREBASE_APP_ID ?? '',
  functionsRegion: viteEnv.VITE_FIREBASE_FUNCTIONS_REGION ?? 'us-central1',
  appUrl: viteEnv.VITE_APP_URL ?? (typeof window !== 'undefined' ? window.location.origin : ''),
  isDevelopment: viteEnv.DEV === true,
}

export const isFirebaseConfigured = Boolean(
  env.firebaseApiKey && env.firebaseProjectId && env.firebaseAppId,
)
