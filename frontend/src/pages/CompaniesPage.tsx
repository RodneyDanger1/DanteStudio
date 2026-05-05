/**
 * Companies Page — Create and manage virtual companies.
 */

import { useEffect, useState, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { useCompany } from '../context/CompanyContext';
import { useNotification } from '../context/NotificationContext';
import { api } from '../lib/api';
import { Link } from 'react-router-dom';
import CompanyMemoryModal from '../components/CompanyMemoryModal';
 
interface Company {
  companyId: string;
  name: string;
  business_plan?: string;
  status?: string;
}
export default function CompaniesPage() {
  const { token } = useAuth();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [plan, setPlan] = useState('');
  const [creating, setCreating] = useState(false);
  const { showNotification } = useNotification();
 
  const loadCompanies = useCallback(async () => {
    if (!token) return;
    try {
      const res = await api.listCompanies(token);
      setCompanies((res?.companies || []) as Company[]);
    } catch (err) {
      console.error('Failed to load companies:', err);
    } finally {
      setLoading(false);
    }
  }, [token]);
 
  useEffect(() => {
    loadCompanies();
  }, [loadCompanies]);
 
  const handleCreate = async () => {
    if (!token || !name.trim()) return;
    setCreating(true);
    try {
      await api.createCompany(token, name.trim(), plan.trim());
      setName('');
      setPlan('');
      setShowForm(false);
      showNotification(`Environment "${name.trim()}" initialized.`, 'success');
      await loadCompanies();
    } catch (err: any) {
      console.error('Failed to create company:', err);
      showNotification(`Initialization failed: ${err.message}`, 'error');
    } finally {
      setCreating(false);
    }
  };
 
  const [confirmDelete, setConfirmDelete] = useState<{ id: string, name: string } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = (id: string, companyName: string) => {
    setConfirmDelete({ id, name: companyName });
  };

  const executeDelete = async (id: string) => {
    if (!token || isDeleting) return;
    setIsDeleting(true);
    try {
      await api.deleteCompany(token, id);
      showNotification('Environment decommissioned.', 'info');
      await loadCompanies();
    } catch (err: any) {
      showNotification('Decommission failed.', 'error');
    } finally {
      setIsDeleting(false);
    }
  };
 
  const { setSelectedCompanyId } = useCompany();
  const [selectedCompany, setSelectedCompany] = useState<{ id: string, name: string } | null>(null);

  return (
    <>
      <div className="page-header" style={{ marginBottom: '48px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div>
          <div style={{ fontSize: '12px', fontWeight: 900, color: 'var(--color-accent-primary)', textTransform: 'uppercase', letterSpacing: '0.2em', marginBottom: '8px' }}>Orchestration Hub</div>
          <h1 style={{ fontSize: '48px', fontWeight: 800, color: '#fff', letterSpacing: '-0.04em', margin: 0 }}>Swarm Ecosystem</h1>
          <p style={{ color: 'rgba(255,255,255,0.5)', marginTop: '8px', fontSize: '16px', maxWidth: '600px' }}>Deploy, monitor, and scale autonomous neural networks for distributed business intelligence.</p>
        </div>
        <button
          className="btn btn-primary"
          onClick={() => setShowForm(true)}
          id="btn-create-company"
          style={{ 
            padding: '16px 32px', 
            borderRadius: '20px', 
            fontSize: '15px', 
            fontWeight: 800,
            boxShadow: '0 12px 32px rgba(66, 133, 244, 0.3)',
            display: 'flex',
            alignItems: 'center',
            gap: '12px'
          }}
        >
          <div style={{ fontSize: '24px', fontWeight: 400 }}>+</div> INITIALIZE SWARM
        </button>
      </div>

      <div className="page-content">
        {/* Creation Form Overlay */}
        {showForm && (
          <div className="modal-overlay dante-glass" style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            background: 'rgba(0,0,0,0.85)', backdropFilter: 'blur(15px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000
          }}>
            <div className="glass-card-premium dante-glass" style={{
              width: '100%', maxWidth: '800px', borderRadius: '40px', padding: '56px',
              border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(10, 14, 26, 0.95)',
              boxShadow: '0 40px 100px rgba(0,0,0,0.8)', position: 'relative'
            }}>
              <button 
                onClick={() => setShowForm(false)}
                className="utility-btn-mini"
                style={{ position: 'absolute', top: '32px', right: '32px', width: '40px', height: '40px' }}
              >
                &times;
              </button>

              <div style={{ display: 'flex', alignItems: 'center', gap: '24px', marginBottom: '48px' }}>
                <div className="pulse-dante" style={{
                  width: '64px', height: '64px', borderRadius: '20px', background: 'var(--color-accent-primary)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: '28px'
                }}>🏢</div>
                <div>
                  <div style={{ fontSize: '10px', fontWeight: 900, color: 'var(--color-accent-primary)', textTransform: 'uppercase', letterSpacing: '0.15em' }}>New Environment</div>
                  <h3 style={{ margin: 0, fontSize: '32px', fontWeight: 800, color: '#fff', letterSpacing: '-0.02em' }}>Materialize Swarm</h3>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '32px', marginBottom: '32px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: 'rgba(255,255,255,0.4)', marginBottom: '12px', textTransform: 'uppercase', letterSpacing: '0.1em' }}>Environment Identity</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g., Global Logistics AI"
                    style={{
                      width: '100%', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.1)',
                      borderRadius: '16px', padding: '18px', color: 'white', fontSize: '16px', outline: 'none'
                    }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: 'rgba(255,255,255,0.4)', marginBottom: '12px', textTransform: 'uppercase', letterSpacing: '0.1em' }}>Primary Directive</label>
                  <input
                    placeholder="e.g., Autonomous Supply Chain Optimization"
                    style={{
                      width: '100%', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.1)',
                      borderRadius: '16px', padding: '18px', color: 'white', fontSize: '16px', outline: 'none'
                    }}
                  />
                </div>
              </div>

              <div style={{ marginBottom: '48px' }}>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: 'rgba(255,255,255,0.4)', marginBottom: '12px', textTransform: 'uppercase', letterSpacing: '0.1em' }}>Neural Strategy & Operational Bounds</label>
                <textarea
                  value={plan}
                  onChange={(e) => setPlan(e.target.value)}
                  placeholder="Define the core mission, recursive goals, and decision constraints for this swarm..."
                  rows={6}
                  style={{
                    width: '100%', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.1)',
                    borderRadius: '24px', padding: '24px', color: 'white', fontSize: '16px', outline: 'none', resize: 'none'
                  }}
                />
              </div>

              <div style={{ display: 'flex', gap: '20px' }}>
                <button
                  className="btn btn-primary"
                  onClick={handleCreate}
                  disabled={creating || !name.trim()}
                  style={{ flex: 2, height: '64px', borderRadius: '20px', fontWeight: 800, fontSize: '18px' }}
                >
                  {creating ? 'ORCHESTRATING...' : 'ESTABLISH NEURAL LINK'}
                </button>
                <button
                  className="btn btn-secondary"
                  onClick={() => setShowForm(false)}
                  style={{ flex: 1, height: '64px', borderRadius: '20px', fontWeight: 700 }}
                >
                  ABORT
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Company List */}
        {loading ? (
          <div className="modern-bento-grid">
             {[1,2,3,4,5,6].map(i => <div key={i} className="card skeleton" style={{ height: '320px', borderRadius: '32px' }} />)}
          </div>
        ) : companies.length === 0 && !showForm ? (
          <div className="empty-state" style={{ 
            padding: '160px 40px', 
            textAlign: 'center',
            background: 'radial-gradient(circle at center, rgba(66, 133, 244, 0.05) 0%, transparent 70%)',
            borderRadius: '48px',
            border: '1px dashed rgba(255,255,255,0.05)',
            animation: 'fadeIn 1s ease-out'
          }}>
            <div className="pulse-dante" style={{ fontSize: '100px', marginBottom: '40px' }}>🏢</div>
            <h3 style={{ fontSize: '42px', fontWeight: 800, color: '#fff', letterSpacing: '-0.02em', marginBottom: '16px' }}>Your Empire Awaits</h3>
            <p style={{ maxWidth: '520px', margin: '0 auto 48px', color: 'rgba(255,255,255,0.5)', fontSize: '18px', lineHeight: 1.6 }}>
              No active swarms detected in the regional cluster. Initialize your first virtual company to begin multi-agent orchestration.
            </p>
            <button
              className="btn btn-primary"
              onClick={() => setShowForm(true)}
              style={{ padding: '20px 64px', borderRadius: '24px', fontSize: '18px', fontWeight: 800 }}
            >
              LAUNCH FIRST SWARM
            </button>
          </div>
        ) : (
          <div className="modern-bento-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(380px, 1fr))', gap: '32px' }}>
            {companies.map((company) => (
              <div key={company.companyId} className="card glass-card-premium dante-glass" id={`company-${company.companyId}`} style={{ 
                borderRadius: '32px', 
                display: 'flex', 
                flexDirection: 'column', 
                padding: '32px',
                background: 'rgba(255,255,255,0.02)',
                border: '1px solid rgba(255,255,255,0.05)',
                transition: 'all 0.4s cubic-bezier(0.16, 1, 0.3, 1)',
                position: 'relative',
                overflow: 'hidden'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '24px' }}>
                  <div style={{ 
                    width: '56px', height: '56px', background: 'rgba(66, 133, 244, 0.1)', borderRadius: '18px', 
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '24px', 
                    color: 'var(--color-accent-primary)', border: '1px solid rgba(66, 133, 244, 0.2)'
                  }}>🏢</div>
                  <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                    <div style={{ 
                      padding: '6px 12px', borderRadius: '10px', background: 'rgba(52, 168, 83, 0.1)', 
                      fontSize: '10px', fontWeight: 900, color: 'var(--color-accent-success)', textTransform: 'uppercase', letterSpacing: '0.1em' 
                    }}>Operational</div>
                    <button
                      onClick={() => handleDelete(company.companyId, company.name)}
                      className="utility-btn-mini"
                      style={{ width: '32px', height: '32px', color: 'rgba(234, 67, 53, 0.5)' }}
                      title="Decommission Swarm"
                    >
                      &times;
                    </button>
                  </div>
                </div>
                
                <h3 style={{ fontSize: '24px', fontWeight: 800, color: '#fff', margin: 0, marginBottom: '12px', letterSpacing: '-0.02em' }}>{company.name}</h3>
                <p style={{ 
                  flex: 1, color: 'rgba(255,255,255,0.5)', fontSize: '14px', lineHeight: 1.6, marginBottom: '32px',
                  display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden'
                }}>
                  {company.business_plan || 'No specialized operational constraints defined. Running on base neural parameters.'}
                </p>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '32px' }}>
                  <div style={{ background: 'rgba(255,255,255,0.03)', padding: '16px', borderRadius: '20px', border: '1px solid rgba(255,255,255,0.05)' }}>
                    <div style={{ fontSize: '10px', fontWeight: 800, color: 'rgba(255,255,255,0.3)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '6px' }}>Neural Nodes</div>
                    <div style={{ fontSize: '20px', fontWeight: 800, color: '#fff' }}>04 <span style={{ fontSize: '12px', opacity: 0.5 }}>Active</span></div>
                  </div>
                  <div style={{ background: 'rgba(255,255,255,0.03)', padding: '16px', borderRadius: '20px', border: '1px solid rgba(255,255,255,0.05)' }}>
                    <div style={{ fontSize: '10px', fontWeight: 800, color: 'rgba(255,255,255,0.3)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '6px' }}>Cognitive Load</div>
                    <div style={{ fontSize: '20px', fontWeight: 800, color: 'var(--color-accent-primary)' }}>12% <span style={{ fontSize: '12px', opacity: 0.5 }}>Stable</span></div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '12px' }}>
                    <Link
                      to={`/chat?company=${company.companyId}`}
                      onClick={() => setSelectedCompanyId(company.companyId)}
                      className="btn btn-primary"
                      style={{ flex: 1, height: '48px', borderRadius: '14px', fontWeight: 800, fontSize: '13px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
                    >
                      💬 COMMAND
                    </Link>
                    <Link
                      to={`/agents?company=${company.companyId}`}
                      onClick={() => setSelectedCompanyId(company.companyId)}
                      className="btn btn-secondary"
                      style={{ flex: 1, height: '48px', borderRadius: '14px', fontWeight: 700, fontSize: '13px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    >
                      STUDIO
                    </Link>
                    <button
                      onClick={() => setSelectedCompany({ id: company.companyId, name: company.name })}
                      className="utility-btn"
                      style={{ width: '48px', height: '48px', borderRadius: '14px', fontSize: '18px' }}
                      title="Company Neural Repository"
                    >
                      🧠
                    </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {selectedCompany && (
        <CompanyMemoryModal 
          companyId={selectedCompany.id} 
          companyName={selectedCompany.name} 
          onClose={() => setSelectedCompany(null)} 
        />
      )}

      {/* Premium Deletion Confirmation Modal */}
      {confirmDelete && (
        <div className="modal-overlay dante-glass" style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.9)', backdropFilter: 'blur(20px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999
        }}>
          <div className="glass-card-premium dante-glass" style={{ 
            maxWidth: '480px', width: '100%', textAlign: 'center', padding: '56px',
            borderRadius: '40px', border: '1px solid rgba(234, 67, 53, 0.2)'
          }}>
            <div className="pulse-dante" style={{ fontSize: '64px', marginBottom: '32px', color: '#ea4335' }}>⚠️</div>
            <h3 style={{ fontSize: '28px', fontWeight: 800, color: '#fff', marginBottom: '16px', letterSpacing: '-0.02em' }}>Decommission Swarm?</h3>
            <p style={{ color: 'rgba(255,255,255,0.5)', marginBottom: '40px', fontSize: '16px', lineHeight: 1.6 }}>
              Dissolving <strong>"{confirmDelete.name}"</strong> will permanently purge all neural state, agent configurations, and memory repositories. This operation is IRREVERSIBLE.
            </p>
            <div style={{ display: 'flex', gap: '16px' }}>
              <button 
                className="btn btn-danger" 
                style={{ flex: 2, height: '56px', borderRadius: '16px', background: '#ea4335', fontWeight: 800 }}
                disabled={isDeleting}
                onClick={async () => {
                  const id = confirmDelete.id;
                  executeDelete(id);
                  setConfirmDelete(null);
                }}
              >
                {isDeleting ? 'PURGING...' : 'CONFIRM PURGE'}
              </button>
              <button 
                className="btn btn-secondary" 
                style={{ flex: 1, height: '56px', borderRadius: '16px', fontWeight: 700 }}
                onClick={() => setConfirmDelete(null)}
              >
                CANCEL
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
