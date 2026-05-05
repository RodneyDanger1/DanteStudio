/**
 * AgentGraphCanvas — React Flow drag-and-drop agent orchestration canvas.
 *
 * This is the core visual component that transforms the app from a "form
 * manager" into a true Agent Studio. Agents are nodes, orchestration paths
 * are edges, and the CEO is the root node.
 *
 * Uses @xyflow/react (React Flow v12) for the canvas.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ReactFlow,
  type Node,
  type Edge,
  type Connection,
  type NodeTypes,
  addEdge,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Panel,
  MarkerType,
  useNodesState,
  useEdgesState,
} from '@xyflow/react';

import AgentNodeComponent, { type AgentNodeData } from './AgentNodeComponent';
import { AgentSidePanel } from './AgentSidePanel';
import { Icons } from './Icons';
import { useNotification } from '../context/NotificationContext';

interface AgentGraphCanvasProps {
  agents: Array<{
    agentId: string;
    name: string;
    instruction: string;
    description?: string;
    model?: string;
  }>;
  companyName: string;
  companyConfig?: any;
  onSaveAgent: (agent: {
    name: string;
    instruction: string;
    description: string;
    model: string;
    agentId?: string;
    tools?: string[];
    temperature?: number;
  }) => Promise<void>;
  onDeleteAgent: (agentId: string) => Promise<void>;
  initialEdges?: Edge[];
  initialLayout?: Array<{ id: string, position: { x: number, y: number } }>;
  installedMcps?: any[];
  onSaveEdges?: (edges: Edge[]) => Promise<void>;
  onSaveNodesLayout?: (layout: Array<{ id: string, position: { x: number, y: number } }>) => Promise<void>;
  onUpdateCompany?: (updates: { name?: string; business_plan?: string; ceo_model?: string; ceo_temperature?: number; ceo_tools?: string[] }) => Promise<void>;
  onInstallMcp?: (serverName: string) => Promise<void>;
  onUninstallMcp?: (serverName: string) => Promise<void>;
}

// Define the CEO node that always exists
function createCeoNode(companyName: string, agent?: any): Node {
  return {
    id: 'ceo',
    type: 'agentNode',
    position: { x: 350, y: 40 },
    data: {
      name: 'CEO',
      instruction: (agent as any)?.instruction || `You are the CEO of ${companyName}. Orchestrate all workers.`,
      model: (agent as any)?.model || 'gemini-2.5-pro',
      description: (agent as any)?.description || `CEO of ${companyName}`,
      agentType: 'ceo',
      status: 'active',
      tools: (agent as any)?.tools || [],
      temperature: (agent as any)?.temperature || 0.7,
    } satisfies AgentNodeData,
  };
}

function agentToNode(agent: AgentGraphCanvasProps['agents'][0], index: number): Node {
  const col = index % 3;
  const row = Math.floor(index / 3);
  return {
    id: agent.agentId,
    type: 'agentNode',
    position: {
      x: 120 + col * 280,
      y: 220 + row * 200,
    },
    data: {
      name: agent.name,
      instruction: agent.instruction,
      model: agent.model || 'gemini-2.5-flash',
      description: agent.description || '',
      agentType: 'worker',
      status: 'idle',
      agentId: agent.agentId,
      tools: (agent as any).tools,
      temperature: (agent as any).temperature,
    } satisfies AgentNodeData,
  };
}

export function AgentGraphCanvas({
  agents,
  companyName,
  companyConfig,
  onSaveAgent,
  onDeleteAgent,
  initialEdges,
  initialLayout,
  installedMcps,
  onInstallMcp,
  onSaveEdges,
  onSaveNodesLayout,
  onUpdateCompany,
  onUninstallMcp,
}: AgentGraphCanvasProps) {
  const { showNotification } = useNotification();
  const nodeTypes: NodeTypes = useMemo(
    () => ({ agentNode: AgentNodeComponent as any }),
    []
  );

  // Build initial nodes from agents
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [mcpModal, setMcpModal] = useState<{ isOpen: boolean; url: string; error?: string }>({
    isOpen: false,
    url: '',
  });

  // Initialize from props
  useEffect(() => {
    // Map company config fields back to the CEO agent properties format
    const ceoData = companyConfig ? {
      instruction: companyConfig.business_plan,
      model: companyConfig.ceo_model,
      temperature: companyConfig.ceo_temperature,
      tools: companyConfig.ceo_tools,
    } : undefined;
    
    const ceoNode = createCeoNode(companyName, ceoData);
    const workerNodes = agents.map((a, i) => agentToNode(a, i));

    let allNodes = [ceoNode, ...workerNodes];

    // Merge saved positions if they exist
    if (initialLayout && initialLayout.length > 0) {
      allNodes = allNodes.map((n) => {
        const savedPos = initialLayout.find((l) => l.id === n.id);
        if (savedPos) {
          return { ...n, position: savedPos.position };
        }
        return n;
      });
    }

    setNodes((currentNodes) => {
      const existingNodesMap = new Map(currentNodes.map(n => [n.id, n]));
      return allNodes.map(n => {
        if (existingNodesMap.has(n.id)) {
           const existing = existingNodesMap.get(n.id)!;
           // Preserve user-dragged coordinates and local UI state during Firestore streams
           return { ...n, position: existing.position, selected: existing.selected, dragging: existing.dragging };
        }
        return n;
      });
    });

    if (initialEdges && initialEdges.length > 0) {
      setEdges((currentEdges) => {
         // Deep compare edges to prevent jitter
         if (JSON.stringify(currentEdges) === JSON.stringify(initialEdges)) return currentEdges;
         return initialEdges;
      });
    } else {
      // Auto-create edges from CEO to all workers
      const autoEdges: Edge[] = workerNodes.map((n) => ({
        id: `ceo-${n.id}`,
        source: 'ceo',
        target: n.id,
        label: 'Orchestrates',
        labelStyle: { fill: 'var(--color-text-tertiary)', fontSize: '10px', fontWeight: 500 },
        labelBgStyle: { fill: 'var(--color-bg-primary)', fillOpacity: 0.8 },
        animated: true,
        style: {
          stroke: 'rgba(168, 199, 250, 0.4)',
          strokeWidth: 2,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 15,
          height: 15,
          color: 'rgba(168, 199, 250, 0.4)',
        },
      }));
      setEdges((currentEdges) => {
         // Only overwrite if it's completely empty or we are forcing an auto-layout
         if (currentEdges.length > 0) return currentEdges;
         return autoEdges;
      });
    }
  }, [agents, companyName, companyConfig, initialEdges, initialLayout]);

  const onConnect = useCallback(
    (connection: Connection) => {
      // Prevent cycles. Issue #155.
      const isCycle = (source: string, target: string, edges: Edge[]): boolean => {
        const adj = new Map<string, string[]>();
        edges.forEach(e => {
          if (!adj.has(e.source)) adj.set(e.source, []);
          adj.get(e.source)!.push(e.target);
        });
        
        const visited = new Set<string>();
        const stack = [target];
        while (stack.length > 0) {
          const curr = stack.pop()!;
          if (curr === source) return true;
          if (!visited.has(curr)) {
            visited.add(curr);
            (adj.get(curr) || []).forEach(child => stack.push(child));
          }
        }
        return false;
      };

      setEdges((eds) => {
        if (isCycle(connection.source!, connection.target!, eds)) {
          console.error("Cycle detected! Agents cannot depend on each other recursively.");
          alert("Circular dependency detected! Agent A cannot depend on Agent B if Agent B depends on Agent A.");
          return eds;
        }

        const newEdges = addEdge(
          {
            ...connection,
            animated: true,
            style: { stroke: 'rgba(99, 102, 241, 0.5)', strokeWidth: 2 },
          },
          eds
        );
        if (onSaveEdges) {
          onSaveEdges(newEdges);
        }
        return newEdges;
      });
    },
    [onSaveEdges]
  );

  // Node selection and deletion
  const onNodeClick = useCallback((_: React.MouseEvent, node: Node) => {
    setSelectedNodeId(node.id);
  }, []);

  const onNodesDelete = useCallback((deleted: Node[]) => {
    setEdges((eds) => {
      const deletedIds = new Set(deleted.map(n => n.id));
      const remainingEdges = eds.filter(e => !deletedIds.has(e.source) && !deletedIds.has(e.target));
      if (onSaveEdges) onSaveEdges(remainingEdges);
      return remainingEdges;
    });
    // If deleted node was an actual agent, let the parent know
    deleted.forEach(node => {
        if (node.id !== 'ceo' && !node.id.startsWith('new_')) {
            onDeleteAgent?.(node.id);
        }
    });
  }, [onSaveEdges, onDeleteAgent]);

  const onPaneClick = useCallback(() => {
    setSelectedNodeId(null);
  }, []);

  const onNodeDragStop = useCallback(
    (_: React.MouseEvent, __: Node, currentNodes: Node[]) => {
      if (onSaveNodesLayout) {
        onSaveNodesLayout(
          currentNodes.map((n) => ({ id: n.id, position: n.position }))
        );
      }
    },
    [onSaveNodesLayout]
  );

  // Get selected node data
  const selectedNode = nodes.find((n) => n.id === selectedNodeId);
  const selectedNodeData = selectedNode?.data as AgentNodeData | undefined;

  // Auto-layout trigger
  const handleAutoLayout = useCallback(() => {
    const ceoNode = nodes.find((n: Node) => n.id === 'ceo');
    if (!ceoNode) return;

    const workerNodes = nodes.filter((n: Node) => n.id !== 'ceo');
    const newNodes = [
      { ...ceoNode, position: { x: 350, y: 40 } },
      ...workerNodes.map((n: Node, i: number) => {
        const col = i % 3;
        const row = Math.floor(i / 3);
        return {
          ...n,
          position: {
            x: 120 + col * 280,
            y: 220 + row * 220,
          }
        };
      })
    ];
    setNodes(newNodes);
    if (onSaveNodesLayout) {
      onSaveNodesLayout(newNodes.map(n => ({ id: n.id, position: n.position })));
    }
    showNotification('Swarm layout optimized.', 'info');
  }, [nodes, onSaveNodesLayout, showNotification, setNodes]);

  // Add new agent node
  const handleAddAgent = useCallback(() => {
    const newId = `new_${Date.now()}`;
    const existingWorkers = nodes.filter((n: Node) => n.id !== 'ceo');
    const col = existingWorkers.length % 3;
    const row = Math.floor(existingWorkers.length / 3);

    const newNode: Node = {
      id: newId,
      type: 'agentNode',
      position: {
        x: 120 + col * 280,
        y: 220 + row * 200,
      },
      data: {
        name: 'new_agent',
        instruction: '',
        model: 'gemini-2.5-flash',
        description: '',
        agentType: 'new',
        status: 'idle',
      } satisfies AgentNodeData,
    };

    setNodes((nds: Node[]) => [...nds, newNode]);

    // Auto-connect to CEO
    setEdges((eds: Edge[]) => [
      ...eds,
      {
        id: `ceo-${newId}`,
        source: 'ceo',
        target: newId,
        animated: true,
        style: { stroke: 'rgba(99, 102, 241, 0.5)', strokeWidth: 2 },
      },
    ]);

    setSelectedNodeId(newId);
  }, [nodes, setNodes, setEdges]);

  // Update selected node
  const handleUpdateNode = useCallback(
    async (updates: Partial<AgentNodeData>) => {
      if (!selectedNodeId) return;

      setNodes((nds: Node[]) =>
        nds.map((n: Node) => {
          if (n.id === selectedNodeId) {
            const currentData = n.data as unknown as AgentNodeData;
            const updatedData = { 
              ...currentData, 
              ...updates, 
              agentType: currentData.agentType === 'new' ? 'worker' : currentData.agentType 
            };
            
            // Trigger backend save with the FRESH data
            if (selectedNodeId !== 'ceo') {
              onSaveAgent({
                name: updatedData.name,
                instruction: updatedData.instruction,
                description: updatedData.description || '',
                model: updatedData.model || 'gemini-2.5-flash',
                agentId: selectedNodeId,
                tools: updatedData.tools,
                temperature: updatedData.temperature,
              }).catch(err => console.error('Failed to save agent:', err));
            } else if (onUpdateCompany) {
              // SAVE CEO change to company config
              onUpdateCompany({
                business_plan: updatedData.instruction,
                ceo_model: updatedData.model,
                ceo_temperature: updatedData.temperature,
                ceo_tools: updatedData.tools,
              }).catch(err => console.error('Failed to save CEO instructions:', err));
            }
            
            return { ...n, data: updatedData };
          }
          return n;
        })
      );
    },
    [selectedNodeId, onSaveAgent, onUpdateCompany, setNodes]
  );

  // Delete selected node
  const handleDeleteNode = useCallback(async () => {
    if (!selectedNodeId || selectedNodeId === 'ceo') return;

    const nodeData = nodes.find((n: Node) => n.id === selectedNodeId)?.data as AgentNodeData | undefined;
    if (nodeData?.agentId) {
      try {
        await onDeleteAgent(nodeData.agentId);
      } catch (err) {
        console.error('Failed to delete agent:', err);
      }
    }

    setNodes((nds: Node[]) => nds.filter((n: Node) => n.id !== selectedNodeId));
    setEdges((eds: Edge[]) => {
      const remainingEdges = eds.filter((e: Edge) => e.source !== selectedNodeId && e.target !== selectedNodeId);
      if (onSaveEdges) onSaveEdges(remainingEdges);
      return remainingEdges;
    });
    setSelectedNodeId(null);
  }, [selectedNodeId, nodes, onDeleteAgent, onSaveEdges, setNodes, setEdges]);

  const handleInstallMcp = () => {
    setMcpModal({ isOpen: true, url: '', error: undefined });
  };

  const confirmInstallMcp = async () => {
    if (!mcpModal.url) {
      setMcpModal(prev => ({ ...prev, error: 'Please enter a valid URL or command' }));
      return;
    }

    try {
      if (onInstallMcp) {
        await onInstallMcp(mcpModal.url);
        setMcpModal({ isOpen: false, url: '' });
        showNotification('MCP Server installation started', 'success');
      }
    } catch (err: any) {
      setMcpModal(prev => ({ ...prev, error: err.message || 'Installation failed' }));
    }
  };

  return (
    <div
      style={{
        width: '100%',
        height: 'calc(100vh - 180px)',
        minHeight: '600px',
        borderRadius: '32px',
        overflow: 'hidden',
        border: '1px solid rgba(255, 255, 255, 0.05)',
        background: 'radial-gradient(circle at center, #101420 0%, #05070a 100%)',
        position: 'relative',
        boxShadow: 'inset 0 0 100px rgba(0,0,0,0.5)'
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeClick={onNodeClick}
        onNodeDragStop={onNodeDragStop}
        onPaneClick={onPaneClick}
        onNodesDelete={onNodesDelete}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.3 }}
        minZoom={0.05}
        maxZoom={4}
        defaultEdgeOptions={{
          animated: true,
          style: { stroke: 'rgba(66, 133, 244, 0.3)', strokeWidth: 2 },
          markerEnd: { type: MarkerType.ArrowClosed, color: 'rgba(66, 133, 244, 0.3)', width: 20, height: 20 },
        }}
        proOptions={{ hideAttribution: true }}
        style={{ background: 'transparent' }}
      >
        <Background
          variant={BackgroundVariant.Lines}
          gap={40}
          size={1}
          color="rgba(66, 133, 244, 0.04)"
        />
        <Background
          variant={BackgroundVariant.Dots}
          gap={20}
          size={1}
          color="rgba(66, 133, 244, 0.08)"
          style={{ opacity: 0.5 }}
        />

        <Controls
          showInteractive={false}
          style={{
            background: 'rgba(10, 14, 26, 0.8)',
            backdropFilter: 'blur(10px)',
            borderRadius: '16px',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
            padding: '4px'
          }}
        />

        <MiniMap
          style={{
            background: 'rgba(10, 14, 26, 0.8)',
            backdropFilter: 'blur(10px)',
            borderRadius: '20px',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
            overflow: 'hidden'
          }}
          nodeColor={(n) => {
            const d = n.data as unknown as AgentNodeData;
            if (d.agentType === 'ceo') return '#4285f4';
            if (d.status === 'active') return '#34a853';
            if (d.status === 'error') return '#ea4335';
            return 'rgba(255,255,255,0.1)';
          }}
          maskColor="rgba(0, 0, 0, 0.6)"
          zoomable
          pannable
        />

        {/* Floating toolbar */}
        <Panel position="top-left" style={{ margin: '24px' }}>
          <div
            className="dante-glass"
            style={{
              display: 'flex',
              gap: '16px',
              padding: '10px 20px',
              background: 'rgba(10, 14, 26, 0.8)',
              backdropFilter: 'blur(20px)',
              borderRadius: '20px',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              boxShadow: '0 16px 40px rgba(0,0,0,0.5)',
              alignItems: 'center'
            }}
          >
            <button
              className="btn btn-primary"
              onClick={handleAddAgent}
              id="btn-add-agent-node"
              style={{ display: 'flex', alignItems: 'center', gap: '10px', height: '44px', padding: '0 20px', borderRadius: '12px', fontSize: '13px', fontWeight: 800 }}
            >
              <Icons.Studio size={18} /> INITIALIZE AGENT
            </button>
            <button
              className="btn btn-secondary"
              onClick={handleAutoLayout}
              id="btn-optimize-layout"
              style={{ height: '44px', padding: '0 20px', borderRadius: '12px', fontSize: '13px', fontWeight: 800 }}
            >
              ✨ OPTIMIZE SWARM
            </button>
            
            <div style={{ width: '1px', height: '24px', background: 'rgba(255,255,255,0.1)' }} />

            <div style={{ display: 'flex', gap: '8px' }}>
              {onInstallMcp && (
                <button
                  className="utility-btn"
                  onClick={handleInstallMcp}
                  title="Add MCP Server"
                  style={{ width: '44px', height: '44px', borderRadius: '12px' }}
                >
                  🔌
                </button>
              )}
              {onUninstallMcp && installedMcps && installedMcps.length > 0 && (
                <button
                  className="utility-btn"
                  onClick={() => {
                    const options = installedMcps.map((m: any) => m.name || m).join('\n');
                    const name = window.prompt(`Remove which MCP server?\n\nInstalled:\n${options}`);
                    if (name && name.trim()) {
                      onUninstallMcp(name.trim()).catch(console.error);
                    }
                  }}
                  title="Remove MCP Server"
                  style={{ width: '44px', height: '44px', borderRadius: '12px', color: '#ea4335' }}
                >
                  🗑️
                </button>
              )}
            </div>

            <div style={{ width: '1px', height: '24px', background: 'rgba(255,255,255,0.1)' }} />

            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '9px', fontWeight: 900, color: 'var(--color-accent-primary)', textTransform: 'uppercase', letterSpacing: '0.1em' }}>Orchestration Hub</div>
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'rgba(255,255,255,0.5)' }}>
                {nodes.length - 1} NODES • {edges.length} LINKS
              </div>
            </div>
          </div>
        </Panel>

        <Panel position="bottom-center" style={{ marginBottom: '24px' }}>
          <div
            style={{
              padding: '8px 24px',
              background: 'rgba(10, 14, 26, 0.6)',
              backdropFilter: 'blur(10px)',
              borderRadius: '30px',
              border: '1px solid rgba(255, 255, 255, 0.05)',
              fontSize: '11px',
              fontWeight: 700,
              color: 'rgba(255,255,255,0.4)',
              letterSpacing: '0.05em',
              textTransform: 'uppercase'
            }}
          >
            Drag agents • Connect handles • Click to configure neural logic
          </div>
        </Panel>
      </ReactFlow>

      {/* Custom MCP Modal */}
      {mcpModal.isOpen && (
        <div className="modal-overlay dante-glass" style={{
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.85)',
          backdropFilter: 'blur(15px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          animation: 'fadeIn 0.3s cubic-bezier(0.16, 1, 0.3, 1)'
        }}>
          <div className="modal-content glass-card-premium dante-glass" style={{
            background: 'rgba(10, 14, 26, 0.95)',
            border: '1px solid rgba(255,255,255,0.1)',
            borderRadius: '32px',
            padding: '40px',
            width: '480px',
            boxShadow: '0 32px 80px rgba(0,0,0,0.7)',
            position: 'relative'
          }}>
            <button 
              className="utility-btn-mini"
              onClick={() => setMcpModal({ isOpen: false, url: '' })}
              style={{ position: 'absolute', top: '24px', right: '24px', width: '36px', height: '36px' }}
            >
              &times;
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: '20px', marginBottom: '32px' }}>
              <div className="pulse-dante" style={{
                width: '56px',
                height: '56px',
                borderRadius: '16px',
                background: 'var(--color-accent-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'white',
                boxShadow: '0 0 20px rgba(66, 133, 244, 0.4)'
              }}>
                <Icons.Studio size={32} />
              </div>
              <div>
                <div style={{ fontSize: '10px', fontWeight: 900, color: 'var(--color-accent-primary)', textTransform: 'uppercase', letterSpacing: '0.15em' }}>Capability Expansion</div>
                <h3 style={{ margin: 0, fontSize: '24px', fontWeight: 800, color: '#fff', letterSpacing: '-0.02em' }}>Install MCP Server</h3>
              </div>
            </div>

            <div style={{ marginBottom: '32px' }}>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: 'rgba(255,255,255,0.4)', marginBottom: '10px', textTransform: 'uppercase', letterSpacing: '0.1em' }}>
                Server Transport URL / Command
              </label>
              <input 
                autoFocus
                value={mcpModal.url}
                onChange={(e) => setMcpModal(prev => ({ ...prev, url: e.target.value, error: undefined }))}
                onKeyDown={(e) => e.key === 'Enter' && confirmInstallMcp()}
                placeholder="e.g. npx -y @modelcontextprotocol/server-github"
                style={{
                  width: '100%',
                  background: 'rgba(255,255,255,0.03)',
                  border: `1px solid ${mcpModal.error ? 'var(--color-accent-danger)' : 'rgba(255,255,255,0.1)'}`,
                  borderRadius: '14px',
                  padding: '16px',
                  color: 'white',
                  fontSize: '14px',
                  fontWeight: 500,
                  outline: 'none',
                  transition: 'all 0.2s cubic-bezier(0.16, 1, 0.3, 1)'
                }}
              />
              {mcpModal.error && (
                <div style={{ marginTop: '12px', display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--color-accent-danger)', fontSize: '12px', fontWeight: 600 }}>
                   <div style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'currentColor' }} />
                   {mcpModal.error}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: '16px' }}>
              <button
                className="btn btn-secondary"
                onClick={() => setMcpModal({ isOpen: false, url: '' })}
                style={{ flex: 1, height: '54px', borderRadius: '14px', fontSize: '14px', fontWeight: 800 }}
              >
                CANCEL
              </button>
              <button
                className="btn btn-primary"
                onClick={confirmInstallMcp}
                style={{ flex: 2, height: '54px', borderRadius: '14px', fontSize: '14px', fontWeight: 800, boxShadow: '0 8px 24px rgba(66, 133, 244, 0.3)' }}
              >
                ESTABLISH NEURAL LINK
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Side panel for editing selected node */}
      {selectedNodeId && selectedNodeData && (
        <AgentSidePanel
          nodeData={selectedNodeData}
          installedMcps={installedMcps}
          onUpdate={handleUpdateNode}
          onDelete={handleDeleteNode}
          onClose={() => setSelectedNodeId(null)}
        />
      )}
    </div>
  );
}
