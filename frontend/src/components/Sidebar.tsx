/**
 * Sidebar Navigation Component
 */

import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useCompany } from '../context/CompanyContext';
import { useVoice } from '../context/VoiceContext';
import { Icons } from './Icons';

const navItems = [
  { path: '/', icon: Icons.Dashboard, label: 'Dashboard' },
  { path: '/companies', icon: Icons.Companies, label: 'Companies' },
  { path: '/chat', icon: Icons.Chat, label: 'Agent Chat' },
  { path: '/agents', icon: Icons.Studio, label: 'Agent Studio' },
  { path: '/settings', icon: Icons.Settings, label: 'Settings' },
];

export function Sidebar() {
  const { user, token, logout } = useAuth();
  const { selectedCompanyId } = useCompany();
  const { status, start, stop } = useVoice();
  const location = useLocation();

  return (
    <aside className="sidebar dante-glass" id="sidebar-nav" style={{ borderRight: '1px solid rgba(255,255,255,0.05)', boxShadow: '10px 0 30px rgba(0,0,0,0.2)' }}>
      {/* Logo */}
      <div className="logo" style={{ padding: '32px 24px' }}>
        <div className="logo-icon" style={{ 
          width: '42px', 
          height: '42px', 
          background: 'linear-gradient(135deg, #4285f4 0%, #1a73e8 100%)', 
          borderRadius: '12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: '0 8px 16px rgba(26, 115, 232, 0.2)'
        }}>
           <Icons.Dante size={24} style={{ color: '#fff' }} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <span className="logo-text" style={{ fontSize: '18px', letterSpacing: '-0.04em', fontWeight: 800 }}>Dante Swarm</span>
          <span style={{ fontSize: '9px', color: 'var(--color-accent-primary)', letterSpacing: '0.15em', fontWeight: 900, opacity: 0.8 }}>SYSTEM OS 2.1</span>
        </div>
      </div>

      {/* Navigation */}
      <nav style={{ flex: 1, padding: '0 16px' }}>
        {/* Active Company Badge */}
        <NavLink 
          to="/companies" 
          style={{ textDecoration: 'none', display: 'block', marginBottom: '24px' }}
        >
          <div className="card glass-card-premium" style={{ 
            padding: '16px', 
            borderRadius: '20px',
            background: 'rgba(168, 199, 250, 0.04)',
            border: '1px solid rgba(168, 199, 250, 0.08)',
            cursor: 'pointer',
            transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)'
          }}>
            <div style={{ color: 'var(--color-text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: '6px', fontWeight: 800, fontSize: '9px', opacity: 0.5 }}>
              Operations Context
            </div>
            <div style={{ color: selectedCompanyId ? '#fff' : 'var(--color-accent-warning)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '10px', fontSize: '12px' }}>
              <div style={{ position: 'relative', width: 8, height: 8 }}>
                <div className={`status-dot ${selectedCompanyId ? 'active' : 'error'}`} style={{ width: 8, height: 8, margin: 0 }} />
                {selectedCompanyId && <div className="pulse-dante" style={{ position: 'absolute', top: 0, left: 0, width: 8, height: 8, background: 'var(--color-accent-primary)', borderRadius: '50%', opacity: 0.5 }}></div>}
              </div>
              {selectedCompanyId ? 'Environment Synced' : 'Context Required'}
            </div>
          </div>
        </NavLink>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          {navItems.map((item) => {
            const to = (item.path !== '/' && item.path !== '/companies' && item.path !== '/settings' && selectedCompanyId) 
              ? `${item.path}?company=${selectedCompanyId}` 
              : item.path;

            const isItemActive = item.path === '/'
              ? location.pathname === '/'
              : location.pathname.startsWith(item.path);
              
            return (
              <NavLink
                key={item.path}
                to={to}
                end={item.path === '/'}
                className={({ isActive }) => `session-item-elite ${isActive ? 'active' : ''}`}
                id={`nav-${item.label.toLowerCase().replace(' ', '-')}`}
                style={{ padding: '12px 16px', borderRadius: '14px' }}
              >
                <div style={{ 
                  width: '32px', 
                  height: '32px', 
                  display: 'flex', 
                  alignItems: 'center', 
                  justifyContent: 'center',
                  background: isItemActive ? 'rgba(26, 115, 232, 0.1)' : 'transparent',
                  borderRadius: '10px',
                  color: isItemActive ? 'var(--color-accent-primary)' : 'inherit',
                  transition: 'all 0.2s'
                }}>
                  <item.icon size={20} filled={isItemActive} />
                </div>
                <span style={{ fontWeight: isItemActive ? 700 : 600, fontSize: '14px', letterSpacing: '-0.01em' }}>{item.label}</span>
                {isItemActive && <div style={{ width: '4px', height: '4px', background: 'var(--color-accent-primary)', borderRadius: '50%', marginLeft: 'auto' }}></div>}
              </NavLink>
            );
          })}
        </div>
      </nav>

      {/* Jarvis Voice Mode Trigger (Global) */}
      <div style={{ padding: '16px 16px 24px' }}>
        <button
          className={`btn ${status !== 'idle' ? 'btn-danger' : 'btn-primary'}`}
          onClick={status !== 'idle' ? stop : () => user && start(token!)}
          style={{
            width: '100%',
            height: '52px',
            padding: '0 16px',
            borderRadius: '16px',
            fontSize: '13px',
            fontWeight: 700,
            gap: '12px',
            boxShadow: status !== 'idle' ? '0 8px 24px rgba(234, 67, 53, 0.25)' : '0 8px 24px rgba(26, 115, 232, 0.25)',
            border: 'none',
            background: status !== 'idle' ? 'linear-gradient(135deg, #ea4335 0%, #c5221f 100%)' : 'linear-gradient(135deg, #4285f4 0%, #1a73e8 100%)'
          }}
        >
          <div style={{ 
            width: 32, 
            height: 32, 
            background: 'rgba(255,255,255,0.15)',
            borderRadius: '10px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}>
            <Icons.Voice size={18} />
          </div>
          <span style={{ flex: 1, textAlign: 'left', letterSpacing: '-0.01em' }}>
            {status !== 'idle' ? 'Stop Jarvis' : 'Talk to Jarvis'}
          </span>
          {status !== 'idle' && (
            <div className="pulse-dante" style={{ width: 8, height: 8, background: '#fff', borderRadius: '50%' }} />
          )}
        </button>
      </div>

      {/* User Profile */}
      {user && (
        <div
          style={{
            margin: '0 16px 16px',
            padding: '16px',
            background: 'rgba(255,255,255,0.03)',
            borderRadius: '20px',
            border: '1px solid rgba(255,255,255,0.05)',
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <div style={{ position: 'relative' }}>
            <img
              src={user.photoURL || ''}
              alt={user.displayName || 'User'}
              style={{
                width: 36,
                height: 36,
                borderRadius: '12px',
                border: '1px solid rgba(255,255,255,0.1)',
                objectFit: 'cover'
              }}
            />
            <div style={{ position: 'absolute', bottom: -2, right: -2, width: 10, height: 10, background: '#34a853', borderRadius: '50%', border: '2px solid var(--color-bg-primary)' }}></div>
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              style={{
                fontSize: '13px',
                fontWeight: 700,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                color: '#fff'
              }}
            >
              {user.displayName}
            </div>
            <div
              style={{
                fontSize: '10px',
                color: 'var(--color-text-tertiary)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                fontWeight: 600,
                opacity: 0.6
              }}
            >
              Master Account
            </div>
          </div>
          <button
            className="utility-btn-mini"
            onClick={logout}
            title="Sign Out"
            style={{ width: '32px', height: '32px', borderRadius: '10px' }}
          >
            <Icons.Logout size={16} />
          </button>
        </div>
      )}
    </aside>
    </aside>
  );
}
