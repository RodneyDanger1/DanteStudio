"""
Social Media Tools — Post to Twitter/X, LinkedIn, and Instagram.

BUG #22 FIX (Critical):
  All four functions in this file were pure MOCK stubs that returned fake
  success strings like "Successfully posted to Twitter: '...'". Agents
  running in production reported successful social media posts that NEVER
  happened. This is now corrected — each function returns a structured
  not-implemented error until real API credentials are wired up.

  To implement for real:
    - Twitter/X:  TWITTER_BEARER_TOKEN, TWITTER_API_KEY, TWITTER_API_SECRET,
                  TWITTER_ACCESS_TOKEN, TWITTER_ACCESS_SECRET via tweepy or httpx.
    - LinkedIn:   LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET, user OAuth token
                  via LinkedIn API v2 /ugcPosts.
    - Instagram:  INSTAGRAM_ACCESS_TOKEN via Meta Graph API /me/media + /me/media/publish.

  Once credentials are available, implement each function by:
    1. Reading the token from tool_context.state (injected by orchestrator) or env.
    2. Making the API call via httpx (async) or the platform's SDK.
    3. Returning a structured confirmation with the post ID.
"""

import logging
from typing import Annotated

logger = logging.getLogger(__name__)

_NOT_IMPLEMENTED_MSG = (
    "⚠️ Social media posting is not yet connected to a live API. "
    "This action was NOT performed. To enable this capability, set the required "
    "API credentials as environment variables (see social_tools.py docstring)."
)


async def post_to_twitter(
    content: Annotated[str, "The content of the tweet (max 280 chars)"]
) -> str:
    """Posts a message to Twitter/X. Requires TWITTER_BEARER_TOKEN and TWITTER_API_KEY env vars."""
    # Bug #22: Was a mock that silently returned fake success.
    logger.warning(
        "post_to_twitter called but Twitter API is NOT configured. "
        "Content was NOT posted. Required env vars: TWITTER_BEARER_TOKEN, "
        "TWITTER_API_KEY, TWITTER_API_SECRET, TWITTER_ACCESS_TOKEN, TWITTER_ACCESS_SECRET."
    )
    return (
        f"{_NOT_IMPLEMENTED_MSG}\n\n"
        f"**Intended tweet:** {content[:280]}\n\n"
        "To enable: set TWITTER_API_KEY and related tokens in Cloud Run secrets."
    )


async def post_to_linkedin(
    content: Annotated[str, "The content of the LinkedIn post"],
    title: Annotated[str | None, "Optional title for the post"] = None
) -> str:
    """Posts a message to LinkedIn. Requires LINKEDIN_ACCESS_TOKEN env var."""
    # Bug #22: Was a mock that silently returned fake success.
    logger.warning(
        "post_to_linkedin called but LinkedIn API is NOT configured. "
        "Content was NOT posted. Required env var: LINKEDIN_ACCESS_TOKEN."
    )
    return (
        f"{_NOT_IMPLEMENTED_MSG}\n\n"
        f"**Intended post title:** {title or '(none)'}\n"
        f"**Intended content:** {content[:500]}\n\n"
        "To enable: set LINKEDIN_ACCESS_TOKEN in Cloud Run secrets."
    )


async def post_to_instagram(
    image_url: Annotated[str, "URL of the image to post"],
    caption: Annotated[str, "Caption for the Instagram post"]
) -> str:
    """Posts an image and caption to Instagram. Requires INSTAGRAM_ACCESS_TOKEN env var."""
    # Bug #22: Was a mock that silently returned fake success.
    logger.warning(
        "post_to_instagram called but Instagram Graph API is NOT configured. "
        "Content was NOT posted. Required env var: INSTAGRAM_ACCESS_TOKEN."
    )
    return (
        f"{_NOT_IMPLEMENTED_MSG}\n\n"
        f"**Intended image URL:** {image_url}\n"
        f"**Intended caption:** {caption[:2200]}\n\n"
        "To enable: set INSTAGRAM_ACCESS_TOKEN (Meta Graph API) in Cloud Run secrets."
    )


async def get_social_metrics() -> dict:
    """Retrieves metrics for social media accounts. Requires API credentials to be configured."""
    # Bug #22: Was a mock that returned hardcoded fake follower/engagement numbers.
    # Agents were using these numbers in reports as if they were real data.
    logger.warning(
        "get_social_metrics called but social APIs are NOT configured. "
        "Returning empty metrics. Set platform API keys to enable real metrics."
    )
    return {
        "error": "Social media metrics are not configured.",
        "detail": _NOT_IMPLEMENTED_MSG,
        "twitter": None,
        "linkedin": None,
        "instagram": None,
    }
