/**
 * Main App — Root layout with routing and auth gate.
 * Issue #76: vite:preloadError handled globally.
 */
import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Outlet } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CompanyProvider } from './context/CompanyContext';
import { VoiceProvider, useVoice } from './context/VoiceContext';
import { NotificationProvider } from './context/NotificationContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Sidebar } from './components/Sidebar';
import { VoiceOverlay } from './components/VoiceOverlay';
import './index.css';

// Lazy-loaded pages
const Dashboard = lazy(() => import('./pages/Dashboard'));
const ChatPage = lazy(() => import('./pages/ChatPage'));
const CompaniesPage = lazy(() => import('./pages/CompaniesPage'));
const AgentStudioPage = lazy(() => import('./pages/AgentStudioPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));

// Handle vite:preloadError. Issue #76.
window.addEventListener('vite:preloadError', () => {
  window.location.reload();
});

function LoadingFallback() {
  return (
    <div className="system-loading dante-glass" style={{
      height: '100vh',
      width: '100vw',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'radial-gradient(circle at center, #1a2035 0%, #0a0e1a 100%)',
      gap: '32px'
    }}>
      <div className="pulse-dante" style={{
        width: '80px',
        height: '80px',
        background: 'linear-gradient(135deg, #4285f4 0%, #1a73e8 100%)',
        borderRadius: '24px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: '0 0 50px rgba(66, 133, 244, 0.3)',
        position: 'relative'
      }}>
        <Icons.Dante size={40} color="#fff" />
        <div className="pulse-dante" style={{ 
          position: 'absolute', 
          top: '-10px', left: '-10px', right: '-10px', bottom: '-10px', 
          border: '2px solid rgba(66, 133, 244, 0.2)', 
          borderRadius: '30px' 
        }} />
      </div>
      <div style={{ textAlign: 'center' }}>
        <h2 style={{ fontSize: '12px', fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.3em', color: '#fff', marginBottom: '8px', opacity: 0.8 }}>System Initialization</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', justifyContent: 'center' }}>
          <div className="status-dot active" style={{ width: '6px', height: '6px' }}></div>
          <p style={{ fontSize: '13px', fontWeight: 600, color: 'rgba(255,255,255,0.4)', margin: 0 }}>Syncing Swarm Consciousness...</p>
        </div>
      </div>
    </div>
  );
}

function LoginScreen() {
  const { signInWithGoogle } = useAuth();
  return (
    <div className="loading-screen" style={{ 
      background: 'radial-gradient(circle at center, #1a1f2e 0%, #0a0e1a 100%)',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      height: '100vh',
      padding: '24px'
    }}>
      <div className="card glass-card-premium" style={{ 
        maxWidth: '480px', 
        width: '100%', 
        padding: '48px', 
        borderRadius: '32px', 
        textAlign: 'center',
        border: '1px solid rgba(168, 199, 250, 0.1)',
        boxShadow: '0 24px 48px rgba(0,0,0,0.4)'
      }}>
        <div className="logo-icon" style={{ 
          width: 80, 
          height: 80, 
          fontSize: '2rem', 
          borderRadius: '20px', 
          margin: '0 auto 32px',
          background: 'linear-gradient(135deg, #4285f4 0%, #1a73e8 100%)',
          boxShadow: '0 8px 16px rgba(26, 115, 232, 0.3)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#fff',
          fontWeight: 900
        }}>
           D
        </div>
        <h1 style={{ fontSize: '32px', fontWeight: 800, letterSpacing: '-0.04em', marginBottom: '16px', color: '#fff' }}>Dante Swarm</h1>
        <p style={{ color: 'var(--color-text-tertiary)', fontSize: '15px', lineHeight: 1.6, marginBottom: '40px', fontWeight: 500 }}>
          The enterprise-grade autonomous company manager powered by the Google Agent Development Kit 2.0.
        </p>
        <button 
          className="btn btn-primary" 
          onClick={signInWithGoogle} 
          id="btn-google-login" 
          style={{ 
            width: '100%', 
            height: '56px', 
            borderRadius: '16px', 
            fontSize: '15px', 
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '12px',
            boxShadow: '0 12px 24px rgba(26, 115, 232, 0.25)'
          }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
            <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
            <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
            <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05"/>
            <path d="M12 5.38c1.62 0 3.06.56 4.21 1.66l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 12-4.53z" fill="#EA4335"/>
          </svg>
          Initialize Dante Session
        </button>
        <div style={{ marginTop: '32px', fontSize: '11px', color: 'var(--color-text-tertiary)', fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', opacity: 0.5 }}>
          Authorized Personnel Only
        </div>
      </div>
    </div>
  );
}

function ProtectedLayout() {
  const { user, loading } = useAuth();
  const danteLive = useVoice();
  
  if (loading) return <LoadingFallback />;
  if (!user) return <LoginScreen />;
  
  return (
    <div className="app-layout">
      <Sidebar />
      <main className="main-content">
        <ErrorBoundary>
          <Suspense fallback={<LoadingFallback />}>
            <Outlet />
          </Suspense>
        </ErrorBoundary>
      </main>
      {danteLive.status !== 'idle' && (
        <VoiceOverlay 
          danteLive={danteLive} 
          onClose={() => danteLive.stop()} 
        />
      )}
    </div>
  );
}


export default function App() {
  return (
    <AuthProvider>
      <CompanyProvider>
        <VoiceProvider>
          <NotificationProvider>
            <BrowserRouter>
              <Routes>
                <Route element={<ProtectedLayout />}>
                  <Route index element={<Dashboard />} />
                  <Route path="chat" element={<ChatPage />} />
                  <Route path="companies" element={<CompaniesPage />} />
                  <Route path="agents" element={<AgentStudioPage />} />
                  <Route path="settings" element={<SettingsPage />} />
                </Route>
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </BrowserRouter>
          </NotificationProvider>
        </VoiceProvider>
      </CompanyProvider>
    </AuthProvider>
  );
}
