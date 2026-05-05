"""
Automated RAG Ingestion for ADK 2.0 Documentation.
Fetches, chunks, embeds, and stores documentation in Firestore.
"""

import asyncio
import os
import httpx
from bs4 import BeautifulSoup
from dotenv import load_dotenv
from google.cloud import firestore
import google.genai

load_dotenv()

# URLs to ingest
URLS = [
    "https://adk.dev/",
    "https://adk.dev/2.0/",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/build/adk",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/agent-studio/overview"
]

def fetch_and_parse(url: str) -> str:
    """Fetch URL and parse text content."""
    try:
        response = httpx.get(url, timeout=10.0, follow_redirects=True)
        response.raise_for_status()
        soup = BeautifulSoup(response.text, "html.parser")
        for script in soup(["script", "style", "nav", "footer"]):
            script.extract()
        return soup.get_text(separator="\n", strip=True)
    except Exception as e:
        print(f"Failed to fetch {url}: {e}")
        return ""

def chunk_text(text: str, chunk_size: int = 1000, overlap: int = 200) -> list[str]:
    """Basic chunking by character length with overlap."""
    chunks = []
    start = 0
    while start < len(text):
        end = start + chunk_size
        chunks.append(text[start:end])
        start += chunk_size - overlap
    return chunks

async def main():
    print("Starting ADK documentation ingestion...")
    db = firestore.Client()
    
    # Use Vertex AI patch if needed
    client = google.genai.Client(vertexai=True, project=os.getenv("GOOGLE_CLOUD_PROJECT"), location=os.getenv("GOOGLE_CLOUD_REGION", "us-central1"))
    
    collection_ref = db.collection("platform_knowledge")
    
    for url in URLS:
        print(f"Fetching {url}...")
        text = fetch_and_parse(url)
        if not text:
            continue
            
        chunks = chunk_text(text)
        print(f"Created {len(chunks)} chunks for {url}")
        
        for i, chunk in enumerate(chunks):
            # Generate embedding
            try:
                response = client.models.embed_content(
                    model='text-embedding-004',
                    contents=chunk
                )
                embedding = response.embeddings[0].values
                
                # Store in Firestore
                doc_id = f"{url.replace('https://', '').replace('/', '_')}_{i}"
                collection_ref.document(doc_id).set({
                    "url": url,
                    "content": chunk,
                    "embedding": embedding, # Can use VectorType if enabled
                })
                print(f"  - Stored chunk {i+1}/{len(chunks)}")
            except Exception as e:
                print(f"  - Failed to embed/store chunk {i+1}: {e}")

if __name__ == "__main__":
    asyncio.run(main())
