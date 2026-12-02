# PR #100 — CSS baseline reconciliation and acceptance ledger

Date: 2026-12-02
Repository: 421581698/LibreTV
PR: https://github.com/421581698/LibreTV/pull/100
Target: feature/libretv-ipad-edition-product
Audited product commit: f343621da546553bccf0dd989c75893f5bbcda43
Historical cleanup commit: 66dc4f52e84abbc616c6599508083ca95118cb61

## Three independent historical commits

- 2cf69ae: enabled PR #100 Preview branch handling and a single exact-SHA Verify gate in the old deployment workflow.
- 1fd98cd: added the PR #100 branch to the old iPad Edition Verify workflow.
- 66dc4f5: sync-only CSS baseline commit, with **no changed files**.

The historical CSS cleanup itself is already in the common ancestor; the current PR diff did not carry a new CSS patch. These old workflow edits are not blindly replayed because PR #99 has evolved to a six-check exact-SHA deployment gate.

## Audited CSS baselines

- Historical PR #100 `src/app/ipad-edition/ipad-edition.css`: 57,345 characters, 240 literal occurrences of `!important`.
- Current PR #99 product CSS: 109,692 characters, 251 literal occurrences of `!important`.
- Current PR #99 Verify workflow: CSS audit important budget 251, plus PostCSS empty-rule/media and legacy-selector checks.
- Different CSS lengths and counts **do not prove** that all old declarations remain applicable or that an old visual baseline is identical. Never overwrite the current CSS with the smaller historical CSS file.
- The PR #100 reconciliation uses the **exact PR #99 product tree** for all application, search, player and CSS files.

## Conflict handling

- Keep all three historical PR #100 commits.
- Use a two-parent merge reconciliation: prior PR #100 head + audited PR #99 product head.
- Preserve application source verbatim from the product parent, including all frozen audiovisual panel styles.
- Enable the existing PR #100 branch in six required CI `push` triggers, without relaxing tests or reducing gates.
- Add an isolated local Chromium/WebKit visual workflow; no Cloudflare Worker or production deployment is initiated by this workflow.
- Do not edit PR #99, main or production; do not merge either PR.

## Acceptance gates

- [ ] Exact-head CSS structural audit, TypeScript, ESLint, unit tests and build.
- [ ] Exact-head Resource Playback Verification.
- [ ] Exact-head HLS Browser Playback Smoke (retain WebKit and real browser test).
- [ ] Exact-head HLS External Stream Smoke.
- [ ] Exact-head Scrapling Collector verification.
- [ ] Exact-head Real Redis cancellation integration.
- [ ] Standalone Chromium/WebKit visual screenshots on iPad landscape and portrait for home/search/watch (12 checks).
- [ ] Confirm GitHub PR mergeability after processing.
- [ ] Physical iPad Safari and real media playback are separate device gates; automation cannot prove them.

CI results must be obtained from the final commit. Do not represent pending runs or source-level equivalence as visual or physical-device acceptance.
