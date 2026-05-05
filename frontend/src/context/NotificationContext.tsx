import { useState, useEffect, createContext, useContext } from 'react';

interface NotificationContextType {
  showNotification: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const NotificationContext = createContext<NotificationContextType | null>(null);

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<{ message: string; type: string } | null>(null);

  const showNotification = (message: string, type: 'success' | 'error' | 'info' = 'info') => {
    setToast({ message, type });
  };

  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  return (
    <NotificationContext.Provider value={{ showNotification }}>
      {children}
      {toast && (
        <div className={`toast dante-glass`} style={{
          position: 'fixed',
          bottom: '2.5rem',
          right: '2.5rem',
          background: 'rgba(10, 14, 26, 0.8)',
          backdropFilter: 'blur(20px)',
          WebkitBackdropFilter: 'blur(20px)',
          color: 'white',
          padding: '16px 24px',
          borderRadius: '20px',
          boxShadow: '0 20px 40px rgba(0,0,0,0.4)',
          zIndex: 1000,
          animation: 'toastSlideIn 0.5s cubic-bezier(0.16, 1, 0.3, 1)',
          border: '1px solid rgba(255,255,255,0.1)',
          borderLeft: `4px solid ${
            toast.type === 'error' ? '#ea4335' : 
            toast.type === 'success' ? '#34a853' : 
            '#4285f4'
          }`,
          maxWidth: '380px',
          display: 'flex',
          alignItems: 'center',
          gap: '16px'
        }}>
          <div style={{
            width: '32px',
            height: '32px',
            borderRadius: '10px',
            background: toast.type === 'error' ? 'rgba(234, 67, 53, 0.1)' : toast.type === 'success' ? 'rgba(52, 168, 83, 0.1)' : 'rgba(66, 133, 244, 0.1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0
          }}>
            <div style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              background: toast.type === 'error' ? '#ea4335' : toast.type === 'success' ? '#34a853' : '#4285f4',
              boxShadow: `0 0 10px ${toast.type === 'error' ? '#ea4335' : toast.type === 'success' ? '#34a853' : '#4285f4'}`
            }} />
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: '10px', fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.1em', opacity: 0.5, marginBottom: '2px' }}>
              {toast.type === 'error' ? 'Critical Alert' : toast.type === 'success' ? 'Task Synchronized' : 'System Information'}
            </div>
            <div style={{ fontSize: '14px', fontWeight: 600, color: 'rgba(255,255,255,0.9)' }}>{toast.message}</div>
          </div>
        </div>
      )}
      <style>{`
        @keyframes toastSlideIn {
          from { transform: translateX(100px) translateY(20px); opacity: 0; filter: blur(10px); }
          to { transform: translateX(0) translateY(0); opacity: 1; filter: blur(0); }
        }
      `}</style>
    </NotificationContext.Provider>
  );
}

export const useNotification = () => {
  const context = useContext(NotificationContext);
  if (!context) throw new Error('useNotification must be used within NotificationProvider');
  return context;
};
