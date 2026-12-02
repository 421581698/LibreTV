# TV九九 · Cinema Engine 3.0 — V3.0.2 unified control/status stage

Scope: original PR #99 head branch ONLY (\`feature/libretv-ipad-edition-product\`), Draft. Not main; no merge, no production, no explicit independent Preview deployment.

## Changes in this atomic batch
- \`src/core/cinema/playback-state.ts\`: pure finite status transition function; terminal Destroyed.
- \`src/core/cinema/cinema-controller.ts\`: session identity, native-event truth, single iPad control command surface, superseded play promise fencing, bounded seek/rate, subscriber snapshots, listener teardown. Manual route switch and cast are state-only contracts with no unauthorized backend/source/TV action.
- \`src/core/cinema/media-bridge.ts\`: MutationObserver binding to real ArtPlayer / fallback video nodes; disposes listener bindings when replaced or unmounted.
- \`src/app/watch/page.tsx\`: iPad-only controller with existing PlayerSkipApi bridge so UI commands pause/seek/speed/skip/play-toggling share the same owner. Classic /watch remains on its existing control path; ArtPlayer remains the only media engine; existing HLS loader, network prefetch, episode source mapping, progress persistence, casting picker and Dolby paths are not rewritten.
- \`src/core/cinema/cinema-controller.test.ts\`: pure transition, native-media playback, pause-over-late-play, video replacement, session identity, route-switch provenance, casting separation, seek/rate and disposal regression cases.

## What this stage does NOT claim
- No quality-lock redesign or automatic source policy change. \`useAutomaticIpadPlaybackRecovery\` remains present; product conflict identified in Phase 01 is tracked for the designated follow-up stage.
- No DLNA / Cast implementation, media demux/decoder rewrite, native Dolby rendering, new UI layout, or change to real streaming buffer policies.
- No actual iPad Safari, real authorized playback, 4-hour stress or Dolby hardware approval from unit tests.
- No “all tests pass” until exact-HEAD CI verifies the new commit. Every check and failed external build must be evaluated separately.

## Acceptance requirements
1. TypeScript check, lint, unit tests, Next build, and current PR's independent GitHub Actions verified on the same final SHA.
2. Simulated controller tests: all new tests green, classic player and iPad playback regression suite green.
3. Play/pause/seek/speed/episode change/element replacement tested with actual browser media, no stale callbacks or commands to destroyed nodes.
4. HLS buffering/rendition, AirPlay, subtitles/track selection, history/time, fullscreen, pointer capture and source switching unchanged until explicitly targeted later.
5. TestSprite and physical iPad Safari acceptance separately recorded; failures and external blockers never relabeled as success.

Phase 02 submission is a **code candidate**, not final device or CI acceptance.


## Controller consolidation follow-up (same Phase 02 batch)
- \`command-scheduler.ts\`: last-command-wins generation fencing (not a command queue that delays pause behind play).
- \`player-adapter.ts\`: explicit existing PlayerSkipApi adapter; all iPad write controls route via the controller while media clock and read properties continue to use ArtPlayer.
- \`continuity.ts\`: identity-bound, read-only continuity snapshot contract; no cross-provider automatic resume or silent source switch.
- \`phase-02-contracts.test.ts\`: supersession, adapter fallback and exact-episode continuity tests.
- The older \`bindWatchPlaybackState\` observer remains **classic-only**. iPad media state/rate now comes through the Cinema controller, so two independent observers no longer compete to publish playback UI state.
