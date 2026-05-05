"""
Canonical Configuration — ADK Virtual Company Manager.
Centralized source of truth for models, tools, and system-wide defaults.
"""

import os
from typing import Any

# ------------------------------------------------------------------
# System Defaults
# ------------------------------------------------------------------

DEFAULT_CEO_MODEL = os.getenv("VERTEX_AI_MODEL", "gemini-2.5-pro")
DEFAULT_WORKER_MODEL = os.getenv("VERTEX_AI_WORKER_MODEL", "gemini-2.5-flash")

# Specialized Models
FACT_EXTRACTION_MODEL = "gemini-2.5-flash"
SUMMARY_MODEL = "gemini-2.5-flash"
EMBEDDING_MODEL = "text-embedding-005"  # Rule 2 fix: canonical 2026 GA embedding model

# ------------------------------------------------------------------
# Pricing Registry (USD per 1M tokens)
# ------------------------------------------------------------------

PRICING = {
    # --- Gemini 2.0 ---
    "gemini-2.0-pro-exp": {"input": 1.25, "output": 5.00},
    "gemini-2.0-flash": {"input": 0.15, "output": 0.60},
    "gemini-2.0-flash-exp": {"input": 0.15, "output": 0.60},
    "gemini-2.0-flash-lite": {"input": 0.075, "output": 0.30},
    "gemini-2.0-flash-thinking-exp": {"input": 1.25, "output": 5.00},

    # --- Gemini 1.5 ---
    "gemini-1.5-pro": {"input": 1.25, "output": 5.00},
    "gemini-1.5-flash": {"input": 0.075, "output": 0.30},
    "gemini-1.5-flash-8b": {"input": 0.0375, "output": 0.15},

    # --- Anthropic ---
    "claude-3-7-sonnet": {"input": 3.00, "output": 15.00},
    "claude-3-5-sonnet-v2": {"input": 3.00, "output": 15.00},
    "claude-3-5-haiku": {"input": 0.25, "output": 1.25},
    "claude-3-opus": {"input": 15.00, "output": 75.00},

    # --- OpenAI ---
    "gpt-4o": {"input": 2.50, "output": 10.00},
    "gpt-4o-mini": {"input": 0.15, "output": 0.60},
    "o1": {"input": 15.00, "output": 60.00},
    "o3-mini": {"input": 1.10, "output": 4.40},

    # --- Meta & Mistral ---
    "llama-3.3-70b-instruct-v1": {"input": 0.60, "output": 1.80},
    "llama3-405b-instruct-v1": {"input": 5.00, "output": 15.00},
    "mistral-large-2407": {"input": 2.00, "output": 6.00},
    "codestral": {"input": 1.00, "output": 3.00},

    # --- Specialized ---
    "medpalm-2": {"input": 1.50, "output": 5.00},
    "imagen": {"fixed": 0.02}, # Price per image
}

# ------------------------------------------------------------------
# Model Catalog
# ------------------------------------------------------------------
# This is the single source of truth for the Model Garden.
# Frontend fetches this via /api/config/models to render dropdowns.
# ------------------------------------------------------------------

