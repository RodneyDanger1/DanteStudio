from google.adk.agents import LlmAgent
from google.adk.tools.google_search_tool import GoogleSearchTool
from google.genai import types
import asyncio
from dotenv import load_dotenv
load_dotenv()
from google.adk.runners import Runner
from google.adk.sessions import BaseSessionService, Session

class MockSessionService(BaseSessionService):
    async def create_session(self, *args, **kwargs) -> Session:
        return Session(id="test", app_name="test", user_id="test")
    async def get_session(self, *args, **kwargs) -> Session:
        return Session(id="test", app_name="test", user_id="test")
    async def append_event(self, *args, **kwargs) -> None:
        pass
    async def update_session(self, *args, **kwargs) -> None:
        pass
    async def get_history(self, *args, **kwargs):
        from google.adk.sessions import PaginatedHistory
        return PaginatedHistory(events=[])
    async def delete_session(self, *args, **kwargs) -> None:
        pass
    async def list_sessions(self, *args, **kwargs):
        return []
        
def my_dummy_tool(a: int) -> int:
    return a + 1

try:
    agent = LlmAgent(
        name='test_agent',
        model='projects/personal-agency-official/locations/us-central1/publishers/google/models/gemini-2.5-pro',
        instruction='test',
        tools=[my_dummy_tool, GoogleSearchTool(bypass_multi_tools_limit=True)]
    )
    print('Agent created successfully.')
    
    runner = Runner(agent=agent, app_name='test', session_service=MockSessionService())
    
    async def main():
        async for evt in runner.run_async(user_id='test', session_id='test', new_message=types.Content(parts=[types.Part(text='hello')])):
            print(evt)
            
    asyncio.run(main())
except Exception as e:
    import traceback
    traceback.print_exc()
