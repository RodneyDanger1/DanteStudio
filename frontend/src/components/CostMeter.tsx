/**
 * CostMeter — Visual budget tracker component.
 */

interface CostMeterProps {
  currentSpend: number;
  dailyBudget: number;
  requestCount?: number;
}

export function CostMeter({
  currentSpend,
  dailyBudget,
  requestCount = 0,
}: CostMeterProps) {
  const percentUsed = dailyBudget > 0 ? (currentSpend / dailyBudget) * 100 : 0;
  const remaining = Math.max(0, dailyBudget - currentSpend);
  const isWarning = percentUsed > 75;
  const isCritical = percentUsed > 90;

  const statusColor = isCritical ? '#ea4335' : isWarning ? '#fbbc04' : '#34a853';

  return (
    <div className="cost-meter glass-card-premium dante-glass" id="cost-meter" style={{
      padding: '24px',
      borderRadius: '24px',
      background: 'rgba(255, 255, 255, 0.02)',
      border: '1px solid rgba(255, 255, 255, 0.05)',
      display: 'flex',
      flexDirection: 'column',
      gap: '16px'
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={{ fontSize: '10px', fontWeight: 900, color: 'var(--color-accent-primary)', textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: '4px' }}>Operational Budget</div>
          <h4 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#fff' }}>Neural Expenditure</h4>
        </div>
        <div style={{ 
          textAlign: 'right', 
          padding: '6px 12px', 
          borderRadius: '12px', 
          background: 'rgba(255,255,255,0.05)',
          border: `1px solid ${statusColor}44`
        }}>
          <div style={{ fontSize: '14px', fontWeight: 900, color: statusColor }}>
            ${currentSpend.toFixed(2)}
          </div>
          <div style={{ fontSize: '9px', fontWeight: 700, color: 'rgba(255,255,255,0.3)', textTransform: 'uppercase' }}>
            of ${dailyBudget.toFixed(2)}
          </div>
        </div>
      </div>

      <div style={{ 
        height: '10px', 
        width: '100%', 
        background: 'rgba(255,255,255,0.05)', 
        borderRadius: '5px', 
        overflow: 'hidden',
        position: 'relative'
      }}>
        <div
          style={{ 
            height: '100%', 
            width: `${Math.min(percentUsed, 100)}%`, 
            background: statusColor,
            borderRadius: '5px',
            boxShadow: `0 0 15px ${statusColor}66`,
            transition: 'width 1s cubic-bezier(0.16, 1, 0.3, 1)'
          }}
        />
        {isWarning && (
          <div className="pulse-dante" style={{ 
            position: 'absolute', top: 0, right: 0, height: '100%', width: '100%', 
            background: `linear-gradient(90deg, transparent 0%, ${statusColor}22 100%)`,
            animationDuration: '1.5s'
          }} />
        )}
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div style={{ width: '4px', height: '4px', borderRadius: '50%', background: 'rgba(255,255,255,0.3)' }} />
          <span style={{ fontSize: '11px', fontWeight: 700, color: 'rgba(255,255,255,0.4)' }}>{requestCount} TELEMETRY CALLS</span>
        </div>
        <div style={{ fontSize: '11px', fontWeight: 800, color: statusColor, opacity: 0.8 }}>
          {remaining > 0 ? `$${remaining.toFixed(2)} REMAINING` : 'BUDGET DEPLETED'}
        </div>
      </div>
    </div>
  );
}
