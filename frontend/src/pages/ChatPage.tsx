/**
 * Chat Page — Full-screen agent chat interface.
 *
 * BUG FIX: Uses CompanyContext (adk_selected_company_id) as single source
 * of truth instead of a separate 'dante_active_company' localStorage key.
 * BUG FIX: Removed circular useEffect between URL params and local state.
 */

import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChatStream } from '../components/ChatStream';
import { useAuth } from '../context/AuthContext';
import { useCompany } from '../context/CompanyContext';
import { useVoice } from '../context/VoiceContext';
import { api } from '../lib/api';
import { MicIcon, MicOffIcon } from '../components/Icons';

interface Session {
  sessionId: string;
  appName: string;
  lastUpdateTime: number;
}

export default function ChatPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { selectedCompanyId, setSelectedCompanyId } = useCompany();

  // On mount: sync URL → CompanyContext (URL is the initial source of truth)
  const urlCompanyId = searchParams.get('company');
  useEffect(() => {
    if (urlCompanyId && urlCompanyId !== selectedCompanyId) {
      setSelectedCompanyId(urlCompanyId);
    } else if (!urlCompanyId && selectedCompanyId) {
      // If no URL param but context has a company, push it to the URL
      setSearchParams({ company: selectedCompanyId }, { replace: true });
    }
    // Only run on mount and when URL changes — NOT when selectedCompanyId changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlCompanyId]);

  // Derive companyId from CompanyContext as the single source of truth
  const companyId = selectedCompanyId || undefined;

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const { token } = useAuth();
  const [costs, setCosts] = useState<{ total_input_tokens: number, total_output_tokens: number, total_cost_usd: number } | null>(null);

  const { status, start, stop, transcript, volume } = useVoice();
  const isConnected = status !== 'idle';

  const loadSessions = async () => {
    if (!token) return;
    setLoadingSessions(true);
    try {
      const res = await api.getSessions(token, companyId);
      setSessions(res.sessions || []);
    } catch (e) {
      console.error('Failed to load sessions:', e);
    } finally {
      setLoadingSessions(false);
    }
  };

  const loadCosts = async () => {
    if (!token || !companyId) return;
    try {
      const res = await api.getCompanyCosts(token, companyId);
      setCosts(res);
    } catch (e) {
      console.error('Failed to load costs:', e);
    }
  };

  useEffect(() => {
    loadSessions();
    if (companyId) loadCosts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, companyId, sessionId]);

  const handleDeleteSession = async (e: React.MouseEvent, sid: string) => {
    e.stopPropagation();
    if (!token) return;
    try {
      await api.deleteSession(token, sid, companyId);
      if (sessionId === sid) {
        setSessionId(null);
      }
      loadSessions();
    } catch (err) {
      console.error('Failed to delete session', err);
    }
  };

  return (
    <div style={{ display: 'flex', height: '100%', gap: '0', padding: 0, background: 'radial-gradient(circle at top right, rgba(66, 133, 244, 0.05) 0%, transparent 40%), var(--color-bg-primary)' }}>
      {/* Sidebar - Masterclass Elite Glassmorphism */}
      <div className="chat-sidebar-elite dante-glass" style={{ borderRight: '1px solid rgba(255,255,255,0.05)' }}>
        <button
          className="btn btn-primary"
          onClick={() => setSessionId(null)}
          id="btn-new-chat"
          style={{ width: '100%', marginBottom: '24px', height: '48px', borderRadius: '14px', fontSize: '14px', fontWeight: 700, boxShadow: '0 8px 24px rgba(66, 133, 244, 0.2)' }}
        >
          + New Neural Link
        </button>
        <div style={{ overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <h3 style={{ fontSize: '10px', color: 'var(--color-accent-primary)', textTransform: 'uppercase', letterSpacing: '0.15em', fontWeight: 900, marginBottom: '16px', opacity: 0.8 }}>
            Synchronization Logs
          </h3>
          {loadingSessions ? (
            [1,2,3,4,5].map(i => (
              <div key={i} className="skeleton" style={{ height: '60px', borderRadius: '16px', marginBottom: '8px', background: 'rgba(255,255,255,0.03)' }} />
            ))
          ) : (
            <>
              {sessions.map(s => {
                const isActive = sessionId === s.sessionId;
                return (
                  <div 
                    key={s.sessionId}
                    onClick={() => setSessionId(s.sessionId)}
                    className={`session-item-elite ${isActive ? 'active' : ''}`}
                    id={`session-item-${s.sessionId}`}
                    style={{ padding: '16px', borderRadius: '16px' }}
                  >
                    <div style={{ flex: 1, overflow: 'hidden' }}>
                      <div style={{ fontSize: '13px', fontWeight: isActive ? 700 : 500, color: isActive ? '#fff' : 'rgba(255,255,255,0.6)' }}>
                        {new Date(s.lastUpdateTime * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                      </div>
                      <div style={{ fontSize: '10px', color: isActive ? 'var(--color-accent-primary)' : 'rgba(255,255,255,0.3)', marginTop: '2px', fontWeight: 700 }}>
                        {s.sessionId.slice(0, 12).toUpperCase()}
                      </div>
                    </div>
                    <button 
                      onClick={(e) => handleDeleteSession(e, s.sessionId)}
                      className="utility-btn-mini"
                      style={{ background: 'rgba(255,255,255,0.05)', color: 'rgba(255,255,255,0.4)' }}
                      id={`btn-delete-session-${s.sessionId}`}
                    >
                      ✕
                    </button>
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>

      {/* Main Chat Area */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
        <div style={{ 
          padding: '24px 40px', 
          display: 'flex', 
          justifyContent: 'space-between', 
          alignItems: 'center',
          background: 'rgba(10, 14, 26, 0.4)',
          backdropFilter: 'blur(10px)',
          borderBottom: '1px solid rgba(255,255,255,0.05)'
        }}>
          <div>
            <div style={{ fontSize: '10px', fontWeight: 900, color: 'var(--color-accent-primary)', textTransform: 'uppercase', letterSpacing: '0.15em', marginBottom: '4px' }}>Command Core</div>
            <h1 style={{ fontSize: '28px', fontWeight: 800, color: '#fff', letterSpacing: '-0.03em', margin: 0 }}>
              {companyId ? 'CEO Orchestrator' : 'Neural Interface'}
            </h1>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '24px' }}>
            {costs && (
              <div className="card glass-card-premium" style={{ 
                display: 'flex', 
                gap: '16px', 
                padding: '8px 20px', 
                borderRadius: '16px',
                alignItems: 'center',
                border: '1px solid rgba(16, 185, 129, 0.2)'
              }}>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '9px', fontWeight: 800, color: '#10b981', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Budget Utilization</div>
                  <div style={{ fontSize: '16px', fontWeight: 800, color: '#fff' }}>${costs.total_cost_usd.toFixed(4)}</div>
                </div>
                <div style={{ width: '1px', height: '24px', background: 'rgba(255,255,255,0.1)' }} />
                <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.5)', fontWeight: 700, lineHeight: 1.2 }}>
                  {((costs.total_input_tokens + costs.total_output_tokens) / 1000).toFixed(1)}k <br/> <span style={{fontSize: '9px'}}>TOKENS</span>
                </div>
              </div>
            )}

            <button
              className={`btn ${isConnected ? 'btn-danger' : 'btn-primary'}`}
              onClick={isConnected ? stop : () => token && start(token, [], companyId, sessionId || undefined)}
              id="btn-toggle-voice"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                padding: '0 24px',
                height: '48px',
                borderRadius: '14px',
                fontSize: '14px',
                fontWeight: 800,
                boxShadow: isConnected ? '0 8px 24px rgba(234, 67, 53, 0.3)' : '0 8px 24px rgba(66, 133, 244, 0.3)'
              }}
            >
              {isConnected ? <MicOffIcon size={20} /> : <MicIcon size={20} />}
              {isConnected ? 'DEACTIVATE JARVIS' : 'TALK TO JARVIS'}
            </button>
          </div>
        </div>
        <div className="page-content" style={{ flex: 1, overflow: 'hidden', padding: 0 }}>
          <ChatStream
            sessionId={sessionId || null}
            onSessionCreated={setSessionId}
            companyId={companyId || undefined}
          />
        </div>
      </div>
    </div>
  );
}
