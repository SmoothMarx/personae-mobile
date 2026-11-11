# 0.20.0 — bubble width + text size: what actually changed (2026-11-11)

Baseline verified first and again at the end: commit `de9f3ad`, `npx tsx tests/run.ts` **419/419**,
`npm run typecheck` silent, `package.json` + `app.json` on **0.19.1 / versionCode 32**.
Final: **425/425**, typecheck silent, version still 0.19.1 / 32, **no APK built**, nothing committed.

## T1 — the whole width

`app/thread/[id].tsx`
- `bubble.maxWidth`: `'86%'` → `'100%'`. Everything else in that rule is byte-identical
  (`borderRadius: radius.lg, padding: space.md, gap: 4`).
- Untouched on purpose: `bubbleRowMine` (`flex-end`) / `bubbleRowTheirs` (`flex-start`),
  `bubbleMine` / `bubbleTheirs` / `bubbleOther`, `bubbleRole`, `bubbleText`, `bubbleMeta`, and the two
  SYSTEM cards that cap themselves at `maxWidth: 240` (`fileCard`, `voiceBar`).
- The long-word case, argued from the layout rather than from a phone: the bubble has no fixed
  `width` and no `overflow`; the list is the vertical `FlatList`; the only `<ScrollView horizontal>` on
  the screen is a run's stage strip; and nothing in the bubble path sets `numberOfLines`. `maxWidth`
  caps a content-sized bubble, so a short message still hugs its text.

## T2 — the text size

### New: `src/textScale.ts`
- `TEXT_SCALE_STEPS = { small: 0.9, default: 1, large: 1.12, xl: 1.25 }`, `TEXT_SCALE_IDS` in draw order.
- `isTextScaleStep` / `normalizeTextScale` — total, own-property lookup, unknown → `'default'`.
- `FONT_FLOOR_PX = 9` — **the stated floor**: the smallest size the app already draws (the 9 px dot
  badge / swipe caption), so `9 × 0.9 = 8.1` lands on 9 and never on 8.
- `scalePx(step, px)` — rounds (not truncates) and clamps at the floor; `scaledFont(step)` — the same
  four keys as `theme.font`.
- Identity at `default` is arithmetic, not a promise: `Math.round(n × 1) === n`.

### The setting
- `src/settings.ts`: `textScale: TextScaleStep` on `Settings`, `DEFAULT_TEXT_SCALE` in
  `DEFAULT_SETTINGS`, and `TEXT_SCALE_CHOICES` (id + label key) so the row and the stored value cannot
  disagree about which steps exist.
- `src/settingsStore.ts`: `textScale: normalizeTextScale(parsed.textScale)` on load (absent key, a
  future step name, a number, a boolean all land on `'default'`; the rest of the blob is unaffected),
  and `textScale: settings.textScale` on save.
