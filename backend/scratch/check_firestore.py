
import firebase_admin
from firebase_admin import credentials, firestore
import os

# Initialize Firebase
project_id = "personal-agency-official"
if not firebase_admin._apps:
    cred = credentials.ApplicationDefault()
    firebase_admin.initialize_app(cred, {
        'projectId': project_id,
    })

db = firestore.client()

print(f"Checking agents in project: {project_id}")
agents = db.collection("agents").stream()
for agent in agents:
    print(f"Agent ID: {agent.id}")
    print(f"Data: {agent.to_dict()}")
    print("-" * 20)

print("\nChecking companies:")
companies = db.collection("companies").stream()
for company in companies:
    print(f"Company ID: {company.id}")
    print(f"Data: {company.to_dict()}")
    print("-" * 20)
