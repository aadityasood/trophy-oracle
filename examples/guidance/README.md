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

- Both exact baseline SHA-256 byte sequences for `fixtures/silksong-draft.json` are pinned once in `fixtures/silksong-review.json` (`lf`: 527 bytes; `crlf`: 543 bytes) so matching LF and `core.autocrlf=true` CRLF checkouts pass without normalizing arbitrary bytes or generating pins at runtime. Per-record pins bind each record's metadata plus its referenced source entry. Digests detect drift only; they prove neither factual accuracy nor authenticated approval.
- The evidence catalog (`fixtures/silksong-evidence.json`) separates two sources for two distinct facts:
  - Route support (`later-return`): [finalunlock.app Silksong guide](https://finalunlock.app/g/silksong) (written account of return access during Act 2 after the Phantom entry; not exact PS5 build evidence).
  - Independent context note (`caravan-dependency`): [Hollow Knight Wiki Flea Caravan locations](https://hollowknight.wiki/w/Flea_Caravan#Locations) (Grand Gate requirement for the Flea Caravan; not return-route evidence).
- Ten asserted cases verify: (1) missing receipt rejects both, (2) matching receipt and evidence admit both, (3) withdrawing only route status removes only the route, (4) bumping only route revision removes only the route, (5) changing route source locator without a revision bump removes only the route, (6) changing only the note message without bumping its revision removes only the note, (7) edited draft invalidates both, (8) confirmations only on another save cannot unlock the route, (9) wrong edition is unsupported, and (10) requested verified build is unsupported. Three silent in-memory controls confirm both baseline line endings admit route and note, and a one-byte valid-JSON draft edit invalidates both.
- Missing support never implies lockout or restart, and no console/build verification (`buildCoverage` is `"not-established"`), live service, or measured savings are claimed.

</details>

## Files

- `run.mjs` — Entry point for the offline guidance examples.
- `walkthrough.mjs` — Runs the three simulated decision comparisons and negative controls.
- `selector.mjs` — Domain-agnostic offline route selector.
- `safety-gate.mjs`, `reported-choice.mjs` — Blind warning gate and reported-choice matcher.
- `claim-lifecycle.mjs` - Opt-in claim lifecycle example (spoilers; see warning above).
- `fixtures/cardinal-tower.json`, `fixtures/ps5-chapter-replay.json`, `fixtures/silksong-gate.json`, `fixtures/silksong-cue.json` - Static written-source fixtures with link-only human reference credits.
- `fixtures/silksong-draft.json`, `fixtures/silksong-evidence.json`, `fixtures/silksong-review.json` - Illustrative draft, separate-source evidence catalog, and simulated review receipt for the opt-in lifecycle example.
