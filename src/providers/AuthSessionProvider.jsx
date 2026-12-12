import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import {
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  signOutUser,
  signUpWithEmail,
  updatePassword,
} from '../api/authApi.js'
import { onAuthStateChanged } from 'firebase/auth'
import { isFirebaseConfigured } from '../config/env.js'
import { firebaseAuth } from '../lib/firebaseClient.js'

const AuthSessionContext = createContext(null)

export function AuthSessionProvider({ children }) {
  const [session, setSession] = useState(null)
  const [user, setUser] = useState(null)
  const [isLoading, setIsLoading] = useState(isFirebaseConfigured)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!firebaseAuth) {
      setIsLoading(false)
      return undefined
    }

    // Firebase keeps the session itself; onAuthStateChanged fires once with the
    // restored user (or null) and again on every sign-in or sign-out.
    const unsubscribe = onAuthStateChanged(
      firebaseAuth,
      (nextUser) => {
        setUser(nextUser)
        setSession(nextUser ? { user: nextUser } : null)
        setIsLoading(false)
        setError(null)
      },
      (authError) => {
        setError(authError)
        setIsLoading(false)
      },
    )

    return () => {
      unsubscribe()
    }
  }, [])

  const runAuthAction = useCallback(async (action) => {
    setError(null)

    try {
      return await action()
    } catch (authError) {
      setError(authError)
      throw authError
    }
  }, [])

  const value = useMemo(() => ({
    session,
    user,
    isAuthenticated: Boolean(user),
    isLoading,
    error,
    isFirebaseConfigured,
    signUp: (payload) => runAuthAction(() => signUpWithEmail(payload)),
    signIn: (payload) => runAuthAction(() => signInWithEmail(payload)),
    signInWithGoogle: () => runAuthAction(signInWithGoogle),
    resetPassword: (email) => runAuthAction(() => sendPasswordReset(email)),
    updatePassword: (password) => runAuthAction(() => updatePassword(password)),
    signOut: () => runAuthAction(signOutUser),
  }), [error, isLoading, runAuthAction, session, user])

  return (
    <AuthSessionContext.Provider value={value}>
      {children}
    </AuthSessionContext.Provider>
  )
}

export function useAuthSession() {
  const context = useContext(AuthSessionContext)

  if (!context) {
    throw new Error('useAuthSession must be used inside AuthSessionProvider.')
  }

  return context
}
