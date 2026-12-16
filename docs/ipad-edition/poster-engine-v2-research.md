# Poster Engine V2.0 — A06 research and verification baseline

Date: 2026-12-16. Scope: PR #99 existing feature branch, isolated Preview only.

## Public references

- https://github.com/douban/gobeansdb — BSD-3-Clause; README documents separate image and text clusters and CDN caching for images. Repository organization listing reports update 2026-08-21. No claim about current Douban production topology.
- https://github.com/douban/beansdb — GPL-3.0; archived, predecessor. Historical storage research only.
- https://github.com/juicedata/juicefs — Apache-2.0; active cloud-native project with separate metadata engines and object storage. Architectural reference; no dependency or server introduced.
- https://developer.themoviedb.org/docs/faq and https://developer.themoviedb.org/docs/image-basics — non-commercial use and attribution requirements; rendition paths. API access is not evidence of unlimited redistribution rights. Review applicable rights before persistent independent image storage.
- https://docs.netlify.com/build/caching/caching-overview/ — existing CDN cache; dynamic responses need explicit policy. Actual hit rate must be measured.

## Engineering boundary

Existing PosterRenderer/SmartImage and validated media proxy remain the rendering and delivery paths. Registry keys identify exact official TMDB file renditions; no new Douban source, video proxy changes, custom proxy override, automatic geographic switch, recompression, R2 bucket, external storage dependency or paid service. Public image CDN policy is restricted to anonymous public-preview requests with explicit upstream public cache permission; expiry is bounded by upstream age and one hour. Other images retain existing behavior. Session observations are bounded and ephemeral. This is not a persistent image catalogue or an independent storage deployment.

The existing CI adds a small, byte-budgeted on-demand prewarm sample from real trending metadata. It compares direct image bytes and exact same-origin proxy bytes on historical and candidate Preview deploys, reports observed initial/repeated requests separately and counts only explicit edge cache statuses. No cache purge, fabricated cold edge cache, scheduled bulk prewarm or image binary artifacts. Byte equality does not establish copyright or physical-display HDR. Actual production billing and mainland operator identity are not established by these measurements.

P01 research documented; P02 source chain inspected. P03/P04/P06/P07/P09/P10 partially implemented; P05 bounded CI prewarm test added. P08 existing native lazy/eager scheduler preserved; further measurements required. P11 mainland/overseas regional identity and P12 same-SHA visual/functional evidence remain open. Persistent independent image storage, durable registry, broader scheduling, cache lifecycle and regional selection require further implementation and validation; no full P01–P12 acceptance claim.

## Second round: byte storage and deployment warm-up

- A bounded process-local store now retains only origin-cacheable public TMDB image bytes, keyed by rendition/version and content SHA-256. A complete body is required before sharing; errors, private responses, conditional/range requests and large/unknown-length bodies do not enter it. Existing validation and original streaming paths remain in place. The initial 16 MiB/128 entries/4 inflight/2 MiB per image limits require runtime validation. Expiry and LRU remove index references and release unreferenced blobs. The store is not durable across instances or restarts.
- Existing Netlify durable cache is the cross-node cache candidate, not proof of mainland CDN coverage. See https://docs.netlify.com/build/caching/caching-overview/ and https://docs.netlify.com/build/caching/cache-api/. The public GoBeansDB design supports the separation of image object storage and metadata (https://github.com/douban/gobeansdb), but does not establish the current production topology or operator reachability.
- A separate post-measurement deployment warm-up step prepares up to three current movie covers and the first hero backdrop. It is not a periodic bulk mirror; 8 MiB intended transfer budget, 2 MiB per object, one pass per existing CI. Actual edge retention and operator-specific results remain to be tested. Streaming chunks may exceed a requested byte threshold before cancellation. The origin-result header describes the original function execution and may be replayed by the CDN; do not count it as a fresh memory hit on edge hits.
- R2 has a free allowance but billable excess storage and operations (https://developers.cloudflare.com/r2/pricing/). No new bucket or account service activated. No verified zero-cost mainland CDN identified. Persistent copies and regional distribution remain open pending rights, quotas and real operator evidence; existing TMDB attribution retained.
