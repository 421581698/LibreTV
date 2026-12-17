#!/usr/bin/env python3
"""Read-only check of what the deployed preview Worker is actually bound to.

The ISR proof returned zero KV entries, which has two very different explanations:
the request path never touches the incremental cache, or the deployed script has no
cache binding at all. This script answers that question from the Cloudflare API:
worker settings (bindings), the namespace metadata, and the raw key listing.

Read-only: GET requests only.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from datetime import datetime, timezone

API = "https://api.cloudflare.com/client/v4"
ACCOUNT = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
TOKEN = os.environ.get("CLOUDFLARE_API_TOKEN", "")
SCRIPT = os.environ.get("CF_WORKER_SCRIPT", "libretv-ipad-edition-preview")
NS = os.environ.get("ISR_KV_NAMESPACE", "a1afd00ac7134d8f95918480487448b4")
OUT = os.environ.get("CF_BINDINGS_OUT", "ops/cf-bindings/latest.json")


def get(path: str) -> dict:
    if not TOKEN or not ACCOUNT:
        return {"success": False, "errors": [{"message": "missing credentials"}]}
    req = urllib.request.Request(API + path, headers={"Authorization": f"Bearer {TOKEN}"}, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        try:
            return json.loads(exc.read().decode("utf-8"))
        except Exception:
            return {"success": False, "errors": [{"message": f"HTTP {exc.code}"}]}
    except Exception as exc:
        return {"success": False, "errors": [{"message": f"transport:{type(exc).__name__}"}]}


def main() -> int:
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "worker": SCRIPT,
        "namespace": NS,
        "read_only": True,
    }

    settings = get(f"/accounts/{ACCOUNT}/workers/scripts/{SCRIPT}/settings")
    bindings = (settings.get("result") or {}).get("bindings") or []
    report["settings"] = {
        "success": settings.get("success"),
        "errors": settings.get("errors") or [],
        "bindings": [
            {
                "name": b.get("name"),
                "type": b.get("type"),
                "namespace_id": b.get("namespace_id"),
                "class_name": b.get("class_name"),
            }
            for b in bindings
        ],
        "binding_types": sorted({b.get("type") for b in bindings if b.get("type")}),
        "has_inc_cache_kv": any(
            b.get("type") == "kv_namespace" and b.get("name") == "NEXT_INC_CACHE_KV" for b in bindings
        ),
        "inc_cache_namespace_id": next(
            (b.get("namespace_id") for b in bindings if b.get("name") == "NEXT_INC_CACHE_KV"), None
        ),
    }

    version = get(f"/accounts/{ACCOUNT}/workers/scripts/{SCRIPT}")
    report["script_meta"] = {
        "success": version.get("success"),
        "errors": version.get("errors") or [],
    }

    ns_meta = get(f"/accounts/{ACCOUNT}/storage/kv/namespaces/{NS}")
    report["namespace_meta"] = {
        "success": ns_meta.get("success"),
        "errors": ns_meta.get("errors") or [],
        "title": (ns_meta.get("result") or {}).get("title"),
    }

    keys = get(f"/accounts/{ACCOUNT}/storage/kv/namespaces/{NS}/keys?limit=100")
    report["namespace_keys"] = {
        "success": keys.get("success"),
        "errors": keys.get("errors") or [],
        "count": len(keys.get("result") or []),
        "names": [k.get("name") for k in (keys.get("result") or [])[:20]],
        "result_info": keys.get("result_info"),
    }

    report["conclusion"] = {
        "cache_binding_present_in_deployment": report["settings"]["has_inc_cache_kv"],
        "binding_points_to_preview_namespace": report["settings"]["inc_cache_namespace_id"] == NS,
        "namespace_currently_empty": report["namespace_keys"]["success"] is True
        and report["namespace_keys"]["count"] == 0,
        "note": "If the binding is present but the namespace stays empty, the request path never reaches the incremental cache: this route is served from the build asset, so declaring revalidate does not make it an ISR runtime entry.",
    }

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=1)
    print(json.dumps(report["conclusion"], ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
