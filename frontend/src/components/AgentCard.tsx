/**
 * AgentCard — Individual agent configuration card.
 */

interface AgentCardProps {
  name: string;
  description?: string;
  model?: string;
  status?: 'active' | 'idle' | 'error';
  onClick?: () => void;
}

export function AgentCard({
  name,
  description = '',
  model = 'gemini-2.5-flash',
  status = 'idle',
  onClick,
}: AgentCardProps) {
  const initial = name.charAt(0).toUpperCase();

  return (
    <div
      className="agent-card glass-card-premium dante-glass"
      onClick={onClick}
      role="button"
      tabIndex={0}
      id={`agent-card-${name}`}
      style={{
        padding: '24px',
        borderRadius: '24px',
        background: 'rgba(255, 255, 255, 0.02)',
        border: '1px solid rgba(255, 255, 255, 0.05)',
        transition: 'all 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
        position: 'relative',
        overflow: 'hidden'
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div style={{ 
          width: '56px', 
          height: '56px', 
          borderRadius: '16px', 
          background: 'linear-gradient(135deg, #4285f4 0%, #1a73e8 100%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '24px',
          fontWeight: 900,
          color: '#fff',
          boxShadow: '0 8px 20px rgba(66, 133, 244, 0.3)',
          textShadow: '0 2px 4px rgba(0,0,0,0.2)'
        }}>
          {initial}
        </div>
        <div style={{ 
          padding: '6px 12px', 
          borderRadius: '10px', 
          background: 'rgba(255,255,255,0.05)',
          fontSize: '10px',
          fontWeight: 800,
          color: 'rgba(255,255,255,0.5)',
          textTransform: 'uppercase',
          letterSpacing: '0.05em',
          border: '1px solid rgba(255,255,255,0.05)'
        }}>
          {model}
        </div>
      </div>

      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
          <div className={`status-dot ${status}`} style={{ 
            width: '8px', 
            height: '8px', 
            borderRadius: '50%',
            background: status === 'active' ? 'var(--color-accent-success)' : status === 'error' ? 'var(--color-accent-danger)' : 'rgba(255,255,255,0.2)',
            boxShadow: status === 'active' ? '0 0 10px var(--color-accent-success)' : 'none'
          }} />
          <h4 style={{ fontSize: '18px', fontWeight: 800, color: '#fff', margin: 0, letterSpacing: '-0.02em' }}>{name}</h4>
        </div>
        <p style={{ 
          fontSize: '13px', 
          color: 'rgba(255,255,255,0.5)', 
          lineHeight: 1.5, 
          margin: 0,
          display: '-webkit-box',
          WebkitLineClamp: 2,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden'
        }}>
          {description || 'No specialized instructions defined for this neural unit.'}
        </p>
      </div>

      <div style={{ 
        marginTop: 'auto', 
        paddingTop: '16px', 
        borderTop: '1px solid rgba(255,255,255,0.05)',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center'
      }}>
        <span style={{ fontSize: '10px', fontWeight: 800, color: 'var(--color-accent-primary)', textTransform: 'uppercase', letterSpacing: '0.1em' }}>
          Worker Unit
        </span>
        <div style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'rgba(255,255,255,0.1)' }} />
      </div>
    </div>
  );
}
