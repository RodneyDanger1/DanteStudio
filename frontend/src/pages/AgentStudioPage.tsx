/**
 * Agent Studio Page — Visual agent orchestration canvas.
 *
 * This is the core "Agent Studio" experience. Instead of plain forms,
 * agents are visual nodes on a React Flow canvas that can be dragged,
 * connected, and configured through a properties side panel.
 *
 * The CEO node is always present. Worker agents connect to it via edges.
 */

import { useEffect, useState, useCallback } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { AgentGraphCanvas } from '../components/AgentGraphCanvas';
import { useNotification } from '../context/NotificationContext';
import { Icons } from '../components/Icons';
import { useVoice } from '../context/VoiceContext';
import { useDanteLive } from '../hooks/useDanteLive';
import { VoiceOverlay } from '../components/VoiceOverlay';
import { SwarmLogOverlay } from '../components/SwarmLogOverlay';

interface AgentConfig {
  agentId: string;
  name: string;
  instruction: string;
  description?: string;
  model?: string;
}

export default function AgentStudioPage() {
  const { token } = useAuth();
  const { showNotification } = useNotification();
  const [searchParams] = useSearchParams();
  const companyId = searchParams.get('company') || '';
  const [agents, setAgents] = useState<AgentConfig[]>([]);
  const [companyName, setCompanyName] = useState('My Company');
  const [companyConfig, setCompanyConfig] = useState<any>(null);
  const [edges, setEdges] = useState<any[]>([]);
  const [layout, setLayout] = useState<any[]>([]);
  const [installedMcps, setInstalledMcps] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [reflecting, setReflecting] = useState(false);
  const [viewMode, setViewMode] = useState<'graph' | 'list'>('graph');
  const danteLive = useDanteLive();
  const [voiceActive, setVoiceActive] = useState(false);
  const [showLogs, setShowLogs] = useState(false);

  // Load agents and company info
  const loadData = useCallback(async () => {
    if (!token || !companyId) {
      setLoading(false);
      return;
    }
    try {
      const [agentRes, companyRes, mcpRes] = await Promise.all([
        api.listAgentConfigs(token, companyId),
        api.getCompany(token, companyId).catch(() => null),
        api.getCompanyMcps(token, companyId).catch(() => ({ mcpServers: [] }))
      ]);
      setAgents(agentRes.agents as unknown as AgentConfig[]);
      setInstalledMcps(mcpRes.mcpServers || []);
      if (companyRes && typeof companyRes === 'object') {
        setCompanyConfig(companyRes);
        if ('name' in companyRes) setCompanyName(companyRes.name as string);
        if ('edges' in companyRes && Array.isArray(companyRes.edges)) {
          setEdges(companyRes.edges);
        }
        if ('layout' in companyRes && Array.isArray(companyRes.layout)) {
          setLayout(companyRes.layout);
        }
      }
    } catch (err) {
      console.error('Failed to load data:', err);
    } finally {
      setLoading(false);
    }
  }, [token, companyId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Save agent (create or update)
  const handleSaveAgent = useCallback(
    async (agent: {
      name: string;
      instruction: string;
      description: string;
      model: string;
      agentId?: string;
      tools?: string[];
      temperature?: number;
    }) => {
      if (!token || !companyId) return;
      
      // AgentSidePanel passes `label` (AgentNodeData field), but the type declares `name`.
      // Support both so saves work regardless of which code path calls handleSaveAgent.
      const agentName = (agent as any).label || agent.name || 'agent';
      const payload = {
        name: agentName.replace(/[^a-zA-Z0-9_]/g, '_') || 'agent',
        instruction: agent.instruction || '',
        description: agent.description || '',
        // F-4 FIX: Don't hardcode a fallback model ID here.
      // Send empty string and let the backend apply DEFAULT_WORKER_MODEL.
      // Hardcoding 'gemini-2.5-flash' here would bypass any backend config changes.
      model: agent.model || '',
        tools: agent.tools || [],
        temperature: agent.temperature ?? 0.7,
      };

      try {
        if (agent.agentId && !agent.agentId.startsWith('new_')) {
          // UPDATE existing agent
          await api.updateAgentConfig(token, companyId, agent.agentId, payload);
          showNotification('Agent configuration updated.', 'success');
        } else {
          // CREATE new agent
          const res = await api.createAgentConfig(token, companyId, payload);
          showNotification('Agent created successfully.', 'success');

          // Map temp ID to real ID in edges and layout
          const realId = res.agentId;
          const tempId = agent.agentId;

          if (tempId) {
            const newLayout = layout.map(l => l.id === tempId ? { ...l, id: realId } : l);
            const newEdges = edges.map(e => {
              let newE = { ...e };
              if (newE.source === tempId) newE.source = realId;
              if (newE.target === tempId) newE.target = realId;
              if (newE.id === `ceo-${tempId}`) newE.id = `ceo-${realId}`;
              return newE;
            });

            await api.updateCompany(token, companyId, { layout: newLayout, edges: newEdges });
            setLayout(newLayout);
            setEdges(newEdges);
          }
        }
        await loadData();
      } catch (err: any) {
        console.error('Agent update/create failed:', err);
        showNotification(`Failed: ${err.message}`, 'error');
      }
    },
    [token, companyId, loadData, layout, edges, showNotification]
  );

  // Delete agent
  const handleDeleteAgent = useCallback(
    async (agentId: string) => {
      if (!token || !companyId) return;
      if (agentId === 'ceo') {
        showNotification('The CEO node cannot be deleted. It is the system core.', 'error');
        return;
      }
      
      if (!window.confirm('Are you sure you want to delete this agent? All connections will be removed.')) return;

      try {
        // Clean up locally first for snappy UI
        const newEdges = edges.filter(e => e.source !== agentId && e.target !== agentId);
        const newLayout = layout.filter(l => l.id !== agentId);
        
        await api.deleteAgentConfig(token, companyId, agentId);
        await api.updateCompany(token, companyId, { 
          edges: newEdges, 
          layout: newLayout 
        });
        
        setEdges(newEdges);
        setLayout(newLayout);
        await loadData();
        showNotification('Agent and associated connections deleted.', 'success');
      } catch (err: any) {
        console.error('Failed to delete agent', err);
        showNotification(`Delete failed: ${err.message}`, 'error');
      }
    },
    [token, companyId, loadData, edges, layout, showNotification]
  );

  // ---------------------------------------------------------------------------
  // MCP SERVERS (Install / Uninstall)
  // ---------------------------------------------------------------------------
  const handleInstallMcp = async (serverName: string) => {
    if (!token || !companyId) return;
    try {
      const res = await api.installMcp(token, companyId, serverName);
      setInstalledMcps(res.mcpServers || []);
      showNotification(`Installed MCP server: ${serverName}`, 'success');
    } catch (err: any) {
      console.error('Failed to install MCP server:', err);
      showNotification(`Failed to install MCP server: ${err.message}`, 'error');
    }
  };

  const handleUninstallMcp = async (serverName: string) => {
    if (!token || !companyId) return;
    if (!window.confirm(`Remove MCP server "${serverName}"? This will affect all agents using it.`)) return;
    try {
      const res = await api.uninstallMcp(token, companyId, serverName);
      setInstalledMcps(res.mcpServers || []);
      showNotification(`Uninstalled MCP server: ${serverName}`, 'success');
    } catch (err: any) {
      console.error('Failed to uninstall MCP server:', err);
      showNotification(`Failed to uninstall MCP server: ${err.message}`, 'error');
    }
  };

  // Persistence fix: Store selected company
  useEffect(() => {
    if (companyId) {
      localStorage.setItem('adk_selected_company_id', companyId);
    }
  }, [companyId]);

  const handleSaveEdges = useCallback(async (newEdges: any[]) => {
    if (!token || !companyId) return;
    try {
      await api.updateCompany(token, companyId, { edges: newEdges });
      setEdges(newEdges);
    } catch (err) {
      console.error('Failed to save edges:', err);
    }
  }, [token, companyId]);

  const handleSaveNodesLayout = useCallback(async (newLayout: any[]) => {
    if (!token || !companyId) return;
    try {
      await api.updateCompany(token, companyId, { layout: newLayout });
      setLayout(newLayout);
    } catch (err) {
      console.error('Failed to save layout:', err);
    }
  }, [token, companyId]);
  const handleExport = useCallback(() => {
    const data = { companyConfig, agents };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${companyName.replace(/\s+/g, '_')}_config.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [companyConfig, agents, companyName]);

  const handleImport = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json,.yaml,.yml';
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        setLoading(true);
        const text = await file.text();
        const data = JSON.parse(text); // Basic JSON support
        
        if (data.companyConfig) {
          await api.updateCompany(token!, companyId, data.companyConfig);
        }
        if (data.agents && Array.isArray(data.agents)) {
          // Parallelize agent imports for better performance. Issue #Optimization.
          await Promise.all(data.agents.map((agent: any) => handleSaveAgent(agent)));
        }
        await loadData();
        showNotification('Configuration imported successfully', 'success');
      } catch (err: any) {
        console.error('Import failed', err);
        showNotification(`Import failed: ${err.message}`, 'error');
      } finally {
        setLoading(false);
      }
    };
    input.click();
  }, [token, companyId, handleSaveAgent, loadData, showNotification]);

  // No company selected
  if (!companyId) {
    return (
      <>
        <div className="page-header">
          <h1 style={{ fontSize: 'var(--font-size-2xl)' }}>Agent Studio</h1>
        </div>
        <div className="page-content">
          <div className="empty-state">
            <div className="empty-icon" style={{ fontSize: '4rem' }}>🎨</div>
            <h3>Visual Agent Designer</h3>
            <p>Select a company to design and orchestrate your AI agent team.</p>
            <Link to="/companies" className="btn btn-primary btn-lg">
              Go to Companies
            </Link>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="page-header">
        <div>
          <h1 style={{ fontSize: 'var(--font-size-2xl)' }}>
            🎨 Agent Studio
          </h1>
          <span
            style={{
              fontSize: 'var(--font-size-xs)',
              color: 'var(--color-text-tertiary)',
            }}
          >
            {companyName} • {agents.length} agents configured
          </span>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          {/* Import/Export */}
          <button className="btn btn-secondary btn-sm" onClick={handleImport} title="Import Config">
            📥 Import
          </button>
          <button className="btn btn-secondary btn-sm" onClick={handleExport} title="Export Config">
            📤 Export
          </button>

          {/* View toggle */}
          <div
            style={{
              display: 'flex',
              borderRadius: '8px',
              overflow: 'hidden',
              border: '1px solid rgba(255, 255, 255, 0.08)',
            }}
          >
            <button
              className={`btn btn-sm ${viewMode === 'graph' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setViewMode('graph')}
              style={{ borderRadius: '8px 0 0 8px', border: 'none' }}
              id="btn-view-graph"
            >
              📊 Graph
            </button>
            <button
              className={`btn btn-sm ${viewMode === 'list' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setViewMode('list')}
              style={{ borderRadius: '0 8px 8px 0', border: 'none' }}
              id="btn-view-list"
            >
              📋 List
            </button>
          </div>
          <button 
            className="btn btn-secondary" 
            title="Reflect & Sync Memory"
            id="btn-reflect"
            disabled={reflecting}
            onClick={async () => {
              if (!token || !companyId || reflecting) return;
              try {
                setReflecting(true);
                await api.triggerReflection(token, companyId);
                showNotification('Company memory reflection triggered.', 'success');
              } catch (e: any) {
                showNotification(`Reflection failed: ${e.message}`, 'error');
              } finally {
                setReflecting(false);
              }
            }}
            style={{ padding: '8px 12px' }}
          >
             {reflecting ? <div className="spinner-xs" /> : <Icons.Memory size={16} />}
          </button>
          <Link
            to={`/chat?company=${companyId}`}
            className="btn btn-primary"
            id="btn-test-chat"
          >
            💬 Test Chat
          </Link>
        </div>
      </div>

      <div className="page-content">
        {loading ? (
          <div className="flex items-center justify-center" style={{ padding: 'var(--space-12)' }}>
            <div className="spinner"><div className="spinner-dot"></div></div>
          </div>
        ) : viewMode === 'graph' ? (
          /* ============= VISUAL GRAPH CANVAS ============= */
          <AgentGraphCanvas
            agents={agents}
            companyName={companyName}
            companyConfig={companyConfig}
            installedMcps={installedMcps}
            onInstallMcp={handleInstallMcp}
            onUninstallMcp={handleUninstallMcp}
            onSaveAgent={handleSaveAgent}
            onDeleteAgent={handleDeleteAgent}
            initialEdges={edges}
            initialLayout={layout}
            onSaveEdges={handleSaveEdges}
            onSaveNodesLayout={handleSaveNodesLayout}
            onUpdateCompany={async (updates: any) => {
              if (!token || !companyId) return;
              try {
                // api.updateCompany uses camelCase keys which it maps to snake_case internally.
                await api.updateCompany(token, companyId, {
                  name: updates.name,
                  businessPlan: updates.business_plan,
                  ceoModel: updates.ceo_model,
                  ceoTemperature: updates.ceo_temperature,
                  ceoTools: updates.ceo_tools,
                });
                if (updates.name) setCompanyName(updates.name);
                showNotification('Company configuration saved.', 'success');
              } catch (err: any) {
                console.error('Failed to update company:', err);
                showNotification(`Failed to save: ${err.message}`, 'error');
              }
            }}
          />
        ) : (
          /* ============= LIST VIEW (fallback) ============= */
          <div className="modern-bento-grid">
            {agents.length === 0 ? (
              <div className="empty-state" style={{ gridColumn: '1 / -1' }}>
                <div className="empty-icon">🤖</div>
                <h3>No Agents Yet</h3>
                <p>Switch to Graph view and click "+ Add Agent" to start building your team.</p>
                <button
                  className="btn btn-primary btn-lg"
                  onClick={() => setViewMode('graph')}
                >
                  Open Graph View
                </button>
              </div>
            ) : (
              agents.map((agent) => (
                <div key={agent.agentId} className="card glass-card-premium" id={`agent-list-${agent.agentId}`} style={{ padding: '24px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '16px' }}>
                    <div
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: '14px',
                        background: 'var(--gradient-primary)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '18px',
                        fontWeight: 800,
                        color: '#fff',
                        boxShadow: '0 4px 12px rgba(26, 115, 232, 0.3)'
                      }}
                    >
                      {agent.name?.charAt(0)?.toUpperCase() || '?'}
                    </div>
                    <div>
                      <div className="card-title" style={{ margin: 0, fontSize: '16px', fontWeight: 700 }}>{agent.name}</div>
                      <div
                        style={{
                          fontSize: '11px',
                          color: 'var(--color-text-tertiary)',
                          fontFamily: 'var(--font-mono)',
                          marginTop: '2px',
                          opacity: 0.8
                        }}
                      >
                        {agent.model || 'gemini-2.5-flash'}
                      </div>
                    </div>
                  </div>
                  <p className="card-description" style={{ fontSize: '13px', lineHeight: 1.6, color: 'var(--color-text-secondary)', margin: 0 }}>
                    {agent.description || agent.instruction?.slice(0, 100) + '...' || 'Specialized agent configured for swarm tasks.'}
                  </p>
                  <div style={{ marginTop: '20px', display: 'flex', justifyContent: 'flex-end' }}>
                     <span className="badge badge-info" style={{ fontSize: '10px' }}>Active</span>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Floating Voice FAB */}
      {companyId && (
        <button
          className={`voice-fab-floating ${voiceActive ? 'active' : ''}`}
          id="btn-voice-fab-studio"
          title="Dante Voice Mode"
          onClick={async () => {
            if (!token) return;
            setVoiceActive(true);
            await danteLive.start(token, [], companyId);
          }}
        >
          <Icons.Voice size={24} />
        </button>
      )}

      {/* Voice Mode Overlay handled globally by App.tsx/ProtectedLayout */}
    </>
  );
}
