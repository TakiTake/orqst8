"""Static example validation. Production reconciler must additionally enforce runtime gates."""
import json
from pathlib import Path
import yaml
from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[1]
class StrictLoader(yaml.SafeLoader):
    def compose_node(self, parent, index):
        event = self.peek_event()
        if isinstance(event, yaml.AliasEvent) or getattr(event, "anchor", None):
            raise ValueError("YAML anchors and aliases are forbidden")
        return super().compose_node(parent, index)

def mapping(loader, node):
    result = {}
    for key_node, value_node in node.value:
        k = loader.construct_object(key_node)
        if not isinstance(k, str) or k in result:
            raise ValueError("non-string or duplicate key")
        result[k] = loader.construct_object(value_node)
    return result
StrictLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, mapping)

def validate(root=ROOT):
    kinds = {"Agent": "agent", "Project": "project", "AccessPolicy": "access-policy"}
    validators = {}
    for kind, filename in kinds.items():
        data = json.loads((root / "schemas" / f"{filename}.schema.json").read_text())
        Draft202012Validator.check_schema(data)
        validators[kind] = Draft202012Validator(data)
    resources = {k: {} for k in kinds}
    for path in sorted((root / "manifests").rglob("*.yaml")):
        if path.stat().st_size > 32768:
            raise ValueError(f"oversized: {path}")
        data = yaml.load(path.read_text(), Loader=StrictLoader)
        kind = data["kind"]
        validators[kind].validate(data)
        name = data["metadata"]["name"]
        if name in resources[kind]:
            raise ValueError(f"duplicate {kind}/{name}")
        resources[kind][name] = data["spec"]
    agents, projects, policies = (resources[k] for k in kinds)
    for name, agent in agents.items():
        if agent["identity"]["principal"] != "agent:" + name:
            raise ValueError(f"wrong principal: {name}")
        adapter = agent["communication"]["adapter"]
        auth = agent["identity"]["authentication"]["type"]
        if adapter != "mock" and auth == "mock":
            raise ValueError(f"mock auth forbidden: {name}")
        if agent["provider"] == "mock" and adapter != "mock":
            raise ValueError(f"mock must use mock adapter: {name}")
        if agent["enabled"] and adapter == "mock":
            raise ValueError("production snapshot must not enable mock")
        if adapter == "mcp" and agent["communication"]["mode"] == "push":
            raise ValueError("MCP-only adapter cannot declare push dispatch")
    for name, project in projects.items():
        if not set(project["members"]) <= agents.keys():
            raise ValueError(f"unknown members in {name}")
        if project["classification"] not in {"public", "personal"} and any(
            agents[a]["enabled"] for a in project["members"]):
            raise ValueError(f"MVP data classification unsupported: {name}")
    seen_projects = set()
    for name, policy in policies.items():
        project = policy["projectRef"]
        if project not in projects or project in seen_projects:
            raise ValueError(f"invalid or duplicate project policy: {name}")
        seen_projects.add(project)
        seen_bindings = set()
        for binding in policy["bindings"]:
            agent, role = binding["agent"], binding["role"]
            if agent not in projects[project]["members"] or role not in policy["roles"]:
                raise ValueError(f"invalid binding: {name}/{agent}/{role}")
            if agent in seen_bindings:
                raise ValueError(f"multiple roles for {agent}")
            seen_bindings.add(agent)
        if seen_bindings != set(projects[project]["members"]):
            raise ValueError(f"member lacks explicit role: {project}")
    if seen_projects != set(projects):
        raise ValueError("every project requires exactly one policy")
    print("PASS:", ", ".join(f"{len(resources[k])} {k}" for k in kinds))

if __name__ == "__main__":
    validate()
