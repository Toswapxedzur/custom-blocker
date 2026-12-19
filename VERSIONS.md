# Vault extension version history

## 4.0.3 — 2026-12-19 — Chrome Web Store candidate

YouTube tags stay visible when cards redraw or the desktop connection drops. A matching tag that arrives after playback starts applies to the next viewing. Known matches, timers and Cover until tagged still apply. The extension also recognizes more Bilibili creator details and preserves the selected folder status during language updates.

## 4.0.2 — 2026-11-15 — first observed in the Chrome Web Store

A new appearance of a video lets the desktop Classifier retry eligible failed requests.

## 4.0.1 — 2026-11-04 — Beta 1 candidate

Includes custom-rule AI conversations, expanded rendered-entry tagging and failure pills, Snooze confirmation, Vault naming and locale updates, and the bright extension icon. The Chrome package serves Chrome and Edge through the existing Store listing. Storage migrations no longer expire by app major; the first public Beta 1 package begins the rolling 30-day direct-upgrade guarantee.

## 3.2.0 — 2026-10-29 — AI and generic content rules

Adds connected AI for custom rules, durable prompt context, per-item records, and saved interactive attachments. The Chrome and Safari packages use the same browser source and retain separate native app scope.

## 3.1.5 — 2026-10-07 — Native Mac rule-log export

- The shared editor uses the Mac host’s bounded plain-text export when available. Browser extensions retain their normal Blob download.
- Chrome Store remains the separately published 3.1.0 build.

## 3.1.4 — 2026-10-07 — Safari folder picker presentation

- Present the user-requested native folder picker in front of Safari, then restore the extension’s background activation policy.
- Retain the existing selected-folder bookmark and bounded file-access contract.

## 3.1.3 — 2026-10-07 — Safari containing-app Quit command

- Supply the native Quit Safari Vault label in all 20 interface languages.
- Safari publication follows its separate native source; Chrome Store remains 3.1.0.

## 3.1.2 — 2026-10-07 — Bilibili creator metadata

- Collect the dedicated creator name from home cards, excluding publication-age text.
- Keep the verified creator identity and fallback for other card/page layouts.

## 3.1.1 — 2026-10-07 — Website recording resume

- Re-enabling website recording starts the already-active tab when the browser is focused.
- A settings refresh or background tab event cannot start recording an unfocused browser window.
- Safari publication is tracked separately; the existing Chrome Store listing remains 3.1.0 until a Store submission is verified.

## 3.1.0 — 2026-10-04 — Budget snooze and shared Settings

Source: `release/v3.1.0`.

- Snooze can add consumable allowance to time-limit groups instead of pausing a block.
- Mac Vault owns Classifier activation; the browser follows native group activation and rescans existing cards.
- Shared Settings, bounded searchable editors, per-rule logs, separate user/code guides and the reviewed language batch.

## 3.0.0 — 2026-09-27 — Shared policies and the new rule contract

Source: `ce23cf2dceb87cc0f0a0d26943e0415c48b56776`.

Retroactive milestone: the annotated tag names this exact historical snapshot. Its embedded version field retains the earlier number; no historical commit is rewritten and no package was distributed under this number.

- One blocking group can apply to multiple scopes and platforms, with linked budgets, schedules, Freeze gates and explicit Link/Unlink.
- Custom rules now use the bare (on, v) contract. The former helper API, Templates, count-up Timer mode and group exception effect are retired. This is a breaking behavior/API boundary.
- Rules can read pages with v.query, preserve their state across Run, and stop effects while their group is disabled.

## 2.5.0 — 2026-09-23 — Platform tagging and tool integration

Source: `c08e1a39dbddc9002d6dc7a3e5d552bb58974c82`.

Retroactive milestone: the annotated tag names this exact historical snapshot. Its embedded version field retains the earlier number; no historical commit is rewritten and no package was distributed under this number.

- Creator-less video tagging, cover-until-tagged and Classifier offline status.
- Full content-block coverage across YouTube, Reddit, Bilibili and X, plus extension settings exposed through the local hub and MCP.

## Earlier versions

All existing `v*` tags, `release/v*` branches and published artifacts are retained. Their original details remain in the group changelog and website History.
