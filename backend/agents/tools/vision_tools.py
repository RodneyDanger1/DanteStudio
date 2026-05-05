"""
Vision Tools — Gemini Flash Multi-modal analysis for agentic visual reasoning.
"""

import os
import logging
import google.genai
from google.genai import types
from config import map_model_name

logger = logging.getLogger(__name__)

# Lazy singleton
_genai_client: google.genai.Client | None = None

def _get_genai_client() -> google.genai.Client:
    global _genai_client
    if _genai_client is None:
        _genai_client = google.genai.Client(
            vertexai=True,
            project=os.getenv("GOOGLE_CLOUD_PROJECT") or os.getenv("VITE_FIREBASE_PROJECT_ID", "personal-agency-official"),
            location=os.getenv("GOOGLE_CLOUD_REGION", "us-central1"),
        )
    return _genai_client

async def analyze_image_tool(image_path: str, prompt: str = "Describe this image in detail for a business context.") -> str:
    """
    Analyze an image using Gemini Flash Vision.
    
    Args:
        image_path: Local path to the image file.
        prompt: Specific instruction for the analysis.
    """
    try:
        client = _get_genai_client()
        
        if not os.path.exists(image_path):
            return f"Error: Image file not found at {image_path}"

        with open(image_path, "rb") as f:
            image_data = f.read()

        # Using Gemini 2.0 Flash for low-latency visual reasoning (2026 Standard)
        model_id = map_model_name("gemini-2.0-flash")
        
        response = await client.aio.models.generate_content(
            model=model_id,
            contents=[
                prompt,
                types.Part.from_bytes(data=image_data, mime_type="image/jpeg") # Simplified mime handling
            ]
        )
        
        return response.text or "No analysis generated."

    except Exception as e:
        logger.error("Vision analysis failed: %s", e)
        return f"Vision analysis error: {str(e)}"
