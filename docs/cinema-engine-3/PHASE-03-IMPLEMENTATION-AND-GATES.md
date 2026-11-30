# TV九九 · Cinema Engine V3.0.3 — Cinema Route Engine

Status: PR #99 Draft code candidate. The 12 responsibilities are implemented as a continuous development batch, but latest SHA CI and real-device playback must still pass before formal final acceptance.

1. Existing route/API audit: CMS latency is NOT decoded video startup or measured stream bitrate.
2. Source registry: identity-bound deduplication of source, asset and episode.
3. Media evidence: prefer actual playback observations from existing persisted PlaybackSample stats; optional bounded browser sample is explicitly user-initiated and never background. CORS restrictions honored.
4. Throughput: only real HLS fragment observations from existing playback telemetry; a 64 KiB test response cannot prove sustained playback.
5. Quality: decoded video height and fresh playlist metadata separately; unknown Dolby/HDR remains unknown, never fabricated.
6. Stability: actual stalled/fatal-error rates and sample minimum (2 samples, 60s playing, seven-day TTL).
7. Ranking: 35% smoothness, 30% throughput, 20% resolution, 5% startup, 5% history, 5% AV (unknown neutral). No data => null score, preserve order and never claim real measured qualities absent evidence.
8. Cache/history: preserve existing persistent bounded playback telemetry plus optional local bounded 5m memory cache.
9. Switch guard: explicit user interaction only, never authorize a stall/error/probe to trigger cross-provider navigation; existing identity verification remains required.
10. Unified controller integration: the existing iPad source panel now ranks via Cinema Route Engine, retains existing ArtPlayer and playback controller, does not create extra player. Classic source ranking unchanged.
11. Resource safety: iPad metadata detail probes at most two concurrent; iPad source switch modal does not launch automatic quality-probe batch while video may be playing. No raw media URL in ranking/cache. No production changes.
12. Regression: bounded media-probe, identity, ordering, manual switch guard and fallback tests. Latest exact-SHA CI required.

Critical conflict resolved: the iPad WatchPage no longer invokes useAutomaticIpadPlaybackRecovery to silently reroute to another provider. Identity mismatches fail closed through existing catalogue navigation; recovery source-switch callback is notification-only. The original helper file is unchanged, but no longer called from iPad WatchPage.

Known limitations: no real iPad Safari, TestSprite or real media stress evidence in this commit. Native HLS quality-lock guarantees remain for the dedicated quality-lock stage; this engine itself never adjusts resolution or HDR. Preview auto-deployment may run on feature pushes; no production/manual deploy, main or merge is authorized. Cloudflare Workers Builds failure and PR conflict remain independent issues.
