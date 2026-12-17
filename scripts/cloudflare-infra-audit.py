#!/usr/bin/env python3
"""Read-only Cloudflare infrastructure audit for the LibreTV China-network B+ programme.

Writes two reviewable snapshots:
  ops/cloudflare-audit/latest.json        account resources (zones, workers, domains, KV, R2, deployments)
  ops/cloudflare-audit/reachability.json  origin reachability from the runner's vantage point

The script never mutates Cloudflare resources: every call is a GET.
Missing or under-scoped credentials are recorded as findings, not exceptions.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone

API = "https://api.cloudflare.com/client/v4"
OUT_DIR = os.environ.get("CF_AUDIT_OUT", "ops/cloudflare-audit")

TARGETS = {
    "workers_preview": "https://libretv-ipad-edition-preview.bggdbh.workers.dev/ipad-edition",
    "workers_preview_root": "https://libretv-ipad-edition-preview.bggdbh.workers.dev/",
    "workers_60s": "https://60s.bggdbh.workers.dev/",
    "netlify_default": "https://libretv-ujes.netlify.app/",
    "cloudflare_trace": "https://www.cloudflare.com/cdn-cgi/trace",
}


def cf_get(path: str, token: str) -> dict:
    if not token:
        return {"success": False, "errors": [{"message": "CLOUDFLARE_API_TOKEN missing"}], "result": None}
    req = urllib.request.Request(
        API + path,
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:  # 4xx/5xx still carry a JSON body
        try:
            return json.loads(exc.read().decode("utf-8"))
        except Exception:
            return {"success": False, "errors": [{"message": f"HTTP {exc.code}"}], "result": None}
    except Exception as exc:  # network failure
        return {"success": False, "errors": [{"message": f"transport: {type(exc).__name__}"}], "result": None}


def probe(key: str, path: str, token: str, store: dict) -> None:
    payload = cf_get(path, token)
    result = payload.get("result")
    if isinstance(result, list):
        shape = f"list[{len(result)}]"
    elif isinstance(result, dict):
        shape = "dict(" + ",".join(list(result)[:8]) + ")"
    elif result is None:
        shape = "null"
    else:
        shape = type(result).__name__
    store[key] = {
        "path": path,
        "success": payload.get("success"),
        "errors": [e.get("message") for e in payload.get("errors") or []],
        "shape": shape,
        "result": result,
    }
    print(f"[probe] {key}: success={payload.get('success')} {shape} errors={store[key]['errors']}", flush=True)


def reachability() -> dict:
    out: dict = {}
    for name, url in TARGETS.items():
        cmd = [
            "curl", "-sS", "-o", "/tmp/cf-audit-body", "-m", "25",
            "-w", "%{http_code}|%{time_namelookup}|%{time_connect}|%{time_appconnect}|%{time_starttransfer}|%{time_total}|%{size_download}",
            url,
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True)
        parts = (proc.stdout or "").split("|")
        try:
            head = open("/tmp/cf-audit-body", "rb").read(280).decode("utf-8", "replace")
        except Exception:
            head = ""
        out[name] = {
            "url": url,
            "curl_rc": proc.returncode,
            "http": parts[0] if parts else "",
            "dns_s": parts[1] if len(parts) > 1 else "",
            "connect_s": parts[2] if len(parts) > 2 else "",
            "tls_s": parts[3] if len(parts) > 3 else "",
            "ttfb_s": parts[4] if len(parts) > 4 else "",
            "total_s": parts[5] if len(parts) > 5 else "",
            "bytes": parts[6] if len(parts) > 6 else "",
            "stderr": (proc.stderr or "").strip()[:400],
            "body_head": head,
        }
        print(f"[origin] {name}: http={out[name]['http']} total={out[name]['total_s']} bytes={out[name]['bytes']} rc={proc.returncode}", flush=True)
    return out


def summarise(store: dict) -> dict:
    def first_list(key: str) -> list:
        result = store.get(key, {}).get("result")
        return result if isinstance(result, list) else []

    zones = [
        {"name": z.get("name"), "status": z.get("status"), "paused": z.get("paused"), "id": z.get("id")}
        for z in first_list("zones")
        if isinstance(z, dict)
    ]
    scripts = [
        {"name": s.get("id"), "modified_on": s.get("modified_on")}
        for s in first_list("worker_scripts")
        if isinstance(s, dict)
    ]
    domains = [
        {"hostname": d.get("hostname"), "service": d.get("service"), "zone": d.get("zone_name")}
        for d in first_list("worker_domains")
        if isinstance(d, dict)
    ]
    kv = [
        {"title": k.get("title"), "id": k.get("id")}
        for k in first_list("kv_namespaces")
        if isinstance(k, dict)
    ]
    r2_raw = store.get("r2_buckets", {}).get("result")
    r2 = [b.get("name") for b in (r2_raw or {}).get("buckets", [])] if isinstance(r2_raw, dict) else None
    sub = store.get("worker_subdomain", {}).get("result")
    deploy_raw = store.get("ipad_preview_deployments", {}).get("result")
    deployments = deploy_raw.get("deployments", deploy_raw) if isinstance(deploy_raw, dict) else deploy_raw
    return {
        "zones": zones,
        "workers_subdomain": sub.get("subdomain") if isinstance(sub, dict) else sub,
        "worker_count": len(scripts),
        "workers": scripts,
        "custom_domains": domains,
        "kv_namespaces": kv,
        "r2_buckets": r2,
        "ipad_preview_deployments_shape": type(deployments).__name__,
    }


def main() -> int:
    token = os.environ.get("CLOUDFLARE_API_TOKEN", "")
    account = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
    os.makedirs(OUT_DIR, exist_ok=True)

    store: dict = {}
    probe("token_verify", "/user/tokens/verify", token, store)
    probe("accounts", "/accounts", token, store)
    probe("zones", "/zones?per_page=50", token, store)
    if account:
        probe("worker_scripts", f"/accounts/{account}/workers/scripts", token, store)
        probe("worker_subdomain", f"/accounts/{account}/workers/subdomain", token, store)
        probe("worker_domains", f"/accounts/{account}/workers/domains", token, store)
        probe("kv_namespaces", f"/accounts/{account}/storage/kv/namespaces?per_page=50", token, store)
        probe("r2_buckets", f"/accounts/{account}/r2/buckets", token, store)
        probe("ipad_preview_deployments", f"/accounts/{account}/workers/scripts/libretv-ipad-edition-preview/deployments", token, store)
    else:
        store["account_probes"] = {"success": False, "errors": ["CLOUDFLARE_ACCOUNT_ID missing"], "result": None, "shape": "null"}

    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "github_sha": os.environ.get("GITHUB_SHA"),
        "github_run_id": os.environ.get("GITHUB_RUN_ID"),
        "account_id_present": bool(account),
        "token_present": bool(token),
        "summary": summarise(store),
        "probes": store,
    }
    with open(os.path.join(OUT_DIR, "latest.json"), "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=1)

    with open(os.path.join(OUT_DIR, "reachability.json"), "w", encoding="utf-8") as fh:
        json.dump(
            {
                "generated_at": payload["generated_at"],
                "vantage": "GitHub Actions runner (overseas); NOT a China-mainland measurement",
                "results": reachability(),
            },
            fh,
            ensure_ascii=False,
            indent=1,
        )

    print(json.dumps(payload["summary"], ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())