/**
 * API client for the ADK backend.
 * All requests include the Firebase token in the Authorization header.
 */

const API_BASE = import.meta.env.VITE_API_URL || '/api';

async function apiFetch<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  const { token, ...fetchOptions } = options;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(fetchOptions.headers as Record<string, string>),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...fetchOptions,
    headers,
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ detail: 'Unknown error' }));
    throw new Error(error.detail || `API error: ${response.status}`);
  }

  return response.json();
}

export const api = {
  // Sessions
  createSession: (token: string, companyId?: string) =>
    apiFetch<{ sessionId: string }>('/sessions/create', {
      method: 'POST',
      token,
      body: JSON.stringify({ company_id: companyId }),
    }),



  // Agent execution
  runAgent: (
    token: string,
    message: string,
    sessionId?: string,
    companyId?: string,
    attachment?: string,
    workspaceToken?: string | null
  ) => {
    const headers: Record<string, string> = {};
    if (workspaceToken) {
      headers['X-Workspace-Token'] = workspaceToken;
    }
    
    return apiFetch<{ sessionId: string; status: string }>(`/agents/run`, {
      method: 'POST',
      token,
      headers,
      body: JSON.stringify({
        message,
        session_id: sessionId,
        company_id: companyId,
        attachment,
      }),
    });
  },

  // Companies
  createCompany: (token: string, name: string, businessPlan: string) =>
    apiFetch<{ companyId: string; name: string }>('/companies', {
      method: 'POST',
      token,
      body: JSON.stringify({ name, business_plan: businessPlan }),
    }),

  listCompanies: (token: string) =>
    apiFetch<{ companies: Array<any> }>('/companies', { token }),

  getCompany: (token: string, companyId: string) =>
    apiFetch<any>(`/companies/${companyId}`, { token }),

  updateCompany: (
    token: string,
    companyId: string,
    data: { name?: string; businessPlan?: string; edges?: Array<Record<string, unknown>>; layout?: Array<Record<string, unknown>>; ceoModel?: string; ceoTemperature?: number; ceoInstruction?: string; ceoTools?: string[] }
  ) =>
    apiFetch<{ status: string; companyId: string }>(`/companies/${companyId}`, {
      method: 'PUT',
      token,
      body: JSON.stringify({
        name: data.name,
        business_plan: data.businessPlan,
        edges: data.edges,
        layout: data.layout,
        ceo_model: data.ceoModel,
        ceo_temperature: data.ceoTemperature,
        ceo_instruction: data.ceoInstruction,
        ceo_tools: data.ceoTools,
      }),
    }),

  // Agent configs
  refineInstruction: (token: string, payload: { instruction: string; role: string; model: string }) =>
    apiFetch<{ refined: string }>('/agents/refine-instruction', {
      method: 'POST',
      token,
      body: JSON.stringify(payload),
    }),

  createAgentConfig: (
    token: string,
    companyId: string,
    config: { name: string; instruction: string; description?: string; model?: string; tools?: string[]; temperature?: number }
  ) =>
    apiFetch<{ agentId: string; name: string }>(
      `/companies/${companyId}/agents`,
      {
        method: 'POST',
        token,
        body: JSON.stringify(config),
      }
    ),
  deleteCompany: (token: string, companyId: string) =>
    apiFetch<{ status: string; companyId: string }>(`/companies/${companyId}`, {
      method: 'DELETE',
      token,
    }),

  updateAgentConfig: (
    token: string,
    companyId: string,
    agentId: string,
    config: { name: string; instruction: string; description?: string; model?: string; tools?: string[]; temperature?: number }
  ) =>
    apiFetch<{ status: string }>(
      `/companies/${companyId}/agents/${agentId}`,
      {
        method: 'PUT',
        token,
        body: JSON.stringify(config),
      }
    ),

  listAgentConfigs: (token: string, companyId: string) =>
    apiFetch<{ agents: Array<any> }>(
      `/companies/${companyId}/agents`,
      { token }
    ),

  deleteAgentConfig: (token: string, companyId: string, agentId: string) =>
    apiFetch<{ status: string; agentId: string }>(
      `/companies/${companyId}/agents/${agentId}`,
      { method: 'DELETE', token }
    ),

  // Sessions — Phase 2.3
  getSessions: (token: string, companyId?: string) => {
    let url = '/sessions';
    if (companyId) {
      url += `?company_id=${encodeURIComponent(companyId)}`;
    }
    return apiFetch<{
      sessions: Array<{
        sessionId: string;
        appName: string;
        lastUpdateTime: number;
      }>;
    }>(url, { token });
  },

  deleteSession: (token: string, sessionId: string, companyId?: string) => {
    let url = `/sessions/${encodeURIComponent(sessionId)}`;
    if (companyId) {
      url += `?company_id=${encodeURIComponent(companyId)}`;
    }
    return apiFetch<{ status: string }>(url, {
      method: 'DELETE',
      token,
    });
  },

  // Session tagging — Item 2 fix (backend route now exists)
  tagSession: (token: string, sessionId: string, tag: string, companyId?: string) => {
    const qs = companyId ? `?company_id=${encodeURIComponent(companyId)}` : '';
    return apiFetch<{ status: string; sessionId: string; tags: string[] }>(
      `/sessions/${encodeURIComponent(sessionId)}/tag${qs}`,
      { method: 'POST', token, body: JSON.stringify({ tag }) }
    );
  },

  untagSession: (token: string, sessionId: string, tag: string, companyId?: string) => {
    const encodedTag = encodeURIComponent(tag);
    const qs = companyId ? `?company_id=${encodeURIComponent(companyId)}` : '';
    return apiFetch<{ status: string; sessionId: string; tags: string[] }>(
      `/sessions/${encodeURIComponent(sessionId)}/tag/${encodedTag}${qs}`,
      { method: 'DELETE', token }
    );
  },

  getSessionTags: (token: string, sessionId: string, companyId?: string) => {
    const qs = companyId ? `?company_id=${encodeURIComponent(companyId)}` : '';
    return apiFetch<{ sessionId: string; tags: string[] }>(
      `/sessions/${encodeURIComponent(sessionId)}/tags${qs}`,
      { token }
    );
  },

  getUsage: (token: string) =>
    apiFetch<{
      date: string;
      inputTokens: number;
      outputTokens: number;
      estimatedCostUsd: number;
      requestCount: number;
      dailyBudgetUsd: number;
      budgetRemaining: number;
    }>('/usage', { token }),

  getCompanyCosts: (token: string, companyId: string) =>
    apiFetch<{
      total_input_tokens: number;
      total_output_tokens: number;
      total_cost_usd: number;
    }>(`/companies/${companyId}/costs`, { token }),

  // Agent status — Phase 4 connectivity check
  getAgentStatus: (token: string) =>
    apiFetch<{
      status: string;
      uid: string;
      services: {
        firestore: string;
        gemini_model: string;
        gemini_available: boolean;
        session_service: string;
        memory_service: string;
      };
      dante_agent: string;
    }>('/agents/status', { token }),

  // Nightly Reflection — Pillar 4, Issue #40
  triggerReflection: (token: string, companyId: string) =>
    apiFetch<{
      status: string;
      facts_extracted?: number;
      summary_updated?: boolean;
      reason?: string;
    }>('/internal/reflect', {
      method: 'POST',
      token,
      body: JSON.stringify({ company_id: companyId }),
    }),

  // MCP servers
  getCompanyMcps: (token: string, companyId: string) =>
    apiFetch<{
      mcpServers: Array<{
        name: string;
        url?: string;
        command?: string;
        [key: string]: any;
      }>;
      availableMcps: Record<string, any>;
    }>(`/companies/${companyId}/mcp`, { token }),

  installMcp: (token: string, companyId: string, serverName: string) =>
    apiFetch<{ status: string; mcpServers: any[] }>(`/companies/${companyId}/mcp/install`, {
      method: 'POST',
      token,
      body: JSON.stringify({ server_name: serverName }),
    }),

  uninstallMcp: (token: string, companyId: string, serverName: string) =>
    apiFetch<{ status: string; mcpServers: any[] }>(`/companies/${companyId}/mcp/uninstall`, {
      method: 'POST',
      token,
      body: JSON.stringify({ server_name: serverName }),
    }),

  // Memory retrieval
  getCompanyMemory: (token: string, companyId: string) =>
    apiFetch<{
      companyId: string;
      summary: string;
      facts: Array<{ text: string; category: string; sourceDate: string; createdAt: string }>;
    }>(`/companies/${companyId}/memory`, { token }),

  // Settings
  updateBudget: (token: string, dailyBudgetUsd: number) =>
    apiFetch<{ status: string }>('/settings/budget', {
      method: 'POST',
      token,
      body: JSON.stringify({ dailyBudgetUsd }),
    }),
  // Config
  getModelConfig: () =>
    apiFetch<{
      models: Array<{
        id: string;
        name: string;
        category: string;
        desc: string;
        pricing?: { input: number; output: number };
      }>;
      tools: Array<{
        id: string;
        label: string;
        description: string;
      }>;
    }>('/config/models'),
};

