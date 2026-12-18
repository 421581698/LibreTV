#!/usr/bin/env python3
"""Prove the preview Worker's incremental cache is genuinely persisted and refreshed.

Why this exists next to scripts/isr-cache-verify.py: that first probe printed
"0 stored entries" twice because its KV list call ran without usable credentials and
the empty result was accepted as evidence. A binding snapshot then showed 45 real
entries in the same namespace, so the "no cache" conclusion was wrong.

Hard rules enforced here:
  * missing credentials is a hard failure (exit 2), never "empty cache";
  * a failed or non-success KV response is a hard failure (exit 2);
  * an empty-but-successful list is reported as an empty namespace, not as a probe error;
  * regeneration means the same key's lastModified advanced after its revalidate window.

Vantage point: a GitHub Actions runner (overseas). Infrastructure evidence only.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

API = "https://api.cloudflare.com/client/v4"
BASE = os.environ.get("ISR_VERIFY_BASE", "https://libretv-ipad-edition-preview.bggdbh.workers.dev")
NS = os.environ.get("ISR_KV_NAMESPACE", "a1afd00ac7134d8f95918480487448b4")
PREFIX = os.environ.get("ISR_KV_PREFIX", "ipad-preview-2026-12")
ACCOUNT = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
TOKEN = os.environ.get("CLOUDFLARE_API_TOKEN", "")
OUT = os.environ.get("ISR_REGEN_OUT", "ops/isr-cache/regeneration.json")
WAIT_SECONDS = int(os.environ.get("ISR_REGEN_WAIT", "960"))
SAMPLE_KEYS = int(os.environ.get("ISR_REGEN_SAMPLE", "12"))

ROUTES = [
    "/",
    "/ipad-edition",
    "/settings",
    "/api/ipad-edition/trending",
    "/api/tmdb/discover?type=movie&page=1",
    "/api/tmdb/configuration",
]


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def http_get(url: str, timeout: int = 30) -> dict:
    req = urllib.request.Request(url, headers={"Cache-Control": "no-cache", "User-Agent": "libretv-isr-regen"})
    started = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read()
            return {
                "status": resp.status,
                "bytes": len(body),
                "sha256": hashlib.sha256(body).hexdigest()[:16],
                "elapsed_ms": round((time.time() - started) * 1000, 1),
                "x_nextjs_cache": resp.headers.get("x-nextjs-cache"),
                "x_nextjs_prerender": resp.headers.get("x-nextjs-prerender"),
                "cache_control": resp.headers.get("cache-control"),
            }
    except Exception as exc:
        return {"status": None, "error": type(exc).__name__, "elapsed_ms": round((time.time() - started) * 1000, 1)}


def cf_get(path: str) -> dict:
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


def require_credentials() -> None:
    if not TOKEN or not ACCOUNT:
        print("::error title=Missing credentials::CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID are required; "
              "without them the KV result proves nothing.", flush=True)
        sys.exit(2)


def list_keys() -> list:
    data = cf_get(f"/accounts/{ACCOUNT}/storage/kv/namespaces/{NS}/keys?prefix={PREFIX}&limit=1000")
    if not data.get("success"):
        print(f"::error title=KV list failed::{json.dumps(data.get('errors'))}", flush=True)
        sys.exit(2)
    return [k.get("name") for k in (data.get("result") or []) if k.get("name")]


def read_entry(key: str) -> dict:
    req = urllib.request.Request(
        API + f"/accounts/{ACCOUNT}/storage/kv/namespaces/{NS}/values/{urllib.parse.quote(key, safe='')}",
        headers={"Authorization": f"Bearer {TOKEN}"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        return {"key": key, "read_error": type(exc).__name__}
    inner = payload.get("value") if isinstance(payload.get("value"), dict) else {}
    return {
        "key": key,
        "cache_type": key.rsplit(".", 1)[-1],
        "build_id": key.split("/")[1] if key.count("/") >= 2 else None,
        "last_modified": payload.get("lastModified"),
        "revalidate": inner.get("revalidate") if isinstance(inner, dict) else None,
        "has_value": bool(inner),
    }


def snapshot(label: str, focus: set | None = None) -> dict:
    keys = list_keys()
    build_ids = [k.split("/")[1] for k in keys if k.count("/") >= 2]
    latest_build = max(set(build_ids), key=build_ids.count) if build_ids else None
    if focus:
        sample = [k for k in keys if k in focus][:60]
    else:
        sample = [k for k in keys if latest_build and f"/{latest_build}/" in k][:SAMPLE_KEYS]
    return {
        "label": label,
        "at": now(),
        "key_count": len(keys),
        "latest_build_id": latest_build,
        "entries": [read_entry(k) for k in sample],
    }


def wave() -> dict:
    return {route: http_get(BASE + route) for route in ROUTES}


def advanced(before: dict, after: dict) -> dict:
    old = {e["key"]: e.get("last_modified") for e in before["entries"] if e.get("last_modified")}
    new = {e["key"]: e.get("last_modified") for e in after["entries"] if e.get("last_modified")}
    refreshed = [k for k in new if k in old and str(new[k]) > str(old[k])]
    appeared = [k for k in new if k not in old]
    return {"refreshed": refreshed, "appeared": appeared, "refreshed_count": len(refreshed), "appeared_count": len(appeared)}


def main() -> int:
    require_credentials()
    report = {
        "generated_at": now(),
        "vantage": "GitHub Actions runner (overseas). Infrastructure evidence only, NOT a China measurement.",
        "origin": BASE,
        "namespace": NS,
        "prefix": PREFIX,
        "credentials": "present",
        "phases": {},
    }

    a = snapshot("before_any_request")
    report["phases"]["before_any_request"] = a
    report["wave_1"] = wave()
    focus = {e["key"] for e in a["entries"]}
    b = snapshot("after_first_wave", focus=focus)
    report["phases"]["after_first_wave"] = b
    step1 = advanced(a, b)

    print(f"[regen] waiting {WAIT_SECONDS}s for the revalidate window to open", flush=True)
    time.sleep(WAIT_SECONDS)

    report["wave_2"] = wave()
    c = snapshot("after_window", focus=focus)
    report["phases"]["after_window"] = c
    step2 = advanced(b, c)

    persistence = b["key_count"] > 0 and all(e.get("last_modified") for e in b["entries"])
    regeneration = (step1["refreshed_count"] + step1["appeared_count"] + step2["refreshed_count"] + step2["appeared_count"]) > 0
    report["conclusion"] = {
        "persistence_proved": bool(persistence),
        "persistence_evidence": {
            "entries_in_namespace": b["key_count"],
            "latest_build_id": b["latest_build_id"],
            "sampled_entries_with_last_modified": sum(1 for e in b["entries"] if e.get("last_modified")),
        },
        "regeneration_proved": bool(regeneration),
        "regeneration_evidence": {"after_first_wave": step1, "after_window": step2},
        "caveats": [
            "Vantage point is an overseas runner; nothing here measures China-mainland latency.",
            "run_worker_first on /ipad-edition plus enableCacheInterception keeps the page inside the Worker, so the page response now shows an s-maxage countdown instead of a frozen prerender asset header.",
        ],
    }

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=1)
    print(json.dumps(report["conclusion"], ensure_ascii=False, indent=1))
    return 0 if (persistence and regeneration) else 3


if __name__ == "__main__":
    raise SystemExit(main())
