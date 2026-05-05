/**
 * useDanteLive — React hook for Dante Live Voice Mode.
 *
 * CRITICAL DESIGN RULES:
 *   - WebSocket, AudioContext, and stream refs use useRef (NOT useState)
 *     to prevent React reconciliation on every audio frame.
 *   - AudioContext.resume() MUST be called inside user click handler
 *     (Chrome autoplay policy).
 *   - All cleanup runs in useEffect return function.
 *   - Playback audio chain (compressor, panner) is created ONCE and reused
 *     across all audio chunks to prevent GC pressure.
 *
 * Architecture:
 *   Browser Mic → AudioWorklet (PCM) → WebSocket → FastAPI → Gemini Live API
 *   Gemini Live API → FastAPI → WebSocket → AudioContext playback
 */

import { useRef, useState, useCallback, useEffect } from 'react';

// ── Types ─────────────────────────────────────────────────────────
export type VoiceStatus =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'error';

export interface VoiceToolEvent {
  action: 'tool_running' | 'tool_complete';
  tool: string;
  preview?: string;
}

export interface UseDanteLiveReturn {
  status: VoiceStatus;
  error: string | null;
  turnCount: number;
  toolEvent: VoiceToolEvent | null;
  transcript: string;
  start: (token: string, chatHistory?: Array<{ role: string; text: string }>) => Promise<void>;
  stop: () => void;
  sendText: (text: string) => void;
  analyserNode: React.MutableRefObject<AnalyserNode | null>;
  isMuted: boolean;
  toggleMute: () => void;
}

// ── Constants ─────────────────────────────────────────────────────
const SAMPLE_RATE = 16000;
const PLAYBACK_RATE = 24000; // Gemini outputs 24kHz PCM
const PING_INTERVAL_MS = 15000; // Server keepalive interval
const MAX_RECONNECT_ATTEMPTS = 2;

/**
 * Compute WebSocket base URL from current environment.
 * - Vite dev: proxied via /ws path (relative)
 * - Production (Firebase Hosting): same origin, /ws path
 * - Direct backend: VITE_API_URL → ws://host:port
 */
