#!/usr/bin/env python3
"""Bump ask-domo-catalog to add the `searchDatasets` function (proper product
search-endpoint wrapper). Reuses the existing functions from the live version so
they aren't mis-transcribed, sets `code` to the local functions.js, then releases.

Usage: deploy_search_fn.py <instanceKey> <packageId> [newVersion]
  e.g. deploy_search_fn.py main     495fe700-e170-4962-98f9-f934484d7f84 1.0.7
       deploy_search_fn.py modocorp 8540dbe2-54e7-48ff-a61d-7ade0ce3d24f 1.0.7
"""
import json, os, sys, ssl, urllib.request, urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
INSTANCE = sys.argv[1]
PKG = sys.argv[2]
NEWVER = sys.argv[3] if len(sys.argv) > 3 else "1.0.7"

cfg = json.load(open(os.path.expanduser("~/.domo/config.json")))["instances"][INSTANCE]
HOST, TOKEN = cfg["host"], cfg["access_token"]
H = {"X-DOMO-Developer-Token": TOKEN, "Accept": "application/json", "Content-Type": "application/json"}
BASE = f"https://{HOST}/api"
CTX = ssl.create_default_context()

def req(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(BASE + path, data=data, headers=H, method=method)
    return urllib.request.urlopen(r, timeout=120, context=CTX)

# 1. Fetch package (env/language/name/desc) + latest version's functions.
pkg = json.load(req("GET", f"/codeengine/v2/packages/{PKG}"))
env = pkg.get("environment") or "NODEJS"
lang = pkg.get("language") or "JAVASCRIPT"
name = pkg.get("name") or "ask-domo-catalog"
desc = pkg.get("description") or "Instance-wide dataset catalog + query proxy for the Ask Domo app."
versions = pkg.get("versions") or []
curver = (versions[-1] or {}).get("version", "1.0.6") if versions else "1.0.6"
ver = json.load(req("GET", f"/codeengine/v2/packages/{PKG}/versions/{curver}?parts=code,functions"))
functions = ver.get("functions") or []
print(f"[{INSTANCE}] {name} env={env} lang={lang} curVersion={curver} existing={[f['name'] for f in functions]}")

def io(n, t="text", nullable=True):
    return {"name": n, "displayName": n, "type": t, "value": None,
            "nullable": nullable, "isList": False, "children": [], "entitySubType": None}

search_fn = {
    "name": "searchDatasets", "displayName": "searchDatasets",
    "description": "Search datasets via the product search endpoint (name wildcard filter + field sort).",
    "isPrivate": False,
    "inputs": [io("query"), io("nameContains"), io("count", "number"),
               io("offset", "number"), io("sortField"), io("sortOrder")],
    "output": {"name": "datasets", "displayName": "datasets", "type": "object", "value": None,
               "nullable": False, "isList": False, "children": [], "entitySubType": None},
}
# append (or replace) searchDatasets, keep the existing three intact
functions = [f for f in functions if f.get("name") != "searchDatasets"] + [search_fn]

code = open(os.path.join(HERE, "ask-domo-catalog", "functions.js")).read()
payload = {
    "id": PKG, "version": NEWVER, "name": name, "description": desc,
    "code": code, "environment": env, "language": lang,
    "manifest": {
        "functions": functions,
        "configuration": ver.get("configuration") or {"accountsMapping": [], "mlModel": [], "externalPackageMapping": {}},
    },
}

print(f"[{INSTANCE}] POST new version {NEWVER} with functions={[f['name'] for f in functions]}")
try:
    j = json.load(req("POST", "/codeengine/v2/packages", payload))
    print(f"[{INSTANCE}] create OK")
except urllib.error.HTTPError as e:
    print(f"[{INSTANCE}] create FAILED {e.code}: {e.read()[:800]}"); sys.exit(2)

try:
    req("POST", f"/codeengine/v2/packages/{PKG}/versions/{NEWVER}/release", {})
    print(f"[{INSTANCE}] release OK {NEWVER}")
except urllib.error.HTTPError as e:
    print(f"[{INSTANCE}] release FAILED {e.code}: {e.read()[:500]}"); sys.exit(3)

# verify
chk = json.load(req("GET", f"/codeengine/v2/packages/{PKG}/versions/{NEWVER}?parts=functions"))
print(f"[{INSTANCE}] VERIFY {NEWVER} functions={[f['name'] for f in (chk.get('functions') or [])]}")
