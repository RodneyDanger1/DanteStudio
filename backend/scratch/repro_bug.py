
from google.adk.agents import LlmAgent
from google.genai import types
import logging

logging.basicConfig(level=logging.DEBUG)

try:
    print("Attempting to create LlmAgent with generate_content_config...")
    agent = LlmAgent(
        name="test_agent",
        model="gemini-1.5-flash",
        instruction="test",
        generate_content_config=types.GenerateContentConfig(temperature=0.7)
    )
    print("Success!")
    
    print("Attempting to clone agent...")
    cloned = agent.clone()
    print("Success!")
    
except Exception as e:
    print(f"FAILED: {e}")

try:
    print("Attempting to create LlmAgent with generation_config (SHOULD FAIL)...")
    agent2 = LlmAgent(
        name="test_agent_2",
        model="gemini-1.5-flash",
        instruction="test",
        generation_config=types.GenerateContentConfig(temperature=0.7)
    )
    print("Success? (This is unexpected)")
except Exception as e:
    print(f"Expected failure: {e}")
