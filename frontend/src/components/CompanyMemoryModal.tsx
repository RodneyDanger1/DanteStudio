import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface MemoryData {
  summary: string;
  facts: Array<{ text: string; category: string; sourceDate: string; createdAt: string }>;
}

export default function CompanyMemoryModal({ 
  companyId, 
  companyName, 
  onClose 
}: { 
  companyId: string; 
  companyName: string;
  onClose: () => void 
}) {
  const { token } = useAuth();
  const [data, setData] = useState<MemoryData | null>(null);
  const [loading, setLoading] = useState(true);

  // Bug Fix: `load` was a plain arrow function defined each render, capturing
  // token + companyId in its closure. The Refetch button always called the
  // version from the first render (stale closure). useCallback ensures both the
  // useEffect and the Refetch button always call the latest version.
  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await api.getCompanyMemory(token, companyId);
      setData(res);
    } catch (err) {
      console.error('Failed to load memory:', err);
    } finally {
      setLoading(false);
    }
  }, [token, companyId]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="modal-overlay dante-glass" onClick={onClose} style={{ backdropFilter: 'blur(10px)', zIndex: 2000 }}>
      <div 
        className="modal-content glass-card-premium dante-glass" 
        onClick={(e) => e.stopPropagation()} 
        style={{ 
          maxWidth: '850px', 
          width: '95%', 
          borderRadius: '32px', 
          padding: '40px',
          border: '1px solid rgba(255,255,255,0.1)',
          background: 'rgba(10, 14, 26, 0.9)',
          boxShadow: '0 32px 64px rgba(0,0,0,0.6)'
        }}
      >
        {/* Header */}
        <div className="modal-header" style={{ marginBottom: '32px', border: 'none', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: '10px', fontWeight: 900, color: 'var(--color-accent-primary)', textTransform: 'uppercase', letterSpacing: '0.2em', marginBottom: '4px' }}>Cognitive Repository</div>
            <h2 style={{ fontSize: '28px', fontWeight: 800, color: '#fff', letterSpacing: '-0.03em', margin: 0 }}>Company Brain: {companyName}</h2>
          </div>
          <button 
            className="utility-btn" 
            onClick={onClose}
            style={{ width: '44px', height: '44px', borderRadius: '14px' }}
          >
            &times;
          </button>
        </div>

        <div className="modal-body" style={{ maxHeight: '70vh', overflowY: 'auto', paddingRight: '12px' }}>
          {loading ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '80px 0', gap: '24px' }}>
              <div className="pulse-dante" style={{ width: '64px', height: '64px', background: 'var(--color-accent-primary)', borderRadius: '20px' }} />
              <p style={{ fontSize: '14px', fontWeight: 700, color: 'rgba(255,255,255,0.4)', letterSpacing: '0.05em' }}>SYNCHRONIZING NEURAL ASSETS...</p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '40px' }}>
              {/* Rolling Summary Section */}
              <section>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
                  <div style={{ width: '4px', height: '16px', background: 'var(--color-accent-primary)', borderRadius: '2px' }} />
                  <h3 style={{ fontSize: '14px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#fff', margin: 0 }}>Operational Strategy Summary</h3>
                </div>
                <div className="card glass-card-premium" style={{ 
                  padding: '24px', 
                  borderRadius: '20px', 
                  background: 'rgba(255,255,255,0.03)', 
                  border: '1px solid rgba(255,255,255,0.05)',
                  fontSize: '15px',
                  lineHeight: 1.6,
                  color: 'rgba(255,255,255,0.8)',
                  whiteSpace: 'pre-wrap'
                }}>
                  {data?.summary || 'No operational summary generated yet. Engage with Dante to build strategic memory.'}
                </div>
              </section>

              {/* Distilled Facts Section */}
              <section>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
                  <div style={{ width: '4px', height: '16px', background: 'var(--color-accent-success)', borderRadius: '2px' }} />
                  <h3 style={{ fontSize: '14px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#fff', margin: 0 }}>Extracted Neural Facts</h3>
                </div>
                
                {data?.facts && data.facts.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {data.facts.map((fact, i) => (
                      <div key={i} className="fact-item dante-glass" style={{ 
                        background: 'rgba(255,255,255,0.02)', 
                        border: '1px solid rgba(255,255,255,0.05)',
                        borderLeft: '4px solid var(--color-accent-primary)',
                        padding: '16px 20px',
                        borderRadius: '16px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px'
                      }}>
                        <div className="fact-text" style={{ fontSize: '14px', fontWeight: 500, color: '#fff', lineHeight: 1.4 }}>{fact.text}</div>
                        <div className="fact-meta" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ 
                            fontSize: '10px', 
                            fontWeight: 800, 
                            textTransform: 'uppercase', 
                            background: 'rgba(66, 133, 244, 0.1)', 
                            color: 'var(--color-accent-primary)',
                            padding: '4px 10px',
                            borderRadius: '6px'
                          }}>
                            {fact.category}
                          </span>
                          <span style={{ fontSize: '11px', color: 'rgba(255,255,255,0.3)', fontWeight: 600 }}>SYNCHRONIZED: {fact.sourceDate}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div style={{ 
                    padding: '40px', 
                    borderRadius: '20px', 
                    border: '1px dashed rgba(255,255,255,0.1)', 
                    textAlign: 'center',
                    color: 'rgba(255,255,255,0.3)',
                    fontSize: '14px',
                    fontWeight: 600
                  }}>
                    Intelligence synthesis in progress. Facts are automatically distilled during active sessions.
                  </div>
                )}
              </section>
            </div>
          )}
        </div>

        <div className="modal-footer" style={{ marginTop: '40px', paddingTop: '32px', borderTop: '1px solid rgba(255,255,255,0.05)', display: 'flex', justifyContent: 'flex-end', gap: '16px' }}>
          <button className="btn btn-secondary" onClick={onClose} style={{ borderRadius: '12px', padding: '12px 24px' }}>Close Brain</button>
          <button className="btn btn-primary" onClick={load} disabled={loading} style={{ borderRadius: '12px', padding: '12px 24px' }}>
            {loading ? 'Re-Syncing...' : 'Force Re-Sync'}
          </button>
        </div>
      </div>
    </div>

      <style>{`
        .modal-overlay {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background: rgba(0, 0, 0, 0.7);
          backdrop-filter: blur(4px);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 1000;
          animation: fadeIn 0.2s ease-out;
        }
        .modal-content.glass {
          background: rgba(30, 30, 40, 0.85);
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: var(--radius-xl);
          padding: var(--space-6);
          box-shadow: 0 20px 50px rgba(0,0,0,0.5);
        }
        .fact-item {
          background: rgba(255, 255, 255, 0.03);
          border-left: 3px solid var(--color-primary);
          padding: var(--space-3);
          border-radius: var(--radius-md);
        }
        .fact-text {
          font-size: var(--font-size-sm);
          color: var(--color-text-primary);
          margin-bottom: var(--space-1);
        }
        .fact-meta {
          display: flex;
          justify-content: space-between;
          align-items: center;
        }
        .card-subtle {
          background: rgba(255, 255, 255, 0.02);
          border: 1px solid rgba(255, 255, 255, 0.05);
          padding: var(--space-4);
          border-radius: var(--radius-lg);
          font-size: var(--font-size-sm);
        }
        @keyframes fadeIn {
          from { opacity: 0; transform: scale(0.95); }
          to { opacity: 1; transform: scale(1); }
        }
      `}</style>
    </div>
  );
}
