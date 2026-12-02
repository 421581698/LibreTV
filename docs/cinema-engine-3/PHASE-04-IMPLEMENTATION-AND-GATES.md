# TV九九 Cinema Engine 3.0 · V3.0.4 Streaming Engine

Scope: existing PR #99 Draft only; no main merge, production changes, or new player.

## Streaming behavior
- Retain ArtPlayer as the sole player, hls.js transport on supported browsers, native Safari HLS/MP4 as existing fallback. Do not force MSE on Apple hardware.
- Active HLS playback is the priority. Every user seek invalidates speculative startup work; obsolete loader cache reads and in-flight requests must not deliver late bytes into the new playback epoch.
- Segment transport uses existing HLS loader, startup handoff, bounded ephemeral memory, persistent optional cache and existing real HLS fragment telemetry. No full-episode download, no arbitrary worker threads or direct media proxy.
- Adapt speculative work count/buffer caps to network information and save-data signals only. Never change manually pinned resolution, HDR or provider; show measured low-throughput warnings instead of pretending bandwidth is sufficient.
- Avoid duplicate prefetch while playing and after seeks. If startup evidence is missing or expired, play through the normal hls.js loader.
- First *decoded* frame measured from real Play click, not API ping, player mount or playlist response. Under 3 seconds is a performance target, not an unverified guarantee. Initial startup handoff is at most two small fragments and HLS remains progressive.
- Tests must prove generation cancellation, playback priority, bounded fetch, quality preference continuity and classic watch isolation. The true 1080P/4K endurance and <3s stable first frame must be checked against authorized streams on physical iPad Safari before product acceptance.

Known unresolved: Cloudflare Workers Builds skipped/failing check and PR merge conflicts are independent of GitHub Actions success. Do not merge PR #99 or modify production without explicit authorization.

## Integrated implementation
- hls-loader: bounded asynchronous cache lookup on iPad, cancellation-safe generation and zero-offset BYTERANGE handling; preserve classic behavior.
- player-shell: iPad-only seek cancellation of speculative startup requests; HLS instance handles active fragment seeks, and manual currentLevel pin remains unchanged.
- video-prefetcher: one speculative task at a time on iPad, validated public HTTP(S) URLs and a 4 MiB per-fragment budget, excluding large reads; classic path unchanged.
- Real throughput metrics and user-facing warnings remain those of original HLS FRAG_LOADED, never synthetic network measurements.

## Final transport priority and quality contract
- The iPad HLS loader acquires foreground tickets for live manifest and fragment requests, aborting speculative prefetch network signals first. Cache/abort/timeout callbacks release ownership. Classic watch is unaffected.
- The persistent prefetcher uses at most one task on iPad, fetches only validated public URLs, streams bytes with a hard 4 MiB cap even without Content-Length, and discards responses after a foreground request preempts them.
- `libretv:ipad-first-frame` uses the native decoded video frame callback and records `withinTarget` for elapsed <3000ms. This remains a measured, hardware/stream-dependent target, never a guaranteed service level.