- `src/settingsPages.ts`: declared DEVICE-LOCAL (a phone's readable size says nothing to a desktop).
- `src/SettingsContext.tsx`: `useTextScale()`, normalised again so a screen can never see `undefined`.
- `src/i18n.ts`: `textScale`, `textScaleHelp`, and four labels, in **both** EN and PT.
- `app/settings.tsx`: a row on Agent Preferences, right under Microphone — four pills (wrapping),
  the current one ticked, saving on tap through the existing `update({ textScale })` path. No Save
  button, per the single-field rule.

### The sheets
`const styles = StyleSheet.create({...})` → `const makeStyles = (scale: TextScaleStep) =>
StyleSheet.create({...})`, every `fontSize:` inside it wrapped in `scalePx(scale, …)`, and each
component that draws text gets

```ts
const scale = useTextScale();
const styles = useMemo(() => makeStyles(scale), [scale]);
```

so a change of step re-runs the factory in place: the provider re-renders, the memo recomputes, the
tree repaints. No reload, no remount.

| File | components with a step-keyed memo |
|---|---|
| `app/index.tsx` | 1 (`RosterScreen`) |
| `app/settings.tsx` | 3 (`SettingsScreen`, `Field`, `DiagRow`) |
| `app/thread/[id].tsx` | 2 (`ThreadScreen`, `VoiceBubble`) |
| `src/ActivitySheet.tsx` | 2 (`ActivitySheet`, `ActivityLine`) |
| `src/AgentsSheet.tsx` | 1 |
| `src/Avatar.tsx` | 1 (the monogram, scaled from the avatar's own geometry) |
| `src/ConnectivityBanner.tsx` | 1 |
| `src/MessageBody.tsx` | 4 (`MessageBody`, `CodeBlock`, `TableView`, `ImageBlock`) |
| `src/ModelSheet.tsx` | 1 |
| `src/RequestCard.tsx` | 3 (`RequestCard`, `ClarifyBody`, `ApprovalBody`) |
| `src/connect/Wizard.tsx` | 2 (`ConnectWizard`, `Btn`) |
| `src/roster/FilterSheet.tsx` | 2 (`FilterSheet`, `Chip`) |
| `src/roster/components.tsx` | 10 (`Dot`, `Face`, `SearchBar`, `SectionHeader`, `SessionGroupHeader`, `ProfileRow`, `SessionRow`, `SwatchPicker`, `ActionSheet`, `PromptSheet`) |

**13 sheets, not 14, and this is the one deviation from the brief's count.** The 14th grep hit for
`StyleSheet.create` is `src/settingsLayout.ts:111` — a comment *about* a stylesheet. That file holds
geometry numbers (`G.titleSize`, `G.linePitch`, …) and contains no sheet, so there was nothing to
migrate; its numbers are now passed through `scalePx` at the three places `components.tsx` uses them
as text sizes.

`src/MessageBody.tsx` needs a note: `renderInline` and `renderBlock` are pure functions, not
components, so a hook is illegal there. They take the sheet as a parameter (`styles: Sheet`,
`type Sheet = ReturnType<typeof makeStyles>`), and the heading ramp
(`HEADING_SIZE[depth]`) goes through `scalePx` too.

Beyond the letter of the brief: numeric `lineHeight` literals that sit in the same rule as a scaled
`fontSize` are scaled as well (9 rules). Without that, the XL step would draw 15 px text into a 16 px
line box (`sheetReason`). `G.linePitch` is left alone — it is row geometry, not a text style.

## Evidence

Suite: `npx tsx tests/run.ts` → **425/425, 0 failed** (419 baseline + 6 new). Typecheck silent.

New checks (in `tests/run.ts`, all under `0.20.0`):
1. T1 — width `'100%'`, no fixed width/overflow on the bubble, role alignment unchanged, exactly two
   `maxWidth: 240` cards, vertical list + exactly one horizontal scroller (the stage strip).
2. T2 normaliser — four steps, exact multipliers, and 22 junk values (`'toString'`, `'__proto__'`,
   `1.25`, `''`, `{step:'xl'}`, …) every one of which lands on `'default'`.
3. T2 arithmetic — `scaledFont('default')` deep-equals `theme.font`; identity for every integer 9–64;
   the three other ramps against hand-worked numbers; the floor; rounded-not-truncated; monotonicity.
4. T2 source contract — the files holding `StyleSheet.create` are **exactly** the 13 migrated ones;
   each has one `makeStyles(scale)`, no module-scope sheet, `useTextScale`, its expected memo count,
   and **zero** `fontSize:` outside `scalePx` (comments skipped).
5. T2 persistence — `'xl'` and `'small'` survive save/load; a blob with `'gigantic'` loads `'default'`
   with the rest of the blob intact; a pre-0.20.0 blob loads `'default'`.
6. T2 language + wiring — four choices equal the four steps, EN and PT filled in, `update({ textScale })`
   on tap, no `reload`/`DevSettings` call, and `SettingsProvider` mounted above `<Stack>`.

Mutants — **8/8 caught by the check named for that rule**, each with typecheck clean (so none was
caught by collateral damage):

| Mutant | Caught by |
|---|---|
| `normalizeTextScale` → bare cast | the normaliser check (also reddened the persistence check and the pre-existing corrupt-blob check) |
| `Math.round` → `Math.floor` | the arithmetic check |
| floor removed | the arithmetic check |
| `maxWidth: '86%'` restored | the T1 check (also reddened `0.12.0 T1`, which pins the bubble style) |
| one frozen `fontSize` (`app/index.tsx`) | the source contract, naming `app/index.tsx` |
| memo keyed on `[]` (`src/ModelSheet.tsx`) | the source contract |
| loader always defaults the step | the persistence check |
| PT label copied from the EN one | the language check |

Every mutated file was restored and verified byte-identical (`cmp`) before the next mutant ran.

## Not done / caveats

- **No device verification.** The brief forbids an APK, so the visual result (bubble width, four steps
  at XL) and the ticked row are unproven on hardware. The wrap argument above is structural.
- The old i18n test that required EN ≠ PT is now explicit about one declared exception: `'Normal'` is
  the same word in Portuguese, so `textScaleDefault` is expected to match and every other label must
  not.
- The settings row is on **Agent Preferences** (alongside the mic gesture and the session-type
  checkboxes) rather than a new page — that page already carries this phone's own display choices, and
  a new page would have meant a new index row for one switch.
- Version untouched, no APK, nothing committed; `PROGRESS.md` has the 0.20.0 record.
