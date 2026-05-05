"""
Cloud Headless Browser tool — Playwright-based web browsing with OOM protection.

GROUND ZERO COMPLIANCE:
  - asyncio.Semaphore(1) limits concurrent browsers per container. Issue #117.
  - try/finally ensures semaphore is ALWAYS released. Issue #134.
  - Screenshot capability for HITL browsing. Issue #366.
  - Truncated output to prevent context window overflow. Issue #22.

This tool gives agents the ability to interact with websites:
  - Navigate to URLs
  - Take screenshots 
  - Extract text content
  - Click elements and fill forms
"""

import asyncio
import logging
from typing import Optional

# Bug #19 Fix: Removed unused `from google.adk.tools import FunctionTool` —
# dead import that caused ImportError in lean Docker images without google-adk.

logger = logging.getLogger(__name__)

# Bug #20 Fix: Semaphore created lazily on first use rather than at module import
# time. On Python <3.10, asyncio primitives created outside a running event loop
# raise a DeprecationWarning and can silently bind to the wrong loop.
_browser_semaphore: Optional[asyncio.Semaphore] = None

def _get_semaphore() -> asyncio.Semaphore:
    """Lazy singleton semaphore — always created on the running event loop."""
    global _browser_semaphore
    if _browser_semaphore is None:
        # Issue #117: 1 concurrent browser max — Chromium ~1.2GB RAM on 2Gi container
        _browser_semaphore = asyncio.Semaphore(1)
    return _browser_semaphore


async def headless_browser_tool(
    url: str,
    action: str = "extract_text",
    selector: Optional[str] = None,
    text_input: Optional[str] = None,
) -> str:
    """Browse a URL using a full headless Chrome browser. Supports actions: extract_text (default), screenshot, click (with CSS selector), fill (with CSS selector and text). Use this when web_browse_tool fails on JavaScript-heavy sites."""
    try:
        from playwright.async_api import async_playwright
    except ImportError:
        return "Playwright is not installed. Using basic HTTP fallback."

    # Issue #117: Acquire semaphore — blocks if another browser is active
    acquired = False
    try:
        # Bug #20 Fix: Acquire from lazy singleton semaphore (correct event loop)
        try:
            await asyncio.wait_for(_get_semaphore().acquire(), timeout=30.0)
            acquired = True
        except asyncio.TimeoutError:
            return "Browser is busy with another task. Please try again in a moment."

        async with async_playwright() as p:
            browser = await p.chromium.launch(
                headless=True,
                args=[
                    "--no-sandbox",
                    "--disable-dev-shm-usage",  # Prevents /dev/shm OOM on containers
                    "--disable-gpu",
                    "--single-process",
                ],
            )
            
            try:
                context = await browser.new_context(
                    viewport={"width": 1280, "height": 720},
                    user_agent="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
                )
                page = await context.new_page()
                
                # Navigate with timeout
                await page.goto(url, wait_until="domcontentloaded", timeout=15000)
                
                if action == "extract_text":
                    # Extract visible text content
                    text = await page.evaluate("""
                        () => {
                            const scripts = document.querySelectorAll('script, style, nav, footer, iframe, noscript');
                            scripts.forEach(s => s.remove());
                            return document.body.innerText;
                        }
                    """)
                    # Truncate to avoid context overflow. Issue #22.
                    return text[:15000] if text else "No text content found."
                
                elif action == "screenshot":
                    # Take screenshot and return base64 data URI for UI display. Issue #366.
                    screenshot = await page.screenshot(type="png")
                    import base64
                    b64 = base64.b64encode(screenshot).decode("utf-8")
                    return f"data:image/png;base64,{b64}"
                
                elif action == "click" and selector:
                    await page.click(selector, timeout=5000)
                    await page.wait_for_load_state("domcontentloaded")
                    text = await page.evaluate("() => document.body.innerText")
                    return f"Clicked '{selector}'. Page content:\n{text[:10000]}"
                
                elif action == "fill" and selector and text_input:
                    await page.fill(selector, text_input)
                    return f"Filled '{selector}' with '{text_input}'."
                
                else:
                    return f"Unknown action '{action}'. Use: extract_text, screenshot, click, fill."
                    
            finally:
                await browser.close()

    except Exception as e:
        logger.error("Browser tool error: %s", e, exc_info=True)
        return f"Browser error: {str(e)}"
    finally:
        # Issue #134: ALWAYS release semaphore
        if acquired:
            _get_semaphore().release()


# ADK 2.0+ raw callable
headless_browser = headless_browser_tool