function getWsBase(): string {
  const apiUrl = import.meta.env.VITE_API_URL;

  // If VITE_API_URL is set (e.g. http://localhost:8000/api), derive WS URL
  if (apiUrl) {
    return apiUrl.replace(/^http/, 'ws').replace(/\/api$/, '');
  }

  // Issue E: Explicit override for any deployment where hosting and backend
  // are on different origins (e.g. Firebase Hosting → Cloud Run).
  // Set VITE_BACKEND_WS_URL=wss://your-service.run.app in .env.production.
  const explicitWs = import.meta.env.VITE_BACKEND_WS_URL;
  if (explicitWs) {
    return explicitWs;
  }

  // Production or proxied dev: use relative path (same origin)
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}`;
}

// ── Hook ──────────────────────────────────────────────────────────
export function useDanteLive(): UseDanteLiveReturn {
  // React state for UI-facing values (updated sparingly)
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [turnCount, setTurnCount] = useState(0);
  const [toolEvent, setToolEvent] = useState<VoiceToolEvent | null>(null);
  const [transcript, setTranscript] = useState('');
  const [isMuted, setIsMuted] = useState(false);

  // useRef for high-frequency objects — NEVER put these in useState
  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const analyserNode = useRef<AnalyserNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);

  // Persistent playback chain refs — created ONCE, reused across chunks
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const pannerRef = useRef<StereoPannerNode | null>(null);

  // Playback scheduling
  const nextPlayTimeRef = useRef(0);
  const isPlayingRef = useRef(false);

  // Keepalive ping interval
  const pingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Reconnect tracking
  const reconnectAttemptsRef = useRef(0);
  const lastTokenRef = useRef<string | null>(null);
  const lastHistoryRef = useRef<Array<{ role: string; text: string }>>([]);
  const turnTranscriptRef = useRef<string>(''); // AUDIT FIX: Use ref for stable callback access

  // Stable refs to break circular useCallback dependencies (stop↔handleWsMessage↔start)
  // This is the canonical React pattern for callbacks that call each other.
  const stopRef = useRef<() => void>(() => {});
  const startRef = useRef<(token: string, history?: Array<{ role: string; text: string }>) => Promise<void>>(() => Promise.resolve());

  // ── Playback: decode + schedule audio from Gemini ──────────────
  const enqueueAudio = useCallback(async (base64Audio: string, mimeType: string) => {
    try {
      const binaryStr = atob(base64Audio);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }

      // PCM audio at 24kHz from Gemini — play directly
      if (mimeType.includes('pcm') || mimeType.includes('raw') || mimeType.includes('l16')) {
        const int16 = new Int16Array(bytes.buffer);
        const float32 = new Float32Array(int16.length);
        for (let i = 0; i < int16.length; i++) {
          float32[i] = int16[i] / 32768;
        }

        const ctx = playbackCtxRef.current;
        const compressor = compressorRef.current;
        if (!ctx || !compressor) return;

        // Ensure context is running (safety check for browser suspension)
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }

        const buffer = ctx.createBuffer(1, float32.length, PLAYBACK_RATE);
        buffer.getChannelData(0).set(float32);

        const source = ctx.createBufferSource();
        source.buffer = buffer;

        // Connect to persistent chain: source → compressor → panner → destination
        source.connect(compressor);

        // Schedule playback with gapless concatenation
        // Using a 50ms lookahead buffer to prevent jitter
        const now = ctx.currentTime;
        const lookahead = 0.05;
        const startTime = Math.max(now + lookahead, nextPlayTimeRef.current);
        
        source.start(startTime);
        nextPlayTimeRef.current = startTime + buffer.duration;

        if (!isPlayingRef.current) {
          isPlayingRef.current = true;
          setStatus('speaking');
        }

        source.onended = () => {
          // Only transition to listening if no more audio is queued
          if (ctx.currentTime >= nextPlayTimeRef.current - 0.1) {
            isPlayingRef.current = false;
            if (wsRef.current?.readyState === WebSocket.OPEN) {
              setStatus('listening');
            }
          }
        };
      }
    } catch (e) {
      console.error('[DanteLive] Audio playback error:', e);
    }
  }, []);

  // ── WebSocket message handler ───────────────────────────────────
  const handleWsMessage = useCallback((event: MessageEvent) => {
    try {
      const data = JSON.parse(event.data);

      switch (data.type) {
        case 'model_turn':
          for (const part of data.parts || []) {
            if (part.inlineData) {
              enqueueAudio(part.inlineData.data, part.inlineData.mimeType);
            }
            if (part.text) {
              turnTranscriptRef.current += part.text;
              setTranscript(turnTranscriptRef.current);
            }
          }
          break;

        case 'turn_complete':
          // AUDIT FIX: Accumulate history for session continuity. Issue #A-4.
          if (turnTranscriptRef.current.trim()) {
            lastHistoryRef.current.push({ role: 'assistant', text: turnTranscriptRef.current.trim() });
          }
          setTurnCount(data.turnCount || 0);
          setTranscript('');
          turnTranscriptRef.current = '';
          break;

        case 'interrupted':
          // Gemini detected user barge-in — flush playback queue
          isPlayingRef.current = false;
          // Reset to current audio time to prevent scheduling in the past
          nextPlayTimeRef.current = playbackCtxRef.current?.currentTime ?? 0;
          setStatus('listening');
          break;

        case 'status':
          setToolEvent({
            action: data.action,
            tool: data.tool,
            preview: data.preview,
          });
          if (data.action === 'tool_running') {
            setStatus('processing');
          }
          break;

        case 'context_warning':
          console.warn('[DanteLive] Context window approaching limit:', data.turnCount);
          break;

        case 'session_expired':
          // Gemini session died — attempt auto-reconnect.
          // Use refs (not closed-over callbacks) to avoid stale closure.
          console.warn('[DanteLive] Session expired, attempting reconnect...');
          if (reconnectAttemptsRef.current < MAX_RECONNECT_ATTEMPTS && lastTokenRef.current) {
            reconnectAttemptsRef.current++;
            const token = lastTokenRef.current;
            // BUG FIX #1: Snapshot history BEFORE calling stop(), which sets
            // lastHistoryRef.current = null. Using lastHistoryRef.current after
            // stop() would pass null to start() and lose conversation context.
            const history = lastHistoryRef.current ? [...lastHistoryRef.current] : undefined;
            stopRef.current();
            setTimeout(() => {
              startRef.current(token, history);
            }, 1000);
          } else {
            setError('Voice session expired. Please restart voice mode.');
            setStatus('error');
          }
          break;

        case 'pong':
          // Server responded to our keepalive ping — connection is alive
          break;

        case 'error':
          setError(data.message);
          setStatus('error');
          break;
      }
    } catch (e) {
      console.error('[DanteLive] WS message parse error:', e);
    }
  // Only enqueueAudio in deps — stop/start accessed via stable refs, not closures.
  }, [enqueueAudio]);

  // ── Start voice session ─────────────────────────────────────────
  const start = useCallback(async (
    token: string,
    chatHistory?: Array<{ role: string; text: string }>,
    companyId?: string,
    sessionId?: string
  ) => {
    if (wsRef.current) return; // Already connected

    // Track for reconnection
    lastTokenRef.current = token;
    lastHistoryRef.current = chatHistory || [];
    reconnectAttemptsRef.current = 0;

    setStatus('connecting');
    setError(null);
    setTranscript('');
    turnTranscriptRef.current = '';
    setTurnCount(0);
    setToolEvent(null);

    try {
      // 1. Create AudioContext — MUST be inside user gesture handler
      const audioCtx = new AudioContext({ sampleRate: SAMPLE_RATE });
      audioCtxRef.current = audioCtx;

      // Playback context at native rate for quality
      const playbackCtx = new AudioContext({ sampleRate: PLAYBACK_RATE });
      playbackCtxRef.current = playbackCtx;

      // Resume both (Chrome autoplay policy)
      await audioCtx.resume();
      await playbackCtx.resume();

      // Create persistent playback audio chain (ONCE — not per chunk)
      const compressor = playbackCtx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-24, playbackCtx.currentTime);
      compressor.knee.setValueAtTime(30, playbackCtx.currentTime);
      compressor.ratio.setValueAtTime(12, playbackCtx.currentTime);
      compressor.attack.setValueAtTime(0.003, playbackCtx.currentTime);
      compressor.release.setValueAtTime(0.25, playbackCtx.currentTime);
      compressorRef.current = compressor;

      const panner = playbackCtx.createStereoPanner();
      panner.pan.setValueAtTime(0, playbackCtx.currentTime);
      pannerRef.current = panner;

      compressor.connect(panner);
      panner.connect(playbackCtx.destination);

      // Reset playback scheduling
      nextPlayTimeRef.current = 0;
      isPlayingRef.current = false;

      // 2. Load AudioWorklet
      await audioCtx.audioWorklet.addModule('/audio/pcm-processor.worklet.js');

      // 3. Get microphone stream
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          sampleRate: SAMPLE_RATE,
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      // 4. Build audio graph: mic → gain → analyser → worklet
      const source = audioCtx.createMediaStreamSource(stream);

      const gainNode = audioCtx.createGain();
      gainNode.gain.setValueAtTime(1.0, audioCtx.currentTime);
      gainNodeRef.current = gainNode;

      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyserNode.current = analyser;

      const workletNode = new AudioWorkletNode(audioCtx, 'pcm-processor');
      workletNodeRef.current = workletNode;

      source.connect(gainNode);
      gainNode.connect(analyser);
      analyser.connect(workletNode);
      // Don't connect worklet to destination — we don't want to hear ourselves

      // 5. Connect WebSocket
      const wsBase = getWsBase();
      let wsUrl = `${wsBase}/ws/dante-live?token=${encodeURIComponent(token)}`;
      if (companyId) wsUrl += `&company_id=${encodeURIComponent(companyId)}`;
      if (sessionId) wsUrl += `&session_id=${encodeURIComponent(sessionId)}`;
      
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setStatus('listening');

        // Inject prior chat history for context continuity (text-to-voice handoff)
        if (chatHistory && chatHistory.length > 0) {
          ws.send(JSON.stringify({
            type: 'inject_history',
            history: chatHistory,
          }));
        }

        // Start keepalive ping interval
        pingIntervalRef.current = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, PING_INTERVAL_MS);
      };

      ws.onmessage = handleWsMessage;

      ws.onerror = (e) => {
        console.error('[DanteLive] WS error:', e);
        setError('Connection error. Please try again.');
        setStatus('error');
      };

      ws.onclose = (e) => {
        console.log('[DanteLive] WS closed:', e.code, e.reason);

        // Clear ping interval
        if (pingIntervalRef.current) {
          clearInterval(pingIntervalRef.current);
          pingIntervalRef.current = null;
        }

        if (e.code === 4001) {
          setError('Authentication failed. Please sign in again.');
        } else if (e.code === 4002) {
          setError('Daily budget exceeded.');
        } else if (e.code === 4003) {
          setError('Context window limit reached. Please restart voice mode.');
        }
        setStatus('idle');
        wsRef.current = null;
      };

      // 6. Forward PCM from AudioWorklet → WebSocket
      workletNode.port.onmessage = (e) => {
        if (e.data.type === 'pcm' && ws.readyState === WebSocket.OPEN) {
          const int16Array = new Int16Array(e.data.data);
          const uint8 = new Uint8Array(int16Array.buffer);
          let binary = '';
          const CHUNK_SIZE = 8192;
          for (let i = 0; i < uint8.length; i += CHUNK_SIZE) {
            // Apply is much faster than char-by-char loop, chunked to prevent stack overflow
            const chunk = uint8.subarray(i, i + CHUNK_SIZE);
            binary += String.fromCharCode.apply(null, chunk as unknown as number[]);
          }
          const base64 = btoa(binary);

          ws.send(JSON.stringify({
            realtimeInput: {
              mediaChunks: [{
                mimeType: 'audio/pcm;rate=16000',
                data: base64,
              }],
            },
          }));
        }
      };

    } catch (e: any) {
      console.error('[DanteLive] Start failed:', e);
      setError(e.message || 'Failed to start voice mode.');
      setStatus('error');
      // Use stopRef to avoid stale closure — stop is declared after start.
      stopRef.current();
    }
  // handleWsMessage uses startRef/stopRef so it has no circular deps.
  }, [handleWsMessage]);

  // ── Stop voice session ──────────────────────────────────────────
  const stop = useCallback(() => {
    // Clear ping interval
    if (pingIntervalRef.current) {
      clearInterval(pingIntervalRef.current);
      pingIntervalRef.current = null;
    }

    // Close WebSocket
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    // Stop microphone
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }

    // Stop worklet
    if (workletNodeRef.current) {
      workletNodeRef.current.port.postMessage({ type: 'stop' });
      workletNodeRef.current.disconnect();
      workletNodeRef.current = null;
    }

    // Disconnect persistent playback chain BEFORE closing the context
    if (compressorRef.current) {
      try { compressorRef.current.disconnect(); } catch {}
      compressorRef.current = null;
    }
    if (pannerRef.current) {
      try { pannerRef.current.disconnect(); } catch {}
      pannerRef.current = null;
    }

    // Close audio contexts
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      audioCtxRef.current.close();
      audioCtxRef.current = null;
    }
    if (playbackCtxRef.current && playbackCtxRef.current.state !== 'closed') {
      playbackCtxRef.current.close();
      playbackCtxRef.current = null;
    }

    analyserNode.current = null;
    gainNodeRef.current = null;
    nextPlayTimeRef.current = 0;
    isPlayingRef.current = false;
    // Reset reconnect counter so next manual start gets a full budget
    reconnectAttemptsRef.current = 0;
    lastTokenRef.current = null;

    setStatus('idle');
    setError(null);
    setTranscript('');
    setToolEvent(null);
  }, []);

  // ── Send text in voice mode ─────────────────────────────────────
  const sendText = useCallback((text: string) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'text_input', text }));
    }
  }, []);

  // ── Toggle mute ─────────────────────────────────────────────────
  const toggleMute = useCallback(() => {
    if (streamRef.current) {
      const tracks = streamRef.current.getAudioTracks();
      tracks.forEach(t => { t.enabled = !t.enabled; });
      setIsMuted(prev => !prev);
    }
  }, []);

  // ── Keep stable refs in sync after each render ─────────────────
  // This is the canonical fix for circular useCallback deps:
  // callbacks reference each other via refs, not closed-over values.
  useEffect(() => {
    stopRef.current = stop;
  }, [stop]);

  useEffect(() => {
    startRef.current = start;
  }, [start]);

  // ── Cleanup on unmount ──────────────────────────────────────────
  useEffect(() => {
    return () => { stop(); };
  }, [stop]);

  return {
    status,
    error,
    turnCount,
    toolEvent,
    transcript,
    start,
    stop,
    sendText,
    analyserNode,
    isMuted,
    toggleMute,
  };
}
