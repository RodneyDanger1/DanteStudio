# ADK Virtual Company Manager

> A highly-scalable, serverless Agent Orchestration platform powered by the **Google Agent Development Kit (ADK)**. Build, manage, and execute hierarchical swarms of AI agents acting as a "Virtual Company," all controlled through a premium React web interface with real-time Firestore streaming.

---

## 🎯 The Purpose of the App

The **ADK Virtual Company Manager** solves the scaling and orchestration challenges of complex multi-agent AI systems. Instead of hardcoding single-purpose scripts that act linearly, this platform allows users to architect entire "Virtual Companies." You define a "CEO" agent with a overarching business plan, who dynamically orchestrates highly specialized "Worker" sub-agents (e.g., a "Researcher" agent, a "Copywriter" agent, a "Data Analyst" agent) to collaboratively achieve complex, multi-step objectives autonomously.

## 🚀 Why It's Unique

Most existing agent frameworks struggle in production because they rely on long-running synchronous HTTP connections, tightly couple state to memory, and break under scale. This application is uniquely built for **enterprise-grade resilience**:

1. **Zero Global State:** The backend operates entirely statelessly. No agent memory or topology is stored in server RAM. Every request reconstructs the required agent topology on the fly.
2. **True Decoupled Execution:** Long-running agent tasks are decoupled from the HTTP request lifecycle. You can submit a complex prompt, close your browser tab, go to sleep, and the agents will continue their multi-stage collaboration in the background on Google Cloud Run.
3. **Real-Time Observability via WebSockets:** Every internal thought, tool call, error, and result is streamed natively to Google Cloud Firestore, instantly hydrating the React UI via onSnapshot listeners. You literally watch the agents "think" and communicate with each other in real-time.
4. **Model Context Protocol (MCP) Integration:** Agents aren't limited to hardcoded tools. The system dynamically installs and uses standardized open-source MCP servers to securely access local file systems, external APIs, and custom enterprise tools.

---

## 🛠️ Technology Stack & Hosting

The application utilizes a modern, typed, and scalable stack spanning TypeScript and Python, heavily relying on Google Cloud Platform for infrastructure.

### Frontend
- **Language / Framework:** React 19.2.5, Vite 8, TypeScript.
- **Routing:** React Router v7 for declarative, lazy-loaded navigation.
- **UI & Visualization:** Tailwind CSS for styling, and React Flow (@xyflow/react) for the interactive drag-and-drop visual agent studio.
- **Hosting:** **Firebase Hosting**, providing fast CDN edge routing and seamless integration with the Google ecosystem.

### Backend
- **Language / Framework:** Python 3.11+, FastAPI (ASGI standard), Uvicorn.
- **Agent Orchestration:** Google Agent Development Kit (ADK) (google-adk).
- **AI Models & APIs:** 
  - Gemini 1.5 Pro/Flash, Gemini 2.0 (via Vertex AI).
  - Open model routing via Google Cloud Model Garden (supporting Anthropic Claude, Meta Llama, Mistral).
- **Hosting:** **Google Cloud Run**, deploying the Python backend as stateless, auto-scaling containers.

### Database, Sync & Auth
- **Database:** **Google Cloud Firestore** (Native mode). Used as the single source of truth for user data, agent configurations, budget tracking, and real-time event streaming.
- **Authentication:** **Firebase Authentication** (Google OAuth 2.0), verified server-side using the Firebase Admin SDK.

---

## ✨ Core Features

- **Visual Agent Studio:** Construct complex agent topologies (DAGs) using a drag-and-drop React Flow canvas (AgentStudioPage.tsx). Link CEOs to workers, assign tools, and define system prompts visually.
- **Extensive Tool Integration:** Built-in Python tools for headless web browsing (Playwright), Google Workspace (Gmail/Drive), and memory vector search.
- **Long-Term Memory:** Post-execution background tasks utilize Gemini and Vertex AI embeddings (	ext-embedding-004) to distill entire conversations into atomic facts. These are saved to Firestore via irestore_memory.py, providing agents with persistent contextual memory across days and sessions.
- **Robust Cost Management:** Real-time token usage aggregation and daily USD budget enforcement. Utilizes Firestore atomic increments (FieldValue.increment()) in cost_tracker.py to prevent budget overruns during concurrent agent runs.
- **Safety Middleware:** Pre-execution tool sanitization to prevent prompt injection, shell exploits, and infinite agent-to-agent (A2A) delegation loops via 	ool_sanitizer.py.

---

## 📂 Codebase Explanation In-Depth

### /frontend
The frontend is a React application built with Vite. It handles the user interface, authentication state, and real-time data binding.
- **src/pages/**: Contains the main views. ChatPage.tsx handles the real-time interaction with the agent swarm. AgentStudioPage.tsx holds the React Flow canvas for designing companies.
- **src/components/ChatStream.tsx**: The most critical UI component. It parses the incoming stream of ADK events from Firestore and renders a timeline of thoughts, tool executions, sub-agent delegations, and final markdown responses.
- **src/hooks/useFirestoreStream.ts**: The data-layer bridge. It establishes an onSnapshot WebSocket connection to Firestore, piping background agent updates directly into React's state engine.

### /backend
The backend is a FastAPI Python server designed for high throughput and background task processing.
- **main.py**: The API Gateway. It receives HTTP requests, verifies the Firebase JWT token, checks the user's daily budget, and spins up a non-blocking syncio background task to run the agents, immediately returning a 202 Accepted to the client.
- **orchestrator.py**: The heart of the application. It fetches the user's company design from Firestore, compiles a fresh LlmAgent tree, initializes MCP servers via subprocesses, and manages post-execution memory distillation.
- **sessions/firestore_session.py**: A custom implementation of the ADK Session manager. Instead of printing agent thoughts to the console, it serializes them and pushes them to Firestore, powering the real-time UI.
- **middleware/**: Contains cost_tracker.py (atomic budget enforcement), 	ool_sanitizer.py (security against A2A deadlocks), and etry_guard.py (exponential backoff).

---

## 🚀 Getting Started

### Prerequisites
- Node.js 18+
- Python 3.11+
- Google Cloud Project with Firestore, Firebase Auth, and Vertex AI APIs enabled.

### 1. Backend Setup

`ash
cd backend
python -m venv .venv
# Activate environment
source .venv/bin/activate  # macOS/Linux
.venv\Scripts\activate     # Windows

pip install -r requirements.txt

# Configure environment
cp .env.example .env
# Edit .env with your GCP project details (Firebase credentials, GCP Project ID)

# Start FastAPI server
uvicorn main:app --host 0.0.0.0 --port 8080
`

### 2. Frontend Setup

`ash
cd frontend
npm install

# Start Vite dev server
npm run dev
# The UI will be available at http://localhost:5173
`

### Local Development Mode
Setting ENVIRONMENT=development in ackend/.env enables a demo-token authentication bypass, allowing you to test the orchestration engine locally without requiring full Firebase credential setup.

---

## License

Private — All rights reserved.
