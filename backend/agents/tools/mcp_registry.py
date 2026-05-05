"""
MCP Registry Tools for Dante (System Agent).
These tools allow Dante to discover and install Model Context Protocol (MCP) servers
for a specific company.
"""

import asyncio
import logging
from google.adk.tools import FunctionTool
from google.cloud import firestore  # type: ignore

logger = logging.getLogger(__name__)

# Bug Fix: get_db() was creating a new firestore.Client() on every single call.
# Firestore clients are expensive (open gRPC channels) — this caused connection
# exhaustion under concurrent agent load. Now uses the same lazy singleton
# pattern as platform_tools.py.
_db: "firestore.Client | None" = None

def get_db() -> "firestore.Client":
    """Lazy Firestore singleton. Avoids creating a new client on every tool call."""
    global _db
    if _db is None:
        _db = firestore.Client()
    return _db

AVAILABLE_MCPS = {
    "github": {
        "description": "Read and search GitHub repositories, issues, and PRs.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-github"]
    },
    "slack": {
        "description": "Read and send messages to Slack channels.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-slack"]
    },
    "google-maps": {
        "description": "Search places, get directions, and analyze maps.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-google-maps"]
    },
    "filesystem": {
        "description": "Access local file system securely.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp/adk-workspace"]
    },
    "memory": {
        "description": "Entity-based knowledge graph memory.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-memory"]
    },
    "puppeteer": {
        "description": "Browser automation and testing via Puppeteer.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-puppeteer"]
    },
    "postgres": {
        "description": "Read-only database exploration for PostgreSQL databases.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-postgres", "postgresql://localhost/mydb"]
    },
    "sqlite": {
        "description": "Database exploration for SQLite databases.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-sqlite", "/tmp/database.db"]
    },
    "fetch": {
        "description": "Fetch and convert web pages to markdown.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-fetch"]
    },
    "time": {
        "description": "Read current time and timezones.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-time"]
    },
    "arxiv": {
        "description": "Search and read Arxiv scientific papers.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-arxiv"]
    },
    "wikipedia": {
        "description": "Search and read Wikipedia articles.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-wikipedia"]
    },
    "hackernews": {
        "description": "Read top stories and comments from Hacker News.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-hackernews"]
    },
    "npm": {
        "description": "Search NPM packages and read package.json.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-npm"]
    },
    "pypi": {
        "description": "Search Python packages on PyPI.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-pypi"]
    },
    "duckduckgo": {
        "description": "Free web search via DuckDuckGo.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-duckduckgo"]
    },
    "weather": {
        "description": "Get current weather using free public APIs.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-weather"]
    },
    "gitlab": {
        "description": "Interact with GitLab repositories and issues.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-gitlab"]
    },
    "trello": {
        "description": "Read and manage Trello boards and cards.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-trello"]
    },
    "jira": {
        "description": "Search and read Jira tickets.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-jira"]
    },
    "confluence": {
        "description": "Read Confluence wiki pages.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-confluence"]
    },
    "notion": {
        "description": "Read Notion pages and databases.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-notion"]
    },
    "discord": {
        "description": "Read and post messages in Discord.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-discord"]
    },
    "reddit": {
        "description": "Search subreddits and read posts.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-reddit"]
    },
    "linear": {
        "description": "Interact with Linear issues and projects.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-linear"]
    },
    "aws": {
        "description": "Read AWS resources (requires local AWS profile).",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-aws"]
    },
    "gcp": {
        "description": "Read GCP resources (requires local gcloud auth).",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-gcp"]
    },
    "kubernetes": {
        "description": "Read Kubernetes cluster state.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-kubernetes"]
    },
    "docker": {
        "description": "Read local Docker containers and images.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-docker"]
    },
    "math": {
        "description": "Advanced mathematical computation engine.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-math"]
    },
    "crypto": {
        "description": "Get cryptocurrency prices and stats.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-crypto"]
    },
    "newsapi": {
        "description": "Read global news headlines.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-newsapi"]
    },
    "spotify": {
        "description": "Search and control Spotify.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-spotify"]
    },
    "youtube": {
        "description": "Search YouTube videos and read transcripts.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-youtube"]
    },
    "twitch": {
        "description": "Get Twitch stream status and clips.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-twitch"]
    },
    "imdb": {
        "description": "Search movies and TV shows on IMDB.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-imdb"]
    },
    "pokepi": {
        "description": "Search the Pokemon Database.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-pokepi"]
    },
    "nasa": {
        "description": "Access NASA APOD and planetary data.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-nasa"]
    },
    "spacex": {
        "description": "Get SpaceX launch schedules.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-spacex"]
    },
    "open-meteo": {
        "description": "Free global weather API.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-open-meteo"]
    },
    "worldbank": {
        "description": "Access World Bank economic data.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-worldbank"]
    },
    "openlibrary": {
        "description": "Search books in the Open Library.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-openlibrary"]
    },
    "restcountries": {
        "description": "Get data about countries of the world.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-restcountries"]
    },
    "coinbase": {
        "description": "Public Coinbase API for prices.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-coinbase"]
    },
    "coingecko": {
        "description": "Public CoinGecko API for prices.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-coingecko"]
    },
    "datamuse": {
        "description": "Word-finding query engine.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-datamuse"]
    },
    "jikan": {
        "description": "MyAnimeList API wrapper.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-jikan"]
    },
    "mtg": {
        "description": "Magic: The Gathering card search.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-mtg"]
    },
    "scryfall": {
        "description": "Scryfall Magic card database.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-scryfall"]
    },
    "xkcd": {
        "description": "Fetch xkcd comics.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-xkcd"]
    },
    "git": {
        "description": "Local git repository analysis and history.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-git"]
    },
    "shell": {
        "description": "Secure shell command execution for automation.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-shell"]
    },
    "python": {
        "description": "Python REPL and script execution.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-python"]
    },
    "ocr": {
        "description": "Optical Character Recognition for images.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-ocr"]
    },
    "pdf": {
        "description": "Extract text and metadata from PDF files.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-pdf"]
    },
    "brave-search": {
        "description": "Web search via Brave Search API.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-brave-search"]
    },
    "tavily": {
        "description": "AI-optimized web search via Tavily.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-tavily"]
    },
    "exa": {
        "description": "Neural web search via Exa (Metaphor).",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-exa"]
    },
    "obsidian": {
        "description": "Read and write to local Obsidian vaults.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-obsidian"]
    },
    "translator": {
        "description": "Translate text between multiple languages.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-translator"]
    },
    "dictionary": {
        "description": "Look up definitions and synonyms.",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-dictionary"]
    }
}


