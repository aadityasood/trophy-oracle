# Offline guidance examples

Standalone Node.js example showing how a single offline route selector (`selector.mjs`) evaluates three different, explicitly simulated player decisions from static written-source fixtures.

This is a self-contained example only: it is not an app feature, a walkthrough for players, or a live advice service. No game build or console behavior was verified (`buildCoverage` is `"not-established"`), and no claims are made about player benefit or measured savings.

> **Spoiler notice:** The linked human-reference URLs and the detailed fixture files under `fixtures/` (`fixtures/silksong-cue.json`, `fixtures/silksong-gate.json`, `fixtures/silksong-draft.json`, `fixtures/silksong-evidence.json`, and `fixtures/silksong-review.json`) may contain game, boss, ending, or progression spoilers. Blind readers should avoid opening those detailed fixtures and should skip the opt-in lifecycle command below.

## Requirements and usage

- **Node.js 22.22.1 tested** (uses ESM and `node --permission`; no package installs, API keys, network access, browser, app, or save files).

Run from the repository root:

```sh
node examples/guidance/run.mjs
```

Run with filesystem reads confined to `examples/guidance/`:

```powershell
$example = (Resolve-Path -LiteralPath 'examples/guidance').Path
node --permission "--allow-fs-read=$example" (Join-Path $example 'run.mjs')
```

## What each comparison proves

1. **Dark Souls II: Scholar of the First Sin (PS4)** (`fixtures/cardinal-tower.json`)
   - **Unconfirmed door:** Selects the fort route. An unconfirmed condition is `conditional` (`unknown` is not treated as closed/blocked).
   - **Confirmed door with intact support:** Selects the preferred lower return-door shortcut, showing preferences rank only eligible, supported routes.
   - **Confirmed door with shortcut support withdrawn in memory:** Falls back to the fort route without modifying the fixture file.

2. **The Last of Us Part I (PS5)** (`fixtures/ps5-chapter-replay.json`)
   - **Selectable chapter alone:** Returns no recommendation (`none`), without inferring lockout, data loss, or restart.
   - **Both confirmations on the same playthrough:** Permits the chapter replay example. Modeling a separate return save is a precaution of this example, not a claim about a required game mechanic.
   - **Cross-save isolation (silent control):** Facts recorded for another save are ignored rather than credited to the active save.

3. **Hollow Knight: Silksong (PS5)** (`fixtures/silksong-gate.json`, `fixtures/silksong-cue.json`, `safety-gate.mjs`, `reported-choice.mjs`)
   - **Early in the run (`no-choice`):** Triggers no warning (`not-triggered`).
   - **Incomplete or different-save observation:** Remains `unconfirmed` without echoing entered labels.
   - **Matching current two-option observation on the same run:** Emits only the safe warning (`warning`), without returning selector diagnostics or resolving hidden detail.
   - The known-term check on printed blind output lines applies only to the `walkthrough.mjs` output run via `run.mjs`; it is a regression check for that fixture, not proof of general spoiler detection.

4. **Scope boundary (silent control):** Requests for an unsupported release return `supported: false` and no recommendation.

## Opt-in claim lifecycle example

> **Spoiler warning:** Do not run the command below or open `fixtures/silksong-draft.json`, `fixtures/silksong-evidence.json`, or `fixtures/silksong-review.json` if you are playing blind. This opt-in example prints game progression details.

Run from the repository root:

```sh
node examples/guidance/claim-lifecycle.mjs
```

Run with filesystem reads confined to `examples/guidance/`:

```powershell
$example = (Resolve-Path -LiteralPath 'examples/guidance').Path
node --permission "--allow-fs-read=$example" (Join-Path $example 'claim-lifecycle.mjs')
```

<details>
<summary>Lifecycle details and reference links (spoilers)</summary>

This standalone script (`claim-lifecycle.mjs`) reuses `selector.mjs` unchanged with `status: "written-source-example"` to trace one illustrative authored draft (`fixtures/silksong-draft.json`) through a simulated maintainer review receipt (`fixtures/silksong-review.json`) and in-memory variations:

