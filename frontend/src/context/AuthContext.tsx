/**
 * Firebase Auth Context Provider
 *
 * Issue #35: Uses onIdTokenChanged (not onAuthStateChanged) to detect
 *            token refreshes. Firebase tokens expire after 1 hour.
 * Issue #76: React 19 StrictMode double-mounting handled.
 */

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  signInWithPopup,
  signOut,
  onIdTokenChanged,
  GoogleAuthProvider,
  type User,
} from 'firebase/auth';
import { firebaseAuth, googleProvider } from '../lib/firebase';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  token: string | null;
  workspaceToken: string | null;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  isDemoMode: boolean;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [workspaceToken, setWorkspaceToken] = useState<string | null>(() => localStorage.getItem('workspace_token'));
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Use onIdTokenChanged, NOT onAuthStateChanged. Issue #35.
    const unsubscribe = onIdTokenChanged(firebaseAuth, async (user) => {
      if (user) {
        const idToken = await user.getIdToken();
        setUser(user);
        setToken(idToken);
      } else {
        setUser(null);
        setToken(null);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const signInWithGoogle = async () => {
    try {
      const result = await signInWithPopup(firebaseAuth, googleProvider);
      
      // Item 4 Fix: Store workspace token as JSON blob so the backend can
      // detect whether it has enough info to attempt an OAuth refresh.
      // Note: Firebase's implicit flow does NOT provide a refresh_token.
      // The backend uses GOOGLE_OAUTH_CLIENT_ID + GOOGLE_OAUTH_CLIENT_SECRET
      // env vars to attempt refresh; they must be set in Cloud Run secrets.
      // Without a refresh_token, tools still work for ~1 hour per session.
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential && credential.accessToken) {
        const tokenBlob = JSON.stringify({
          access_token: credential.accessToken,
          // idToken is NOT the access_token — it's the Firebase ID token.
          // We include client_id so the backend knows which GCP project issued it.
          client_id: import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_ID || '',
          // refresh_token is unavailable in Firebase popup flow (implicit grant).
          // To enable full refresh: use server-side Authorization Code flow
          // with offline access and store refresh_token in a backend secret.
          refresh_token: null,
        });
        setWorkspaceToken(tokenBlob);
        localStorage.setItem('workspace_token', tokenBlob);
      }
    } catch (error) {
      console.error('Sign-in failed:', error);
      throw error;
    }
  };

  const logout = async () => {
    localStorage.removeItem('workspace_token');
    setWorkspaceToken(null);
    await signOut(firebaseAuth);
  };

  return (
    <AuthContext.Provider
      value={{ user, loading, token, workspaceToken, signInWithGoogle, logout, isDemoMode: false }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
