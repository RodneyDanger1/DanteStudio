import os

def fix_main_py():
    path = "backend/main.py"
    with open(path, "r", encoding="utf-8") as f:
        content = f.read()
    
    # 1. Fix B-NEW-1: Global state initialization (reverting AsyncClient to Client if needed, or keeping if it works)
    # Actually, FirestoreSessionService and FirestoreMemory use firestore.Client() by default.
    # I will change main.py to use firestore.Client() but keep them global.
    
    old_block = """# ------------------------------------------------------------------
# Services (initialized once, shared across requests — these are
# stateless service objects, NOT agent state)
# ------------------------------------------------------------------

_orchestrator_instance: Orchestrator | None = None

def get_orchestrator() -> Orchestrator:
    global _orchestrator_instance
    if _orchestrator_instance is None:
        db = firestore.Client()
        _orchestrator_instance = Orchestrator(
            session_service=FirestoreSessionService(db=db),
            memory_service=FirestoreMemory(db=db),
            cost_tracker=CostTracker(db=db)
        )
    return _orchestrator_instance"""

    # Check if I already applied part of it
    if "_db = firestore.AsyncClient()" in content:
        content = content.replace("_db = firestore.AsyncClient()", "_db = firestore.Client()")
    elif old_block in content:
        new_block = """# ------------------------------------------------------------------
# Services (initialized once, shared across requests — these are
# stateless service objects, NOT agent state)
# ------------------------------------------------------------------

_db = firestore.Client()
_session_service = FirestoreSessionService(db=_db)
_memory_service = FirestoreMemory(db=_db)
_cost_tracker = CostTracker(db=_db)

_orchestrator_instance: Orchestrator | None = None

def get_orchestrator() -> Orchestrator:
    global _orchestrator_instance
    if _orchestrator_instance is None:
        _orchestrator_instance = Orchestrator(
            session_service=_session_service,
            memory_service=_memory_service,
            cost_tracker=_cost_tracker
        )
    return _orchestrator_instance"""
        content = content.replace(old_block, new_block)

    with open(path, "w", encoding="utf-8") as f:
        f.write(content)
    print("Fixed main.py")

def fix_orchestrator_py():
    path = "backend/orchestrator.py"
    with open(path, "r", encoding="utf-8") as f:
        content = f.read()

    # Fix ADK-1: EventsCompactionConfig parameters
    old_comp = """                    app_kwargs["events_compaction_config"] = EventsCompactionConfig(
                        token_threshold=50000,  # Compact after 50k tokens
                        event_retention_size=20,  # Keep last 20 events
                    )"""
    new_comp = """                    app_kwargs["events_compaction_config"] = EventsCompactionConfig(
                        compaction_interval=5000, # Summarize after 5k tokens
                        overlap_size=5,          # Keep last 5 events for context overlap
                    )"""
    if old_comp in content:
        content = content.replace(old_comp, new_comp)
        print("Fixed EventsCompactionConfig in orchestrator.py")
    else:
        print("Could not find EventsCompactionConfig block in orchestrator.py")

    with open(path, "w", encoding="utf-8") as f:
        f.write(content)

if __name__ == "__main__":
    fix_main_py()
    fix_orchestrator_py()
