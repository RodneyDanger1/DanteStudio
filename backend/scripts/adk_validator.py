import os
import ast
import re

def check_compliance():
    print("[START] Starting ADK 2.0 / GenAI 2026 Compliance Audit...")
    issues_found = 0
    
    backend_dir = os.path.dirname(os.path.dirname(__file__))
    
    # 1. Check for legacy Generative AI SDK
    legacy_sdk_pattern = re.compile(r'import google\.generativeai|from google\.generativeai')
    
    # 2. Check for sync firestore clients outside of singletons
    sync_firestore_pattern = re.compile(r'firestore\.Client\(')
    
    # 3. Check for global state GenAI clients (non-lazy)
    # This is a bit harder with regex, but we can look for `client = genai.Client()` at the module level.
    
    for root, dirs, files in os.walk(backend_dir):
        if "venv" in root or "__pycache__" in root or ".git" in root:
            continue
            
        for file in files:
            if not file.endswith(".py"):
                continue
                
            filepath = os.path.join(root, file)
            with open(filepath, "r", encoding="utf-8") as f:
                content = f.read()
                
                # Check legacy SDK
                if legacy_sdk_pattern.search(content):
                    print(f"[FAIL] [LEGACY SDK] Found 'google.generativeai' in {filepath}. Must use 'google.genai' (2026 standard).")
                    issues_found += 1
                    
                # Check sync firestore
                if sync_firestore_pattern.search(content) and "auth.py" not in filepath and "rag_tools.py" not in filepath:
                    # Allow it in specific singleton managers, flag elsewhere. Not a hard failure if wrapped in to_thread.
                    print(f"[WARN] [SYNC FIRESTORE] Potential sync firestore.Client() found in {filepath}. Ensure it's wrapped in asyncio.to_thread().")
                    
                # Parse AST to find global instantiations
                try:
                    tree = ast.parse(content)
                    for node in tree.body:
                        if isinstance(node, ast.Assign):
                            for target in node.targets:
                                if isinstance(node.value, ast.Call):
                                    if isinstance(node.value.func, ast.Attribute):
                                        if node.value.func.attr == 'Client' and isinstance(node.value.func.value, ast.Name):
                                            if node.value.func.value.id in ['genai', 'firestore']:
                                                print(f"[FAIL] [GLOBAL STATE] Found global client instantiation at module level in {filepath}. Must be lazy-loaded.")
                                                issues_found += 1
                except SyntaxError:
                    pass

    # Check frontend for hardcoded legacy models
    frontend_dir = os.path.join(os.path.dirname(backend_dir), "frontend", "src")
    legacy_model_pattern = re.compile(r'gemini-1\.5|gemini-pro')
    
    if os.path.exists(frontend_dir):
        for root, dirs, files in os.walk(frontend_dir):
            if "node_modules" in root or "dist" in root:
                continue
                
            for file in files:
                if not file.endswith((".tsx", ".ts")):
                    continue
                    
                filepath = os.path.join(root, file)
                with open(filepath, "r", encoding="utf-8") as f:
                    content = f.read()
                    if legacy_model_pattern.search(content):
                        print(f"[WARN] [LEGACY MODEL] Found legacy Gemini 1.5 or gemini-pro references in {filepath}. Migrate to gemini-2.5-pro/flash.")
                        # This is a warning, not a hard error, as they might be in comments or config maps.

    if issues_found == 0:
        print("\n[SUCCESS] ADK 2.0 Compliance Audit Passed: Zero critical issues found.")
    else:
        print(f"\n[ERROR] ADK 2.0 Compliance Audit Failed: {issues_found} critical issues found.")

if __name__ == "__main__":
    check_compliance()
