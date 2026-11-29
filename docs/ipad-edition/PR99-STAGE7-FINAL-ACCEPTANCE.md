# PR #99 · Stage 7 final acceptance ledger

- Branch: `feature/libretv-ipad-edition-product` (Draft PR #99; no main merge, no production deployment).
- Code fixes through `a14286b57616709c6b6fabb02a9d75762fee6ae7`; this report is committed after those fixes. All seal gates must be checked against the latest PR head, not just the code-fix ancestor.
- Status: **NOT SEALED / BLOCKED pending exact-HEAD evidence**.
- Target: warm decoded first frame ≤500 ms; ready standby failover ≤1000 ms. These are **targets, not demonstrated SLAs**.

## Implemented checks and safeguards
- Exact media URL warm native video adoption; HLS fragment bytes handed into hls.js only on the iPad watch route.
- One-time, bounded 8 MiB/30 s startup fragment cache; 80 ms bounded in-flight handoff with fallback to ordinary loader.
- V7 fixes: invalidate pending work on cancellation, refuse stale episode handoff, stop late fragment responses from reviving canceled buffer, validate standby against enabled exact provider URL.
- Recovery protects title/episode identity, avoids repeat provider retries, carries the latest observed seek position into the recovery URL.
- Dedicated preview CI includes TypeScript, lint, unit tests, Chromium playback/real public HLS and visual audits. Green CI alone does not substitute for physical device evidence.
- Backup workflow produces HEAD source tarball and full-history git bundle with SHA256 and verification in GitHub Actions artifacts; exact-head backup must complete for this candidate.

## Required final gates
| Gate | Result | Evidence needed |
| --- | --- | --- |
| Functional: native warm video and HLS cache takeover | **Partial/automated** | Dedicated real-device playback, pause/seek/episode switch |
| Functional: automatic failover & resume | **Partial/automated** | Real CMS identity-consistent alternate source with observed resumed position |
| Warm first decoded frame ≤500 ms | **UNVERIFIED** | Physical iPad Safari device, decoded frame callback sample set with pass/fail and network conditions |
| Ready backup source switch ≤1000 ms | **UNVERIFIED** | Physical device timestamps from failure to first decoded backup frame; current recovery route/network may exceed target |
| Stall recovery and memory pressure | **UNVERIFIED** | Prolonged device playback, stalled network profiles, memory growth and cleanup records |
| Exact-head nine CI workflows | **PENDING** | All nine completed successfully for the same final SHA |
| TestSprite CLI | **BLOCKED** | Configured TestSprite project / exact-head report |
| Approved real CMS and full-length content | **BLOCKED** | Approved sources and actual-playback evidence |
| Physical iPad Safari | **BLOCKED** | Device orientation, split-screen, captions, playback control and source switching screenshots/logs |
| Verified source/history backup | **PENDING** | Exact-head `pr99-seal-audit-and-full-backup` GitHub Actions artifact |

## Seal decision
**No final seal until every required gate has verifiable evidence.** CI success and Chromium smoke tests must never be represented as an iPad Safari result. This record does not authorize merging Draft PR #99, changing `main`, or deploying to production.
