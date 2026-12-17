#!/usr/bin/env python3
"""Provision the dedicated preview-only ISR incremental cache namespace (Cloudflare KV).

KV is used instead of R2 because this account has R2 disabled
(`/r2/buckets` answers "Please enable R2 through the Cloudflare Dashboard", which needs a
paid-plan-capable account setup). KV is on the free plan and already in use by this account.

The namespace is created once and then re-used by title, so the job is idempotent and
never duplicates storage. Nothing is deleted and no production namespace is touched.
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone

API = "https://api.cloudflare.com/client/v4"
TITLE = os.environ.get("ISR_KV_TITLE", "libretv-isr-cache-preview")
OUT = os.environ.get("ISR_KV_OUT", "ops/isr-cache/namespace.json")


def call(method: str, path: str, token: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        API + path,
        data=data,
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        try:
            return json.loads(exc.read().decode("utf-8"))
        except Exception:
            return {"success": False, "errors": [{"message": f"HTTP {exc.code}"}], "result": None}
    except Exception as exc:
        return {"success": False, "errors": [{"message": f"transport: {type(exc).__name__}"}], "result": None}


def main() -> int:
    token = os.environ.get("CLOUDFLARE_API_TOKEN", "")
    account = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
    if not token or not account:
        print("missing credentials", file=sys.stderr)
        return 1

    listing = call("GET", f"/accounts/{account}/storage/kv/namespaces?per_page=100", token)
    namespaces = listing.get("result") or []
    existing = next((ns for ns in namespaces if ns.get("title") == TITLE), None)
    created = False
    if existing:
        namespace = existing
        print(f"[kv] reusing namespace {namespace['id']} ({TITLE})", flush=True)
    else:
        response = call("POST", f"/accounts/{account}/storage/kv/namespaces", token, {"title": TITLE})
        namespace = response.get("result") or {}
        created = bool(response.get("success"))
        print(f"[kv] create success={response.get('success')} id={namespace.get('id')} errors={[e.get('message') for e in response.get('errors') or []]}", flush=True)
        if not created:
            return 1

    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "title": TITLE,
        "namespace_id": namespace.get("id"),
        "created_now": created,
        "binding": "NEXT_INC_CACHE_KV",
        "scope": "preview-only; production Worker untouched",
        "free_tier": {
            "plan": "Workers Free / KV",
            "reads_per_day": 100000,
            "writes_per_day": 1000,
            "deletes_per_day": 1000,
            "storage_bytes": 1073741824,
            "cost_note": "no paid add-on is enabled by this namespace",
        },
        "write_budget_note": "ISR pages revalidate at most every 900s, so one route writes at most 96 entries/day; a handful of routes stays far below the 1k/day free write allowance.",
        "all_namespaces": namespaces if existing else namespaces + [namespace],
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=1)
    print(json.dumps({k: payload[k] for k in ("namespace_id", "created_now", "title")}, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())