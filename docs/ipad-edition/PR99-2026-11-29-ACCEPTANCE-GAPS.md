# PR #99 — combined patch reconciliation and external acceptance gates

Snapshot date: 2026-11-29. **Only** `feature/libretv-ipad-edition-product`. PR #99 stays **Draft**. Do not merge, change `main`, deploy production, change production configuration, or create another branch/PR.

## Exact-head automated baseline (before this acceptance follow-up)

- PR #99 SHA `f243363a8406225f8a3f30ae8a502952d18cc7ee`.
- GitHub Actions on this SHA: nine reported workflows completed successfully, including iPad Verify, Resource Playback Verification, HLS Browser/External smoke, Scrapling Collector, real disposable Redis two-process cancellation, isolated Preview, EdgeOne readiness, and isolated seal audit/full backup. Re-check **new** HEAD after every follow-up commit; these outcomes are not evidence of later changes.
- [Seal audit / full backup run 46234846389](https://github.com/421581698/LibreTV/actions/runs/46234846389): PR #99 foundation-to-head detached merge-tree equals HEAD tree; history bundle and source archive verified with `git bundle verify` and SHA-256. GitHub artifact `pr99-seal-audit-and-full-backup`, ID `15299735356`, retention 30 days.
- [Preview run 46234846414](https://github.com/421581698/LibreTV/actions/runs/46234846414): Chromium public HLS decode/episode switching, CMS switching and visual geometry passed; artifact `ipad-edition-visual-audit`, ID `15300480970`.
- **Never equate** a successful workflow or artifact upload with completed external acceptance.

## #100 and #114: no blind merges into newer #99

The two historical Draft branches have diverged from the current #99 tree. The seal audit reported `conflict_or_merge_error` for detached #100→#99 and #114→#99 merge simulations. Its overall job still succeeded because the downstream results were explicitly treated as *analysis*, not merge approval. This does **not** certify those merges.

- **#100 CSS audit/patch:** historical cleanup changed the CSS cascade, but its current PR diff against the original base contains two workflow files; #99 has substantially newer iPad CSS and a separate current `!important` budget. Do not overwrite current CSS or reduce a budget solely to import the old patch. Any remaining duplicate rules need a current-tree cascade-specific audit and visual equivalence evidence. The old #100 branch must not be merged.
- **#114 playback architecture:** historical isolated component `IpadEditionWatchPlayer` is not part of the current #99. Current #99 uses `PlaybackEditionProvider edition="cinema-v4"` and the shared watch route with iPad-specific identity guards, recovery, native fullscreen fallback, and player ownership. Do not replace this with the older separate component. Supplement static checks with an actual simulated playback/identity behavioral test, plus Chromium and physical Safari follow-up. Simulated tests cannot close physical-device gates.

## Independent blockers — no implicit PASS

| Gate | Current status | Required evidence / action | Never claim |
| --- | --- | --- | --- |
| **TESTSPRITE** | **BLOCKED / NOT RUN** | Configure the correct `TESTSPRITE_PROJECT_ID` repository variable, ensure approved credential in `TESTSPRITE_API_KEY` secret, run pinned CLI on exact-head independent Preview, retain CLI summary and failures. Preview run 46234846414 showed empty Project ID and logged `NOT RUN` despite a green optional step. | Green optional CI step = TestSprite PASS |
| **REAL_CMS** | **BLOCKED / NO AUTHORIZED FIXTURE** | Obtain operator-authorized exact provider/episode identity, reproducible permissioned HLS/HEVC/AV1 media, record safe hash/asset IDs (not tokens or private full URLs). Validate play/pause, source/episode switch, subtitle, seek, resume, HLS graph signatures and codec output separately. | Fixtures or metadata prove whole-film playback / Dolby display output |
| **IPAD_SAFARI** | **BLOCKED / NO PHYSICAL DEVICE EVIDENCE** | Execute IPAD-01…IPAD-11 in [Cinema V4 acceptance plan](CINEMA-V4-REAL-IPAD-SAFARI-ACCEPTANCE.md) on real iPad Safari, including rotation, split view, foreground/background, fullscreen, subtitles and hardware HDR only if supported. Record device/iPadOS, exact deployment SHA, redacted screenshots/video/logs, PASS/FAIL by case. | Chromium emulation or TestSprite = real iPad Safari |
| **#100 + #114 DETACHED MERGES** | **BLOCKED / CONFLICT OR MERGE ERROR** | Inspect the sealed merge-tree outputs, reconcile *individual current-relevant behaviors* only on #99, and repeat exact-head verification. Avoid force merges and historical ref moves. | PR #99 foundation merge-tree PASS means both downstream PRs can merge |

## Automated regression boundary

The `player-behavior-smoke.test.ts` fixture uses simulated HTMLMediaElement, MutationObserver and public playback/episode functions to verify behavioral coupling. It does **not** instantiate ArtPlayer, download any media, open Safari or prove live CMS source identity. A red test is a real automated blocker; a green test improves confidence but cannot lift the three external blockers.

## Final release rule

Final acceptance is **BLOCKED** until each external gate has separate verifiable exact-head evidence, #100/#114 relevance and conflict reports have been reviewed, and all required CI and browser/device checks pass. Keep #99 Draft. **No changes to `main`, no merge, no production deployment** without new explicit authorization.