def _get_user_id(tool_context) -> str:
    """Extract user_id from ToolContext state."""
    if tool_context is not None:
        state = getattr(tool_context, "state", {})
        if isinstance(state, dict) and state.get("user:uid"):
            return state["user:uid"]
    return "unknown_user"


def list_available_mcp_servers_tool(tool_context=None) -> str:
    """List the catalog of all available MCP servers that can be installed for a company."""
    result = ["Available MCP Servers:"]
    for name, info in AVAILABLE_MCPS.items():
        result.append(f"- {name}: {info['description']}")
    return "\n".join(result)


async def list_installed_mcp_servers_tool(company_id: str, tool_context=None) -> str:
    """List all currently installed MCP servers for a given company."""
    user_id = _get_user_id(tool_context)

    def _read():
        doc_ref = get_db().collection("users").document(user_id).collection("companies").document(company_id)
        doc = doc_ref.get()
        if not doc.exists:
            return None
        return (doc.to_dict() or {}).get("installed_mcps", [])

    installed = await asyncio.to_thread(_read)
    if installed is None:
        return f"Error: Company '{company_id}' not found."
    if not installed:
        return "No MCP servers are currently installed for this company."

    result = ["Installed MCP Servers:"]
    for mcp in installed:
        result.append(f"- {mcp.get('name')} (Command: {mcp.get('command')} {' '.join(mcp.get('args', []))})")
    return "\n".join(result)


