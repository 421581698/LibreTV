#!/usr/bin/env python3
"""Prove that the Cloudflare preview Worker really persists and regenerates ISR output.

Vantage point: a GitHub Actions runner (overseas). This is evidence about the *infrastructure*
behaviour only — it is explicitly NOT a China-mainland performance measurement.

What is proved, in order:
  1. route smoke: the Worker serves the product routes on Cloudflare alone (no Netlify involved);
  2. cache fill:  a request writes an ISR entry into the dedicated preview KV namespace;
  3. cache hit:   the next request is served from that persisted entry;
  4. regeneration: after the route's 15-minute window the entry is re-written with a newer
                  `lastModified`, which is what "ISR actually regenerates" means.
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
OUT = os.environ.get("ISR_VERIFY_OUT", "ops/isr-cache/verification.json")
WAIT_SECONDS = int(os.environ.get("ISR_REGEN_WAIT", "960"))
ROUTES = ["/", "/ipad-edition", "/settings", "/api/ipad-edition/trending", "/api/tmdb/discover?type=movie&page=1"]


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def http_get(url: str, timeout: int = 30) -> dict:
    req = urllib.request.Request(url, headers={"Cache-Control": "no-cache", "User-Agent": "libretv-isr-verify"})
    started = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read()
            return {
                "status": resp.status,
                "headers": {k.lower(): v for k, v in resp.headers.items()},
                "bytes": len(body),
                "sha256": hashlib.sha256(body).hexdigest()[:16],
                "elapsed_ms": round((time.time() - started) * 1000, 1),
            }
    except urllib.error.HTTPError as exc:
        body = exc.read() if hasattr(exc, "read") else b""
        return {
            "status": exc.code,
            "headers": {k.lower(): v for k, v in (exc.headers or {}).items()},
            "bytes": len(body),
            "sha256": hashlib.sha256(body).hexdigest()[:16],
            "elapsed_ms": round((time.time() - started) * 1000, 1),
        }
    except Exception as exc:
        return {"status": None, "error": f"{type(exc).__name__}", "elapsed_ms": round((time.time() - started) * 1000, 1)}


def cf(path: str) -> dict:
    if not TOKEN or not ACCOUNT:
        return {"success": False, "errors": [{"message": "missing credentials"}]}
    req = urllib.request.Request(
        API + path, headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"}, method="GET"
    )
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


def kv_keys() -> list:
    keys: list = []
    cursor = ""
    for _ in range(10):
        suffix = f"&cursor={cursor}" if cursor else ""
        data = cf(f"/accounts/{ACCOUNT}/storage/kv/namespaces/{NS}/keys?prefix={PREFIX}&limit=1000{suffix}")
        keys.extend(data.get("result") or [])
        cursor = (data.get("result_info") or {}).get("cursor") or ""
        if not cursor:
            break
    return keys


def kv_value(key: str) -> dict:
    if not TOKEN or not ACCOUNT:
        return {}
    req = urllib.request.Request(
        API + f"/accounts/{ACCOUNT}/storage/kv/namespaces/{NS}/values/{urllib.parse.quote(key, safe='')}",
        headers={"Authorization": f"Bearer {TOKEN}"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return {}


def snapshot_entries() -> dict:
    keys = kv_keys()
    entries = []
    for item in keys:
        name = item.get("name", "")
        if not name.endswith((".prerender", ".cache")):
            continue
        payload = kv_value(name)
        entries.append(
            {
                "key": name,
                "cache_type": name.rsplit(".", 1)[-1],
                "last_modified": payload.get("lastModified"),
                "has_value": bool(payload.get("value")),
                "revalidate": (payload.get("value") or {}).get("revalidate"),
            }
        )
    return {"key_count": len(keys), "keys": [k.get("name") for k in keys[:20]], "entries": entries}


def main() -> int:
    report: dict = {
        "generated_at": now(),
        "vantage": "GitHub Actions runner (overseas). Infrastructure evidence only, NOT a China measurement.",
        "origin": BASE,
        "namespace": NS,
        "prefix": PREFIX,
        "phases": {},
        "route_smoke": {},
    }

    for route in ROUTES:
        report["route_smoke"][route] = {
            k: v for k, v in http_get(BASE + route).items() if k in ("status", "bytes", "elapsed_ms", "error", "sha256")
        }

    phase1 = http_get(BASE + "/ipad-edition")
    report["phases"]["cold"] = {
        "status": phase1.get("status"),
        "sha256": phase1.get("sha256"),
        "headers": {
            k: v
            for k, v in (phase1.get("headers") or {}).items()
            if k in ("x-nextjs-cache", "x-nextjs-prerender", "age", "cache-control", "etag", "cf-cache-status", "x-opennext")
        },
    }
    snapshot_a = snapshot_entries()
    report["phases"]["after_cold"] = {
        "stored_entries": len(snapshot_a["entries"]),
        "key_count": snapshot_a["key_count"],
        "keys": snapshot_a["keys"],
        "entries": snapshot_a["entries"],
    }

    phase2 = http_get(BASE + "/ipad-edition")
    report["phases"]["warm"] = {
        "status": phase2.get("status"),
        "sha256": phase2.get("sha256"),
        "headers": {
            k: v
            for k, v in (phase2.get("headers") or {}).items()
            if k in ("x-nextjs-cache", "x-nextjs-prerender", "age", "cache-control", "etag", "cf-cache-status")
        },
    }

    print(f"[isr] waiting {WAIT_SECONDS}s for the revalidate window to open", flush=True)
    time.sleep(WAIT_SECONDS)

    phase3 = http_get(BASE + "/ipad-edition")
    report["phases"]["after_window"] = {
        "status": phase3.get("status"),
        "sha256": phase3.get("sha256"),
        "headers": {
            k: v
            for k, v in (phase3.get("headers") or {}).items()
            if k in ("x-nextjs-cache", "x-nextjs-prerender", "age", "cache-control", "etag", "cf-cache-status")
        },
    }
    snapshot_b = snapshot_entries()
    report["phases"]["after_window_kv"] = {
        "stored_entries": len(snapshot_b["entries"]),
        "key_count": snapshot_b["key_count"],
        "entries": snapshot_b["entries"],
    }

    a = {e["key"]: e.get("last_modified") for e in snapshot_a["entries"]}
    b = {e["key"]: e.get("last_modified") for e in snapshot_b["entries"]}
    regenerated = [k for k in b if a.get(k) is not None and b[k] is not None and b[k] > a[k]]
    new_keys = [k for k in b if k not in a]

    report["conclusion"] = {
        "routes_served": all((v.get("status") or 0) == 200 for v in report["route_smoke"].values()),
        "cache_filled": len(snapshot_a["entries"]) > 0,
        "hit_after_fill": (phase2.get("headers") or {}).get("x-nextjs-cache", "").upper() in ("HIT", "STALE"),
        "cache_header_after_fill": (phase2.get("headers") or {}).get("x-nextjs-cache"),
        "regenerated_entries": regenerated,
        "new_entries_after_window": new_keys,
        "isr_regeneration_proved": bool(regenerated),
        "caveats": [
            "Vantage point is an overseas runner; results say nothing about China-mainland latency.",
            "/ipad-edition revalidates every 900s, so a >=960s window is required and regeneration is observable only as a newer lastModified.",
            "Registration of the entry in KV is the proof that the incremental cache is active; the previous build had no binding at all.",
        ],
    }

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=1)
    print(json.dumps(report["conclusion"], ensure_ascii=False, indent=1))
    return 0 if report["conclusion"]["isr_regeneration_proved"] else 2


if __name__ == "__main__":
    sys.exit(main())