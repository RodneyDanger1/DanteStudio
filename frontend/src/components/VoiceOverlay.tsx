/**
 * VoiceOverlay — Full-screen immersive voice mode UI for Dante Live.
 *
 * DESIGN RULES:
 *   - Uses ONLY vanilla CSS classes from index.css (NO Tailwind).
 *   - Canvas waveform uses requestAnimationFrame + useRef (NEVER useState).
 *   - Pulsating orb uses CSS transform + opacity ONLY for GPU compositing.
 *   - DynamicsCompressorNode + StereoPannerNode are in useDanteLive.ts.
 *   - min-height on transcript prevents CLS (Phase 31).
 *   - font-variant-numeric: tabular-nums on turn counter.
 *
 * Architecture:
 *   This is a pure presentation layer. All audio/WS logic lives in useDanteLive.
 */

import { useEffect, useRef } from 'react';
import { Icons } from './Icons';
import type { UseDanteLiveReturn } from '../hooks/useDanteLive';

interface VoiceOverlayProps {
  danteLive: UseDanteLiveReturn;
  onClose: () => void;
}

export function VoiceOverlay({ danteLive, onClose }: VoiceOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationRef = useRef<number>(0);
  const lastTimeRef = useRef<number>(0);
  const dataArrayRef = useRef<Uint8Array | null>(null);
  const fps = 30;
  const interval = 1000 / fps;

  const {
    status,
    error,
    turnCount,
    toolEvent,
    transcript,
    analyserNode,
    isMuted,
    toggleMute,
    stop,
  } = danteLive;

  // ── Observability & Structured Logging ──────────────────────────
  useEffect(() => {
    const timestamp = new Date().toISOString();
    if (error || status === 'error') {
      console.error('[DanteVoice] 🚨 Error State:', {
        timestamp,
        status,
        error,
        turnCount,
        isMuted
      });
    } else {
      console.info(`[DanteVoice] 🔄 Status Transition: ${status.toUpperCase()}`, {
        timestamp,
        turnCount,
        isMuted,
        toolActive: toolEvent?.tool || null,
        toolPreview: toolEvent?.preview || null
      });
    }
  }, [status, error, turnCount, toolEvent, isMuted]);

  // ── Render Waveform / Orb Visualization ─────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Resize canvas for HiDPI
    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = parent.clientWidth * dpr;
      canvas.height = parent.clientHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const draw = (currentTime: number) => {
      animationRef.current = requestAnimationFrame(draw);

      const elapsed = currentTime - lastTimeRef.current;
      if (elapsed < interval) return;

      lastTimeRef.current = currentTime - (elapsed % interval);

      const parent = canvas.parentElement;
      if (!parent) return;
      const w = parent.clientWidth;
      const h = parent.clientHeight;
      const cx = w / 2;
      const cy = h / 2;

      ctx.clearRect(0, 0, w, h);

      // Draw concentric rings (orb)
      const ringCount = 4;
      const baseRadius = Math.min(w, h) * 0.18;
      const time = currentTime / 1000;

      // Get audio data if available
      let avgLevel = 0;
      let dataArray: Uint8Array | null = null;

      if (analyserNode.current && (status === 'listening' || status === 'speaking')) {
        const bufferLength = analyserNode.current.frequencyBinCount;
        if (!dataArrayRef.current || dataArrayRef.current.length !== bufferLength) {
          dataArrayRef.current = new Uint8Array(bufferLength);
        }
        dataArray = dataArrayRef.current;
        analyserNode.current.getByteTimeDomainData(dataArray as any);

        // Calculate average amplitude
        let sum = 0;
        for (let i = 0; i < bufferLength; i++) {
          sum += Math.abs(dataArray[i] - 128);
        }
        avgLevel = sum / bufferLength / 128;
      }

      // Color based on state
      const color = status === 'speaking'
        ? 'rgba(66, 133, 244, '   // Google Blue
        : status === 'processing'
          ? 'rgba(251, 188, 4, '    // Google Yellow
          : status === 'error'
            ? 'rgba(234, 67, 53, '  // Google Red
            : 'rgba(168, 199, 250, '; // Light Blue

      // Draw rings
      for (let i = ringCount; i >= 0; i--) {
        const phase = time * (0.5 + i * 0.2);
        const breathe = Math.sin(phase) * 0.1 + 1;
        const audioScale = 1 + avgLevel * (1.5 + i * 0.3);
        const radius = baseRadius * (1 + i * 0.35) * breathe * audioScale;
        const alpha = (0.3 - i * 0.06) * (0.5 + avgLevel);

        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.strokeStyle = color + Math.max(0.05, alpha) + ')';
        ctx.lineWidth = 2 - i * 0.3;
        ctx.stroke();

        // Fill innermost ring
        if (i === 0) {
          ctx.fillStyle = color + Math.max(0.03, alpha * 0.3) + ')';
          ctx.fill();
        }
      }

      // Inner core glow
      const coreRadius = baseRadius * 0.4 * (1 + avgLevel * 2);
      const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreRadius);
      gradient.addColorStop(0, color + '0.6)');
      gradient.addColorStop(1, color + '0)');
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius, 0, Math.PI * 2);
      ctx.fillStyle = gradient;
      ctx.fill();

      // Draw waveform ring around the orb when speaking/listening
      if (dataArray && dataArray.length > 0) {
        const waveRadius = baseRadius * 1.8;
        ctx.beginPath();
        ctx.strokeStyle = color + '0.4)';
        ctx.lineWidth = 2;

        for (let i = 0; i < dataArray.length; i++) {
          const angle = (i / dataArray.length) * Math.PI * 2 - Math.PI / 2;
          const amplitude = ((dataArray[i] - 128) / 128) * baseRadius * 0.5;
          const r = waveRadius + amplitude;
          const x = cx + Math.cos(angle) * r;
          const y = cy + Math.sin(angle) * r;

          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        ctx.closePath();
        ctx.stroke();
      }
    };

    animationRef.current = requestAnimationFrame(draw);

    return () => {
      window.removeEventListener('resize', resize);
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [analyserNode, status, interval]);

  // Handle close
  const handleClose = () => {
    stop();
    onClose();
  };

  return (
    <div className="voice-overlay dante-glass" id="voice-overlay" style={{ backdropFilter: 'blur(40px)', background: 'rgba(10, 14, 26, 0.7)' }}>
      {/* Header */}
      <div className="voice-header" style={{ padding: '32px 40px', border: 'none' }}>
        <div className="voice-header-left">
          <div className="voice-avatar" style={{ 
            width: '48px', 
            height: '48px', 
            background: 'linear-gradient(135deg, #4285f4 0%, #1a73e8 100%)', 
            borderRadius: '14px',
            boxShadow: '0 8px 16px rgba(26, 115, 232, 0.2)'
          }}>
            <Icons.Voice className="voice-avatar-icon" size={24} color="#fff" />
          </div>
          <div className="voice-header-info">
            <h2 className="voice-title" style={{ fontSize: '20px', fontWeight: 800, letterSpacing: '-0.03em' }}>Dante Voice</h2>
            <span className="voice-turn-counter" style={{ fontSize: '11px', fontWeight: 700, opacity: 0.5, letterSpacing: '0.05em' }}>SESSION ACTIVE · TURN {turnCount}/200</span>
          </div>
        </div>
        <button
          onClick={handleClose}
          className="utility-btn"
          style={{ width: '40px', height: '40px', borderRadius: '12px' }}
        >
          <Icons.Close size={20} />
        </button>
      </div>

      {/* Main Content */}
      <div className="voice-main">
        {error ? (
          /* Error State */
          <div className="voice-error-card card glass-card-premium" style={{ padding: '40px', borderRadius: '32px' }}>
            <Icons.Error size={48} color="var(--color-accent-danger)" style={{ marginBottom: '24px' }} />
            <p className="voice-error-text" style={{ fontSize: '16px', fontWeight: 600 }}>{error}</p>
            <button
              onClick={handleClose}
              className="btn btn-primary"
              style={{ marginTop: '32px', padding: '12px 32px', borderRadius: '14px' }}
            >
              Re-initialize System
            </button>
          </div>
        ) : (
          <>
            {/* Orb Canvas */}
            <div className="voice-canvas-container" style={{ position: 'relative' }}>
              <canvas
                ref={canvasRef}
                className="voice-canvas"
                style={{
                  filter: status === 'speaking'
                    ? 'drop-shadow(0 0 30px rgba(66,133,244,0.5))'
                    : status === 'processing'
                      ? 'drop-shadow(0 0 20px rgba(251,188,4,0.4))'
                      : 'none',
                }}
              />

              {status === 'connecting' && (
                <div className="voice-connecting" style={{ background: 'rgba(0,0,0,0.2)', padding: '12px 24px', borderRadius: '20px', backdropFilter: 'blur(10px)' }}>
                  <Icons.Refresh className="voice-connecting-spinner" />
                  <span style={{ fontWeight: 700, fontSize: '14px' }}>Calibrating Neuro-link...</span>
                </div>
              )}
            </div>

            {/* Status / Tool Indicator */}
            <div className="voice-status-area" style={{ marginTop: '40px' }}>
              {status === 'processing' && toolEvent ? (
                <div className="voice-tool-card card glass-card-premium" style={{ padding: '16px 24px', borderRadius: '20px', display: 'flex', alignItems: 'center', gap: '16px', border: '1px solid var(--color-accent-primary)' }}>
                  <div className="pulse-dante" style={{ width: '12px', height: '12px', background: 'var(--color-accent-primary)', borderRadius: '50%' }}></div>
                  <div className="voice-tool-content">
                    <p className="voice-tool-title" style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.1em', color: 'var(--color-accent-primary)' }}>Executing Command</p>
                    <p className="voice-tool-preview" style={{ fontSize: '14px', fontWeight: 700, color: '#fff' }}>{toolEvent.tool}: {toolEvent.preview}</p>
                  </div>
                </div>
              ) : status === 'speaking' ? (
                <div className="voice-status-pill card glass-card-premium" style={{ padding: '10px 20px', borderRadius: '100px', display: 'flex', alignItems: 'center', gap: '10px', background: 'rgba(66, 133, 244, 0.1)' }}>
                  <div className="pulse-dante" style={{ width: '8px', height: '8px', background: 'var(--color-accent-primary)', borderRadius: '50%' }}></div>
                  <span style={{ fontSize: '13px', fontWeight: 700, color: '#fff' }}>Dante is speaking</span>
                </div>
              ) : status === 'listening' ? (
                <div className="voice-status-pill card glass-card-premium" style={{ padding: '10px 20px', borderRadius: '100px', display: 'flex', alignItems: 'center', gap: '10px', background: 'rgba(255, 255, 255, 0.05)' }}>
                  <div className="status-dot active" style={{ width: '8px', height: '8px', background: '#34a853' }}></div>
                  <span style={{ fontSize: '13px', fontWeight: 700, color: '#fff' }}>Listening...</span>
                </div>
              ) : null}
            </div>

            {/* Live Transcript */}
            <div className="voice-transcript" style={{ marginTop: '48px', maxWidth: '800px' }}>
              <p className="voice-transcript-text" style={{ 
                fontSize: '24px', 
                fontWeight: 600, 
                lineHeight: 1.4, 
                color: 'rgba(255,255,255,0.9)',
                textAlign: 'center',
                letterSpacing: '-0.02em'
              }}>
                {transcript || (status === 'listening' ? "Go ahead, I'm listening." : '')}
              </p>
            </div>
          </>
        )}
      </div>

      {/* Controls */}
      <div className="voice-controls" style={{ padding: '48px', gap: '24px' }}>
        <button
          onClick={toggleMute}
          disabled={status === 'connecting' || !!error}
          className={`voice-btn-action ${isMuted ? 'btn-danger' : 'utility-btn'}`}
          id="btn-voice-mute"
          style={{ width: '64px', height: '64px', borderRadius: '20px' }}
        >
          {isMuted
            ? <Icons.MicOff size={28} />
            : <Icons.Mic size={28} />
          }
        </button>

        <button
          onClick={handleClose}
          className="btn btn-danger"
          id="btn-voice-end"
          style={{ width: '80px', height: '80px', borderRadius: '24px', boxShadow: '0 12px 32px rgba(234, 67, 53, 0.3)' }}
        >
          <Icons.Phone size={32} color="#fff" />
        </button>
      </div>
    </div>
  );
}
