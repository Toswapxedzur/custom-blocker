# customBlocker — Vault extension (canonical web-extension source)

- **4.0.3 candidate (2026-12-19)** keeps YouTube tags and blocks stable during page updates and connection failures. A late classification applies to the next viewing. See the group compatibility register for distribution status.

- **4.0.2 candidate (2026-11-14):** A newly mounted video card sends `newAppearance` to the native Classifier, including when a prior failure is cached. Mini2 focused runners and an isolated Chromium service-worker startup pass; Store publication is pending.

> 🤖 **AI protocol:** Read `../package-info.md` (group), the group `AGENTS.md`, and `../misc/project-memory/PROJECT-MEMORY.md` before working here. Update this file when the folder changes. Never delete without owner consent; keep secrets out of git.

- **Growing lists (owner 2026-10-01):** the shared `vui-list-box` bounds editor collections without limiting item counts. Group navigation, sites/apps, creator/account filters, Discord targets and tag suggestions scroll inside their containers. `tests/popup-bounded-lists.js` verifies large collections in the actual popup on mini1; the existing driver accepts `--width`/`--height` for viewport coverage.

- **Custom-rule logs (owner 2026-10-01, updated 2026-11-05):** the Log panel contains `v.log()` output and explicitly marked `page-error` custom-rule delivery failures (owner approval, 2026-10-13), saved in the browser profile by immutable group ID across restarts (200 entries per rule, 2 MiB total). Clear and group deletion remove saved entries; Download operates on the selected rule. Other engine errors and collection/transport diagnostics stay in developer diagnostics. Explicit receiver errors and ambiguous page-action ACKs are reported without replay; only a proven absent receiver retains the bounded pending queue. Browser feed tests: `customBlocker/tests/runner-rule-log-isolation.js`; native persistence tests: `macosBlocker/Tests/RuleLogShim.test.js`.

