# BRIEF — Personae mobile 0.19.0: follow the tail, and collapse what isn't conversation

You are the ONLY builder on `~/Projects/personae-mobile`. Do not touch any other repo. Another agent
owns the desktop plugin on hq-windows — never edit `~/.hermes/plugins/**` or anything on that host.

## Baseline (verify first, and again at the end)

- Repo: `/home/smoothmarx/Projects/personae-mobile`
- Baseline commit: `a82b499` (0.18.1)
- `npx tsx tests/run.ts` → **404/404**, `npm run typecheck` → silent
- Version on disk: **0.18.1 / versionCode 30**. **Do NOT bump the version, do NOT build an APK.**

If the count or commit does not match, STOP and report.

## T1 — Auto-scroll to the bottom, on

Pedro: *"Make sure auto-scroll to bottom is on."*

Today `src/logic/scrollPin.ts` answers `'end'` only when a turn this screen appended meets a reader who
is within `PIN_THRESHOLD_PX` of the end, and the rule is right — a layout change must never move the
reader. What is missing is the FIRST paint: history hydrates after mount, so the list settles somewhere
in the middle and the thread does not open at its end.

1. Scroll to the end **once, when the transcript finishes hydrating** (first non-empty content size
   after the messages land), regardless of the pin — an opened thread is at its end by definition.
2. After that, keep the existing rule exactly: an appended turn follows a pinned reader; a layout
   change never scrolls. Do not widen `PIN_THRESHOLD_PX` to fake it and do not scroll on every
   content-size change (that is the 0.14.0 bug, and the file says so).
3. The scroll-to-end button (0.14.3) keeps working: it must still appear when the reader is away from
   the end, and tapping it re-pins.
4. Tests: a pure predicate for "this is the first settled paint" if you need one; plus source
   assertions that the hydrate-scroll exists and that `onContentSizeChange` still consults
   `scrollIntentFor` rather than scrolling unconditionally.

## T2 — Non-conversation items collapse by default

Pedro: *"make the default for messages besides the conversation from both sides collapsed. So, if it's
not a conversation message (such as execute_code or thinking), it should be collapsed by default."*

`ThreadItem` has `message` (the conversation, both roles) plus `tools` and `reasoning`. The tool block
currently renders every call with its args and result open; reasoning renders its whole text.

1. **`tools` and `reasoning` render COLLAPSED by default**, as ONE tappable summary row:
   - tools: e.g. `3 tool calls · execute_code, terminal` (count + distinct names, truncated);
   - reasoning: e.g. `Thinking · 412 chars` (first line of the text, truncated, as a subtitle is fine).
   A chevron (or equivalent) shows the state. Tapping expands to exactly today's rendering; tapping again
   collapses. Expansion is **per item, in memory** — keyed by the item's `key`, never persisted, and it
   must survive new items arriving while the thread streams.
2. **The conversation is untouched**: `message` items render exactly as now, expanded, in both roles.
3. The live tail: a tool/reasoning block that is still streaming stays collapsed too, but its summary
   row shows that it is in progress (the existing spinner/indicator is fine). Do not auto-expand it.
4. The message-visibility settings keep their meaning — a kind switched off is not rendered at all;
   collapse only changes how a kind that IS shown appears. State that in the settings help text if it
   would otherwise read as a duplicate.
5. `src/i18n.ts`: new labels in BOTH `en` and `pt` (the summary templates, and any accessibility label
   for the expand/collapse state).
6. Tests: a pure `summaryFor(item)` (counts, names, char counts, truncation) and a pure
   `defaultExpanded(item)` that is `false` for `tools`/`reasoning` and `true` for `message`; plus a
   check that the expanded-set is keyed by item key and that an unknown kind defaults to expanded.
   Say which mutation reddens each new check.

## Rules

- Additive: a user who changes nothing gets a thread that opens at its end, with tool/reasoning blocks
  collapsed and everything else as it was.
- `npm run typecheck` silent; `npx tsx tests/run.ts` ≥404 and green.
- Do not commit. Leave the tree dirty; report the file list, the suite count, and anything skipped.
