/**
 * AgentSidePanel — Properties panel for editing selected agent node.
 *
 * Shows when a node is selected on the graph canvas. Allows editing
 * name, instruction, model, and description.
 */

import { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../context/NotificationContext';
import { api } from '../lib/api';
import { Icons } from './Icons';
import type { AgentNodeData } from './AgentNodeComponent';

// ---------------------------------------------------------------------------
// Types for the canonical model/tool config served by /api/config/models
// Bug #9 Fix: These types mirror the backend response so we can validate the
// response shape before using it.
// ---------------------------------------------------------------------------
interface ModelDef {
  id: string;
  name: string;
  category: string;
  desc: string;
  pricing?: { input: number; output: number } | null;
}

interface ToolDef {
  id: string;
  label: string;
  description: string;
}

interface ModelConfig {
  models: ModelDef[];
  tools: ToolDef[];
  defaultCeoModel: string;
  defaultWorkerModel: string;
}

// ---------------------------------------------------------------------------
// useModelConfig — fetches the authoritative registry from the backend.
// Falls back to empty arrays while loading so the UI renders immediately.
// No auth required since /api/config/models is public static config.
// ---------------------------------------------------------------------------
function useModelConfig(): ModelConfig & { loading: boolean } {
  const [config, setConfig] = useState<ModelConfig>({
    models: [],
    tools: [],
    // F-1 FIX: Use empty strings, not legacy model IDs.
    // Stale defaults ('gemini-2.5-pro') flash in the dropdown before the API
    // resolves and can be accidentally saved to Firestore by fast users.
    defaultCeoModel: '',
    defaultWorkerModel: '',
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    api.getModelConfig()
      .then(data => {
        if (!cancelled) setConfig(data as any);
      })
      .catch(err => {
        console.warn('[AgentSidePanel] Failed to load model config:', err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  return { ...config, loading };
}


interface AgentSidePanelProps {
  nodeData: AgentNodeData | null;
  installedMcps?: any[];
  onUpdate: (data: Partial<AgentNodeData>) => Promise<void> | void;
  onDelete: () => void;
  onClose: () => void;
}

// Bug #9 Fix: AVAILABLE_MODELS and DEFAULT_TOOLS are no longer hardcoded constants.
// They are now fetched dynamically from /api/config/models via useModelConfig().
// This ensures frontend and backend always share the same model list and pricing.
// Icons are applied client-side based on the model's category field.

/** Map model category → icon component. Kept client-side for UI rendering only. */
const CATEGORY_ICON: Record<string, React.FC<any>> = {
  Google: Icons.Gemini,
  Anthropic: Icons.Claude,
  OpenAI: Icons.OpenAI,
  Meta: Icons.Activity,
  Mistral: Icons.Activity,
  DeepSeek: Icons.DeepSeek,
};

export function AgentSidePanel({ nodeData, installedMcps = [], onUpdate, onDelete, onClose }: AgentSidePanelProps) {
  // Bug #9 Fix: fetch model/tool catalogue from backend on mount
  const { models: remoteModels, tools: remoteTools, defaultWorkerModel } = useModelConfig();

  const [name, setName] = useState('');
  const [instruction, setInstruction] = useState('');
  const [description, setDescription] = useState('');
  // F-2 FIX: useState only uses its arg as the INITIAL value — it won't
  // re-sync when defaultWorkerModel resolves from the API. Start empty and
  // sync via useEffect below so the dropdown always reflects the live config.
  const [model, setModel] = useState('');
  const [isModelDropdownOpen, setIsModelDropdownOpen] = useState(false);
  const [temperature, setTemperature] = useState<number>(0.7);
  const [selectedTools, setSelectedTools] = useState<string[]>(['web_browse', 'search_company_brain', 'search_company_memory']);
  const [isSaving, setIsSaving] = useState(false);
  const { token } = useAuth();
  const { showNotification } = useNotification();
  const [isRefining, setIsRefining] = useState(false);
  const [selectedModelCategory, setSelectedModelCategory] = useState('Google');

  // Enrich remote models with client-side icon mapping
  const AVAILABLE_MODELS = useMemo(() =>
    remoteModels.map(m => ({ ...m, icon: CATEGORY_ICON[m.category] ?? Icons.Activity })),
    [remoteModels]
  );

  const modelCategories = useMemo(() => {
    return Array.from(new Set(AVAILABLE_MODELS.map(m => m.category)));
  }, [AVAILABLE_MODELS]);

  const availableTools = useMemo(() => {
    // Bug #9 Fix: base list comes from the backend registry; MCPs are still appended locally.
    const base = remoteTools.map(t => ({ ...t, category: 'Tool', icon: Icons.Activity }));
    installedMcps.forEach(mcp => {
      base.push({
        id: `mcp_${mcp.name}`,
        label: `MCP: ${mcp.name}`,
        description: `External capability plugin`,
        category: 'Plugins',
        icon: Icons.Activity,
      });
    });
    return base;
  }, [remoteTools, installedMcps]);

  const toolCategories = useMemo(() => {
    type ToolEntry = typeof availableTools[number];
    const cats: Record<string, ToolEntry[]> = {};
    availableTools.forEach(tool => {
      if (!cats[tool.category]) cats[tool.category] = [];
      cats[tool.category].push(tool);
    });
    return cats;
  }, [availableTools]);

  // F-2 FIX: Sync model state once the remote config resolves.
  // This handles the case where the panel mounts before GET /api/config/models
  // returns. Without this, model stays '' and the backend receives an empty string.
  useEffect(() => {
    if (defaultWorkerModel && !model) {
      setModel(defaultWorkerModel);
    }
  }, [defaultWorkerModel]); // eslint-disable-line react-hooks/exhaustive-deps

  // F-3 + F-7 FIX:
  //   F-3: Use defaultWorkerModel (config-driven) instead of hardcoded 'gemini-2.5-flash'.
  //   F-7: Add AVAILABLE_MODELS + defaultWorkerModel to deps so the category tab
  //        updates correctly when the config API resolves after the panel opens.
  useEffect(() => {
    if (nodeData) {
      setName(nodeData.name || '');
      setInstruction(nodeData.instruction || '');
      setDescription(nodeData.description || '');
      setModel(nodeData.model || defaultWorkerModel || ''); // F-3 fix
      setSelectedTools(nodeData.tools || ['web_browse', 'search_company_brain', 'search_company_memory']);
      setTemperature(nodeData.temperature ?? 0.7);

      const currentModel = AVAILABLE_MODELS.find(m => m.id === (nodeData.model || defaultWorkerModel));
      if (currentModel) setSelectedModelCategory(currentModel.category);
    }
  }, [nodeData, AVAILABLE_MODELS, defaultWorkerModel]); // F-7 fix: full dep list

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.model-selector-container')) {
        setIsModelDropdownOpen(false);
      }
    };

    if (isModelDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isModelDropdownOpen]);

  if (!nodeData) return null;

  const isCeo = nodeData.agentType === 'ceo';
  const currentModelObj = AVAILABLE_MODELS.find(m => m.id === model) || AVAILABLE_MODELS[0];

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onUpdate({
        name: name.replace(/[^a-zA-Z0-9_]/g, '_'),
        instruction,
        description,
        model,
        tools: selectedTools,
        temperature,
      });
      showNotification('Agent updated', 'success');
    } catch (err: any) {
      showNotification(`Update failed: ${err.message}`, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const toggleTool = (toolId: string) => {
    setSelectedTools(prev => 
      prev.includes(toolId) ? prev.filter(t => t !== toolId) : [...prev, toolId]
    );
  };

  return (
    <div className="agent-side-panel slide-in-right dante-glass" style={{ width: '420px', padding: '32px', borderLeft: '1px solid rgba(255,255,255,0.05)', boxShadow: '-10px 0 30px rgba(0,0,0,0.2)' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px' }}>
        <div>
          <div style={{ fontSize: '10px', fontWeight: 900, color: 'var(--color-accent-primary)', textTransform: 'uppercase', letterSpacing: '0.15em', marginBottom: '4px', opacity: 0.8 }}>
            {isCeo ? 'Neural Authority' : 'Sub-Agent Logic'}
          </div>
          <h3 style={{ margin: 0, fontSize: '24px', fontWeight: 800, color: '#fff', letterSpacing: '-0.03em' }}>
            {isCeo ? 'CEO Control' : 'Agent Profile'}
          </h3>
        </div>
        <button
          onClick={onClose}
          className="utility-btn"
          style={{ width: '40px', height: '40px', borderRadius: '12px' }}
        >
          <Icons.Dashboard size={18} style={{ transform: 'rotate(45deg)' }} />
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '32px', flex: 1, overflowY: 'auto', marginRight: '-20px', paddingRight: '20px' }}>
        {/* Name & Description */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div className="input-group">
            <label className="side-panel-label" style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: '10px', display: 'block', opacity: 0.5 }}>Identity Signature</label>
            <input
              className="input dante-glass"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Swarm_Leader"
              style={{ width: '100%', height: '48px', borderRadius: '14px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.05)', fontWeight: 600 }}
            />
          </div>

          {!isCeo && (
            <div className="input-group">
              <label className="side-panel-label" style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: '10px', display: 'block', opacity: 0.5 }}>Core Objective</label>
              <input
                className="input dante-glass"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Agent's primary directive..."
                style={{ width: '100%', height: '48px', borderRadius: '14px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.05)', fontSize: '13px', fontWeight: 500 }}
              />
            </div>
          )}
        </div>

        {/* Model Selection */}
        <div className="input-group">
          <label className="side-panel-label" style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: '10px', display: 'block', opacity: 0.5 }}>Cognitive Engine</label>
          <div className="model-selector-container">
            <button
              className="model-dropdown-trigger dante-glass"
              onClick={() => setIsModelDropdownOpen(!isModelDropdownOpen)}
              style={{ width: '100%', height: '64px', borderRadius: '16px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(168, 199, 250, 0.15)', display: 'flex', alignItems: 'center', padding: '0 20px', gap: '16px' }}
            >
              <div style={{ width: '32px', height: '32px', background: 'rgba(26, 115, 232, 0.1)', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <currentModelObj.icon size={18} style={{ color: 'var(--color-accent-primary)' }} />
              </div>
              <div style={{ flex: 1, textAlign: 'left' }}>
                <div className="model-name" style={{ fontSize: '14px', fontWeight: 700, color: '#fff' }}>{currentModelObj.name}</div>
                <div className="model-desc" style={{ fontSize: '10px', fontWeight: 600, opacity: 0.4 }}>{currentModelObj.category} · v1.2</div>
              </div>
              <Icons.Dashboard size={14} style={{ transform: isModelDropdownOpen ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)', opacity: 0.5 }} />
            </button>

            {isModelDropdownOpen && (
              <div
                className="card glass-card-premium"
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 12px)',
                  left: 0,
                  right: 0,
                  background: 'rgba(10, 14, 26, 0.95)',
                  backdropFilter: 'blur(30px)',
                  border: '1px solid rgba(255,255,255,0.1)',
                  borderRadius: '24px',
                  boxShadow: '0 20px 40px rgba(0,0,0,0.5)',
                  zIndex: 1000,
                  padding: '24px',
                }}
              >
                <div className="model-categories-tabs" style={{ marginBottom: '20px', background: 'rgba(255,255,255,0.03)', padding: '4px', borderRadius: '12px' }}>
                  {modelCategories.map(cat => (
                    <button
                      key={cat}
                      className={`model-category-tab ${selectedModelCategory === cat ? 'active' : ''}`}
                      onClick={() => setSelectedModelCategory(cat)}
                      style={{ fontSize: '11px', fontWeight: 700, borderRadius: '8px' }}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="model-grid" style={{ display: 'grid', gap: '10px', maxHeight: '300px', overflowY: 'auto' }}>
                  {AVAILABLE_MODELS.filter(m => m.category === selectedModelCategory).map(m => (
                    <div
                      key={m.id}
                      className={`model-card ${model === m.id ? 'active' : ''}`}
                      onClick={() => { setModel(m.id); setIsModelDropdownOpen(false); }}
                      style={{ padding: '12px', borderRadius: '14px' }}
                    >
                      <div className="model-card-header" style={{ marginBottom: '4px' }}>
                        <m.icon size={16} />
                        <span className="model-name" style={{ fontWeight: 700 }}>{m.name}</span>
                      </div>
                      <div className="model-desc" style={{ fontSize: '10px', opacity: 0.5 }}>{m.desc}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Temperature */}
        <div className="input-group">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <label className="side-panel-label" style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.1em', opacity: 0.5 }}>Creativity Matrix</label>
            <span style={{ fontSize: '11px', color: 'var(--color-accent-primary)', fontWeight: 800, background: 'rgba(26, 115, 232, 0.1)', padding: '2px 8px', borderRadius: '6px' }}>{temperature.toFixed(1)}</span>
          </div>
          <input
            type="range"
            min="0"
            max="1"
            step="0.1"
            value={temperature}
            onChange={(e) => setTemperature(parseFloat(e.target.value))}
            style={{ width: '100%', accentColor: 'var(--color-accent-primary)' }}
          />
        </div>

        {/* Directives */}
        <div className="input-group">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <label className="side-panel-label" style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.1em', opacity: 0.5 }}>Operational Directives</label>
            <button 
              className="utility-btn-mini" 
              style={{ width: 'auto', padding: '4px 12px', fontSize: '10px', borderRadius: '8px' }}
              disabled={isRefining}
              onClick={async () => {
                if (!instruction.trim() || !token) return;
                setIsRefining(true);
                try {
                  const res = await api.refineInstruction(token, { instruction, role: name, model });
                  if (res.refined) {
                    setInstruction(res.refined);
                    showNotification('Instruction refined successfully', 'success');
                  }
                } catch (err: any) {
                  showNotification(`Refinement failed: ${err.message}`, 'error');
                } finally {
                  setIsRefining(false);
                }
              }}
            >
              {isRefining ? 'Refining...' : '✨ Auto-Refine'}
            </button>
          </div>
          <textarea
            className="input dante-glass"
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="Define the agent's persona and constraints..."
            rows={10}
            style={{ width: '100%', borderRadius: '16px', padding: '16px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.05)', fontSize: '13px', lineHeight: 1.6, color: 'rgba(255,255,255,0.8)', filter: isRefining ? 'blur(4px)' : 'none', transition: 'filter 0.3s' }}
          />
        </div>

        {/* Capabilities (Categorized Tools) */}
        <div className="input-group">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
            <label className="side-panel-label" style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.1em', opacity: 0.5 }}>Active Capabilities</label>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button className="btn-text" style={{ fontSize: '10px', fontWeight: 700 }} onClick={() => setSelectedTools(availableTools.map(t => t.id))}>Select All</button>
              <button className="btn-text" style={{ fontSize: '10px', fontWeight: 700 }} onClick={() => setSelectedTools([])}>Clear</button>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
            {Object.entries(toolCategories).map(([category, tools]) => (
              <div key={category} className="tool-category-section">
                <div className="tool-category-header" style={{ marginBottom: '12px' }}>
                  <div style={{ width: '3px', height: '12px', background: 'var(--color-accent-primary)', borderRadius: '2px' }} />
                  <h4 style={{ fontSize: '12px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{category}</h4>
                </div>
                <div className="tool-items-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                  {tools.map(tool => {
                    const isActive = selectedTools.includes(tool.id);
                    return (
                      <div
                        key={tool.id}
                        className={`tool-checkbox-card ${isActive ? 'active' : ''}`}
                        onClick={() => toggleTool(tool.id)}
                        style={{ padding: '12px', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.03)' }}
                      >
                        <div className="tool-icon-wrapper" style={{ width: '24px', height: '24px', borderRadius: '6px' }}>
                          <tool.icon size={14} />
                        </div>
                        <div className="tool-label" style={{ fontSize: '11px', fontWeight: 600 }}>{tool.label}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Footer Actions */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '32px', paddingTop: '24px', borderTop: '1px solid rgba(255,255,255,0.05)' }}>
        <button 
          className="btn btn-primary" 
          onClick={handleSave} 
          disabled={isSaving}
          style={{ width: '100%', height: '52px', fontSize: '14px', borderRadius: '14px', fontWeight: 700, boxShadow: '0 8px 24px rgba(26, 115, 232, 0.25)' }}
        >
          {isSaving ? 'Syncing Neural Pathways...' : 'Save Agent configuration'}
        </button>
        {!isCeo && (
          <button
            className="btn-text"
            onClick={onDelete}
            style={{ color: '#ef4444', fontSize: '11px', fontWeight: 700, textAlign: 'center', opacity: 0.6, letterSpacing: '0.05em' }}
          >
            DECOMMISSION SUB-AGENT
          </button>
        )}
      </div>
    </div>
  );
}
