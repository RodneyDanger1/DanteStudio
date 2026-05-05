/**
 * Firebase Client Configuration — personal-agency-official
 *
 * Issue #124: All env vars prefixed with VITE_
 * Issue #19: API keys are safe to expose (scoped via Firebase Security Rules)
 *
 * Auth demo mode: When no VITE_FIREBASE_API_KEY is set, auth is bypassed
 * for development speed (Q31). Firestore ALWAYS connects to the real project.
 */

import { initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

const apiKey = import.meta.env.VITE_FIREBASE_API_KEY;
const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID || 'personal-agency-official';

// Auth demo mode: only enabled if no Firebase API key is configured
const isAuthDemoMode = !apiKey;

const firebaseConfig = {
  apiKey: apiKey || 'demo-key-auth-bypass-only',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`,
  projectId,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
};

export const firebaseApp: FirebaseApp = initializeApp(firebaseConfig);
export const firebaseAuth = getAuth(firebaseApp);
export const firebaseDb = getFirestore(firebaseApp);
export const googleProvider = new GoogleAuthProvider();
// Issue #164: Request Workspace scopes for agent tool access
googleProvider.addScope('https://www.googleapis.com/auth/gmail.readonly');
googleProvider.addScope('https://www.googleapis.com/auth/drive.readonly');

// Export only auth demo mode — Firestore is always real
export const isDemoMode = isAuthDemoMode;
