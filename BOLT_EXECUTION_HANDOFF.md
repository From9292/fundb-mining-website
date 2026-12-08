# BOLT EXECUTION HANDOFF — FUNDB ORBIT REDESIGN

Read this file together with the complete `BOLT_FUNDB_MASTER_PROMPT.md`. The master prompt is the controlling specification; this handoff clarifies how to execute it.

## Required builder actions

1. Confirm the connected repository is `From9292/fundb-mining-website` and the checked-out branch is exactly `fundb-bolt-orbit-redesign-staging`. If not, stop and tell the owner how to select the correct branch. Never write to production.
2. Read the entire master prompt and inspect the repository, not just `index.html`. Inspect all referenced CSS, JavaScript modules, Guardian code, assets, configuration, workflows and existing documentation.
3. Treat the existing FundB app as the source product. Do not generate a replacement starter app, mock dashboard, or disconnected prototype.
4. Produce a short audit with: working features, incomplete features, risk areas, files to change, and staged acceptance checks. Then proceed with implementation in this same session; do not stop after the audit unless a critical blocker prevents safe work.
5. Implement the complete professional global redesign described in the master prompt. Keep all original event handlers, DOM IDs, data attributes, Appwrite integrations, database contracts, routes, navigation keys, forms and user journeys working. Reuse existing controls when restyling or relocating them.
6. Use the existing Orbit visual direction: obsidian/charcoal, emerald and restrained sovereign gold; polished responsive layouts; clear accessible typography; coherent icons; mobile-first navigation; dashboard centred on Mining; secondary destinations organised without deleting features.
7. Preserve the truthful product status: FUNDB $0.00, BNB Smart Chain testnet, no market price or cash value, mining status and 24-hour timer as actually implemented, and the December 2028 target. Do not imply guaranteed earnings, live token value, live custody, or activated features that are still previews.
8. Make small commits on the staging branch only. After each stage, run the available lint/build/tests and inspect for broken IDs, missing tab targets, console errors, mobile overflow, inaccessible controls and broken links. Do not claim a test passed unless it was actually run.
9. Finish with a change report: commits, files changed, features preserved, tests run with results, known limitations, and the staging preview URL if deployment actually succeeded. Do not merge or deploy to production.

## Suggested implementation stages

- Stage A: repository and feature audit; establish baseline checks.
- Stage B: design tokens, typography, responsive shell, header and navigation.
- Stage C: main dashboard and Mining-first visual hierarchy.
- Stage D: restyle every existing feature page and modal without deleting functionality.
- Stage E: Guardian, authentication, referral, profile/settings and Appwrite regression checks.
- Stage F: accessibility, Android WebView/mobile QA, build checks and staging handoff.

## Important reference

The requested visual reference is https://fundb-orbit-base.base44.app. If it is inaccessible, state that honestly and implement the full written specification rather than inventing observations.

**Owner safety rule:** Do not edit `fundb-production-hardening`, change production settings, publish, or merge without explicit owner approval.
