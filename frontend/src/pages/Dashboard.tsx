/**
 * Dashboard Page — Split-panel command center with embedded ChatStream.
 *
 * Architecture: The dashboard is now a 2-column layout where the ChatStream
 * is the PRIMARY interactive element (right panel), and the dashboard info
 * (stats, companies, cost) is condensed into a narrow left panel.
 *
 * This fulfills the user's architectural request to merge Chat into Dashboard.
 */

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useCompany } from '../context/CompanyContext';
import { api } from '../lib/api';
import { CostMeter } from '../components/CostMeter';
import { ChatStream } from '../components/ChatStream';
import { Icons } from '../components/Icons';

interface UsageData {
  estimatedCostUsd: number;
  dailyBudgetUsd: number;
  requestCount: number;
}

interface Company {
  companyId: string;
  name: string;
  business_plan?: string;
  agentCount?: number;
  installed_mcps?: any[];
}

const SWARM_COLORS = [
  'var(--google-blue)',
  'var(--google-red)',
  'var(--google-yellow)',
  'var(--google-green)',
  '#a855f7',
  '#f97316',
];

export default function Dashboard() {
  const { token, user } = useAuth();
  const { selectedCompanyId, setSelectedCompanyId } = useCompany();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [usage, setUsage] = useState<UsageData>({
    estimatedCostUsd: 0,
    dailyBudgetUsd: 25,
    requestCount: 0,
  });

  // Chat state — embedded directly in dashboard
  const [sessionId, setSessionId] = useState<string | null>(null);

  const [backendStatus, setBackendStatus] = useState<{
    status: string;
    services?: {
      firestore: string;
      gemini_model: string;
      gemini_available: boolean;
    };
  } | null>(null);

  useEffect(() => {
    if (!token) return;

    // Load companies
    api
      .listCompanies(token)
      .then((res) => setCompanies(res.companies))
      .catch(console.error)
      .finally(() => setLoading(false));

    // Fetch real usage data
    api
      .getUsage(token)
      .then((res) =>
        setUsage({
          estimatedCostUsd: res.estimatedCostUsd,
          dailyBudgetUsd: res.dailyBudgetUsd,
          requestCount: res.requestCount,
        })
      )
      .catch(() => {});

    // Check backend connectivity
    api
      .getAgentStatus(token)
      .then(setBackendStatus)
      .catch(() => setBackendStatus({ status: 'unreachable' }));
  }, [token]);

  // Compute aggregate stats
  const totalAgents = companies.reduce(
    (sum, c) => sum + (c.agentCount || 0),
    0
  );

  const handleSelectCompany = (companyId: string) => {
    setSelectedCompanyId(companyId);
    setSessionId(null); // Reset chat session for new company context
  };

  const stats = [
    { label: 'Swarms', value: companies.length, icon: Icons.Companies, color: 'var(--google-blue)' },
    { label: 'Agents', value: totalAgents, icon: Icons.Studio, color: 'var(--google-red)' },
    { label: 'Commands', value: usage.requestCount, icon: Icons.Chat, color: 'var(--google-yellow)' },
    { label: 'Cost', value: `$${(usage.estimatedCostUsd || 0).toFixed(2)}`, icon: Icons.Memory, color: 'var(--google-green)' },
  ];

  // Find active company name for the chat header
  const activeCompany = companies.find(c => c.companyId === selectedCompanyId);

  return (
    <>
      {/* Condensed top header */}
      <div className="page-header" style={{ alignItems: 'center', padding: '0 var(--space-6)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <div>
            <h1 style={{ fontSize: '20px', fontWeight: 600, color: 'var(--color-text-primary)', letterSpacing: '-0.02em' }}>
              {user?.displayName ? user.displayName.split(' ')[0] : 'Leader'}'s Command Center
            </h1>
          </div>
          {backendStatus && (
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <div className="status-badge" style={{ fontSize: '10px', padding: '3px 10px' }}>
                <span className={`status-dot ${backendStatus.status === 'operational' ? 'active' : ''}`} />
                {backendStatus.status}
              </div>
              {backendStatus.services && (
                <div className="status-badge" style={{ fontSize: '10px', padding: '3px 10px' }}>
                  <Icons.Dante size={10} style={{ color: 'var(--google-blue)', marginRight: 4 }} />
                  {backendStatus.services.gemini_model?.split('/').pop() ?? ''}
                </div>
              )}
            </div>
          )}
        </div>
        <Link to="/companies" className="btn btn-primary" id="btn-new-company" style={{ padding: '8px 20px', fontSize: '13px', borderRadius: '12px' }}>
          + New Company
        </Link>
      </div>

      {/* Split Layout: Left Panel + ChatStream */}
      <div className="dashboard-split" style={{ gap: '2px', background: 'rgba(255,255,255,0.02)' }}>
        {/* LEFT: Condensed Dashboard Info */}
        <div className="dashboard-panel" style={{ padding: '24px', background: 'rgba(10, 14, 26, 0.4)', borderRight: '1px solid rgba(255,255,255,0.05)' }}>
          {/* Compact Stats 2×2 */}
          <div className="card glass-card-premium" style={{ padding: '24px', borderRadius: '24px', border: '1px solid rgba(168, 199, 250, 0.1)', marginBottom: '24px' }}>
            <div className="panel-section-title" style={{ fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.1em', opacity: 0.6, marginBottom: '20px', fontWeight: 800 }}>Swarm Analytics</div>
            <div className="stat-grid-compact" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              {stats.map((stat, i) => (
                <div key={i} className="stat-card-compact" style={{ background: 'rgba(255,255,255,0.02)', padding: '16px', borderRadius: '16px', border: '1px solid rgba(255,255,255,0.03)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                    <div style={{ width: '20px', height: '20px', background: `${stat.color}15`, color: stat.color, borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <stat.icon size={10} />
                    </div>
                    <div className="stat-label" style={{ fontSize: '10px', fontWeight: 700, opacity: 0.5 }}>{stat.label}</div>
                  </div>
                  <div className="stat-value" style={{ fontSize: '18px', fontWeight: 800 }}>{loading ? '...' : stat.value}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Active Swarms List */}
          <div className="card glass-card-premium" style={{ padding: '24px', borderRadius: '24px', border: '1px solid rgba(168, 199, 250, 0.1)', marginBottom: '24px', flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <div className="panel-section-title" style={{ fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.1em', opacity: 0.6, fontWeight: 800 }}>Active Swarms</div>
              <Link to="/companies" className="utility-btn-mini" style={{ width: 'auto', padding: '4px 10px', fontSize: '10px', borderRadius: '8px' }}>Manage</Link>
            </div>

            {loading ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {[1, 2, 3, 4].map(i => <div key={i} className="skeleton" style={{ height: '56px', borderRadius: '16px' }} />)}
              </div>
            ) : companies.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px 20px' }}>
                <div style={{ fontSize: '32px', marginBottom: '12px' }}>🏢</div>
                <p style={{ fontSize: '12px', color: 'var(--color-text-tertiary)', marginBottom: '16px' }}>No swarms detected.</p>
                <Link to="/companies" className="btn btn-primary" style={{ padding: '10px 20px', fontSize: '12px', borderRadius: '12px' }}>
                  Deploy Now
                </Link>
              </div>
            ) : (
              <div className="swarm-list-elite" style={{ overflowY: 'auto', marginRight: '-12px', paddingRight: '12px' }}>
                {companies.slice(0, 8).map((company, idx) => (
                  <div
                    key={company.companyId}
                    className={`session-item-elite ${selectedCompanyId === company.companyId ? 'active' : ''}`}
                    onClick={() => handleSelectCompany(company.companyId)}
                    style={{ padding: '12px', marginBottom: '8px', borderRadius: '16px' }}
                  >
                    <div
                      style={{ 
                        width: '32px', 
                        height: '32px', 
                        background: SWARM_COLORS[idx % SWARM_COLORS.length],
                        borderRadius: '10px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '14px',
                        fontWeight: 800,
                        color: '#fff',
                        boxShadow: `0 4px 12px ${SWARM_COLORS[idx % SWARM_COLORS.length]}33`
                      }}
                    >
                      {company.name.charAt(0).toUpperCase()}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '13px', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{company.name}</div>
                      <div style={{ fontSize: '10px', opacity: 0.4, fontWeight: 600 }}>{company.agentCount || 0} Agents active</div>
                    </div>
                    <div style={{ opacity: selectedCompanyId === company.companyId ? 1 : 0, color: 'var(--color-accent-primary)' }}>
                      <Icons.CheckCircle size={14} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Cost Meter */}
          <div className="card glass-card-premium" style={{ padding: '24px', borderRadius: '24px', border: '1px solid rgba(168, 199, 250, 0.1)' }}>
            <div className="panel-section-title" style={{ fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.1em', opacity: 0.6, marginBottom: '20px', fontWeight: 800 }}>Resource Budget</div>
            <CostMeter
              currentSpend={usage.estimatedCostUsd || 0}
              dailyBudget={usage.dailyBudgetUsd || 25}
              requestCount={usage.requestCount || 0}
            />
          </div>
        </div>

        {/* RIGHT: Primary ChatStream */}
        <div className="dashboard-chat">
          <div className="page-header" style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderBottom: '1px solid var(--color-border)',
            background: 'rgba(10, 14, 26, 0.5)',
          }}>
            <div>
              <h2 style={{ fontSize: '16px', fontWeight: 600, margin: 0 }}>
                {activeCompany ? `${activeCompany.name} — CEO Chat` : 'Dante Interface'}
              </h2>
              {sessionId && (
                <span style={{
                  fontSize: '10px',
                  color: 'var(--color-text-tertiary)',
                  fontFamily: 'var(--font-mono)',
                }}>
                  Session: {sessionId.slice(0, 8)}...
                </span>
              )}
            </div>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              {selectedCompanyId && (
                <button
                  className="btn"
                  onClick={() => setSessionId(null)}
                  style={{
                    padding: '6px 14px',
                    fontSize: '11px',
                    borderRadius: '10px',
                    background: 'rgba(255,255,255,0.04)',
                    border: '1px solid rgba(255,255,255,0.08)',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  + New Chat
                </button>
              )}
              {selectedCompanyId && (
                <Link
                  to={`/chat?company=${selectedCompanyId}`}
                  style={{
                    padding: '6px 14px',
                    fontSize: '11px',
                    borderRadius: '10px',
                    background: 'rgba(255,255,255,0.04)',
                    border: '1px solid rgba(255,255,255,0.08)',
                    color: 'var(--color-text-secondary)',
                    textDecoration: 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  ↗ Fullscreen
                </Link>
              )}
            </div>
          </div>

          <div style={{ flex: 1, overflow: 'hidden' }}>
            <ChatStream
              sessionId={sessionId}
              onSessionCreated={setSessionId}
              companyId={selectedCompanyId || undefined}
            />
          </div>
        </div>
      </div>
    </>
  );
}
