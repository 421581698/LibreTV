#!/usr/bin/env node
// 72h stability observation for the zero-cost entry (T05).
// Appends one unsmoothed JSONL line per run: page, ISR page, two APIs and the CSS asset, so
// availability, latency and failures stay auditable. No averaging, no synthetic numbers.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

const BASE = process.env.UPTIME_BASE ?? 'https://libretv-ipad-preview-proxy.pages.dev';
const OUT = process.env.UPTIME_OUT ?? 'ops/uptime/probe.jsonl';
const ASSET = process.env.UPTIME_ASSET ?? '/_next/static/css/862c9025ba1bc666.css';
const TARGETS = [
  { name: 'page_root', path: '/' },
  { name: 'page_ipad', path: '/ipad-edition' },
  { name: 'api_trending', path: '/api/ipad-edition/trending' },
  { name: 'api_discover', path: '/api/tmdb/discover?type=movie&page=1' },
  { name: 'asset_css', path: ASSET },
];

async function probe(target) {
  const started = Date.now();
  try {
    const response = await fetch(BASE + target.path, {
      headers: { 'cache-control': 'no-cache', 'user-agent': 'libretv-uptime' },
      signal: AbortSignal.timeout(30000),
    });
    const body = await response.arrayBuffer();
    return {
      name: target.name,
      status: response.status,
      ok: response.status === 200 && body.byteLength > 0,
      ms: Date.now() - started,
      bytes: body.byteLength,
      cache: response.headers.get('x-nextjs-cache'),
      s_maxage: (response.headers.get('cache-control') ?? '').match(/s-maxage=(\d+)/)?.[1] ?? null,
      entry: response.headers.get('x-libretv-entry'),
    };
  } catch (error) {
    return { name: target.name, status: null, ok: false, ms: Date.now() - started, error: error?.name ?? 'Error' };
  }
}

const record = { at: new Date().toISOString(), base: BASE, results: [] };
for (const target of TARGETS) record.results.push(await probe(target));
record.available = record.results.filter(r => r.ok).length;
record.total = record.results.length;
record.availability = Number((record.available / record.total).toFixed(4));

mkdirSync(dirname(OUT), { recursive: true });
appendFileSync(OUT, JSON.stringify(record) + '\n');

let summary = { runs: 0 };
if (existsSync(OUT)) {
  const parsed = readFileSync(OUT, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  const byName = {};
  for (const row of parsed) {
    for (const r of row.results) {
      byName[r.name] ??= { ok: 0, total: 0, ms: [] };
      byName[r.name].total += 1;
      if (r.ok) byName[r.name].ok += 1;
      if (Number.isFinite(r.ms)) byName[r.name].ms.push(r.ms);
    }
  }
  const p95 = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted.length ? sorted[Math.ceil(0.95 * sorted.length) - 1] : null;
  };
  summary = {
    runs: parsed.length,
    first: parsed[0].at,
    last: parsed.at(-1).at,
    per_target: Object.fromEntries(Object.entries(byName).map(([k, v]) => [k, {
      availability: Number((v.ok / v.total).toFixed(4)), p95_ms: p95(v.ms), samples: v.total,
    }])),
  };
}
console.log(JSON.stringify({ record, summary }, null, 2));
