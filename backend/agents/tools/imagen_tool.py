"""
Imagen 3 Generation Tool — Creative visual generation for Agent Studio.
Uses google.genai (Vertex AI) to generate images from text prompts.

BUG #6 FIX (Phase 2 Audit):
  - Converted from sync `def` to `async def` and wrapped the blocking
    `generate_image()` SDK call in `asyncio.to_thread()`.
  - The Vertex AI image generation call takes 600ms–3s. Blocking the
    event loop freezes the entire FastAPI server for every other request.

BUG #7 FIX (Phase 2 Audit):
  - Removed the global `_imagen_client` singleton. On Cloud Run, env vars
    (GOOGLE_CLOUD_PROJECT, GOOGLE_CLOUD_REGION) can change between container
    restarts. A cached client retains stale config. The Client() constructor
    is lightweight (~2ms), so per-call creation is negligible vs. the 600ms+
    image generation call itself.

Bug #16 Fix: Removed unused `from google.adk.tools import FunctionTool`.
"""

import asyncio
import os
import base64
from google.genai import Client, types


def _make_imagen_client() -> Client:
    """Fresh Vertex AI client per invocation — Zero Global State compliant.

    BUG #7 FIX: No module-level singleton. Evaluates env vars at call-time
    so GOOGLE_CLOUD_PROJECT / GOOGLE_CLOUD_REGION changes are always picked up.
    """
    return Client(
        vertexai=True,
        project=os.getenv("GOOGLE_CLOUD_PROJECT"),
        location=os.getenv("GOOGLE_CLOUD_REGION", "us-central1"),
    )


async def generate_image_tool(prompt: str, tool_context=None) -> str:
    """
    Generate an image based on a descriptive text prompt.
    Use this when you need to create visuals, social media posts, or marketing assets.
    The prompt should be detailed and descriptive.
    """
    try:
        client = _make_imagen_client()

        # BUG #6 FIX: Wrap blocking SDK call in asyncio.to_thread
        # to prevent event-loop freezing (600ms–3s per call).
        response = await asyncio.to_thread(
            client.models.generate_image,
            model='imagen-3.0-generate-001',
            prompt=prompt,
            config=types.GenerateImageConfig(
                number_of_images=1,
                include_rai_reason=True,
                output_mime_type='image/png'
            )
        )

        if not response.generated_images:
            return "Failed to generate image: No images returned from model."

        image_data = response.generated_images[0].image.image_bytes

        # Convert to base64 data URI so it renders natively in React Markdown
        b64_str = base64.b64encode(image_data).decode("utf-8")
        data_uri = f"data:image/png;base64,{b64_str}"

        # Return markdown embedded image
        return f"Successfully generated image for prompt: '{prompt}'.\n\n![Generated Image]({data_uri})"

    except Exception as e:
        return f"Error generating image: {str(e)}"

generate_image = generate_image_tool
