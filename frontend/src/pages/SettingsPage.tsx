/**
 * Settings Page
 */
import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { useNotification } from '../context/NotificationContext';
import { useCompany } from '../context/CompanyContext';

export default function SettingsPage() {
  const { user, token, logout } = useAuth();
  const { showNotification } = useNotification();
  const { selectedCompanyId } = useCompany();
  const [budgetUsd, setBudgetUsd] = useState(25);
  const [savingBudget, setSavingBudget] = useState(false);
  const [mcpServers, setMcpServers] = useState<any[]>([]);
  const [availableMcps, setAvailableMcps] = useState<Record<string, any>>({});
  const [isInstalling, setIsInstalling] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    if (token) {
      api.getUsage(token).then((res) => {
        if (isMounted && res && res.dailyBudgetUsd) {
          setBudgetUsd(res.dailyBudgetUsd);
        }
      }).catch(err => {
        if (isMounted) console.error("Failed to load usage for settings", err);
      });

      if (selectedCompanyId) {
        api.getCompanyMcps(token, selectedCompanyId).then(res => {
          if (isMounted) {
            setMcpServers(res.mcpServers || []);
            setAvailableMcps(res.availableMcps || {});
          }
        }).catch(err => {
          if (isMounted) console.error("Failed to load MCPs", err);
        });
      }
    }
    return () => {
      isMounted = false;
    };
  }, [token, selectedCompanyId]);

  const handleSaveBudget = async () => {
    if (!token) return;
    if (isNaN(budgetUsd) || budgetUsd <= 0) {
      showNotification('Please enter a valid positive budget amount.', 'error');
      return;
    }
    setSavingBudget(true);
    try {
      await api.updateBudget(token, budgetUsd);
      showNotification('Budget limit updated successfully.', 'success');
    } catch (err: any) {
      console.error('Failed to update budget:', err);
      showNotification(`Failed to update budget: ${err.message}`, 'error');
    } finally {
      setSavingBudget(false);
    }
  };

  const handleLogout = async () => {
    try {
      await logout();
      window.location.href = '/';
    } catch (err) {
      console.error('Logout failed:', err);
    }
  };

  const handleInstallMcp = async (serverName: string) => {
    if (!token || !selectedCompanyId) return;
    setIsInstalling(serverName);
    try {
      const res = await api.installMcp(token, selectedCompanyId, serverName);
      if (res.status === 'success' || res.status === 'already_installed') {
        setMcpServers(res.mcpServers);
        showNotification(`Installed ${serverName} MCP server.`, 'success');
      }
    } catch (err: any) {
      showNotification(`Failed to install MCP: ${err.message}`, 'error');
    } finally {
      setIsInstalling(null);
    }
  };

  const handleUninstallMcp = async (serverName: string) => {
    if (!token || !selectedCompanyId) return;
    try {
      const res = await api.uninstallMcp(token, selectedCompanyId, serverName);
      if (res.status === 'success') {
        setMcpServers(res.mcpServers);
        showNotification(`Uninstalled ${serverName} MCP server.`, 'success');
      }
    } catch (err: any) {
      showNotification(`Failed to uninstall MCP: ${err.message}`, 'error');
    }
  };

  return (
    <>
      <div className="page-header" style={{ marginBottom: '48px' }}>
        <div style={{ fontSize: '12px', fontWeight: 900, color: 'var(--color-accent-primary)', textTransform: 'uppercase', letterSpacing: '0.2em', marginBottom: '8px' }}>System Control Center</div>
        <h1 style={{ fontSize: '48px', fontWeight: 800, color: '#fff', letterSpacing: '-0.04em', margin: 0 }}>System Management</h1>
        <p style={{ color: 'rgba(255,255,255,0.5)', marginTop: '8px', fontSize: '16px' }}>Configure neural parameters, manage swarm extensions, and monitor administrative security.</p>
      </div>

      <div className="page-content" style={{ maxWidth: '1200px' }}>
        {/* Profile Card */}
        <div className="card glass-card-premium dante-glass" style={{ marginBottom: '32px', borderRadius: '32px', padding: '40px', border: '1px solid rgba(255,255,255,0.05)' }}>
          <div className="flex items-center gap-10">
            <div style={{ position: 'relative' }}>
              <div className="pulse-dante" style={{ position: 'absolute', inset: -8, borderRadius: '32px', background: 'var(--color-accent-primary)', opacity: 0.1 }} />
              <img src={user?.photoURL || ''} alt="" style={{ width: 120, height: 120, borderRadius: '28px', border: '1px solid rgba(255,255,255,0.1)', position: 'relative', zIndex: 1, objectFit: 'cover' }} />
              <div className="status-dot active" style={{ position: 'absolute', bottom: -6, right: -6, width: 20, height: 20, border: '4px solid var(--color-bg-primary)', zIndex: 2 }} />
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: '10px', fontWeight: 900, color: 'var(--color-accent-primary)', textTransform: 'uppercase', letterSpacing: '0.15em', marginBottom: '8px' }}>Authorized Administrator</div>
              <div style={{ fontSize: '32px', fontWeight: 800, color: '#fff', letterSpacing: '-0.02em' }}>{user?.displayName || 'Dante Administrator'}</div>
              <div style={{ fontSize: '15px', color: 'rgba(255,255,255,0.4)', marginTop: '4px', fontFamily: 'var(--font-mono)' }}>{user?.email}</div>
              <div style={{ marginTop: '20px', display: 'flex', gap: '12px' }}>
                <span style={{ padding: '6px 14px', borderRadius: '10px', background: 'rgba(52, 168, 83, 0.1)', color: 'var(--color-accent-success)', fontSize: '11px', fontWeight: 900, textTransform: 'uppercase' }}>MASTER_ROOT</span>
                <span style={{ padding: '6px 14px', borderRadius: '10px', background: 'rgba(255,255,255,0.05)', color: 'rgba(255,255,255,0.6)', fontSize: '11px', fontWeight: 700, fontFamily: 'var(--font-mono)' }}>ID: {user?.uid?.slice(0,12)}</span>
              </div>
            </div>
            <button className="btn btn-secondary" onClick={handleLogout} style={{ height: '56px', borderRadius: '16px', padding: '0 32px', fontWeight: 800, border: '1px solid rgba(255,255,255,0.1)' }}>
              TERMINATE SESSION
            </button>
          </div>
        </div>
        
        <div className="modern-bento-grid" style={{ marginBottom: '32px', gridTemplateColumns: 'repeat(auto-fit, minmax(400px, 1fr))' }}>
          {/* Budget Control */}
          <div className="card glass-card-premium dante-glass" style={{ padding: '40px', borderRadius: '32px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '24px' }}>
               <div className="pulse-dante" style={{ width: '48px', height: '48px', background: 'rgba(52,168,83,0.1)', color: 'var(--color-accent-success)', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px' }}>💰</div>
               <h3 style={{ margin: 0, fontSize: '22px', fontWeight: 800, color: '#fff' }}>Compute Budget</h3>
            </div>
            <p style={{ fontSize: '15px', color: 'rgba(255,255,255,0.5)', marginBottom: '32px', lineHeight: 1.6 }}>
              Set daily consumption thresholds for neural model execution. Prevents unexpected resource overruns during deep swarm operations.
            </p>
            <div style={{ position: 'relative', marginBottom: '16px' }}>
              <div style={{ position: 'absolute', left: '20px', top: '50%', transform: 'translateY(-50%)', fontSize: '18px', fontWeight: 800, color: 'rgba(255,255,255,0.3)' }}>$</div>
              <input
                type="number"
                min="1"
                value={budgetUsd}
                onChange={(e) => setBudgetUsd(Number(e.target.value))}
                style={{
                  width: '100%', background: 'rgba(0,0,0,0.3)', border: '1px solid rgba(255,255,255,0.1)',
                  borderRadius: '20px', padding: '20px 20px 20px 48px', fontSize: '24px', fontWeight: 800, color: '#fff', outline: 'none'
                }}
              />
            </div>
            <button 
              className="btn btn-primary" 
              style={{ width: '100%', height: '56px', borderRadius: '16px', fontWeight: 800, fontSize: '15px' }}
              onClick={handleSaveBudget}
              disabled={savingBudget}
            >
              {savingBudget ? 'SYNCHRONIZING...' : 'UPDATE THRESHOLD'}
            </button>
          </div>

          {/* Cloud Infrastructure */}
          <div className="card glass-card-premium dante-glass" style={{ padding: '40px', borderRadius: '32px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '24px' }}>
               <div className="pulse-dante" style={{ width: '48px', height: '48px', background: 'rgba(66,133,244,0.1)', color: 'var(--color-accent-primary)', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px' }}>☁️</div>
               <h3 style={{ margin: 0, fontSize: '22px', fontWeight: 800, color: '#fff' }}>Cloud Infrastructure</h3>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '16px', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                <span style={{ fontSize: '14px', color: 'rgba(255,255,255,0.4)', fontWeight: 600 }}>Project Cluster</span>
                <code style={{ fontSize: '13px', color: 'var(--color-accent-primary)', fontWeight: 700 }}>{import.meta.env.VITE_FIREBASE_PROJECT_ID || 'Dante-Main-Grid'}</code>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '16px', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                <span style={{ fontSize: '14px', color: 'rgba(255,255,255,0.4)', fontWeight: 600 }}>Deployment Region</span>
                <span style={{ padding: '4px 10px', borderRadius: '8px', background: 'rgba(255,255,255,0.05)', color: '#fff', fontSize: '12px', fontWeight: 700 }}>us-central1 (Vertex AI Hub)</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '14px', color: 'rgba(255,255,255,0.4)', fontWeight: 600 }}>Operational Status</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <div className="status-dot active" />
                  <span style={{ fontSize: '12px', fontWeight: 900, color: 'var(--color-accent-success)', textTransform: 'uppercase' }}>Production Ready</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* MCP Extension Hub */}
        <div className="card glass-card-premium dante-glass" style={{ borderRadius: '40px', padding: '48px', marginBottom: '32px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
               <div className="pulse-dante" style={{ width: '56px', height: '56px', background: 'rgba(66, 133, 244, 0.1)', color: 'var(--color-accent-primary)', borderRadius: '18px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '24px' }}>🔌</div>
               <div>
                  <div style={{ fontSize: '10px', fontWeight: 900, color: 'var(--color-accent-primary)', textTransform: 'uppercase', letterSpacing: '0.15em' }}>Neural Extensions</div>
                  <h3 style={{ margin: 0, fontSize: '28px', fontWeight: 800, color: '#fff' }}>MCP Registry</h3>
               </div>
            </div>
            <div style={{ padding: '8px 24px', borderRadius: '12px', background: 'rgba(66, 133, 244, 0.1)', color: 'var(--color-accent-primary)', fontSize: '14px', fontWeight: 900 }}>
              {mcpServers.length} ACTIVE PLUGINS
            </div>
          </div>
          
          <p style={{ fontSize: '16px', color: 'rgba(255,255,255,0.5)', marginBottom: '40px', lineHeight: 1.6, maxWidth: '800px' }}>
            Expand your swarm's cognitive reach via the Model Context Protocol. Connect to enterprise tools, local databases, and specialized API landscapes.
            {!selectedCompanyId && <span style={{ display: 'block', marginTop: '16px', color: 'var(--color-accent-warning)', fontWeight: 800 }}>⚠️ Select an environment to manage active plugins.</span>}
          </p>
          
          {mcpServers.length > 0 ? (
            <div className="modern-bento-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '20px' }}>
              {mcpServers.map(mcp => (
                <div key={mcp.name} style={{ 
                  padding: '24px', background: 'rgba(255,255,255,0.03)', borderRadius: '24px', 
                  border: '1px solid rgba(255,255,255,0.06)', display: 'flex', flexDirection: 'column', gap: '20px',
                  transition: 'transform 0.3s cubic-bezier(0.16, 1, 0.3, 1)'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ fontSize: '18px', fontWeight: 800, color: '#fff' }}>{mcp.name}</div>
                    <div className="status-dot active" />
                  </div>
                  <div style={{ 
                    fontSize: '12px', color: 'rgba(255,255,255,0.3)', fontFamily: 'var(--font-mono)', 
                    background: 'rgba(0,0,0,0.2)', padding: '12px', borderRadius: '12px', wordBreak: 'break-all' 
                  }}>{mcp.url || mcp.command || 'INTERNAL_ROUTING'}</div>
                  <button 
                    className="btn btn-secondary" 
                    style={{ width: '100%', height: '44px', borderRadius: '12px', fontSize: '12px', fontWeight: 700, background: 'rgba(234, 67, 53, 0.05)', color: '#ea4335', border: '1px solid rgba(234, 67, 53, 0.1)' }}
                    onClick={() => handleUninstallMcp(mcp.name)}
                  >
                    DISSOLVE PLUGIN
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ 
              textAlign: 'center', padding: '80px 40px', background: 'rgba(255,255,255,0.01)', 
              borderRadius: '32px', border: '1px dashed rgba(255,255,255,0.05)', color: 'rgba(255,255,255,0.3)', fontSize: '16px' 
            }}>
              Registry is empty. Install specialized MCP servers to empower your neural swarm.
            </div>
          )}

          {Object.keys(availableMcps).length > 0 && selectedCompanyId && (
            <>
              <div style={{ marginTop: '56px', marginBottom: '24px', fontSize: '11px', fontWeight: 900, color: 'rgba(255,255,255,0.3)', textTransform: 'uppercase', letterSpacing: '0.15em' }}>Recommended Swarm Extensions</div>
              <div className="modern-bento-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '20px' }}>
                {Object.entries(availableMcps).map(([name, info]) => {
                  const isInstalled = mcpServers.some(m => m.name === name);
                  return (
                    <div key={name} className="card dante-glass" style={{ 
                      padding: '24px', background: 'rgba(255,255,255,0.04)', borderRadius: '24px', 
                      border: '1px solid rgba(255,255,255,0.1)', display: 'flex', flexDirection: 'column', gap: '16px'
                    }}>
                      <div>
                        <div style={{ fontSize: '18px', fontWeight: 800, color: '#fff', marginBottom: '8px' }}>{name}</div>
                        <div style={{ fontSize: '13px', color: 'rgba(255,255,255,0.4)', lineHeight: 1.5 }}>{info.description}</div>
                      </div>
                      <button 
                        className={`btn ${isInstalled ? 'btn-secondary' : 'btn-primary'}`}
                        style={{ width: '100%', height: '48px', borderRadius: '14px', fontWeight: 800, fontSize: '13px' }}
                        disabled={isInstalled || isInstalling === name}
                        onClick={() => handleInstallMcp(name)}
                      >
                        {isInstalled ? 'INSTALLED' : isInstalling === name ? 'INSTALLING...' : 'INSTALL PLUGIN'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Advanced Security readout */}
        <div className="card glass-card-premium dante-glass" style={{ borderRadius: '32px', padding: '40px', background: 'rgba(10, 14, 26, 0.6)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '24px' }}>
             <div className="pulse-dante" style={{ width: '40px', height: '40px', background: 'rgba(255,255,255,0.05)', color: '#fff', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '18px' }}>🛡️</div>
             <h3 style={{ margin: 0, fontSize: '20px', fontWeight: 800, color: '#fff' }}>Security Context</h3>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px' }}>
            <div style={{ padding: '24px', background: 'rgba(0,0,0,0.4)', borderRadius: '20px', border: '1px solid rgba(255,255,255,0.05)' }}>
               <div style={{ fontSize: '10px', color: 'rgba(255,255,255,0.3)', marginBottom: '12px', textTransform: 'uppercase', fontWeight: 900, letterSpacing: '0.1em' }}>Neural Identity Token</div>
               <code style={{ fontSize: '11px', wordBreak: 'break-all', opacity: 0.8, color: 'var(--color-accent-primary)', lineHeight: 1.6 }}>
                 {token ? `DANTE_SEC_${btoa(token.slice(0, 32)).toUpperCase()}_OP` : 'NO_ACTIVE_IDENTITY'}
               </code>
            </div>
            <div style={{ padding: '24px', background: 'rgba(0,0,0,0.4)', borderRadius: '20px', border: '1px solid rgba(255,255,255,0.05)' }}>
               <div style={{ fontSize: '10px', color: 'rgba(255,255,255,0.3)', marginBottom: '12px', textTransform: 'uppercase', fontWeight: 900, letterSpacing: '0.1em' }}>Access Clearance</div>
               <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                 <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: 'var(--color-accent-success)', boxShadow: '0 0 10px var(--color-accent-success)' }} />
                 <span style={{ fontSize: '14px', fontWeight: 800, color: '#fff' }}>LEVEL 5 (Ecosystem Sovereign)</span>
               </div>
               <div style={{ marginTop: '12px', fontSize: '11px', color: 'rgba(255,255,255,0.2)' }}>Multi-factor neural authentication active.</div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