MODEL_CATALOG = [
    # ── Gemini 2.5 (Current GA — Rule 2 fix: now first-class entries) ────────
    {"id": "gemini-2.5-pro",        "name": "Gemini 2.5 Pro",        "category": "Google",          "desc": "Most capable — deep reasoning & 1M context", "pricing": {"input": 1.25, "output": 10.00}},
    {"id": "gemini-2.5-flash",      "name": "Gemini 2.5 Flash",      "category": "Google",          "desc": "Speed + intelligence balanced",              "pricing": {"input": 0.15, "output": 0.60}},
    {"id": "gemini-2.5-flash-lite", "name": "Gemini 2.5 Flash Lite", "category": "Google",          "desc": "Ultra-low cost, high-volume tasks",           "pricing": {"input": 0.075, "output": 0.30}},

    # ── Gemini 2.0 (Previous gen — kept for user compatibility) ─────────────
    {"id": "gemini-2.0-flash",              "name": "Gemini 2.0 Flash",         "category": "Google (Legacy)", "desc": "Multi-modal pioneer → routes to 2.5 Flash", "pricing": PRICING["gemini-2.0-flash"]},
    {"id": "gemini-2.0-flash-exp",          "name": "Gemini 2.0 Flash Exp",     "category": "Google (Legacy)", "desc": "Experimental → routes to 2.5 Flash",        "pricing": PRICING["gemini-2.0-flash-exp"]},
    {"id": "gemini-2.0-flash-thinking-exp", "name": "Gemini 2.0 Thinking",      "category": "Google (Legacy)", "desc": "Step-by-step reasoning → routes to 2.5 Pro", "pricing": PRICING["gemini-2.0-flash-thinking-exp"]},
    {"id": "gemini-2.0-pro-exp-02-05",      "name": "Gemini 2.0 Pro (Preview)", "category": "Google (Legacy)", "desc": "Preview → routes to 2.5 Pro",                "pricing": PRICING["gemini-2.0-pro-exp"]},

    # ── Gemini 1.5 (Legacy — kept for compatibility) ─────────────────────────
    {"id": "gemini-1.5-pro",      "name": "Gemini 1.5 Pro",      "category": "Google (Legacy)", "desc": "Previous flagship → routes to 2.5 Pro",       "pricing": PRICING["gemini-1.5-pro"]},
    {"id": "gemini-1.5-flash",    "name": "Gemini 1.5 Flash",    "category": "Google (Legacy)", "desc": "Previous flash → routes to 2.5 Flash",         "pricing": PRICING["gemini-1.5-flash"]},
    {"id": "gemini-1.5-flash-8b", "name": "Gemini 1.5 Flash 8B", "category": "Google (Legacy)", "desc": "Previous lightweight → routes to 2.5 Flash Lite","pricing": PRICING["gemini-1.5-flash-8b"]},

    # ── Anthropic via Vertex AI Model Garden ─────────────────────────────────
    {"id": "claude-3-7-sonnet",    "name": "Claude 3.7 Sonnet",    "category": "Anthropic", "desc": "Hybrid reasoning — best for complex analysis & code", "pricing": PRICING["claude-3-7-sonnet"]},
    {"id": "claude-3-5-sonnet-v2", "name": "Claude 3.5 Sonnet v2", "category": "Anthropic", "desc": "Creative writing & instruction following",            "pricing": PRICING["claude-3-5-sonnet-v2"]},
    {"id": "claude-3-5-haiku",     "name": "Claude 3.5 Haiku",     "category": "Anthropic", "desc": "Fastest Anthropic model for simple tasks",            "pricing": PRICING["claude-3-5-haiku"]},
    {"id": "claude-3-opus",        "name": "Claude 3 Opus",        "category": "Anthropic", "desc": "Legacy flagship for complex tasks",                  "pricing": PRICING["claude-3-opus"]},

    # ── OpenAI via API Gateway ────────────────────────────────────────────────
    {"id": "gpt-4o",     "name": "GPT-4o",     "category": "OpenAI", "desc": "Industry standard",   "pricing": PRICING["gpt-4o"]},
    {"id": "gpt-4o-mini","name": "GPT-4o Mini","category": "OpenAI", "desc": "Cost-effective GPT",  "pricing": PRICING["gpt-4o-mini"]},
    {"id": "o1",         "name": "o1",         "category": "OpenAI", "desc": "Complex logic",       "pricing": PRICING["o1"]},
    {"id": "o3-mini",    "name": "o3 Mini",    "category": "OpenAI", "desc": "Reasoning optimized", "pricing": PRICING["o3-mini"]},

    # ── Meta via Vertex AI Model Garden ──────────────────────────────────────
    {"id": "llama-3.3-70b-instruct-v1", "name": "Llama 3.3 70B", "category": "Meta", "desc": "Best open-source reasoning model",                 "pricing": PRICING["llama-3.3-70b-instruct-v1"]},
    {"id": "llama3-405b-instruct-v1",   "name": "Llama 3.1 405B","category": "Meta", "desc": "Largest open-source — near-frontier quality",      "pricing": PRICING["llama3-405b-instruct-v1"]},

    # ── DeepSeek (direct API) ─────────────────────────────────────────────────
    {"id": "deepseek-chat",     "name": "DeepSeek V3", "category": "DeepSeek", "desc": "High-performance MoE model",         "pricing": {"input": 0.14, "output": 0.28}},
    {"id": "deepseek-reasoner", "name": "DeepSeek R1", "category": "DeepSeek", "desc": "Chain-of-thought specialist (math/code)","pricing": {"input": 0.55, "output": 2.19}},

    # ── Mistral via Vertex AI Model Garden ───────────────────────────────────
    {"id": "mistral-large-2407", "name": "Mistral Large 2", "category": "Mistral", "desc": "European flagship, strong at structured tasks",    "pricing": PRICING["mistral-large-2407"]},
    {"id": "codestral",          "name": "Codestral",        "category": "Mistral", "desc": "Purpose-built for code generation & completion", "pricing": PRICING["codestral"]},
]