- **What:** the Manifest V3 browser extension (public name **Vault extension**) and the **canonical source** every other web surface mirrors from: Safari (`../safariBlocker/build.sh`), the Mac/Windows WebAssets, and the website's Replica (`../blockerWebsite/vendor/ext`).
- **Own git repo:** `Toswapxedzur/custom-blocker`, branch `main`; releases tagged `vX.Y.Z` + `release/vX.Y.Z`. Version source of truth = `manifest.json` (keep `manifest.safari.json` equal).
- **Scopes, phase 1 (2026-09-24):** a stored group is POLICY fields + `scopes` (see `group-scopes.js`: lines of surface site | items | pages | home | shelf, each with one action block | hide | dim). The worker sanitizer migrates every flat/legacy shape once and never writes the flat scope fields back; a flat patch (popup form, MCP) over a stored group still describes the intended lines and wins; a `scopes` patch is sanitized line by line. The worker matches, builds feed filters, surface hides and the whole-site fast path FROM THE LINES; the popup keeps its flat form model and converts at its storage boundary (`toStoredGroups`). `tests/runner-scopes-migration.js` verifies safe stored-state reconciliation; `tests/runner-scopes-union.js` checks current multi-platform policy and independent repeated website entries. The retired pre-scopes worker comparison is removed; isolated source tests require no historical checkout.
- **Site entries may carry a path (2026-09-24):** `youtube.com/shorts`, `reddit.com/r/all` block only that path and everything under it (segment boundary, case-insensitive) on the host and its subdomains; bare hosts are unchanged. Both normalizers keep the path, `siteEntryMatches` is the one matcher (page session, whole-site fast path, redirect target, allowlists). The desktop apps block whole hosts and skip path entries on import with a warning. Test: `tests/runner-site-path-blocking.js`.
- **Platform parity (owner 2026-09-23): YouTube, Reddit and Bilibili are the three full-compatibility platforms, with X/Twitter added the same day (pill, blackout profile, tag filter, custom-rule engine; verified live on x.com/home + a status page in the owner's Chrome); TikTok classification (collector, pills, blackout profile) was deleted by the owner 2026-09-24/25 — TikTok remains a blockable platform only** — per-item pill, feed blackout (since 2026-09-24 EVERY top-most media element of a card is covered — a photo+video tweet or a photo grid leaked the ones after the first; `cbFindMediaAll`/`cbFindPagePlayers`), in-place page blackout, cover-until-tagged, tag filter, AND custom rules (their "items" event carries these platforms' feed items and the page itself). Shared collector core (`vault-classifier-collector-core.js`) follows the native Classifier activation gate and the pill-only `observe` hook for cards without a verifiable source; YouTube keeps its own collector but applies the same gate. Pill lookup (`vaultTagsForCard`) resolves a wrapper element to the one pilled card inside it (Reddit `<article>` → `<shreddit-post>`). Live-verified against bilibili.com on 2026-09-23; reddit.com cannot be opened in the built-in browser, so Reddit relies on the fixture tests + the mini1 rig.
- **Settings over the hub (2026-09-23, MCP 1:1 parity):** Mac Vault relays `browser-request` frames to the service worker; `background.js` `cbHandleBrowserRequest` answers `settings-get` / `settings-create-group` / `settings-set-group` / `settings-delete-group` (`CB_BROWSER_REQUEST_OPERATIONS`) through the popup's own sanitizers (`createDefaultGroup`, `sanitizeGroups`); a frozen / strict / parental group refuses patch + delete exactly as the popup does; the id and the lock are never patchable. Test `tests/runner-extension-settings-ops.js` loads the REAL background.js under a stubbed `chrome.*` (deep-proxy pattern, worth reusing).
- **Key files:** `background.js` (service worker, hub client), `content.js` (feed/overlay logic incl. content-based block), `popup.*` (editor UI), `rule-core.js` (the custom-rule contract both engines run: `(on, v) => {…}`, raw events in, a small action set out, no helper library — owner 2026-09-27; also the supported API described in the separate code manual) + `event-sandbox.js` (the browser's engine, glue around rule-core; Safari runs it inside Safari Vault’s containing app), `platform-profiles.js`, `local-hub-*.js` (authenticated hub protocol v4), `bridge-protocol.js`.
- **Folders:** `tests/` (run `bash tests/run.sh`, uses macOS `jsc`), `tools/` (`package.py` builds `dist/` zips, icon/locale/promo builders), `scripts/` (translation/documentation audits and compact content-catalog generator), `manual/` (in-app user guides; English is the current source), `code-manual/` (separate platform-specific code guides copied by **Copy code docs**), `translation/` + `_locales/` (UI catalogs), `i18n-docs/` (translated copies of this repo's docs), `icons/`, `promotionpicture/`, `docs/` (internal engineering notes, not localized), `dist/` (built packages).
- **Legal:** `PRIVACY.md` / `TERMS.md` are canonical; the website vendors byte-identical copies.

- **UI regression:** `tests/runner-ui.py` runs through the existing extension
  driver’s `--ui-script` hook on mini1. Popup checks use actual chrome APIs;
  tag checks use synthetic transport with the production renderer in Chromium.
  Content tag removal is immediate by click or Delete/Backspace; Classifier
  tree-node deletion still confirms. Pills invert the browser color preference
  via CSS (dark browser → light tags, light browser → dark tags), including
  prediction/Tagging fills. Browser/native timers
  and custom-rule panels use their earlier dark translucent surfaces, with
  readable filled controls; settings and pause pages retain the light theme.

- **Tag chooser regression:** `tests/popup-tag-chooser.js` runs through the
  same driver's `--headed --popup-test` path on mini1. It uses a synthetic
  500-tag catalog and isolated extension storage to check bounded scrolling,
  search, selection through normal draft handlers, focus and dismissal.
  Use `--headed` so the test browser identifies as Chrome and exposes tagging.

- **Follow-up UI regression:** `tests/runner-ui-followup.py` uses the same
  driver hook with the sibling Mac source. It covers remaining dialogs,
  provider confirmation, Activity caret preservation, tag correction/picker
  behavior, and rule HTML/control styling. Captures use `UI_CAPTURE_DIR`.

- **Classifier activation regression:** `tests/browser-classifier-activation.py` uses the existing extension driver `--ui-script` on mini1. A synthetic YouTube page and hub response exercise group creation, pending-to-tag push, pause/hide and resume without reloading. Tagging controls and the retired `extension_set_classifier` tool are removed from the extension; Mac Vault owns activation and Activity owns recording.

- **English terminology:** blocking groups apply policy; Classifier groups assign tags. Source labels use Creators, Accounts, or Communities; Knowledge uses Content sources. Freeze credentials are PINs. `tests/popup-terminology.js` checks snooze labels through the isolated extension driver on mini1. The existing English-plus19 app languages use complete shared catalogs; native dialogs, Info and in-app guides follow the same release batch.

- **Info explanations (2026-10-01):** `vault-info.js` / `vault-info.css` implement click-to-open localized explanations, with explicit data-info sources, one anchored bounded popover, Escape/outside dismissal and language restoration. `tests/popup-info.js` checks real extension behavior at wide/narrow widths on mini1.

- **Field Info (2026-10-02):** 10px blue-gray icons retain a 24px invisible hit area. English field explanations are explicit; built-in settings, names, switches, searches and picker fields use the shared component. Other locales retain inline help.

- **Compact Info (2026-10-02):** 10px icons retain a 24px click area; explanations use 12px text in a softly shaded, 260px-wide popup with tighter padding. English search copy is concise.

- English language/manual regression: `tests/popup-language-manuals.js` checks the separate guides, code-doc copying, safe syntax coloring, matched editor layers, navigation, and Escape in the actual mini1 extension popup.
- List search (owner 2026-10-02): `vault-ui.js` adds local search to marked lists and dropdowns with more than five entries. Queries remain display state; selectors keep their original values/events. `tests/popup-search.js` and `tests/browser-panel-search.py` verify list/dropdown/custom-panel behavior on mini1.
- Remembered group selection: `tests/popup-group-selection.js` exercises the shared editor with Chrome storage or Mac's native shim; `tests/browser-group-selection.py` uses the existing driver to verify real reload/reopen and the worker's + destination.

- Menu layering: `tests/popup-layering.js` checks Settings language hit testing,
  transformed clipping, viewport bounds, fallback layering, and dialog/menu
  Escape order in the actual isolated mini1 extension.

- `tests/popup-list-performance.js`: isolated 10,000-entry rendering/search/page/timer regression through the existing extension driver. `VaultUI.renderList` bounds DOM rows while retaining complete stored collections.

- Growing-list performance: shared editable lists/chips use 40-row pages with
  complete backing data and cooperative full-list search. Long selects keep a
  complete option model while mounting one backing option and 40 menu results.
  Feed collectors/filtering process changed card roots in 32-card batches;
  navigation/policy changes still require full scans. Taxonomy transport pages
  all tags; attached content tags retain their separate 16-tag limit. Browser
  panels construct cooperatively and defer offscreen paint. Timer rows are
  reused and remain click-through. No constant-time total-data claim.
- Icon redesign base (owner 2026-10-02): `tools/branding/vault-shield-base.svg`
  preserves the exact current Mac Vault background and shield finish, with
  only the complete shield scaled 1.10. Platform symbols compose separately;
  installed icons remain unchanged during this base-review stage.

- Functional filter regressions: `tests/popup-functional-fixes.js` and `tests/popup-tag-chooser.js` run through the canonical mini1 driver. Repeated Applied Website entries have stable `entryID` values and independent filters; tool flat patches require that ID when ambiguous. `runner-scopes-union.js` covers migration and shared-budget enforcement. `runner-vault-classifier-tag-ui-none.js` covers immediate recognition, Untagged failures, stale pushes and recycled Reddit roots.

- Timer HUDs mount one viewport-sized page, rotate automatically every five seconds, reserve countdown width, and remain fully click-through. Custom row styles are measured when choosing the page.

- `VERSIONS.md`: owner-approved 2026-10-04 capability split; current source version **3.1.1 alpha**. Historical tags/packages remain immutable.

- Website recording lifecycle regression: `tests/runner-activity-resume.js` exercises the actual feeder with an isolated browser/hub fixture, covering active-tab resume, disabled-time exclusion and focus. Release customer checks run on owner-selected mini2.
- Release scope (owner 2026-10-04): Vault extension supports Chromium-family browsers only. Safari Vault remains a separate native product built from the shared source. Firefox packaging and its in-page rule sandbox are retired.

- Public customer-audit patch 3.1.2: Bilibili collector uses the dedicated author span verified through mini2 Chrome DOM inspection, excluding publication age from saved creator names. `tests/runner-vault-classifier-bilibili.js` covers that live structure and the related-card fallback.

- `popup-rule-logs.js` also checks that the optional Mac export uses exactly the same selected-rule text as browser downloads. Current source version is 3.2.0; Store publication remains 3.1.0 until this candidate is published.

- Local storage: `storage-schema.js` owns format 6, writer product/app version,
  bounded compatible-alpha imports and write barriers across worker/editor APIs.
  `docs/STORAGE-SCHEMAS.md` documents retention; `tests/runner-storage-schema.js`
  checks expiry, retries, callbacks and unsupported-destination preservation.

- `rule-time-client.js`: authenticated local-hub coordination for linked custom-rule timers and rolling trackers (private implementation in progress).

- `rule-ai-client.js` provides connection-bound runtime AI RPC to Mac Vault; `rule-ai-ui.js` supplies credential-free per-custom-group model, effort, cap, saved prompt and saved context controls. `ruleAI` is a shared scalar and web storage schema4 preserves older groups as unconfigured. Rule code reads the saved text through `v.context.ai`. `tests/runner-rule-ai*.js` checks the contract and worker races; `tests/browser-rule-ai.py` runs through the existing isolated extension driver with a fixture AI broker. New English text is batch-translated before release. Public app runtimes remain unchanged.

- `content-items.js` owns normalized content identities, occurrence handles and attachment host mounting. `rule-attachments.js` owns group-private saved pill and HTML view specs, atomic dispatch batches, restore/event validation and bounds. `content-views.js` renders passive HTML/CSS in isolated shadow roots. `tests/runner-rule-attachments.js` checks persistence and safety; `browser-content-attachments.py` covers real extension pointer/keyboard/recycle/restart paths; `browser-pill-coexistence.py` checks independent classifier/custom slots. New English API text remains in the pre-release translation batch.

Generic rule primitives: `rule-records.js` provides group-owned versioned JSON transactions with revisions, conditional writes, bounded listing and rate limits. `code-manual/generic-example.js` implements AI labels, user feedback, pills, HTML controls, an item verdict and a usage report entirely in rule code. The browser content view remains separate from Classifier data and Activity. Native Mac storage uses the same transaction module. `tests/browser-generic-content.py` checks real isolated Chromium behavior on Mini2.

- **Folder status refresh (2026-12-06):** folder names and Choose/Reconnect labels are live grant/permission state. General translation/render passes preserve them; changing language while Settings is open refreshes the existing status without opening a picker or requesting permission. `node tests/runner-local-folder-status.js` covers20locales across native, Safari and browser grant states. Public Store runtime delivery remains held separately.
