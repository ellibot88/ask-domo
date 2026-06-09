#!/usr/bin/env python3
"""Bind the new `searchDatasets` CE alias on each card's CONTEXT packageMapping.
The design manifest is not sufficient for an existing card — the runtime binding
lives on the context (GET -> append -> PUT). Existing aliases + collections are
preserved. Reversible (re-PUT without the entry)."""
import json, os, ssl, urllib.request, urllib.error

cfgall = json.load(open(os.path.expanduser("~/.domo/config.json")))["instances"]
CTX = ssl.create_default_context()

# (instanceKey, contextId==proxyId, packageId)
TARGETS = [
    ("main",     "78a66afb-9dad-4997-a53c-61b05b15c2cb", "495fe700-e170-4962-98f9-f934484d7f84"),
    ("modocorp", "29055040-2bbd-4c8d-b99a-aabd5866d06a", "8540dbe2-54e7-48ff-a61d-7ade0ce3d24f"),
]

def param(n, t):
    return {"name": n, "displayName": n, "type": t, "value": None, "nullable": True,
            "isList": False, "children": [], "entitySubType": None, "alias": n}

SEARCH_PARAMS = [param("query", "string"), param("nameContains", "string"), param("count", "number"),
                 param("offset", "number"), param("sortField", "string"), param("sortOrder", "string")]
SEARCH_OUT = {"name": "datasets", "displayName": "datasets", "type": "object", "value": None,
              "nullable": False, "isList": False, "children": [], "entitySubType": None, "alias": "datasets"}

for inst, cid, pkg in TARGETS:
    c = cfgall[inst]
    H = {"X-DOMO-Developer-Token": c["access_token"], "Accept": "application/json", "Content-Type": "application/json"}
    base = f"https://{c['host']}/domoapps/apps/v2/contexts/{cid}"
    ctx = json.load(urllib.request.urlopen(urllib.request.Request(base, headers=H), timeout=30, context=CTX))
    if isinstance(ctx, list):
        ctx = ctx[0]
    pm = ctx.get("packageMapping") or []
    if any(e.get("alias") == "searchDatasets" for e in pm):
        print(f"[{inst}] searchDatasets already bound; leaving as-is")
    else:
        pm = pm + [{"name": "ask-domo-catalog", "alias": "searchDatasets", "packageId": pkg,
                    "version": "1.0.7", "functionName": "searchDatasets",
                    "parameters": SEARCH_PARAMS, "output": SEARCH_OUT}]
        ctx["packageMapping"] = pm
        try:
            rr = urllib.request.urlopen(urllib.request.Request(base, data=json.dumps(ctx).encode(), headers=H, method="PUT"), timeout=60, context=CTX)
            print(f"[{inst}] PUT context OK ({rr.status})")
        except urllib.error.HTTPError as e:
            print(f"[{inst}] PUT FAILED {e.code}: {e.read()[:600]}"); continue
    d2 = json.load(urllib.request.urlopen(urllib.request.Request(base, headers=H), timeout=30, context=CTX))
    if isinstance(d2, list):
        d2 = d2[0]
    print(f"[{inst}] VERIFY packageMapping={[(e.get('alias'), e.get('version')) for e in (d2.get('packageMapping') or [])]}")