# ------------------------------------------------------------------
# Tool Catalog
# ------------------------------------------------------------------

TOOL_CATALOG = [
    {"id": "web_browse", "label": "Web Browser", "description": "Browse websites and extract content"},
    {"id": "google_search", "label": "Google Search", "description": "Search the live web via Google"},
    {"id": "search_company_brain", "label": "Company Brain", "description": "Search long-term strategy and docs"},
    {"id": "search_company_memory", "label": "Company Memory", "description": "Search short-term session history"},
    {"id": "search_adk_docs", "label": "ADK Docs", "description": "Official technical documentation search"},
    {"id": "generate_image", "label": "Imagen 3", "description": "Generate photorealistic brand assets"},
    {"id": "create_agent", "label": "Agent Recruiter", "description": "CEO tool: Spawn new specialized agents"},
    {"id": "list_agents", "label": "Staff Directory", "description": "CEO tool: List all active agents"},
    {"id": "save_file", "label": "File Manager", "description": "Save generated assets and documents"},
    {"id": "list_files", "label": "Asset Library", "description": "List all company files and assets"},
    {"id": "read_file", "label": "File Reader", "description": "Read content of saved files"},
    {"id": "search_gmail", "label": "Gmail Search", "description": "Search company emails"},
    {"id": "search_google_drive", "label": "Drive Search", "description": "Search company cloud storage"},
    {"id": "read_session_history", "label": "History Reader", "description": "Audit past session transcripts"},
    {"id": "track_usage", "label": "Cost Auditor", "description": "Audit token usage and spend"},
    {"id": "post_to_twitter", "label": "X / Twitter", "description": "Post content to company X account"},
    {"id": "post_to_linkedin", "label": "LinkedIn", "description": "Post professional updates"},
    {"id": "post_to_instagram", "label": "Instagram", "description": "Post visual content and reels"},
    {"id": "get_social_metrics", "label": "Social Analytics", "description": "Track post performance and engagement"},
    {"id": "search_mcp_catalog", "label": "MCP Catalog", "description": "Discover external tool integrations"},
    {"id": "install_mcp", "label": "MCP Installer", "description": "Install new capabilities from MCP"},
]

# ------------------------------------------------------------------
# Model Mapping Logic
# ------------------------------------------------------------------