- Both exact baseline SHA-256 byte sequences for `fixtures/silksong-draft.json` are pinned once in `fixtures/silksong-review.json` (`lf`: 786 bytes; `crlf`: 804 bytes) so matching LF and `core.autocrlf=true` CRLF checkouts pass without normalizing arbitrary bytes or generating pins at runtime. Per-record pins bind each record's metadata plus its referenced source entries. Digests detect drift only; they prove neither factual accuracy nor authenticated approval.
- The route model distinguishes three separate questions: whether a documented opportunity to return exists, whether confirmed state on the current save supports recommending that approach now, and whether the supporting evidence is admitted. For the documented conventional route, five conditions must be confirmed on the active save: Act 2 (`act-2-confirmed`), Phantom entry (`phantom-entry-confirmed`), Grand Gate unopened (`grand-gate-open: false`), Needolin acquired (`needolin-acquired`), and all five Bellshrines rung (`five-bellshrines-rung`). A confirmed value that disagrees with a required value evaluates to `blocked` for this documented approach only (a `false` value satisfies a condition that requires `false`, such as `grand-gate-open: false`); an unconfirmed prerequisite evaluates to `conditional` only when no other prerequisite blocks the route. Neither implies a permanent lockout, a restart, or that another approach is impossible. Whether the encounter can be initiated differently from inside the Citadel remains unverified and outside this demonstrated route, and alternative approaches are not assumed to share the same prerequisites.
- The evidence catalog (`fixtures/silksong-evidence.json`) separates route-support references from independent context:
  - Route support (`later-return`, `return-r2`): [finalunlock.app Silksong guide](https://finalunlock.app/g/silksong) (written account of the documented conventional return route during Act 2 after the Phantom entry; inside-Citadel access unverified; not exact PS5 build evidence), [Hollow Knight Wiki Grand Gate](https://hollowknight.wiki/w/Grand_Gate) (Grand Gate prerequisite reference; not exact PS5 build evidence), and [Team Cherry Silksong Patch 3 notes](https://www.teamcherry.com.au/blog/silksong-patch-3) (official note establishing that visiting the Citadel with inactive Bellshrines was possible, so Citadel entry alone does not confirm five active Bellshrines; not exact PS5 build evidence).
  - Independent context note (`caravan-dependency`, `caravan-r2`): [Hollow Knight Wiki Flea Caravan locations](https://hollowknight.wiki/w/Flea_Caravan#Locations) and [Hollow Knight Wiki Mooshka](https://hollowknight.wiki/w/Mooshka) (opening the Grand Gate is a requirement for the Flea Caravan's documented move to the Blasted Steps and is not sufficient by itself; this note does not establish how to return to the gate).
- Sixteen asserted cases verify: (1) missing receipt rejects both, (2) matching receipt and evidence admit both, (3) absent Bellshrine confirmation is `conditional` with the note retained, (4) explicit `false` Bellshrine confirmation is `blocked` with the note retained, (5) absent Needolin confirmation is `conditional` with the note retained, (6) explicit `false` Needolin confirmation is `blocked` with the note retained, (7) Bellshrine confirmation supplied only on another save remains `conditional` with no recommendation, (8) withdrawing only route status removes only the route, (9) bumping only route revision (`return-r3`) removes only the route, (10) changing the primary route source locator without a revision bump removes only the route, (11) changing the secondary Patch 3 source locator without a revision bump removes only the route, (12) changing only the note message without bumping its revision removes only the note, (13) edited draft invalidates both, (14) confirmations only on another save cannot unlock the route, (15) wrong edition is unsupported, and (16) requested verified build is unsupported. Three silent in-memory controls confirm both baseline line endings admit route and note, and a one-byte valid-JSON draft edit invalidates both.
- Missing or blocked support never implies lockout or restart, and no console/build verification (`buildCoverage` is `"not-established"`), live service, or measured savings are claimed.

</details>

## Files

- `run.mjs` — Entry point for the offline guidance examples.
- `walkthrough.mjs` — Runs the three simulated decision comparisons and negative controls.
- `selector.mjs` — Domain-agnostic offline route selector.
- `safety-gate.mjs`, `reported-choice.mjs` — Blind warning gate and reported-choice matcher.
- `claim-lifecycle.mjs` - Opt-in claim lifecycle example (spoilers; see warning above).
- `fixtures/cardinal-tower.json`, `fixtures/ps5-chapter-replay.json`, `fixtures/silksong-gate.json`, `fixtures/silksong-cue.json` - Static written-source fixtures with link-only human reference credits.
- `fixtures/silksong-draft.json`, `fixtures/silksong-evidence.json`, `fixtures/silksong-review.json` - Illustrative draft, separate-source evidence catalog, and simulated review receipt for the opt-in lifecycle example.
