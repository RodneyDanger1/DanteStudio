
import os
import sys
import asyncio
from unittest.mock import MagicMock

# Mock firebase and other dependencies before importing orchestrator
sys.modules['firebase_admin'] = MagicMock()
sys.modules['firebase_admin.credentials'] = MagicMock()
sys.modules['firebase_admin.firestore'] = MagicMock()

# Import orchestrator
import orchestrator
from google.adk.agents import LlmAgent

async def test():
    company_config = {
        "name": "Test Company",
        "mission": "Test Mission"
    }
    agent_configs = [
        {
            "name": "Worker1",
            "instruction": "Test instruction",
            "agentId": "worker1"
        }
    ]
    
    print("Testing _build_agent_tree...")
    try:
        root = orchestrator._build_agent_tree(company_config, agent_configs)
        print("Success! Root agent created.")
        print(f"Root name: {root.name}")
    except Exception as e:
        print(f"Error during _build_agent_tree: {e}")
        import traceback
        traceback.print_exc()

if __name__ == "__main__":
    asyncio.run(test())
