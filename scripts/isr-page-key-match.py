#!/usr/bin/env python3
"""T01/T02: identify the ISR page's KV entries by matching stored content against the real response,
then prove same-key regeneration after the real expiry window.

Why content matching: the OpenNext key is sha256(rawKey), but the raw key of an app-router page is
not the plain pathname (v1 probed /ipad-edition, .rsc, .html, /index and none existed). Byte identity
is the only non-guessable identifier. Several copies of the same page can coexist, so every entry
whose html equals the served bytes is watched: a write to any of them is a write to the page entry.

Hard rules: missing credentials / failed KV call -> exit 2; no match -> explicit FAIL with the closest
entries; regeneration counts only after the entry expired and the page answered 200; the stored
revalidate (900s) must read back unchanged.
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
NS = os.environ.get("ISR_KV_NAMESPACE", "a1afd00ac7134d8f95918480487448b4")
PREFIX = os.environ.get("ISR_KV_PREFIX", "ipad-preview-2026-12")
ACCOUNT = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
TOKEN = os.environ.get("CLOUDFLARE_API_TOKEN", "")
PAGE = os.environ.get("ISR_PAGE", "/ipad-edition")
REVALIDATE = int(os.environ.get("ISR_EXPECTED_REVALIDATE", "900"))
POLL_SECONDS = int(os.environ.get("ISR_POLL_SECONDS", "300"))
POLL_INTERVAL = int(os.environ.get("ISR_POLL_INTERVAL", "20"))
OUT = "ops/isr-cache/page-key-match.json"


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def now_ms() -> int:
    return int(time.time() * 1000)


def fail(title: str, msg: str) -> None:
    print(f"::error title={title}::{msg}", flush=True)
    sys.exit(2)


def page_body() -> tuple:
    req = urllib.request.Request(ENTRY + PAGE, headers={"cache-control": "no-cache", "user-agent": "libretv-page-key-match"})
    started = time.time()
    with urllib.request.urlopen(req, timeout=45) as resp:
        body = resp.read()
        return body, {
            "status": resp.status,
            "bytes": len(body),
            "sha256": hashlib.sha256(body).hexdigest(),
            "elapsed_ms": round((time.time() - started) * 1000, 1),
            "cache_control": resp.headers.get("cache-control"),
            "x_nextjs_cache": resp.headers.get("x-nextjs-cache"),
            "x_libretv_entry": resp.headers.get("x-libretv-entry"),
        }


def cf(path: str) -> dict:
    req = urllib.request.Request(API + path, headers={"Authorization": f"Bearer {TOKEN}"}, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        return {"success": False, "errors": [{"message": f"HTTP {exc.code}"}]}
    except Exception as exc:
        return {"success": False, "errors": [{"message": f"transport:{type(exc).__name__}"}]}


def read_entry(key: str) -> dict:
    path = f"/accounts/{ACCOUNT}/storage/kv/namespaces/{NS}/values/{urllib.parse.quote(key, safe='')}"
    req = urllib.request.Request(API + path, headers={"Authorization": f"Bearer {TOKEN}"}, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return {"ok": True, "payload": json.loads(resp.read().decode("utf-8"))}
    except urllib.error.HTTPError as exc:
        return {"ok": False, "status": exc.code}
    except Exception as exc:
        return {"ok": False, "status": f"transport:{type(exc).__name__}"}


def main() -> int:
    if not TOKEN or not ACCOUNT:
        fail("Missing credentials", "CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID required")

    body, resp = page_body()
    if resp["status"] != 200:
        fail("Page not 200", f"{PAGE} answered {resp['status']}")
    body_sha, body_len = resp["sha256"], resp["bytes"]

    listing = cf(f"/accounts/{ACCOUNT}/storage/kv/namespaces/{NS}/keys?prefix={PREFIX}&limit=1000")
    if not listing.get("success"):
        fail("KV list failed", json.dumps(listing.get("errors")))
    keys = [k.get("name") for k in (listing.get("result") or []) if k.get("name")]
    if not keys:
        fail("Empty namespace", f"no keys under {PREFIX}")

    report = {"generated_at": now(), "page": PAGE, "response": resp, "key_count": len(keys),
              "matched": None, "match_set": [], "near": [], "read_errors": 0}
    matches = []
    for key in keys:
        entry = read_entry(key)
        if not entry.get("ok"):
            report["read_errors"] += 1
            continue
        payload = entry.get("payload") or {}
        value = payload.get("value") if isinstance(payload.get("value"), dict) else {}
        html = value.get("html") if isinstance(value.get("html"), str) else None
        if html is None:
            continue
        hb = html.encode("utf-8")
        cand = {
            "kv_key": key,
            "cache_type": key.rsplit(".", 1)[-1],
            "value_type": value.get("type"),
            "revalidate": value.get("revalidate"),
            "last_modified": payload.get("lastModified"),
            "html_bytes": len(hb),
            "html_sha256": hashlib.sha256(hb).hexdigest(),
            "length_delta": abs(len(hb) - body_len),
            "head_equal": hb[:200] == body[:200],
        }
        if cand["html_sha256"] == body_sha:
            matches.append(cand)
            continue
        if cand["head_equal"] or cand["length_delta"] < 400:
            report["near"].append(cand)
    report["near"] = sorted(report["near"], key=lambda c: c["length_delta"])[:5]
    matches.sort(key=lambda c: int(c["last_modified"] or 0), reverse=True)
    report["match_set"] = [{"kv_key": m["kv_key"], "last_modified": m["last_modified"], "revalidate": m["revalidate"]} for m in matches]
    report["matched"] = matches[0] if matches else None

    if not report["matched"]:
        report["t01_verdict"] = "FAIL: no stored entry reproduces the served page"
        os.makedirs("ops/isr-cache", exist_ok=True)
        json.dump(report, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        fail("T01 unresolved", report["t01_verdict"])

    key = report["matched"]["kv_key"]
    build_id = key.split("/")[1]
    window_ms = int(report["matched"].get("revalidate") or REVALIDATE) * 1000
    report["t01_verdict"] = f"PASS: {len(matches)} stored entries reproduce the served bytes; newest is watched"
    report["build_id"] = build_id

    waited, lm = 0, int(report["matched"]["last_modified"])
    age = now_ms() - lm
    while age < window_ms + 5000 and waited < 1200:
        nap = min(60, max(5, int((window_ms + 5000 - age) / 1000)))
        print(f"[t02] age {age/1000:.0f}s < window {window_ms/1000:.0f}s, sleeping {nap}s", flush=True)
        time.sleep(nap)
        waited += nap
        fresh = (read_entry(key).get("payload") or {}).get("lastModified")
        if fresh:
            lm = max(lm, int(fresh))
        age = now_ms() - lm

    before = lm
    hit_body, hit = page_body()
    report["t02"] = {
        "kv_key": key,
        "build_id": build_id,
        "expected_revalidate_s": window_ms // 1000,
        "age_before_request_s": round((now_ms() - before) / 1000, 1),
        "last_modified_before": before,
        "expired_before_request": (now_ms() - before) > window_ms,
        "request": hit,
        "body_changed": hashlib.sha256(hit_body).hexdigest() != body_sha,
        "polls": [],
        "regenerated": False,
    }
    if hit["status"] != 200:
        report["t02_verdict"] = f"FAIL: page answered {hit['status']}"
        json.dump(report, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        fail("T02 request failed", report["t02_verdict"])

    watch = {m["kv_key"]: int(m["last_modified"] or 0) for m in matches}
    report["t02"]["watched_keys"] = len(watch)
    deadline = time.time() + POLL_SECONDS
    while time.time() < deadline:
        time.sleep(POLL_INTERVAL)
        tick = {"at": now(), "keys": {}}
        advanced = []
        for wk, wbefore in watch.items():
            payload = read_entry(wk).get("payload") or {}
            value = payload.get("value") if isinstance(payload.get("value"), dict) else {}
            cur = payload.get("lastModified")
            tick["keys"][wk[-16:]] = cur
            if cur and int(cur) > wbefore:
                advanced.append({"kv_key": wk, "before": wbefore, "after": int(cur),
                                 "advanced_ms": int(cur) - wbefore,
                                 "revalidate_unchanged": value.get("revalidate") == int(report["matched"].get("revalidate") or REVALIDATE)})
        report["t02"]["polls"].append(tick)
        if advanced:
            report["t02"].update({"regenerated": True, "advanced": advanced,
                                  "last_modified_after": advanced[0]["after"],
                                  "advanced_ms": advanced[0]["advanced_ms"],
                                  "revalidate_unchanged": advanced[0]["revalidate_unchanged"]})
            break

    ok = report["t02"]["expired_before_request"] and report["t02"]["regenerated"] and report["t02"].get("revalidate_unchanged", False)
    report["t02_verdict"] = ("PASS: same build id, page entry expired then its stored copy was rewritten after a 200 request"
                             if ok else "FAIL: no same-key lastModified advance after the expiry window")
    os.makedirs("ops/isr-cache", exist_ok=True)
    json.dump(report, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps({"t01": report["t01_verdict"], "t02": report["t02_verdict"]}, ensure_ascii=False, indent=1), flush=True)
    return 0 if ok else 3


if __name__ == "__main__":
    raise SystemExit(main())
