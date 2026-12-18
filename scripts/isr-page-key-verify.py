#!/usr/bin/env python3
"""T01/T02/T03: resolve the exact KV key of /ipad-edition, prove same-key regeneration, and
compare the Pages proxy against the Worker origin.

Key algorithm (node_modules/@opennextjs/cloudflare/dist/api/overrides/internal.js):
    computeCacheKey(key) = "<prefix>/<buildId>/<sha256(key)>.<cacheType>"
Page/route entries use cacheType "cache"; fetch cache uses "fetch". The stored value
{"value": {...}, "lastModified": ms} identifies the route by its type/revalidate fields, so the
page key is confirmed by reading the value instead of sampling arbitrary keys.

Hard rules: missing credentials or any failed KV call -> exit 2; an absent candidate is reported as
absent; regeneration counts only when the entry had already expired and the page answered 200;
the 900s business revalidate must read back unchanged.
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
ENTRY = os.environ.get("PARITY_ENTRY", "https://libretv-ipad-preview-proxy.pages.dev")
ORIGIN = os.environ.get("PARITY_ORIGIN", "https://libretv-ipad-edition-preview.bggdbh.workers.dev")
NS = os.environ.get("ISR_KV_NAMESPACE", "a1afd00ac7134d8f95918480487448b4")
PREFIX = os.environ.get("ISR_KV_PREFIX", "ipad-preview-2026-12")
ACCOUNT = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
TOKEN = os.environ.get("CLOUDFLARE_API_TOKEN", "")
OUT_KEY = "ops/isr-cache/page-key.json"
OUT_PARITY = "ops/entry-parity/latest.json"
PAGE = "/ipad-edition"
REVALIDATE = int(os.environ.get("ISR_EXPECTED_REVALIDATE", "900"))
POLL_SECONDS = int(os.environ.get("ISR_POLL_SECONDS", "300"))
POLL_INTERVAL = int(os.environ.get("ISR_POLL_INTERVAL", "20"))
CANDIDATES = [PAGE, PAGE + ".rsc", PAGE + ".html", "/index", "/", "/settings"]
PARITY_ROUTES = ["/", PAGE, "/api/ipad-edition/trending", "/api/tmdb/discover?type=movie&page=1",
                 "/_next/static/css/862c9025ba1bc666.css", "/?utm_source=parity&page=2"]
KEYS_OF_INTEREST = ("content-type", "cache-control", "x-nextjs-cache", "x-nextjs-prerender",
                    "x-nextjs-stale-time", "location", "x-libretv-entry", "x-libretv-upstream")


def now_ms() -> int:
    return int(time.time() * 1000)


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def fail(title: str, message: str) -> None:
    print(f"::error title={title}::{message}", flush=True)
    sys.exit(2)


def http(url: str, timeout: int = 45) -> dict:
    req = urllib.request.Request(url, headers={"cache-control": "no-cache", "user-agent": "libretv-page-key-verify"})
    started = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body, status, hdrs = resp.read(), resp.status, resp.headers
    except urllib.error.HTTPError as exc:
        body, status, hdrs = b"", exc.code, exc.headers
        try:
            body = exc.read()
        except Exception:
            pass
    except Exception as exc:
        return {"url": url, "status": None, "error": type(exc).__name__, "elapsed_ms": round((time.time() - started) * 1000, 1)}
    return {
        "url": url,
        "status": status,
        "bytes": len(body),
        "sha256": hashlib.sha256(body).hexdigest()[:16],
        "elapsed_ms": round((time.time() - started) * 1000, 1),
        "headers": {h: hdrs.get(h) for h in KEYS_OF_INTEREST if hdrs.get(h)},
    }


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


def read_value(key: str) -> dict:
    path = f"/accounts/{ACCOUNT}/storage/kv/namespaces/{NS}/values/{urllib.parse.quote(key, safe='')}"
    req = urllib.request.Request(API + path, headers={"Authorization": f"Bearer {TOKEN}"}, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return {"ok": True, "payload": json.loads(resp.read().decode("utf-8"))}
    except urllib.error.HTTPError as exc:
        return {"ok": False, "status": exc.code}
    except Exception as exc:
        return {"ok": False, "status": f"transport:{type(exc).__name__}"}


def key_for(raw: str, build_id: str) -> str:
    return f"{PREFIX}/{build_id}/{hashlib.sha256(raw.encode()).hexdigest()}.cache"


def write(path: str, payload: dict) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=1)


def main() -> int:
    if not TOKEN or not ACCOUNT:
        fail("Missing credentials", "CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID are required")

    parity = [{"route": r, "entry": http(ENTRY + r), "origin": http(ORIGIN + r)} for r in PARITY_ROUTES]
    trailing = {"route": PAGE + "/", "entry": http(ENTRY + PAGE + "/"), "origin": http(ORIGIN + "/ipad-edition/")}
    for row in parity:
        row["same_status"] = row["entry"].get("status") == row["origin"].get("status")
        row["same_body_sha"] = row["entry"].get("sha256") == row["origin"].get("sha256")
        row["same_content_type"] = (row["entry"].get("headers") or {}).get("content-type") == (row["origin"].get("headers") or {}).get("content-type")
    parity_report = {
        "generated_at": now(),
        "vantage": "GitHub Actions runner (overseas)",
        "entry": ENTRY,
        "origin": ORIGIN,
        "routes": parity,
        "trailing_slash_redirect": trailing,
        "verdict": {
            "entry_all_200": all(p["entry"].get("status") == 200 for p in parity),
            "all_status_match": all(p["same_status"] for p in parity),
            "all_body_match": all(p["same_body_sha"] for p in parity),
            "all_content_type_match": all(p["same_content_type"] for p in parity),
        },
    }
    write(OUT_PARITY, parity_report)
    print(json.dumps(parity_report["verdict"], ensure_ascii=False), flush=True)

    listing = cf_get(f"/accounts/{ACCOUNT}/storage/kv/namespaces/{NS}/keys?prefix={PREFIX}&limit=1000")
    if not listing.get("success"):
        fail("KV list failed", json.dumps(listing.get("errors")))
    keys = [k.get("name") for k in (listing.get("result") or []) if k.get("name")]
    builds = [k.split("/")[1] for k in keys if k.count("/") >= 2]
    if not builds:
        fail("Empty namespace", f"no keys under prefix {PREFIX}; reported as empty, not as a pass")
    build_id = max(set(builds), key=builds.count)
    present = set(keys)
    report = {
        "generated_at": now(),
        "build_id": build_id,
        "key_count": len(keys),
        "cache_types": {t: sum(1 for k in keys if k.endswith("." + t)) for t in ("cache", "prerender", "fetch")},
        "key_probes": [],
        "target": None,
    }
    for raw in CANDIDATES:
        k = key_for(raw, build_id)
        probe = {"raw_key": raw, "kv_key": k, "exists": k in present}
        if probe["exists"]:
            read = read_value(k)
            payload = read.get("payload") or {}
            value = payload.get("value") if isinstance(payload.get("value"), dict) else {}
            probe.update({
                "read_ok": read.get("ok"),
                "last_modified": payload.get("lastModified"),
                "value_type": value.get("type"),
                "revalidate": value.get("revalidate"),
                "has_html": isinstance(value.get("html"), str),
            })
            if report["target"] is None and value.get("type") in {"app", "page"}:
                report["target"] = {"raw_key": raw, "kv_key": k, "last_modified": payload.get("lastModified"),
                                    "revalidate": value.get("revalidate") or REVALIDATE, "value_type": value.get("type")}
        report["key_probes"].append(probe)

    target = report["target"]
    if not target or not target.get("last_modified"):
        report["t01_verdict"] = "FAIL: no page/route incremental entry resolved for the current build id"
        write(OUT_KEY, report)
        fail("T01 unresolved", report["t01_verdict"])
    report["t01_verdict"] = "PASS: page entry identified from its stored value, not from sampling"
    k = target["kv_key"]
    window_ms = int(target["revalidate"]) * 1000

    waited, age_ms = 0, now_ms() - int(target["last_modified"])
    while age_ms < window_ms + 5000 and waited < 1200:
        nap = min(60, max(5, int((window_ms + 5000 - age_ms) / 1000)))
        print(f"[t02] age {age_ms/1000:.0f}s < window {window_ms/1000:.0f}s, sleeping {nap}s", flush=True)
        time.sleep(nap)
        waited += nap
        fresh = (read_value(k).get("payload") or {}).get("lastModified")
        if fresh:
            target["last_modified"] = fresh
        age_ms = now_ms() - int(target["last_modified"])

    before_lm = int(target["last_modified"])
    hit = http(ENTRY + PAGE)
    report["t02"] = {
        "kv_key": k,
        "build_id": build_id,
        "expected_revalidate_s": window_ms // 1000,
        "age_before_request_s": round((now_ms() - before_lm) / 1000, 1),
        "last_modified_before": before_lm,
        "expired_before_request": (now_ms() - before_lm) > window_ms,
        "request": hit,
        "polls": [],
        "regenerated": False,
    }
    if hit.get("status") != 200:
        report["t02_verdict"] = f"FAIL: page answered {hit.get('status')} during the regeneration test"
        write(OUT_KEY, report)
        fail("T02 request failed", report["t02_verdict"])

    deadline = time.time() + POLL_SECONDS
    while time.time() < deadline:
        time.sleep(POLL_INTERVAL)
        payload = read_value(k).get("payload") or {}
        value = payload.get("value") if isinstance(payload.get("value"), dict) else {}
        lm = payload.get("lastModified")
        report["t02"]["polls"].append({"at": now(), "last_modified": lm, "revalidate": value.get("revalidate")})
        if lm and int(lm) > before_lm:
            report["t02"].update({
                "regenerated": True,
                "last_modified_after": int(lm),
                "advanced_ms": int(lm) - before_lm,
                "revalidate_unchanged": value.get("revalidate") == int(target["revalidate"]),
            })
            break

    ok = report["t02"]["expired_before_request"] and report["t02"]["regenerated"] and report["t02"].get("revalidate_unchanged", False)
    report["t02_verdict"] = ("PASS: same build id, same KV key; entry had expired and lastModified advanced after the page request"
                             if ok else "FAIL: no same-key lastModified advance observed after the expiry window")
    write(OUT_KEY, report)
    print(json.dumps({"t01": report["t01_verdict"], "t02": report["t02_verdict"], "parity": parity_report["verdict"]},
                     ensure_ascii=False, indent=1), flush=True)
    return 0 if ok and parity_report["verdict"]["entry_all_200"] else 3


if __name__ == "__main__":
    raise SystemExit(main())
