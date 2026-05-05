/**
 * SwarmLogOverlay — Real-time observability dashboard for agent activity.
 * 
 * Watches the company-level 'swarm_logs' collection.
 */

import { useState, useRef, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { useFirestoreStream } from '../hooks/useFirestoreStream';
import { Icons } from './Icons';

interface LogEntry {
  id: string;
  author: string;
  type: string;
  message: string;
  timestamp: any;
  session_id?: string;
}

interface SwarmLogOverlayProps {
  companyId: string;
  onClose: () => void;
}

export function SwarmLogOverlay({ companyId, onClose }: SwarmLogOverlayProps) {
  const { user } = useAuth();
  const [filter, setFilter] = useState<string>('all');
  
  const path = user ? `users/${user.uid}/companies/${companyId}/swarm_logs` : '';
  const { data: logs, loading } = useFirestoreStream<LogEntry>({
    path,
    orderByField: 'timestamp',
    limitCount: 100
  });

  const scrollRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom on new logs
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs]);

  const filteredLogs = logs.filter(log => {
    if (filter === 'all') return true;
    if (filter === 'tools') return log.type === 'tool_call' || log.type === 'tool_response';
    if (filter === 'agents') return log.type === 'model_response';
    return true;
  });

  return (
    <div className="swarm-log-overlay dante-glass" style={{
      position: 'fixed',
      bottom: '32px',
      right: '32px',
      width: '480px',
      height: '640px',
      background: 'rgba(10, 14, 26, 0.85)',
      backdropFilter: 'blur(30px)',
      border: '1px solid rgba(255, 255, 255, 0.1)',
      borderRadius: '28px',
      boxShadow: '0 32px 64px rgba(0,0,0,0.6)',
      display: 'flex',
      flexDirection: 'column',
      zIndex: 1500,
      overflow: 'hidden',
      animation: 'slideUp 0.4s cubic-bezier(0.16, 1, 0.3, 1)'
    }}>
      <div className="swarm-log-header" style={{
        padding: '24px',
        background: 'rgba(255, 255, 255, 0.03)',
        borderBottom: '1px solid rgba(255, 255, 255, 0.05)',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <div className="log-pulse" style={{ 
            width: '10px', height: '10px', background: 'var(--color-accent-success)', 
            borderRadius: '50%', boxShadow: '0 0 15px var(--color-accent-success)' 
          }} />
          <div>
            <h3 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: '#fff', letterSpacing: '-0.01em' }}>Swarm Telemetry</h3>
            <div style={{ fontSize: '10px', fontWeight: 700, color: 'rgba(255,255,255,0.4)', textTransform: 'uppercase', letterSpacing: '0.1em', marginTop: '2px' }}>
              Real-time Consciousness Stream
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <select 
            value={filter} 
            onChange={(e) => setFilter(e.target.value)}
            style={{
              background: 'rgba(255,255,255,0.05)',
              border: '1px solid rgba(255,255,255,0.1)',
              borderRadius: '10px',
              fontSize: '11px',
              fontWeight: 700,
              padding: '6px 12px',
              color: '#fff',
              outline: 'none'
            }}
          >
            <option value="all">ALL SIGNALS</option>
            <option value="agents">AGENT COGNITION</option>
            <option value="tools">TOOL EXECUTION</option>
          </select>
          <button className="utility-btn-mini" onClick={onClose} style={{ width: '32px', height: '32px', borderRadius: '8px' }}>
            &times;
          </button>
        </div>
      </div>

      <div className="swarm-log-content" ref={scrollRef} style={{
        flex: 1,
        overflowY: 'auto',
        padding: '20px',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        background: 'rgba(0, 0, 0, 0.2)'
      }}>
        {loading && logs.length === 0 ? (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '20px', opacity: 0.5 }}>
            <div className="pulse-dante" style={{ width: '40px', height: '40px', background: 'var(--color-accent-primary)', borderRadius: '12px' }} />
            <p style={{ fontSize: '11px', fontWeight: 800, letterSpacing: '0.1em', color: '#fff' }}>INITIALIZING MONITOR...</p>
          </div>
        ) : filteredLogs.length === 0 ? (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '16px', opacity: 0.3 }}>
            <Icons.Studio size={48} />
            <p style={{ fontSize: '13px', fontWeight: 600 }}>No active swarm signals.</p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {filteredLogs.map((log) => (
              <div key={log.id} className="log-item glass-card-premium" style={{ 
                padding: '16px', 
                borderRadius: '16px',
                background: 'rgba(255,255,255,0.02)',
                borderLeft: `3px solid ${
                  log.type === 'model_response' ? 'var(--color-accent-primary)' : 
                  log.type === 'tool_call' ? 'var(--color-accent-warning)' : 
                  'var(--color-accent-success)'
                }`,
                fontFamily: '"JetBrains Mono", monospace'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', alignItems: 'center' }}>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <span style={{ fontSize: '10px', fontWeight: 900, color: '#fff', textTransform: 'uppercase' }}>{log.author}</span>
                    <span style={{ 
                      fontSize: '9px', 
                      fontWeight: 800, 
                      padding: '2px 6px', 
                      borderRadius: '4px',
                      background: 'rgba(255,255,255,0.05)',
                      color: 'rgba(255,255,255,0.5)',
                      textTransform: 'uppercase'
                    }}>{log.type.replace('_', ' ')}</span>
                  </div>
                  <span style={{ fontSize: '9px', color: 'rgba(255,255,255,0.3)', fontWeight: 700 }}>
                    {log.timestamp?.seconds 
                      ? new Date(log.timestamp.seconds * 1000).toLocaleTimeString() 
                      : 'SYNCING...'}
                  </span>
                </div>
                <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.8)', lineHeight: 1.5, wordBreak: 'break-word' }}>
                  {log.message}
                </div>
                {log.session_id && (
                  <div style={{ marginTop: '8px', fontSize: '9px', color: 'var(--color-accent-primary)', fontWeight: 700, opacity: 0.6 }}>
                    LINKED_SESSION: {log.session_id.slice(0, 12).toUpperCase()}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={{ padding: '12px 24px', background: 'rgba(255,255,255,0.02)', borderTop: '1px solid rgba(255,255,255,0.05)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ fontSize: '10px', fontWeight: 800, color: 'rgba(255,255,255,0.3)' }}>
          UPTIME: {Math.floor(performance.now() / 1000)}s
        </div>
        <div style={{ fontSize: '10px', fontWeight: 800, color: 'var(--color-accent-success)' }}>
          {filteredLogs.length} SIGNALS CAPTURED
        </div>
      </div>

      <style>{`
        @keyframes slideUp {
          from { transform: translateY(40px) scale(0.95); opacity: 0; }
          to { transform: translateY(0) scale(1); opacity: 1; }
        }
        .swarm-log-content::-webkit-scrollbar { width: 4px; }
        .swarm-log-content::-webkit-scrollbar-track { background: transparent; }
        .swarm-log-content::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.1); borderRadius: 2px; }
      `}</style>
    </div>
      `}</style>
    </div>
  );
}
