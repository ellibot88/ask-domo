#!/usr/bin/env python3
"""Create a card instance of the Ask Domo design on a target instance.

Two-step Dev Studio API flow (per the create-app-card skill):
  1. POST /domoapps/apps/v2/contexts  -> context (collections + packageMapping bound here)
  2. POST /domoapps/apps/v2?fullpage=true&pageId=-100000&cardTitle=... -> card

Collections + CE packageMapping are read from the instance manifest so they are
never hand-transcribed. The context id == card id == proxyId.

Usage: create_card.py <instanceKey> <manifestPath> [cardTitle]
  e.g. create_card.py everydayhealth ../manifest.everydayhealth.json "Ask Domo"
"""
import json, os, sys, ssl, urllib.parse, urllib.request, urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
INSTANCE = sys.argv[1]
MANIFEST = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, "..", "manifest.everydayhealth.json")
TITLE = sys.argv[3] if len(sys.argv) > 3 else "Ask Domo"

cfg = json.load(open(os.path.expanduser("~/.domo/config.json")))["instances"][INSTANCE]
HOST, TOKEN = cfg["host"], cfg["access_token"]
H = {"X-DOMO-Developer-Token": TOKEN, "Accept": "application/json", "Content-Type": "application/json;charset=utf-8"}
CTX = ssl.create_default_context()

man = json.load(open(os.path.join(HERE, MANIFEST) if not os.path.isabs(MANIFEST) else MANIFEST))
DESIGN = man["id"]


def req(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(f"https://{HOST}{path}", data=data, headers=H, method=method)
    return urllib.request.urlopen(r, timeout=120, context=CTX)


# Collections: manifest shape -> context shape (+ syncEnabled).
collections = [{"name": c["name"], "schema": c["schema"], "syncEnabled": True} for c in man.get("collections", [])]
# packageMapping: reuse the manifest packagesMapping entries verbatim.
package_mapping = man.get("packagesMapping", [])

ctx_body = {
    "designId": DESIGN,
    "mapping": [],
    "collections": collections,
    "accountMapping": [],
    "actionMapping": [],
    "workflowMapping": [],
    "packageMapping": package_mapping,
    "isDisabled": False,
}

print(f"[{INSTANCE}] design={DESIGN} collections={[c['name'] for c in collections]} pkgAliases={[e['alias'] for e in package_mapping]}")
print(f"[{INSTANCE}] STEP 1: POST context")
try:
    ctx_resp = json.load(req("POST", "/domoapps/apps/v2/contexts", ctx_body))
except urllib.error.HTTPError as e:
    print(f"[{INSTANCE}] context create FAILED {e.code}: {e.read()[:1000]}"); sys.exit(2)

ctx = ctx_resp[0] if isinstance(ctx_resp, list) else ctx_resp
CID = ctx["id"]
print(f"[{INSTANCE}] contextId={CID}")

print(f"[{INSTANCE}] STEP 2: POST card (fullpage=true, asset library)")
q = urllib.parse.urlencode({"fullpage": "true", "pageId": "-100000", "cardTitle": TITLE})
try:
    card = json.load(req("POST", f"/domoapps/apps/v2?{q}", {"contextId": CID, "id": CID}))
except urllib.error.HTTPError as e:
    print(f"[{INSTANCE}] card create FAILED {e.code}: {e.read()[:1000]}"); sys.exit(3)

print(f"[{INSTANCE}] card created id={card.get('id')}")

# Verify the context stuck: collections provisioned + packageMapping bound.
v = json.load(req("GET", f"/domoapps/apps/v2/contexts/{CID}"))
v = v[0] if isinstance(v, list) else v
print(f"[{INSTANCE}] VERIFY collections={[(c.get('name'), c.get('id')) for c in (v.get('collections') or [])]}")
print(f"[{INSTANCE}] VERIFY packageMapping={[(e.get('alias'), e.get('version')) for e in (v.get('packageMapping') or [])]}")
print(f"PROXY_ID={CID}")
print(f"COLLECTIONS={json.dumps({c.get('name'): c.get('id') for c in (v.get('collections') or [])})}")
