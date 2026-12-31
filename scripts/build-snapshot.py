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
canonical = json.dumps(documents, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
bundle = {
    "schemaVersion": 1,
    "contentHash": hashlib.sha256(canonical.encode("utf-8")).hexdigest(),
    "documents": documents,
}
print(json.dumps(bundle, sort_keys=True, ensure_ascii=False, indent=2))
