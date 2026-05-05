# Architecture — ADK Virtual Company Manager

> **Generated:** 2026-05-03 · **Project:** personal-agency-official

---

## 🏛️ Executive Summary

The **ADK Virtual Company Manager** is a paradigm-shifting, serverless agent orchestration platform built on top of the **Google Agent Development Kit (ADK)**. Traditional LLM scripting typically involves linear, single-threaded executions that are brittle and prone to failure at scale. This application introduces the concept of **"Virtual Companies"**—hierarchical swarms of LLM agents (e.g., a "CEO" agent orchestrating specialized "Worker" agents) that execute complex, multi-stage, asynchronous objectives autonomously.

Built for enterprise-grade resilience, the architecture operates under a strict **"Zero Global State"** policy. It completely decouples HTTP request lifecycles from long-running agent executions, eliminating gateway timeouts. It relies heavily on **Google Cloud Firestore** as the single source of truth for everything: real-time event streaming via WebSockets, long-term vector memory, state persistence, token budget tracking, and inter-process communication between the stateless backend and the reactive frontend.

---

## ⚙️ The Technology Stack

| Component | Technology | Description / Purpose |
|---|---|---|
| **Frontend Framework** | React 19.2, Vite 8, TypeScript | High-performance, strictly typed UI rendering engine. |
| **Frontend Routing** | React Router v7 | Modern declarative routing with suspense boundaries. |
| **Visual Node Engine** | React Flow (`@xyflow/react`) | Powers the interactive, drag-and-drop Agent Studio canvas. |
| **Styling** | Tailwind CSS | Utility-first styling for the premium, dark-mode native UI. |
| **Backend Framework** | FastAPI + Uvicorn | High-throughput, async-native Python 3.11+ web framework. |
| **Agent Runtime** | Google ADK (`google-adk`) | The core orchestration engine (`Runner`, `App`, `LlmAgent`). |
| **Primary AI Models** | Gemini 1.5 Pro/Flash, Gemini 2.0 | Advanced cognitive reasoning via the Vertex AI GenAI SDK. |
| **Open Model Routing** | Google Cloud Model Garden | Support for third-party models (Anthropic, Meta, Mistral). |
| **Database & Pub/Sub** | Google Cloud Firestore | NoSQL document database powering `onSnapshot` real-time sync. |
| **Authentication** | Firebase Auth | Google OAuth 2.0 with backend Admin SDK verification. |
| **Frontend Hosting** | Firebase Hosting | Global CDN for lightning-fast static asset delivery. |
| **Backend Hosting** | Google Cloud Run | Stateless, auto-scaling, serverless containerized deployments. |
| **Browser Automation**| Playwright (Chromium) | Headless scraping toolkit for agents, fortified with OOM protections. |
| **Tool Extensibility** | Model Context Protocol (MCP)| Standardized protocol allowing agents to dynamically install servers. |

---

## 🧩 Core Architectural Pillars

### 1. Zero Global State (Ground Zero Compliance)
Agent configurations, system prompts, tool assignments, and graph topologies are completely mutable by the user in the frontend UI. To prevent cross-contamination, memory leaks, and concurrent execution race conditions, the backend **never** caches `LlmAgent` or `App` instances in RAM. Every single API request to run a swarm fetches the latest company topology from Firestore and dynamically compiles an entirely fresh agent tree and ADK `App` runner from scratch.

### 2. Decoupled Execution & Real-Time Streaming
Long-running agent workflows (web scraping, deep reasoning, coding) routinely exceed standard HTTP timeout thresholds (e.g., 30s or 60s on Cloud Run). 
- When a user submits a prompt, FastAPI intercepts it, delegates the ADK `Runner` to an `asyncio.create_task()` background worker, and instantly returns a `202 Accepted` response.
- The ADK `Runner` executes asynchronously, persisting every single agent action (internal thoughts, tool execution attempts, intermediate results, final outputs) to a Firestore `events` subcollection via the custom `firestore_session.py`.
- The React frontend subscribes to this subcollection via a custom `useFirestoreStream` hook, hydrating the `ChatStream.tsx` interface via WebSocket. You can close your browser tab, and the agents will finish their work in the cloud.

### 3. Hierarchical Swarm Orchestration
The system supports complex Directed Acyclic Graphs (DAGs) of agents designed in `AgentStudioPage.tsx`. A "CEO" agent receives the overarching business plan and the user's immediate request. The CEO is equipped with specific ADK delegation tools allowing it to pass sub-tasks to specialized "Worker" agents (e.g., passing a URL to a Web Scraper agent, then passing the scraped text to a Copywriter agent), waiting for their response, and aggregating their findings into a final strategic output.

### 4. Continuous Memory & Fact Distillation
Agents need to remember past interactions to be useful across sessions. Post-execution, a background pipeline (`firestore_memory.py`) evaluates the entire conversation transcript using Gemini. It extracts atomic semantic facts and updates a rolling company summary. These facts are embedded using Vertex AI (`text-embedding-004`) and saved to Firestore. Subsequent runs inject this memory back into the agent's context window via RAG (Retrieval-Augmented Generation), providing long-term continuity.

---

## 🔄 End-to-End Execution Flow

A deep dive into how a single message is processed by the architecture:

1. **User Input:** The user types a message in the UI and hits send. The React app performs a `POST /api/agents/run` request to the backend.
2. **Auth & Budget Gate:** `main.py` intercepts the request. It verifies the Firebase ID JWT token using the Admin SDK, and consults the `cost_tracker.py` middleware to ensure the user is within their daily USD token budget limit.
3. **Background Delegation:** The backend spins up an `asyncio.create_task()` passing the context to `orchestrator.py`, and returns a 202 to the frontend. The UI enters a streaming state.
4. **Agent Tree Compilation:** The orchestrator queries Firestore for the specific company configuration (CEO, Workers, links). It dynamically builds the ADK `LlmAgent` hierarchy, assigning the correct models and system prompts.
5. **Tool & MCP Initialization:** Built-in Python tools (Playwright, RAG) are attached. Any configured Model Context Protocol (MCP) servers are spawned as local subprocesses (`npx`). The ADK translates their capabilities into callable tools and maps them to the respective agents.
6. **Execution & Streaming:** The ADK `Runner` begins execution. Every thought and action is intercepted by `FirestoreSessionService` and instantly written as an Event document to Firestore.
7. **UI Hydration:** The frontend's `useFirestoreStream` hook receives WebSocket updates from Firestore and triggers React re-renders in `ChatStream.tsx` instantaneously as new event documents arrive, creating a typing effect.
8. **Memory Distillation:** Upon completion, the Orchestrator analyzes the full transcript, embeds new extracted facts via Vertex AI, and updates the company's long-term memory summary in the background, making it ready for the next run.

---

## 🛡️ Security, Scaling, & Resilience Mechanisms

Operating an autonomous agentic swarm in a production environment requires specific safeguards:

- **A2A Deadlock Prevention:** LLMs can hallucinate and get stuck in infinite loops, delegating tasks back and forth forever. `tool_sanitizer.py` tracks agent-to-agent delegation paths and force-breaks cycles if an agent is recursively invoked beyond a safe threshold.
- **Atomic Token Budgets:** Token usage is tracked via ADK `usage_metadata` and written to Firestore using atomic increments (`FieldValue.increment()`). This guarantees budgets are enforced mathematically even if multiple agents run concurrently in different containers.
- **OOM Protection:** The Playwright `headless_browser.py` tool uses `asyncio.Semaphore(1)` to ensure only one heavy Chromium instance runs at a time within the constrained Cloud Run container memory limits.
- **Graceful Shutdown:** `main.py` intercepts `SIGTERM` signals from Cloud Run during autoscaling scale-downs. It allows active background agent tasks up to 10 seconds to gracefully persist their current conversational state to Firestore before container termination.
- **Model Fallbacks:** The orchestrator intelligently parses generic model names requested by the user and remaps them to full Vertex AI Model Garden endpoints based on the publisher, ensuring seamless routing if a primary model is rate-limited.

---

## 📁 Codebase Directory Structure

```text
socialmediaagencytest/
├── firebase.json                          ← Firebase configuration and Cloud Run rewrite rules
├── firestore.rules                        ← Security rules (strict owner-only data isolation)
├── architecture.md                        ← Architectural documentation (this file)
├── README.md                              ← Project overview and onboarding
│
├── backend/                               ← FastAPI Backend (Cloud Run)
│   ├── main.py                            ★ API Gateway, lifecycle, async background task delegation
│   ├── orchestrator.py                    ★ Agent factory, ADK Runner wrapper, MCP loader, memory distillation
│   ├── auth.py                            ← Firebase Admin token verification
│   ├── requirements.txt                   ← Strict Python dependency pinning
│   │
│   ├── agents/
│   │   ├── dante.py                       ← Fallback base agent builder
│   │   └── tools/                         ← ADK Tool Definitions
│   │       ├── platform_tools.py          ← Agent topology and company CRUD
│   │       ├── rag_tools.py               ← Vector-based memory retrieval
│   │       ├── mcp_registry.py            ← Model Context Protocol integration logic
│   │       ├── headless_browser.py        ← Playwright DOM extraction
│   │
│   ├── sessions/
│   │   └── firestore_session.py           ★ Custom ADK BaseSessionService (Firestore event persistence)
│   │
│   ├── memory/
│   │   └── firestore_memory.py            ← Storage operations for distilled facts and embeddings
│   │
│   └── middleware/
│       ├── cost_tracker.py                ← Atomic token/budget tracking
│       ├── retry_guard.py                 ← Exponential backoff for API limit resilience
│       └── tool_sanitizer.py              ← Safety middleware, prompt injection & A2A deadlock prevention
│
└── frontend/                              ← React Frontend (Firebase Hosting)
    ├── package.json                       ← Node dependencies and Vite scripts
    ├── vite.config.ts                     ← Vite bundler configuration
    ├── src/
    │   ├── App.tsx                        ← Root router and authentication guard
    │   ├── index.css                      ← Global design tokens (Tailwind)
    │   │
    │   ├── pages/
    │   │   ├── ChatPage.tsx               ← Main agent chat and real-time streaming view
    │   │   ├── AgentStudioPage.tsx        ← Visual graph editor for agent topologies
    │   │   ├── CompaniesPage.tsx          ← Virtual company management & list view
    │   │   ├── Dashboard.tsx              ← Analytics and high-level overview
    │   │   └── SettingsPage.tsx           ← User preferences and API key management
    │   │
    │   ├── components/
    │   │   ├── ChatStream.tsx             ★ Renders real-time ADK events (thoughts, tools, text)
    │   │   ├── AgentGraphCanvas.tsx       ← React Flow node editor
    │   │   ├── AgentSidePanel.tsx         ← Node property editor in the studio
    │   │   └── CostMeter.tsx              ← Visual budget tracking component
    │   │
    │   ├── hooks/
    │   │   └── useFirestoreStream.ts      ★ Crucial onSnapshot wrapper for real-time reactivity
    │   │
    │   └── lib/
    │       ├── api.ts                     ← Typed REST HTTP client
    │       └── firebase.ts                ← Firebase initialization
```
