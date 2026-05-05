import asyncio
import os
import sys
sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ["VERTEX_AI_MODEL"] = "gemini-2.0-flash"
os.environ["GOOGLE_GENAI_USE_VERTEXAI"] = "1"
os.environ["GOOGLE_CLOUD_PROJECT"] = "personal-agency-official"
os.environ["GOOGLE_CLOUD_LOCATION"] = "us-central1"
from orchestrator import Orchestrator
from sessions.firestore_session import FirestoreSessionService
from memory.firestore_memory import FirestoreMemory

async def main():
    print("Initializing services...")
    # These mock firestore unless the environment points to real firestore
    # Actually, we might need a real connection or just skip the actual firestore writes if it errors
    sess = FirestoreSessionService(db=None) # type: ignore
    mem = FirestoreMemory(db=None) # type: ignore
    o = Orchestrator(session_service=sess, memory_service=mem)
    print("Dispatching to run_agent...")
    try:
        # Ensure session exists
        await sess.create_session(
            app_name="adk_company_manager_dante",
            user_id="test_user_id",
            session_id="test_session_123"
        )
        
        events = await o.run_agent(
            session_id="test_session_123",
            user_id="test_user_id",
            message="Hello, Dante! What can you do?",
            company_config=None,
            agent_configs=[]
        )
        for e in events:
            print("Event:", e.author, getattr(e.content, "parts", []))
    except Exception as e:
        import traceback
        traceback.print_exc()

if __name__ == "__main__":
    asyncio.run(main())
