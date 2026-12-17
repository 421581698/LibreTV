import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import kvIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/kv-incremental-cache";

/**
 * Persistent incremental cache for ISR.
 *
 * Without an incremental cache binding OpenNext cannot persist a revalidated page, so the
 * `revalidate` window on `/ipad-edition` never actually regenerates on Workers. Cloudflare KV
 * is used here instead of R2 because R2 is not enabled on this account (the API answers
 * "Please enable R2 through the Cloudflare Dashboard"), while KV sits on the Workers Free plan.
 *
 * The `NEXT_INC_CACHE_KV` binding is declared only in `wrangler.ipad-edition-preview.toml`,
 * pointing at a dedicated preview namespace and prefix, so production data is never written.
 * When the binding is absent the adapter raises an ignorable error and the Worker degrades to
 * the previous no-cache behaviour instead of failing requests.
 *
 * `queue: "direct"` performs time-based regeneration inside the request that observes a stale
 * entry, which keeps regeneration observable in response headers without adding a Durable
 * Object or Queues product.
 */
export default defineCloudflareConfig({
  incrementalCache: kvIncrementalCache,
  // Serve prerendered/cached pages from the KV incremental cache before invoking the router,
  // so ISR is observable instead of being shadowed by a build-time static asset.
  enableCacheInterception: true,
  queue: "direct",
});
