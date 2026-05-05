"""
Web Browse tool — Async HTTP-based web content extraction.
ADK 2.0: Raw async function — name from __name__, description from docstring.

BUG #9 FIX (Phase 2 Audit):
  - Converted from sync `httpx.get()` to async `httpx.AsyncClient` to prevent
    blocking the FastAPI event loop for 1–10s per browse call.
  - While orchestrator.py's `_async_tool_wrap` does wrap sync functions in
    `asyncio.to_thread()`, making the function natively async is safer and
    avoids reliance on the wrapper for correctness.

Bug #21 Fix: Removed unused `from google.adk.tools import FunctionTool`.
"""

import httpx
from bs4 import BeautifulSoup


async def web_browse_tool(url: str) -> str:
    """Browse a specific URL and return its text content. Use this to read documentation, news, or any web page. Pass the full URL including https://."""
    try:
        # BUG #9 FIX: Use async HTTP client — no event-loop blocking.
        async with httpx.AsyncClient(follow_redirects=True, timeout=10.0) as client:
            response = await client.get(url)
            response.raise_for_status()

        soup = BeautifulSoup(response.text, "html.parser")

        # Remove script and style elements
        for script in soup(["script", "style", "nav", "footer", "iframe", "noscript"]):
            script.extract()

        text = soup.get_text(separator="\n", strip=True)

        # Truncate to avoid massive token usage (roughly 15k characters ~ 4k tokens)
        return text[:15000]
    except Exception as e:
        return f"Failed to fetch {url}: {str(e)}"


web_browse = web_browse_tool
