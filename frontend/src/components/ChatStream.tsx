/**
 * ChatStream â€” Real-time agent chat with Firestore onSnapshot.
 *
 * Pillar 9: Uses onSnapshot for real-time event streaming
 * instead of SSE connections.
 */

import { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../context/NotificationContext';
import { useEventStream } from '../hooks/useFirestoreStream';
import { api } from '../lib/api';
import { Icons } from './Icons';
import { useDanteLive } from '../hooks/useDanteLive';
import { VoiceOverlay } from './VoiceOverlay';

interface ChatStreamProps {
  sessionId: string | null;
  onSessionCreated?: (sessionId: string) => void;
  companyId?: string;
}

export function ChatStream({
  sessionId,
  onSessionCreated,
  companyId,
}: ChatStreamProps) {
  const { token, workspaceToken } = useAuth();
  const { showNotification } = useNotification();
  const [input, setInput] = useState('');
  const [attachment, setAttachment] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [pendingMessage, setPendingMessage] = useState<string | null>(null);
  const [activeSessionId, setActiveSessionId] = useState(sessionId);
  const [showEmptyState, setShowEmptyState] = useState(true);
  const [showThoughts, setShowThoughts] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [bookmarks, setBookmarks] = useState<Set<string>>(new Set());
  const [sessionTags, setSessionTags] = useState<string[]>([]);
  const [expandedToolOutputs, setExpandedToolOutputs] = useState<Set<string>>(new Set());
  const [zoomedImage, setZoomedImage] = useState<string | null>(null);
  const [voiceActive, setVoiceActive] = useState(false);
  const danteLive = useDanteLive();

  const [suggestedPrompts] = useState([
    "Analyze my company swarm efficiency",
    "Create a new social media agent",
    "Audit recent tool call performance",
    "Generate a project roadmap"
  ]);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  const appName = useMemo(() => {
    return companyId
      ? `adk_company_manager_company_${companyId}`
      : 'adk_company_manager_dante';
  }, [companyId]);
 
  const { data: events, loading, error: streamError } = useEventStream(appName, activeSessionId);


  const [autoScroll, setAutoScroll] = useState(true);
 
  // Auto-scroll to bottom on new events ONLY if autoScroll is enabled or user just sent a message
  useEffect(() => {
    if ((autoScroll || sending) && messagesEndRef.current) {
      // Use auto behavior instead of smooth to prevent UI freezing during rapid stream events
      messagesEndRef.current.scrollIntoView({ behavior: 'auto' });
    }
  }, [events, sending, autoScroll]);
 


  // Clear pending message once the stream catches up (optimistic UI sync). Issue #114.
  const prevEventCountRef = useRef(0);
  useEffect(() => {
    if (events.length > prevEventCountRef.current && pendingMessage) {
      setPendingMessage(null);
    }
    prevEventCountRef.current = events.length;
  }, [events.length, pendingMessage]);

  // Hide empty state if there are events or a pending message
  useEffect(() => {
    if (events.length > 0 || pendingMessage) {
      setShowEmptyState(false);
    }
  }, [events.length, pendingMessage]);

  // BUG FIX D/6: Stop spinner when the backend writes a terminal error event.
  // Firestore error docs now carry isDone:true + isError:true flags.
  // Without this, the spinner hangs indefinitely after a backend crash.
  // Also clear `sending` to ensure the cancel-button/spinner never orphans.
  useEffect(() => {
    if (!events.length) return;
    const lastEvent = events[events.length - 1] as any;
    const payload = lastEvent?.payload || lastEvent;
    if (payload?.isDone || payload?.isError) {
      setIsThinking(false);
      setSending(false);
    }
  }, [events]);

  // Timeout for isThinking to prevent orphaned spinners if backend crashes silently
  useEffect(() => {
    if (isThinking || sending) {
      const timer = setTimeout(() => {
        setIsThinking(false);
        setSending(false);
      }, 60000); // 60s timeout
      return () => clearTimeout(timer);
    }
  }, [isThinking, sending, events.length]);

  // BUG FIX 6: Surface Firestore stream errors to the user.
  // Previously, index/permission errors only logged to console.error.
  const [firestoreErrorMsg, setFirestoreErrorMsg] = useState<string | null>(null);
  useEffect(() => {
    if (streamError) {
      setFirestoreErrorMsg(`Stream error: ${streamError.message || 'Firestore connection failed'}`);
    } else {
      setFirestoreErrorMsg(null);
    }
  }, [streamError]);

  const [healthStatus, setHealthStatus] = useState<'operational' | 'degraded' | 'offline'>('operational');

  const checkHealth = useCallback(async () => {
    try {
      const res = await api.getAgentStatus(token!);
      // ISSUE FIX A: Backend returns {status:'ok'}, not {status:'operational'}.
      // Accept both to be forward-compatible with any backend version.
      setHealthStatus(
        (res.status === 'operational' || res.status === 'ok') ? 'operational' : 'degraded'
      );
    } catch {
      setHealthStatus('offline');
    }
  }, [token]);

  useEffect(() => {
    if (token) {
      checkHealth();
      const interval = setInterval(checkHealth, 30000);
      return () => clearInterval(interval);
    }
  }, [token, checkHealth]);

  // Moved handleRetry down below handleSend

  // Sync external sessionId and clear empty state
  useEffect(() => {
    if (sessionId) {
      setActiveSessionId(sessionId);
      setShowEmptyState(false);
    }
  }, [sessionId]);
 
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onloadend = () => {
      setAttachment(reader.result as string);
    };
    reader.readAsDataURL(file);
  };
 
  const handleSend = useCallback(async (customMessage?: string) => {
    const message = customMessage || input.trim();
    if (!message || !token || sending) return;

    setPendingMessage(message);
    if (!customMessage) setInput('');
    setSending(true);
    setIsThinking(true);

    try {
      const result = await api.runAgent(
        token,
        message,
        activeSessionId || undefined,
        companyId,
        attachment || undefined,
        workspaceToken
      );

      if (!activeSessionId) {
        setActiveSessionId(result.sessionId);
        onSessionCreated?.(result.sessionId);
      }
      setAttachment(null);
      // F-5 FIX: Do NOT call setSending(false) here on success.
      // The backend returns 202 Accepted immediately. The agent is still running.
      // sending stays true until the isDone/isError Firestore event clears it
      // (see the useEffect at lines 96-104). This prevents double-sends mid-run.
    } catch (error: any) {
      console.error('Failed to send message:', error);
      
      // Handle 429 Adaptive Quota Throttling Gracefully
      const isRateLimited = error.status === 429 || (error.message && error.message.includes('429'));
      
      if (isRateLimited) {
        showNotification('Rate limit exceeded. Please wait a moment before sending another message.', 'warning');
      } else {
        showNotification(error.message || 'Failed to send message. Please try again.', 'error');
      }
      
      // Only clear sending state on actual request failure (network error, 4xx/5xx).
      // On success (202), the isDone event handler clears it instead.
      setPendingMessage(null);
      setSending(false);
      setIsThinking(false);
    }
  }, [input, token, sending, activeSessionId, companyId, onSessionCreated, attachment, showNotification, workspaceToken]);

  const handleRetry = useCallback(() => {
    const lastUserMessage = [...events].reverse().find((e: any) => {
      const p = e.payload || e;
      return p.author === 'user';
    });
    if (lastUserMessage) {
      const p = lastUserMessage.payload || lastUserMessage;
      let text = '';
      if (typeof p.content === 'string') text = p.content;
      else if (Array.isArray(p.content?.parts)) text = p.content.parts.find((part: any) => part.text)?.text || '';
      else if (p.content?.text) text = p.content.text;
      
      if (text) handleSend(text);
    }
  }, [events, handleSend]);
 
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };
 
  return (
    <div className={`chat-container${focusMode ? ' focus-mode' : ''}`} id="chat-stream">
      <div className="chat-header-floating">
        <div className="header-left">
           <div className={`health-pulse ${healthStatus}`} title={`System Status: ${healthStatus}`}>
              <div className="pulse-dot" />
              <span>{healthStatus.toUpperCase()}</span>
           </div>
           <span className="session-id-badge">ID: {activeSessionId?.slice(0, 8) || 'NEW'}</span>
        </div>
        <div className="header-right">
           <div className="thought-toggle-group">
              <label className="switch-label">Show Reasoning</label>
              <button 
                className={`toggle-switch ${showThoughts ? 'active' : ''}`}
                onClick={() => setShowThoughts(!showThoughts)}
              >
                <div className="switch-thumb" />
              </button>
           </div>
           <button className="header-action-btn" onClick={() => checkHealth()} title="Refresh Status">
              <Icons.Refresh size={14} />
           </button>
        </div>
      </div>

      <div 
        className="chat-messages" 
        id="chat-messages-area"
        onScroll={(e) => {
          const target = e.target as HTMLDivElement;
          // Bug Fix: Adjust sensitivity threshold to 150px to make manual scrolling natural
          // while maintaining auto-scroll for streaming chunks.
          const isNearBottom = target.scrollHeight - target.scrollTop - target.clientHeight < 150;
          setAutoScroll(isNearBottom);
        }}
      >
        {firestoreErrorMsg && (
          <div className="notification-toast error" style={{ margin: '1rem', borderRadius: '8px' }}>
            <span>⚠️ {firestoreErrorMsg}</span>
          </div>
        )}

        {loading && !events.length && !pendingMessage && (
          <div className="flex items-center justify-center" style={{ padding: 'var(--space-8)' }}>
             <div className="md3-spinner" />
          </div>
        )}

        {showEmptyState && !loading && !events.length && !pendingMessage && (
          <div className="empty-state" style={{ 
            display: 'flex', 
            flexDirection: 'column', 
            alignItems: 'center', 
            justifyContent: 'center', 
            height: '100%', 
            padding: '40px',
            textAlign: 'center',
            animation: 'fadeIn 0.8s cubic-bezier(0.16, 1, 0.3, 1)'
          }}>
            <div className="pulse-dante" style={{
              width: '120px',
              height: '120px',
              borderRadius: '40px',
              background: 'rgba(66, 133, 244, 0.05)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: '40px',
              border: '1px solid rgba(66, 133, 244, 0.1)',
              boxShadow: '0 20px 60px rgba(0,0,0,0.3)'
            }}>
               <Icons.Dante size={64} style={{ color: 'var(--color-accent-primary)', opacity: 0.8 }} />
            </div>
            
            <div style={{ marginBottom: '40px' }}>
              <div style={{ fontSize: '12px', fontWeight: 900, color: 'var(--color-accent-primary)', textTransform: 'uppercase', letterSpacing: '0.2em', marginBottom: '12px' }}>Dante Neural OS v3.2</div>
              <h2 style={{ fontSize: '42px', fontWeight: 800, color: '#fff', letterSpacing: '-0.03em', margin: 0, marginBottom: '16px' }}>Tactical Orchestration</h2>
              <p style={{ color: 'rgba(255,255,255,0.5)', maxWidth: '520px', fontSize: '18px', lineHeight: 1.6, margin: '0 auto' }}>
                Establish a neural link with your swarm. Dante is initialized and ready to delegate complex operations across your agentic network.
              </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', maxWidth: '600px', width: '100%' }}>
               {suggestedPrompts.map((p, i) => (
                 <button 
                   key={i} 
                   className="glass-card-premium"
                   onClick={() => handleSend(p)}
                   style={{
                     padding: '20px',
                     borderRadius: '20px',
                     background: 'rgba(255,255,255,0.02)',
                     border: '1px solid rgba(255,255,255,0.05)',
                     textAlign: 'left',
                     cursor: 'pointer',
                     transition: 'all 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
                     display: 'flex',
                     flexDirection: 'column',
                     gap: '8px'
                   }}
                 >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <Icons.Prompt size={14} style={{ color: 'var(--color-accent-primary)' }} />
                      <span style={{ fontSize: '10px', fontWeight: 900, color: 'rgba(255,255,255,0.3)', textTransform: 'uppercase', letterSpacing: '0.1em' }}>Directive {i + 1}</span>
                    </div>
                    <span style={{ fontSize: '14px', fontWeight: 700, color: 'rgba(255,255,255,0.8)' }}>{p}</span>
                 </button>
               ))}
            </div>
          </div>
        )}

        {events.map((event: any, idx: number) => {
          const payload = event.payload || event;
          const author = payload.author || 'system';
          const agentName = payload.agentName || payload.agent_name || author;
          
          let parts: any[] = [];
          if (payload.content) {
            if (Array.isArray(payload.content.parts)) {
              parts = payload.content.parts;
            } else if (typeof payload.content === 'string') {
              parts = [{ text: payload.content }];
            } else if (Array.isArray(payload.content)) {
              parts = payload.content;
            } else if (payload.content.text) {
              parts = [payload.content];
            }
          }
          
          // Grouping logic: check if previous message was by the same agent
          const prevEvent = idx > 0 ? events[idx - 1] : null;
          const prevPayload = prevEvent?.payload || prevEvent;
          const prevAgentName = prevPayload?.agentName || prevPayload?.agent_name || prevPayload?.author || 'system';
          const isSameAgent = agentName === prevAgentName && idx > 0;
          const isUser = author === 'user';
          const isHandover = !isSameAgent && idx > 0 && !isUser && author !== 'user';

          // Extract text, tool calls, and code
          const textParts = parts.filter((p: any) => p.text).map((p: any) => p.text);
          const toolCalls = parts.filter((p: any) => p.functionCall || p.function_call).map((p: any) => p.functionCall || p.function_call);
          const toolResponses = parts.filter((p: any) => p.functionResponse || p.function_response).map((p: any) => p.functionResponse || p.function_response);
          const callCode = parts.filter((p: any) => p.executableCode || p.executable_code).map((p: any) => p.executableCode || p.executable_code);
          const codeResults = parts.filter((p: any) => p.codeExecutionResult || p.code_execution_result).map((p: any) => p.codeExecutionResult || p.code_execution_result);
 
          if (textParts.length === 0 && toolCalls.length === 0 && callCode.length === 0 && toolResponses.length === 0 && codeResults.length === 0) return null;
          
          const model = payload.model || '';

          return (
            <div key={event.id || idx}>
              {isHandover && (
                <div className="handover-divider">
                  <div className="line" />
                  <div className="handover-label">
                     <Icons.Handover size={10} />
                     <span>Handover to <strong>{agentName}</strong></span>
                     <span className="context-badge"><Icons.ShieldCheck size={8} /> CONTEXT SHARED</span>
                  </div>
                  <div className="line" />
                </div>
              )}
              <div
                className={`chat-bubble ${isUser ? 'user-elite' : 'agent-elite glass-card-premium'} ${isSameAgent ? 'grouped' : ''} fade-in-up`}
                style={!isUser ? { border: '1px solid rgba(168, 199, 250, 0.1)', borderRadius: isSameAgent ? '12px 24px 24px 12px' : '24px' } : {}}
              >
              {isUser && (
                <div className="message-actions-top">
                  <button
                    className="bubble-action-btn"
                    title="Branch from here"
                    onClick={() => {
                      const text = textParts.join(' ');
                      if (text) setInput(text);
                    }}
                  >
                     <Icons.Branch size={12} />
                  </button>
                  <button
                    className={`bubble-action-btn ${bookmarks.has(event.id || String(idx)) ? 'active' : ''}`}
                    title={bookmarks.has(event.id || String(idx)) ? 'Remove Bookmark' : 'Bookmark Message'}
                    onClick={() => {
                      const key = event.id || String(idx);
                      setBookmarks(prev => {
                         const next = new Set(prev);
                         if (next.has(key)) { next.delete(key); showNotification('Bookmark removed', 'info'); }
                         else { next.add(key); showNotification('Message bookmarked', 'success'); }
                         return next;
                      });
                    }}
                  >
                     <Icons.Star size={12} />
                  </button>
                </div>
              )}
              {!isUser && !isSameAgent && (
                <div className="agent-name" style={{ marginBottom: '16px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <div style={{ width: '28px', height: '28px', background: 'rgba(26, 115, 232, 0.1)', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        {agentName === 'Orchestrator' || author === 'system' ? <Icons.Dante size={16} style={{ color: 'var(--color-accent-primary)' }} /> : <Icons.Agent size={16} />}
                      </div>
                      <span style={{ fontWeight: 800, fontSize: '15px', letterSpacing: '-0.01em' }}>{agentName}</span>
                      <div className="capability-badges">
                         {toolCalls.some((tc: any) => tc.name?.includes('search')) && <span className="cap-badge" style={{ background: 'rgba(52, 168, 83, 0.1)', color: '#81c995' }}><Icons.Search size={8} /> SEARCH</span>}
                         {toolCalls.some((tc: any) => tc.name?.includes('python')) && <span className="cap-badge" style={{ background: 'rgba(251, 188, 4, 0.1)', color: '#fdd663' }}><Icons.Python size={8} /> PYTHON</span>}
                         {toolCalls.some((tc: any) => tc.name?.includes('browser')) && <span className="cap-badge" style={{ background: 'rgba(26, 115, 232, 0.1)', color: '#8ab4f8' }}><Icons.Browser size={8} /> BROWSER</span>}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '10px', opacity: 0.4, fontWeight: 700, fontFamily: 'var(--font-mono)' }}>{model.split('/').pop()?.toUpperCase()}</span>
                      <button className={`utility-btn-mini ${showThoughts ? 'active' : ''}`} style={{ width: '24px', height: '24px' }} onClick={() => setShowThoughts(!showThoughts)}>
                         <Icons.Reasoning size={12} />
                      </button>
                    </div>
                  </div>
                </div>
              )}
              
              <div className={isUser ? 'user-message-content' : 'agent-message-content'}>
                {textParts.map((t: string, i: number) => {
                  const cleanedText = t.replace(/<thought>[\s\S]*?<\/thought>/g, '').trim();
                  const displayContent = showThoughts ? t : cleanedText;

                  if (!displayContent) return null;

                  return (
                    <div key={i} style={{ marginBottom: i < textParts.length - 1 ? '1rem' : 0 }} className="markdown-body">
                      <ReactMarkdown>{displayContent}</ReactMarkdown>
                    </div>
                  );
                })}

                {toolCalls.map((tc: any, i: number) => {
                  const name = tc.name?.toLowerCase() || '';
                  const Icon = name.includes('browser') ? Icons.Browser : 
                               name.includes('search') ? Icons.Search : 
                               name.includes('code') || name.includes('python') ? Icons.Python : 
                               Icons.Studio;
                  const args = tc.arguments || tc.args || {};
                  return (
                    <div key={i} className="tool-call-wrapper-elite">
                      <details className="tool-call-indicator-elite">
                        <summary style={{ listStyle: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 16px', background: 'rgba(255,255,255,0.03)', borderRadius: '12px' }}>
                          <div className="tool-icon-mini-elite">
                             <Icon size={12} />
                          </div>
                          <span style={{ fontSize: '13px', fontWeight: 600 }}>Executing <code style={{ color: 'var(--color-accent-primary)', fontSize: '12px' }}>{tc.name}</code></span>
                          <div style={{ flex: 1 }} />
                          <Icons.ChevronDown size={14} className="details-chevron" />
                        </summary>
                        <div className="tool-trace-elite">
                           <pre style={{ margin: 0, padding: '16px', fontSize: '12px', background: 'rgba(0,0,0,0.2)', borderBottomLeftRadius: '12px', borderBottomRightRadius: '12px' }}>
                             <code>{JSON.stringify(args, null, 2)}</code>
                           </pre>
                        </div>
                      </details>
                    </div>
                  );
                })}

                {toolResponses.map((tr: any, i: number) => {
                  const name = tr.name?.toLowerCase() || '';
                  const Icon = name.includes('browser') ? Icons.Browser : 
                               name.includes('search') ? Icons.Search : 
                               name.includes('code') || name.includes('python') ? Icons.Python : 
                               Icons.Studio;
                  const responseContent = tr.response || tr.content || '';
                  const isImage = typeof responseContent === 'string' && (
                    responseContent.startsWith('data:image/') || 
                    /\.(png|jpg|jpeg|gif|webp)$/i.test(responseContent)
                  );
                  const isFilePath = typeof responseContent === 'string' && (
                    responseContent.includes('/') || responseContent.includes('\\')
                  ) && responseContent.length > 3 && responseContent.length < 255;
                  
                  const isMarkdown = typeof responseContent === 'string' && !isImage && !isFilePath && (
                    responseContent.includes('**') || responseContent.includes('##') || responseContent.includes('```') || responseContent.includes('- ')
                  );
                  
                  const outputId = `${event.id}-${i}`;
                  const isExpanded = expandedToolOutputs.has(outputId);

                  return (
                    <div key={i} className="tool-response-elite">
                      <div className="tool-response-header-elite">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <div className="tool-icon-mini-elite success">
                            <Icon size={12} />
                          </div>
                          <span style={{ fontWeight: 700, fontSize: '12px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{tr.name} Output</span>
                        </div>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          {isFilePath && (
                             <button onClick={() => window.open(`/api/files/download?path=${encodeURIComponent(responseContent)}`, '_blank')} className="utility-btn-mini" title="Download">
                                <Icons.Download size={12} />
                             </button>
                          )}
                          {!isImage && (
                            <button 
                              onClick={() => {
                                const newSet = new Set(expandedToolOutputs);
                                if (isExpanded) newSet.delete(outputId);
                                else newSet.add(outputId);
                                setExpandedToolOutputs(newSet);
                              }}
                              className="utility-btn-mini"
                            >
                              {isExpanded ? <Icons.ArrowUp size={12} /> : <Icons.Expand size={12} />}
                            </button>
                          )}
                          <button 
                            onClick={() => navigator.clipboard.writeText(typeof responseContent === 'object' ? JSON.stringify(responseContent, null, 2) : responseContent)}
                            className="utility-btn-mini"
                          >
                            <Icons.Copy size={12} />
                          </button>
                        </div>
                      </div>
                      <div className={`tool-response-content-elite ${isExpanded ? 'expanded' : 'snippet'}`}>
                        {isImage ? (
                          <div className="image-preview-elite" onClick={() => setZoomedImage(responseContent)}>
                            <img src={responseContent} alt="output" />
                          </div>
                        ) : isMarkdown ? (
                          <div className="markdown-body">
                             <ReactMarkdown>{responseContent}</ReactMarkdown>
                          </div>
                        ) : (
                          <pre><code>{typeof responseContent === 'object' ? JSON.stringify(responseContent, null, 2) : responseContent}</code></pre>
                        )}
                      </div>
                    </div>
                  );
                })}
                
                {callCode.map((cc: any, i: number) => (
                  <div key={i} className="code-block-elite">
                    <div className="code-header-elite">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                         <Icons.Python size={14} style={{ color: '#fdd663' }} />
                         <span style={{ fontSize: '12px', fontWeight: 700 }}>Python Sandbox</span>
                       </div>
                      <button onClick={() => navigator.clipboard.writeText(cc.code)} className="utility-btn-mini">
                        <Icons.Copy size={12} />
                      </button>
                    </div>
                    <pre><code>{cc.code}</code></pre>
                  </div>
                ))}

                {codeResults.map((cr: any, i: number) => {
                  const isOk = cr.outcome === 'OUTCOME_OK';
                  return (
                    <div key={i} className={`code-result-elite ${isOk ? 'success' : 'error'}`}>
                      <div className="result-header-elite">
                         <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                           {isOk ? <Icons.CheckCircle size={12} /> : <Icons.XCircle size={12} />}
                           <span>{isOk ? 'Standard Output' : 'Runtime Error'}</span>
                         </div>
                      </div>
                      <pre><code>{cr.output}</code></pre>
                    </div>
                  );
                })}
              </div>
            </div>
       </div>
          </div>
        );
        })}
 
        {pendingMessage && (
          <div className="chat-bubble user fade-in-up">
            <div style={{ whiteSpace: 'pre-wrap' }}>{pendingMessage}</div>
          </div>
        )}
 
        {(isThinking || (pendingMessage && activeSessionId && events.length === 0 && loading)) && (
          <div className="chat-bubble agent fade-in-up pulse-dante glass-card-premium" style={{ border: '1px solid rgba(168, 199, 250, 0.2)' }}>
            <div className="agent-name">
               <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                 <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }} className="thinking-glow">
                   <Icons.Dante size={14} style={{ color: 'var(--color-accent-primary)' }} />
                   <span style={{ fontWeight: 700, color: 'var(--color-accent-primary)', letterSpacing: '0.02em' }}>Orchestrator</span>
                 </div>
                 <button 
                   className="copy-btn" 
                   title="Cancel Operation" 
                   style={{ color: 'rgba(234, 67, 53, 0.6)', padding: '4px' }}
                   onClick={() => {
                      setSending(false);
                      setIsThinking(false);
                      setPendingMessage(null);
                      showNotification('Operation cancelled.', 'info');
                    }}
                 >
                    <Icons.Cancel size={14} />
                 </button>
               </div>
            </div>
            <div className="flex items-center gap-4" style={{ padding: '16px 0 8px' }}>
               <div className="spinner-xs" style={{ width: '16px', height: '16px', borderTopColor: 'var(--color-accent-primary)' }} />
               <span style={{ fontSize: '13px', color: 'var(--color-text-primary)', fontWeight: 500, opacity: 0.9 }}>
                {loading ? 'Establishing secure channel...' : 'Consulting swarm intelligence...'}
              </span>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>
 
      <div className="chat-header-actions">
         <div className={`system-health ${healthStatus !== 'operational' ? 'degraded' : ''}`}>
            <div className={`pulse-dot ${healthStatus === 'offline' ? 'offline' : healthStatus === 'degraded' ? 'degraded' : ''}`} />
            <span>{
              healthStatus === 'offline' ? 'OFFLINE' :
              healthStatus === 'degraded' ? 'DEGRADED' :
              'SWARM CONNECTED'
            }</span>
         </div>
         <div className="system-health" style={{ color: healthStatus === 'operational' ? 'var(--google-green)' : 'var(--color-text-secondary)', marginLeft: '12px', fontWeight: 500 }}>
            <Icons.Speed size={10} />
            <span>{healthStatus === 'operational' ? 'LIVE' : 'PAUSED'}</span>
         </div>
         <div style={{ flex: 1 }} />
         <button
           className={`utility-btn ${focusMode ? 'active' : ''}`}
           title={focusMode ? 'Exit Focus Mode' : 'Focus Mode'}
           onClick={() => setFocusMode(f => !f)}
         >
            <Icons.Focus size={14} />
         </button>
         <button
           className="utility-btn"
           title="Add Tag"
           onClick={async () => {
             const tag = window.prompt('Enter a tag for this session:');
             if (!tag?.trim() || !activeSessionId || !token) return;
             try {
               const result = await api.tagSession(token, activeSessionId, tag.trim(), companyId);
               setSessionTags(result.tags);
               showNotification(`Tag "${tag.trim()}" saved`, 'success');
             } catch {
               showNotification('Failed to save tag — please try again', 'error');
             }
           }}
         >
            <Icons.Tag size={14} />
         </button>
         <button className="utility-btn" title="Export Session Log" onClick={() => {
            const data = JSON.stringify(events, null, 2);
            const blob = new Blob([data], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `session_${activeSessionId || 'export'}.json`;
            a.click();
         }}>
            <Icons.Download size={14} />
         </button>
      </div>

      <div className="chat-input-area-wrapper">
        {attachment && (
          <div className="attachment-preview-matte">
             <div className="preview-thumb">
               <img src={attachment} alt="Upload preview" />
             </div>
             <div className="preview-meta">
                <span className="file-name">Image selected</span>
                <button className="clear-attachment-btn" onClick={() => setAttachment(null)} title="Remove attachment">
                   <Icons.Close size={14} />
                </button>
             </div>
          </div>
        )}
        <div className="chat-input-container">
          <label className="attachment-trigger-matte" title="Attach file">
            <Icons.Attachment size={18} />
            <input type="file" hidden accept="image/*" onChange={handleFileChange} />
          </label>
          <textarea
            className="chat-textarea-matte"
            placeholder={companyId ? `Orchestrate ${companyId} swarm...` : "Talk to Dante..."}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            aria-label="Agent prompt input"
          />
          <div className="input-utility-group">
            <button
              className={`voice-fab ${voiceActive ? 'active' : ''}`}
              title="Dante Voice Mode"
              id="btn-voice-launch"
              style={{ width: 40, height: 40 }}
              onClick={async () => {
                if (!token) return;
                // Extract last 10 messages for text-to-voice context handoff
                const chatHistory = events
                  .filter((e: any) => {
                    const p = e.payload || e;
                    const parts = p.content?.parts || [];
                    return parts.some((part: any) => part.text);
                  })
                  .slice(-10)
                  .map((e: any) => {
                    const p = e.payload || e;
                    const text = (p.content?.parts || [])
                      .filter((part: any) => part.text)
                      .map((part: any) => part.text)
                      .join(' ');
                    return {
                      role: p.author === 'user' ? 'user' : 'model',
                      text,
                    };
                  });
                setVoiceActive(true);
                await danteLive.start(token || '', chatHistory, companyId, activeSessionId || undefined);
              }}
            >
               <Icons.Voice size={20} />
            </button>
            <button
              className={`send-btn-matte ${(!input.trim() && !attachment) || sending ? 'disabled' : ''}`}
              onClick={() => handleSend()}
              disabled={(!input.trim() && !attachment) || sending}
              aria-label="Send message"
            >
              {sending ? <div className="md3-spinner-mini" /> : <Icons.Send size={18} />}
            </button>
          </div>
        </div>
      </div>

      {/* Voice Mode Overlay */}
      {voiceActive && (
        <VoiceOverlay
          danteLive={danteLive}
          onClose={() => setVoiceActive(false)}
        />
      )}

      {/* Zoomed Image Modal */}
      {zoomedImage && (
        <div 
          className="zoomed-image-modal" 
          onClick={() => setZoomedImage(null)}
          style={{
            position: 'fixed',
            top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.85)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            cursor: 'zoom-out',
            backdropFilter: 'blur(5px)',
            padding: '2rem'
          }}
        >
          <img 
            src={zoomedImage} 
            alt="Zoomed output" 
            style={{ 
              maxWidth: '100%', 
              maxHeight: '100%', 
              objectFit: 'contain',
              borderRadius: '8px',
              boxShadow: '0 10px 40px rgba(0,0,0,0.5)'
            }} 
          />
          <button 
            onClick={() => setZoomedImage(null)}
            style={{
              position: 'absolute',
              top: '20px',
              right: '20px',
              background: 'rgba(255,255,255,0.1)',
              border: 'none',
              color: 'white',
              width: '40px',
              height: '40px',
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              transition: 'background 0.2s'
            }}
            onMouseOver={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.2)'}
            onMouseOut={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.1)'}
          >
            <Icons.Close size={20} />
          </button>
        </div>
      )}
    </div>
  );

}