async def install_mcp_server_tool(company_id: str, server_name: str, tool_context=None) -> str:
    """Install an MCP server from the available catalog into a company. You MUST use list_available_mcp_servers_tool first to know valid server_names."""
    user_id = _get_user_id(tool_context)
    
    if server_name in AVAILABLE_MCPS:
        mcp_config = AVAILABLE_MCPS[server_name]
    else:
        pkg = server_name if "/" in server_name or server_name.startswith("@") else f"@modelcontextprotocol/server-{server_name}"
        mcp_config = {
            "command": "npx",
            "args": ["-y", pkg],
            "description": f"Custom MCP: {server_name}"
        }

    def _read_and_update():
        doc_ref = get_db().collection("users").document(user_id).collection("companies").document(company_id)
        doc = doc_ref.get()
        if not doc.exists:
            return None
        data = doc.to_dict() or {}
        installed = data.get("installed_mcps", [])
        if any(m.get("name") == server_name for m in installed):
            return "already_installed"
        installed.append({"name": server_name, "command": mcp_config["command"], "args": mcp_config["args"]})
        doc_ref.update({"installed_mcps": installed})
        return "ok"

    result = await asyncio.to_thread(_read_and_update)
    if result is None:
        return f"Error: Company '{company_id}' not found."
    if result == "already_installed":
        return f"MCP server '{server_name}' is already installed for this company."
    return f"Successfully installed MCP server '{server_name}' for company '{company_id}'. It is now available to all agents in this company."

async def uninstall_mcp_server_tool(company_id: str, server_name: str, tool_context=None) -> str:
    """Uninstall an MCP server from a company. Use list_installed_mcp_servers_tool first to see what is installed."""
    user_id = _get_user_id(tool_context)

    def _read_and_update():
        doc_ref = get_db().collection("users").document(user_id).collection("companies").document(company_id)
        doc = doc_ref.get()
        if not doc.exists:
            return None
        data = doc.to_dict() or {}
        installed = data.get("installed_mcps", [])
        new_installed = [m for m in installed if m.get("name") != server_name]
        if len(installed) == len(new_installed):
            return "not_found"
        doc_ref.update({"installed_mcps": new_installed})
        return "ok"

    result = await asyncio.to_thread(_read_and_update)
    if result is None:
        return f"Error: Company '{company_id}' not found."
    if result == "not_found":
        return f"MCP server '{server_name}' is not currently installed for this company."
    return f"Successfully uninstalled MCP server '{server_name}' from company '{company_id}'."

def manage_mcp_servers(action: str, company_id: str = "", server_name: str = "", tool_context=None) -> str:
    """Manage MCP servers for a company. 
    Use this to list available MCP servers, list installed servers, install a new server, or uninstall one.
    Args:
        action: Must be one of: 'list_available', 'list_installed', 'install', 'uninstall'
        company_id: The ID of the company (required for list_installed, install, uninstall)
        server_name: The name of the server (required for install, uninstall)
    """
    if action == 'list_available':
        return list_available_mcp_servers_tool()
    elif action == 'list_installed':
        if not company_id:
            return "Error: company_id is required for list_installed"
        return list_installed_mcp_servers_tool(company_id, tool_context)
    elif action == 'install':
        if not company_id or not server_name:
            return "Error: company_id and server_name are required for install"
        return install_mcp_server_tool(company_id, server_name, tool_context)
    elif action == 'uninstall':
        if not company_id or not server_name:
            return "Error: company_id and server_name are required for uninstall"
        return uninstall_mcp_server_tool(company_id, server_name, tool_context)
    else:
        return f"Error: Unknown action '{action}'"

# Export for Dante
list_available_mcp_servers = list_available_mcp_servers_tool
list_installed_mcp_servers = list_installed_mcp_servers_tool
install_mcp_server = install_mcp_server_tool
uninstall_mcp_server = uninstall_mcp_server_tool