def map_model_name(model_id: str | None, default_model: str = DEFAULT_CEO_MODEL) -> str:
    """
    Map friendly model IDs to canonical backend strings.
    Handles Vertex AI resource paths, Publisher mappings, and short-names.
    """
    name = (model_id or default_model).strip().lower()
    
    # 1. If it's already a full Vertex AI path, return as is
    if name.startswith("projects/") and "/publishers/" in name:
        return name

    # 2. Hardcoded Mapping Table (The 'Translation' layer)
    # This ensures "gemini-2.0-flash" becomes "gemini-2.0-flash-001" etc.
    mapping = {
        # ── Gemini 2.5 (pass-through) ─────────────────────────────────────
        "gemini-2.5-pro":          "gemini-2.5-pro",
        "gemini-2.5-flash":        "gemini-2.5-flash",
        "gemini-2.5-flash-lite":   "gemini-2.5-flash-lite",
        # ── Gemini 2.0 → 2.5 remaps ──────────────────────────────────────
        "gemini-2.0-flash":              "gemini-2.5-flash",
        "gemini-2.0-flash-exp":          "gemini-2.5-flash",
        "gemini-2.0-flash-thinking-exp": "gemini-2.5-pro",
        "gemini-2.0-pro-exp-02-05":      "gemini-2.5-pro",
        # ── Gemini 1.5 → 2.5 remaps ──────────────────────────────────────
        "gemini-1.5-pro":      "gemini-2.5-pro",
        "gemini-1.5-flash":    "gemini-2.5-flash",
        "gemini-1.5-flash-8b": "gemini-2.5-flash-lite",
        # ── Embedding models (Rule 2 fix) ─────────────────────────────────
        "gemini-embedding-001": "text-embedding-005",  # legacy alias
        "text-embedding-004":   "text-embedding-005",  # legacy alias
        "text-embedding-005":   "text-embedding-005",  # canonical pass-through
        # ── Anthropic (versioned) ─────────────────────────────────────────
        "claude-3-7-sonnet":    "claude-3-7-sonnet@20250219",
        "claude-3-5-sonnet-v2": "claude-3-5-sonnet-v2@20241022",
        "claude-3-5-haiku":     "claude-3-5-haiku-v1@20241022",
        "claude-3-opus":        "claude-3-opus@20240229",
        # ── OpenAI (pass-through) ─────────────────────────────────────────
        "gpt-4o":     "gpt-4o",
        "gpt-4o-mini":"gpt-4o-mini",
        "o1":         "o1",
        "o3-mini":    "o3-mini",
        # ── DeepSeek / Meta / Mistral (pass-through) ─────────────────────
        "deepseek-chat":             "deepseek-chat",
        "deepseek-reasoner":         "deepseek-reasoner",
        "llama-3.3-70b-instruct-v1": "llama-3.3-70b-instruct-v1",
        "llama3-405b-instruct-v1":   "llama3-405b-instruct-v1",
        "mistral-large-2407":        "mistral-large-2407",
        "codestral":                 "codestral",
    }

    if name in mapping:
        name = mapping[name]

    # 3. Heuristic mapping for models that require publisher paths.
    #
    # CRITICAL: Embedding models are called via client.models.embed_content()
    # with a short name — they do NOT use publisher resource paths.
    # Guard against any embedding model name reaching the heuristic below.
    _EMBEDDING_PREFIXES = ("text-embedding-", "textembedding-", "multimodalembedding")
    if any(name.startswith(prefix) for prefix in _EMBEDDING_PREFIXES):
        return name  # Pass through as-is — no publisher path wrapping

    project = os.getenv("GOOGLE_CLOUD_PROJECT") or os.getenv("VITE_FIREBASE_PROJECT_ID", "personal-agency-official")
    location = os.getenv("GOOGLE_CLOUD_REGION", "us-central1")

    if any(x in name for x in ["gemini", "claude", "llama", "mistral", "codestral"]):
        publisher = "google" if "gemini" in name else \
                    "anthropic" if "claude" in name else \
                    "meta" if "llama" in name else \
                    "mistralai"
        return f"projects/{project}/locations/{location}/publishers/{publisher}/models/{name}"

    # Default to the name as-is if no rule matched
    return name
