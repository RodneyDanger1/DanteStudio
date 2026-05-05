/**
 * AgentNodeComponent — Custom React Flow node for agent visualization.
 *
 * Glassmorphism-styled agent cards that can be dragged, selected, and
 * connected on the visual canvas. Each node represents one LlmAgent.
 */

import { memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Icons } from './Icons';

export interface AgentNodeData {
  name: string;
  instruction: string;
  model: string;
  description: string;
  agentType: 'ceo' | 'worker' | 'new';
  status: 'active' | 'idle' | 'error';
  agentId?: string;
  tools?: string[];
  temperature?: number;
}

function AgentNodeComponent({ data, selected }: NodeProps) {
  const nodeData = data as unknown as AgentNodeData;
  const isCeo = nodeData.agentType === 'ceo';
  const isNew = nodeData.agentType === 'new';

  return (
    <div
      className={`agent-flow-node dante-glass glass-card-premium ${isCeo ? 'ceo-node' : ''} ${selected ? 'selected' : ''} ${nodeData.status === 'active' ? 'active' : ''}`}
      style={{
        padding: '20px',
        minWidth: '220px',
        maxWidth: '280px',
        borderRadius: '24px',
        border: selected
          ? '2px solid var(--color-accent-primary)'
          : isCeo
            ? '1px solid rgba(168, 199, 250, 0.3)'
            : '1px solid rgba(255, 255, 255, 0.08)',
        boxShadow: selected
          ? '0 0 32px rgba(66, 133, 244, 0.4)'
          : isCeo
            ? '0 12px 32px rgba(66, 133, 244, 0.2)'
            : '0 8px 24px rgba(0, 0, 0, 0.3)',
        transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
        cursor: 'grab',
        position: 'relative',
        overflow: 'hidden'
      }}
    >
      {/* Input handle (top) */}
      {!isCeo && (
        <Handle
          type="target"
          position={Position.Top}
          style={{
            background: 'var(--color-accent-primary)',
            width: 12,
            height: 12,
            border: '3px solid #0f172a',
            boxShadow: '0 0 10px rgba(66,133,244,0.5)'
          }}
        />
      )}

      {/* Thinking Aura (only when active) */}
      {nodeData.status === 'active' && (
        <div className="pulse-dante" style={{ 
          position: 'absolute', 
          top: 0, left: 0, right: 0, bottom: 0, 
          background: 'rgba(66, 133, 244, 0.05)',
          zIndex: -1 
        }} />
      )}

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '14px' }}>
        <div
          style={{
            width: 44,
            height: 44,
            borderRadius: '14px',
            background: isCeo
              ? 'linear-gradient(135deg, #4285f4 0%, #1a73e8 100%)'
              : 'rgba(255,255,255,0.05)',
            border: '1px solid rgba(255,255,255,0.1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#fff',
            flexShrink: 0,
            boxShadow: isCeo ? '0 8px 16px rgba(66,133,244,0.3)' : 'none'
          }}
        >
          {isCeo ? <Icons.Dante size={24} /> : <div style={{ fontSize: '18px', fontWeight: 800 }}>{nodeData.name?.charAt(0)?.toUpperCase() || '?'}</div>}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontSize: '15px',
              fontWeight: 800,
              color: '#fff',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              letterSpacing: '-0.02em'
            }}
          >
            {nodeData.name || 'Agent'}
          </div>
          <div
            style={{
              fontSize: '10px',
              color: 'rgba(255,255,255,0.4)',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
              marginTop: '2px'
            }}
          >
            {nodeData.model?.includes('gemini') ? <Icons.Gemini size={12} color="#4285f4" /> : <Icons.Activity size={12} />}
            {nodeData.model?.split('/').pop() || 'Worker'}
          </div>
        </div>
        <div
          style={{
            width: 10,
            height: 10,
            borderRadius: '50%',
            background:
              nodeData.status === 'active'
                ? '#34a853'
                : nodeData.status === 'error'
                  ? '#ea4335'
                  : 'rgba(255,255,255,0.2)',
            boxShadow:
              nodeData.status === 'active' ? '0 0 12px rgba(52, 168, 83, 0.6)' : 'none',
          }}
        />
      </div>

      {/* Description */}
      <div
        style={{
          fontSize: '12px',
          color: 'rgba(255,255,255,0.6)',
          lineHeight: 1.5,
          fontWeight: 500,
          display: '-webkit-box',
          WebkitLineClamp: 2,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
          marginBottom: '16px'
        }}
      >
        {nodeData.description || nodeData.instruction?.slice(0, 80) || 'Standby for directives...'}
      </div>

      {nodeData.tools && nodeData.tools.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
          <div 
            style={{ 
              fontSize: '10px', 
              background: 'rgba(255,255,255,0.05)', 
              color: 'rgba(255,255,255,0.8)', 
              padding: '4px 10px', 
              borderRadius: '8px',
              fontWeight: 800,
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
              border: '1px solid rgba(255,255,255,0.05)'
            }}
          >
            {nodeData.tools.length} Capabilities
          </div>
        </div>
      )}

      {/* Output handle (bottom) */}
      {(isCeo || nodeData.agentType === 'worker' || isNew) && (
        <Handle
          type="source"
          position={Position.Bottom}
          style={{
            background: 'var(--color-accent-primary)',
            width: 12,
            height: 12,
            border: '3px solid #0f172a',
            boxShadow: '0 0 10px rgba(66,133,244,0.5)'
          }}
        />
      )}
    </div>
  );
}

export default memo(AgentNodeComponent);
