#!/usr/bin/env python3
"""Create the ask-domo-catalog Code Engine package FRESH on a new instance
(no pre-existing packageId), with all four functions, then release v1.0.0.

Unlike deploy_search_fn.py (which adds searchDatasets to an EXISTING package),
this stands the whole package up from scratch for a first-time deploy. The
function I/O shapes are copied verbatim from the verified deploy_search_fn.py.

Usage: deploy_fresh_package.py <instanceKey> [version]
  e.g. deploy_fresh_package.py everydayhealth 1.0.0
"""
import json, os, sys, ssl, urllib.request, urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
INSTANCE = sys.argv[1]
VER = sys.argv[2] if len(sys.argv) > 2 else "1.0.0"

cfg = json.load(open(os.path.expanduser("~/.domo/config.json")))["instances"][INSTANCE]
HOST, TOKEN = cfg["host"], cfg["access_token"]
H = {"X-DOMO-Developer-Token": TOKEN, "Accept": "application/json", "Content-Type": "application/json"}
BASE = f"https://{HOST}/api"
CTX = ssl.create_default_context()


def req(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(BASE + path, data=data, headers=H, method=method)
    return urllib.request.urlopen(r, timeout=120, context=CTX)


def io(n, t="text", nullable=True):
    return {"name": n, "displayName": n, "type": t, "value": None,
            "nullable": nullable, "isList": False, "children": [], "entitySubType": None}


def out(n):
    return {"name": n, "displayName": n, "type": "object", "value": None,
            "nullable": False, "isList": False, "children": [], "entitySubType": None}


functions = [
    {"name": "listDatasets", "displayName": "listDatasets",
     "description": "List/browse instance datasets (page) or relevance-search by query.",
     "isPrivate": False,
     "inputs": [io("query"), io("limit", "number"), io("offset", "number")],
     "output": out("datasets")},
    {"name": "getSchema", "displayName": "getSchema",
     "description": "Return the indexed column schema for a dataset.",
     "isPrivate": False,
     "inputs": [io("datasetId", "text", nullable=False)],
     "output": out("columns")},
    {"name": "runSql", "displayName": "runSql",
     "description": "Execute SQL against a dataset and return columns + rows.",
     "isPrivate": False,
     "inputs": [io("datasetId", "text", nullable=False), io("sql", "text", nullable=False)],
     "output": out("result")},
    {"name": "searchDatasets", "displayName": "searchDatasets",
     "description": "Search datasets via the product search endpoint (name wildcard filter + field sort).",
     "isPrivate": False,
     "inputs": [io("query"), io("nameContains"), io("count", "number"),
                io("offset", "number"), io("sortField"), io("sortOrder")],
     "output": out("datasets")},
]

code = open(os.path.join(HERE, "ask-domo-catalog", "functions.js")).read()
payload = {
    "version": VER,
    "name": "ask-domo-catalog",
    "description": "Instance-wide dataset catalog + query proxy for the Ask Domo app.",
    "code": code,
    "environment": "LAMBDA",
    "language": "JAVASCRIPT",
    "manifest": {
        "functions": functions,
        "configuration": {"accountsMapping": [], "mlModel": [], "externalPackageMapping": {}},
    },
}

print(f"[{INSTANCE}] CREATE ask-domo-catalog v{VER} functions={[f['name'] for f in functions]}")
try:
    created = json.load(req("POST", "/codeengine/v2/packages", payload))
except urllib.error.HTTPError as e:
    print(f"[{INSTANCE}] create FAILED {e.code}: {e.read()[:1000]}"); sys.exit(2)

PKG = created.get("id") or created.get("packageId")
print(f"[{INSTANCE}] created packageId={PKG}")
if not PKG:
    print(f"[{INSTANCE}] no packageId in response: {json.dumps(created)[:800]}"); sys.exit(2)

try:
    req("POST", f"/codeengine/v2/packages/{PKG}/versions/{VER}/release", {})
    print(f"[{INSTANCE}] release OK {VER}")
except urllib.error.HTTPError as e:
    print(f"[{INSTANCE}] release FAILED {e.code}: {e.read()[:600]}"); sys.exit(3)

chk = json.load(req("GET", f"/codeengine/v2/packages/{PKG}/versions/{VER}?parts=functions"))
print(f"[{INSTANCE}] VERIFY v{VER} functions={[f['name'] for f in (chk.get('functions') or [])]}")
print(f"PACKAGE_ID={PKG}")
