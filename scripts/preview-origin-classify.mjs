#!/usr/bin/env node
// Classify why the China preview performance gate can or cannot run.
// Emits measurable=true when at least one exact, unauthenticated Preview origin
// serves HTML, otherwise measurable=false (blocked by infrastructure). A blocked
// run is never reported as a performance threshold result, and thresholds are
// never rewritten or relaxed to reach a green state.
import { appendFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const out = 'artifacts/china-preview-performance';
const sha = process.env.GITHUB_SHA ?? '';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function probe(origin) {
  try {
    const { stdout } = await exec('curl', [
      '--silent', '--show-error', '--max-time', '25',
      '--output', '/dev/null', '--write-out', '%{json}', origin + '/',
    ], { timeout: 30000, maxBuffer: 1 << 20 });
    const v = JSON.parse(stdout);
    return {
      state: v.http_code === 200 ? 'SERVING' : v.http_code === 0 ? 'UNREACHABLE' : 'HTTP_' + v.http_code,
      httpCode: v.http_code,
      dnsMs: Math.round(v.time_namelookup * 1000),
      tcpMs: Math.round((v.time_connect - v.time_namelookup) * 1000),
      tlsMs: Math.round((v.time_appconnect - v.time_connect) * 1000),
      ttfbMs: Math.round(v.time_starttransfer * 1000),
      bytes: v.size_download,
    };
  } catch (error) {
    return { state: 'PROBE_FAILED', error: String(error?.message ?? error).slice(0, 300) };
  }
}

// Exact Netlify deploy origin from the commit status trail (mutable PR alias rejected).
async function resolveNetlify() {
  const url = `https://api.github.com/repos/421581698/LibreTV/commits/${sha}/statuses?per_page=100`;
  const evidence = { context: 'netlify/libretv-ujes/deploy-preview', statusState: null, origin: null, reason: null };
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const res = await fetch(url, {
      headers: { Authorization: 'Bearer ' + process.env.GH_TOKEN, Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) { evidence.reason = 'status api HTTP ' + res.status; return evidence; }
    const entries = (await res.json()).filter(s => s.context === evidence.context);
    evidence.statusState = entries[0]?.state ?? 'missing';
    if (['failure', 'error'].includes(entries[0]?.state)) { evidence.reason = 'netlify preview build failed'; return evidence; }
    if (entries[0]?.state === 'success') {
      const pending = entries.slice(1).find(s => s.state === 'pending');
      const match = /^https:\/\/app\.netlify\.com\/projects\/libretv-ujes\/deploys\/([a-f0-9]{24})\/?$/.exec(pending?.target_url ?? '');
      if (!match) { evidence.reason = 'exact deploy id unavailable'; return evidence; }
      evidence.origin = 'https://' + match[1] + '--libretv-ujes.netlify.app';
      return evidence;
    }
    if (attempt < 5) await sleep(10000);
  }
  evidence.reason = evidence.reason ?? 'netlify status not ready within 60s';
  return evidence;
}

async function readAuditReachability() {
  try {
    return JSON.parse(await readFile('ops/cloudflare-audit/reachability.json', 'utf8'));
  } catch {
    return null;
  }
}

await mkdir(out, { recursive: true });
const candidates = [];
const manualOrigin = (process.env.CHINA_PERF_ORIGIN ?? '').trim();
if (/^https:\/\/[^\s]+$/.test(manualOrigin)) {
  candidates.push({ id: 'manual', origin: manualOrigin, probe: await probe(manualOrigin) });
}
const netlify = await resolveNetlify();
if (netlify.origin) candidates.push({ id: 'netlify-exact', origin: netlify.origin, probe: await probe(netlify.origin) });

// Cloudflare isolated preview is probed for diagnosis only. It is never used as a
// domestic acceptance origin: workers.dev is network-blocked from mainland China.
const cloudflareOrigin = 'https://libretv-ipad-edition-preview.bggdbh.workers.dev';
const cloudflare = { id: 'cloudflare-preview-diagnostic', origin: cloudflareOrigin, probe: await probe(cloudflareOrigin) };
const audit = await readAuditReachability();

const serving = candidates.find(c => c.probe.state === 'SERVING');
const classification = serving ? 'MEASURABLE' : 'BLOCKED_INFRASTRUCTURE';
const quotaExceeded = candidates.some(c => c.id === 'netlify-exact' && c.probe.httpCode === 503);

const report = {
  status: classification,
  measuredAt: new Date().toISOString(),
  sha,
  branch: process.env.GITHUB_REF_NAME ?? null,
  runner: 'github-actions ubuntu-24.04 (overseas); mainland acceptance still requires a domestic network run',
  acceptedOrigin: serving ? { id: serving.id, origin: serving.origin } : null,
  domesticCandidates: candidates,
  netlifyStatus: netlify,
  cloudflareDiagnostic: {
    ...cloudflare,
    cnAcceptanceEligible: false,
    reason: 'workers.dev is blocked from mainland China (see P0-01 audit); overseas measurement cannot stand in for domestic acceptance',
  },
  p0AuditReachability: audit ? {
    workersPreviewRunner: audit.workers_preview ?? audit.workersPreview ?? null,
    workersPreviewMainland: audit.workers_preview_mainland ?? audit.workersPreviewMainland ?? null,
  } : null,
  blockers: classification === 'BLOCKED_INFRASTRUCTURE' ? [
    quotaExceeded ? 'Netlify deploy preview returns 503 usage_exceeded (quota exhausted, no top-up allowed)' : 'Netlify exact deploy preview is not serving',
    'No China-reachable custom domain exists on the Cloudflare account (zones = 0), so no alternative exact origin can be measured',
  ] : [],
};
await writeFile(`${out}/origin-classification.json`, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));

// Signal the classification to the workflow without ever faking a threshold result.
const emit = (name, value) => {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
};
emit('status', classification);
emit('measurable', serving ? 'true' : 'false');
if (!serving) {
  console.error(`::error title=Blocked by infrastructure::No measurable Preview origin for ${sha}. This is an infrastructure block, not a performance threshold failure.`);
}
