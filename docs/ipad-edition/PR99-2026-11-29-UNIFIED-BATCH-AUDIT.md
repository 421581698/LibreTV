# PR #99 — unified five-stage implementation / acceptance ledger

Date: 2026-11-29. Scope: `feature/libretv-ipad-edition-product` only. PR must remain **Draft**; no merge to `main`, production deployment or unapproved production configuration changes.

## Baseline and evidence limits

- Examined live PR #99, current branch tree, playback identity/recovery/coordinator code, watch route, detail layout, playback gate and regression tests.
- This is a **targeted code audit, not a completed whole-repository audit**. PR had 454 changed files and 2,849 commits at the initial observation.
- GitHub reported `mergeable_state=dirty` on HEAD `c25b97bce850b82e64f0e6ff68a63e213e549b8c`: conflicts require resolution. Do not interpret `ahead=2849, behind=0` as a conflict-free merge.
- On that initial HEAD, three of eight detected workflow runs were successful, five were still running. Results for later commits must be checked afresh; no older green run proves this batch passes.
- Nothing in GitHub CI substitutes for real iPad Safari, actual authorized film streams or hardware HDR/Dolby output.

## Stage 1 — defects discovered in code

1. **Incorrect direct URL fallback on missing/invalid episode** (confirmed): `src/app/watch/page.tsx` previously returned `episodes[index] || directUrl`. That could play an old direct URL when the requested episode was missing.
2. **Index silently clamped to the last episode** (confirmed): the iPad player used `Math.min(index, episodes.length-1)`, which could silently display the last available episode under a different requested index.
3. **Duplicate episode URLs** (confirmed ambiguity): changing episode index while retaining the same provider URL cannot establish that a distinct episode is actually playing. Player auto-next also received that ambiguous URL.
4. **Core identity safeguards exist**: `src/core/resource/coordinator.ts` verifies catalogue identity and usable episodes before recovery. Preserve these checks rather than bypassing them by title.
5. **No physical HDR/Dolby evidence** (documented limitation): parsing/metadata/renderer mocks alone are not device output acceptance.
6. **No PR merge readiness**: branch currently has merge conflicts.
7. **Design/poster/fullscreen**: the current detail shell requests a 1600px landscape hero and 1000px portrait poster, but those hints alone do not prove asset quality or device geometry. Requires actual screenshots and media.
8. **Full end-to-end playback, subtitles and progress**: existing unit/integration surfaces are not equivalent to full iPad device acceptance.

## Stage 2 — first concrete repair, not full engine completion

Added `src/core/playback/episode-navigation.ts` with fail-closed episode URL resolution. Integrated the exact episode contract into the iPad watch route and its next-episode actions. Invalid indices, missing episodes and duplicate-URL episode deep links can no longer silently fall back to another episode's URL. Classic `/watch` behavior is left unchanged. Added `src/core/playback/episode-navigation.test.ts` for exact URL selection, out-of-range indices and duplicates.

This is a targeted regression repair, **not** proof of a complete Playback Coordinator refactor, automatic provider identity mapping, correct content match or resume behavior.

## Stage 3 — visual and audio/video acceptance still required

- Apple TV-style detail visual fidelity, high-resolution posters and full-bleed geometry: capture tablet portrait/landscape visual evidence; verify actual poster resolution and fallback behavior.
- Fullscreen, rotation, subtitles, player overlays and navigation: verify in real iPad Safari without geometry overlap.
- HDR, Dolby Vision, Dolby Atmos: verify format support, source legitimacy, native decode and physical output separately. A metadata detection result is not an Atmos or HDR output PASS. Unsupported paths should be reported as unsupported.

## Stage 4 — automated test gates

On the **same latest head SHA**, require: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, iPad Edition Verify, Resource Playback Verification, HLS smoke, collector checks, real Redis two-process cancellation and relevant Playwright browser playback/visual flows. Run TestSprite only when a real TestSprite environment/integration is configured; do not infer it ran from Playwright.

Use authorized real stream fixtures for play, pause, seek, episode change, source fallback, subtitles, resume and long-running playback. No synthetic-only or metadata-only PASS.

## Stage 5 — release gate

- Resolve PR #99 merge conflicts *inside the existing product branch*, review behavior changes and retest current HEAD.
- Keep Draft; never merge PR or modify `main` without explicit separate authorization.
- Record exact device/iPadOS/Safari build, authorized source identity/hash, time, orientation, output hardware, logs, recordings and observable acceptance outcomes.
- Mark each of the user's eight acceptance items COMPLETE only after evidence. **Current batch-level status remains 0/8 accepted**, despite targeted code repairs.

## Known blockers at this checkpoint

`mergeable_state=dirty`; final latest-SHA CI still pending; no verified real iPad Safari acceptance; no proven physical HDR/Dolby Vision/Atmos output; no verified TestSprite result; no full authorized film playback acceptance.
