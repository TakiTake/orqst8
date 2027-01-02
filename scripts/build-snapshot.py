"""Validate and serialize the Git desired state, without deploying it."""
import hashlib
import json
from pathlib import Path
import sys
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tests"))
from validate_manifests import StrictLoader, validate
import yaml

from contextlib import redirect_stdout
with redirect_stdout(sys.stderr):
    validate(ROOT)
documents = [yaml.load(path.read_text(), Loader=StrictLoader)
             for path in sorted((ROOT / "manifests").rglob("*.yaml"))]
documents.sort(key=lambda d: (d["kind"], d["metadata"]["name"]))
if "--demo" in sys.argv:
    # Other manifests are catalog examples. They remain disabled and unregistered.
    for doc in documents:
        if doc["kind"] == "Agent" and doc["metadata"]["name"] != "demo-cli" and doc["spec"]["enabled"]:
            raise ValueError("Only the local demo may be enabled")
        if doc["kind"] == "Project" and doc["metadata"]["name"] != "demo-sandbox" and "demo-cli" in doc["spec"]["members"]:
            raise ValueError("Shared demo principal")
    documents = [d for d in documents if d["metadata"]["name"] ==
                 ("demo-cli" if d["kind"] == "Agent" else "demo-sandbox")]
    if [d["kind"] for d in documents] != ["AccessPolicy", "Agent", "Project"]:
        raise ValueError("Incomplete demo")
canonical = json.dumps(documents, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
bundle = {
    "schemaVersion": 1,
    "contentHash": hashlib.sha256(canonical.encode("utf-8")).hexdigest(),
    "documents": documents,
}
if "--demo" in sys.argv:
    bundle["sources"] = {p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                         for p in sorted((ROOT / "manifests").rglob("*.yaml"))}
print(json.dumps(bundle, sort_keys=True, ensure_ascii=False, indent=2))
