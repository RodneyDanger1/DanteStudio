
import os
import sys
import asyncio
from unittest.mock import MagicMock
from google.genai import types

# Mock firebase and other dependencies
sys.modules['firebase_admin'] = MagicMock()
sys.modules['firebase_admin.credentials'] = MagicMock()
sys.modules['firebase_admin.firestore'] = MagicMock()

# Import orchestrator
import orchestrator
from google.adk.agents import LlmAgent

async def test():
    print("Testing LlmAgent with generate_content_config...")
    try:
        config = types.GenerateContentConfig(temperature=0.7)
        agent = LlmAgent(
            name="test_agent",
            model="gemini-1.5-flash",
            instruction="test",
            generate_content_config=config
        )
        print("Success! Agent created with generate_content_config.")
        
        print("Testing clone...")
        cloned = agent.clone()
        print("Success! Agent cloned.")
        
    except Exception as e:
        print(f"Error: {e}")
        import traceback
        traceback.print_exc()

if __name__ == "__main__":
    asyncio.run(test())
