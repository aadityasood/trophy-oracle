# Offline checklist update demo

Standalone Node.js example of one question: **when a completion checklist changes, what can still be said about the new target and about progress recorded earlier?**

The game, lists, sources, observations and requests are all fictional. This is not an app feature and the app does not load it. It takes no user input, writes no files and uses no network.

## Usage

- **Node.js 22.22.1 tested.** Built-in modules only; nothing to install.

Run from the repository root:

```sh
node examples/maintenance/run.mjs
node examples/maintenance/check.mjs
```

Run with filesystem reads confined to `examples/maintenance/`:

```powershell
$example = (Resolve-Path -LiteralPath 'examples/maintenance').Path
node --permission "--allow-fs-read=$example" (Join-Path $example 'run.mjs')
node --permission "--allow-fs-read=$example" (Join-Path $example 'check.mjs')
```

## Sample output

```text
Paper Harbor: checklist update demo (fictional game, synthetic records)

Definition changes, v1 to v2
  Workshop tools: 3 to 4 tool slots; added Treadle lathe
  Insignia: 2 to 3 emblem slots; added Moth emblem
  Atlas: v1 total 2; v2 total withheld (Tide bundle inclusion disputed, counted size not stated)
  Field journal (standard): 3 to 5 journal pages; added Comet page, Ember page
  Field journal (challenge): 4 to 6 journal pages; added Comet page, Ember page

Recorded history, kept apart from the definition
  Workshop tools, run A: 1 slot observed (Mallet); unrecorded Treadle lathe, Block plane, Tenon saw; v1 tool slot count 2/3 exact; Workshop award (profile) reported
  Workshop tools, run B: no items recorded; Workshop award (profile) reported
  Insignia, run A: 2 slots observed (Heron emblem, Moth emblem); unrecorded Otter emblem; no report of Insignia award (profile)
  Atlas, run A: no slot proven; Tide bundle purchased only; no report of Atlas award (profile)
  Field journal (standard), run A: 2 slots observed (Comet page, Fern page); Gull page sighted only; unrecorded Ember page, Gull page, Tarn page; v1 journal page count at least 1/3; Retained token reported; no report of Journal award (profile), Manual completion mark
  Field journal (challenge), run C: 1 slot observed (Storm page); unrecorded Comet page, Ember page, Fern page, Gull page, Tarn page; v1 journal page count about 2/4, estimated; no report of Journal award (profile), Manual completion mark, Retained token

If Field notes is withdrawn (simulated)
  Field journal (standard): v1 total 3; v2 total withheld (Field notes source withdrawn)
  Field journal (challenge): v1 total 4; v2 total withheld (Field notes source withdrawn)
  Historical counts, observations and statuses: unchanged; other comparisons unchanged
  Source restored, review still suspended: still withheld; after explicit simulated renewal: as first shown

Takeaway: an update can change the target, but never what was recorded; an unsupported target is withheld, not shrunk.
```

## What each example shows

- **Workshop:** The plain and tempered mallet are two forms of one slot, so they count once. The old exact 2/3 stays a historical count: it does not say which two tools were found, so it is neither turned into items nor restated out of 4. The award belongs to the profile and is still reported in run B, but run B gets no items from it.
- **Insignia:** The new emblem and its evolved form are one slot. One original emblem is unrecorded, which is not the same as missing. No award is inferred.
- **Atlas:** Two sources disagree about whether the bundle counts, and nothing states how many chart flags it holds. Buying it proves no flag. The revised total, the list of required charts and the remainder are all withheld.
- **Field journal:** Each mode has its own total. A sighting, a completed page, a retained token and an award are four separate facts.

## Which claims depend on which sources

| Source | Supports |
| --- | --- |
| First ledger | Every original entry, in both versions |
| Workshop notice | The new workshop tool |
| Insignia notice | The new emblem |
| Tide listing | The claim that the Atlas bundle counts |
| Tide objection | The claim that it does not |
| Atlas scope note | Leaving out the souvenir map |
| Field notes | Both new journal pages |
| Journal scope note | Leaving out the optional doodle page |

A claim is supported only while every source it lists is both `available` and `accepted`; one good source out of two is not enough. An entry with several claims needs all of them supported. Availability and review are separate fields, so a source that returns while its review is `suspended` still supports nothing. Renewal here is a simulated edit to that field, not an approval process.

If any relevant inclusion or exclusion loses support, the total is withheld rather than reduced. Withdrawing Field notes therefore removes both proposed journal totals, along with the additions and remaining pages derived from them, and leaves everything else as it was. Withdrawing First ledger holds every comparison but keeps every recorded report. Withdrawing or deleting the Tide objection does not settle the Atlas dispute, because the entry is also marked as an open dispute.

## How to read a result

- **Unrecorded:** no usable report. An unchecked box means this, not "not done".
- **Denied:** the only usable reports deny the item. It is listed apart from unrecorded items, and it does not mean the item is out of reach. A denial that could mean two different items is kept but assigned to neither.
- **Unsupported:** the evidence for a claim is missing, withdrawn or under suspended review.
- **Disputed:** claims disagree and nothing has resolved them.
- **Held or withheld:** the conclusion is omitted and the reasons are listed. A held comparison may still list entries that are individually supported; a list that is absent means "not established", not "none".
- **Conflict:** a denial is newer than an earned report, or their order is unknown. The earned report is kept and pursuit is paused. When a report could mean several forms, one denied form is enough to stop it proving anything on its own; a clear report of a form that was not denied still counts. Renamed forms are matched through the alias kept in the newer version.

Order comes from the simulated event step, or from the capture step for live reports. A backfilled report without an event step has no usable order, and one whose event step is later than its capture step is rejected. File order is never used.

Awards belong to a profile. Tokens and manual completion marks belong to one run and must name it. A status that changes kind between two compared versions is rejected.

## Checks

`check.mjs` runs twelve named checks, A to L, with expected values written by hand. They cover reordered and renamed definitions, items with only a denial, identity replacement, count certainty, item forms, separate runs, profiles and lists, report order, the Atlas dispute, both journal modes, source withdrawal and renewal, rejected input, and the formatter. Any failure gives a nonzero exit code.

Invalid input is rejected before anything is compared. The error names a fixed category and area and never repeats the input.

## Limits

- Each comparison sees one complete snapshot and has no memory. It cannot tell that a source was withdrawn earlier unless the snapshot says so, for example with `"review": "suspended"`.
- There is no way to record a correction. Once a denial conflicts with a report, later reports of the same form do not clear it, even if they are true. Only different records in the snapshot would.
- Source states are declared in the fixture. Nothing checks whether a source is accurate or who reviewed it.
- An entry that is absent from a version is treated as not on that version's list. Splits and merges are never inferred; a changed ID is a removal plus an addition.
- Order steps are assumed to share one simulated clock.
- The demo describes no real game, unlocks nothing, and makes no claim about time or effort saved.

## Files

- `run.mjs` - Loads the fixtures, compares them and prints the report. Also exports the formatter.
- `compare.mjs` - Pure validation and comparison; no file access.
- `check.mjs` - Named checks A to L.
- `fixtures/catalog.json` - Two checklist versions, their claims and their sources.
- `fixtures/history.json` - Synthetic runs, observations, counts, status reports and requests.
