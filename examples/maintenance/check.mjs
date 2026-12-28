import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { compareSnapshot } from './compare.mjs';
import { buildReport, formatReport } from './run.mjs';

const readFixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const CATALOG_TEXT = readFixture('catalog.json');
const HISTORY_TEXT = readFixture('history.json');

// ---- Builders: every case edits its own in-memory copy ----------------------

const fresh = () => ({ catalog: JSON.parse(CATALOG_TEXT), history: JSON.parse(HISTORY_TEXT) });
const withId = (items, id) => {
  const item = items.find((candidate) => candidate.id === id);
  assert.ok(item, `check setup expects ${id}`);
  return item;
};
const objectiveOf = (snapshot, revisionId, objectiveId) =>
  withId(withId(snapshot.catalog.revisions, revisionId).objectives, objectiveId);
const entryOf = (snapshot, revisionId, objectiveId, entryId) =>
  withId(objectiveOf(snapshot, revisionId, objectiveId).entries, entryId);
const setSource = (snapshot, id, state) => Object.assign(withId(snapshot.catalog.sources, id), state);
const without = (items, id) => items.splice(items.indexOf(withId(items, id)), 1);

const live = (capturedAt) => ({ basis: 'live', capturedAt });
const at = (step) => ({ basis: 'event', at: step });

function observe(snapshot, id, objectiveId, event, refs, extra = {}) {
  snapshot.history.observations.push({
    id,
    scopeId: 'ivy-harbor',
    runId: 'run-a',
    modeId: 'standard',
    revisionId: 'v2',
    objectiveId,
    event,
    state: 'reported',
    timing: live(60),
    candidates: refs.map(([ref, occurrence]) => ({ ref, occurrence })),
    ...extra,
  });
}

function reportAward(snapshot, id, state, timing, extra = {}) {
  snapshot.history.statusReports.push({
    id,
    scopeId: 'ivy-harbor',
    runId: null,
    revisionId: 'v2',
    objectiveId: 'workshop',
    targetId: 'workshop-award',
    state,
    timing,
    ...extra,
  });
}

function addRequest(snapshot, id, baseId, change) {
  snapshot.history.requests.push({ ...withId(snapshot.history.requests, baseId), id, ...change });
}

const newTool = (id, label, sourceId) => ({
  id,
  label,
  unit: 'tool slot',
  modes: ['standard'],
  occurrences: [`${id}-spot`],
  forms: [{ id: `${id}-plain`, aliases: [], qualifyingEvents: ['acquired'] }],
  claims: [{ id: `${id}-in`, stance: 'include', sourceIds: [sourceId] }],
});

const acceptEither = (snapshot) => {
  for (const revisionId of ['v1', 'v2']) {
    entryOf(snapshot, revisionId, 'workshop', 'tool-mallet').forms[1].qualifyingEvents = ['acquired', 'upgraded'];
  }
};
const clearObservations = (snapshot, objectiveId, keep = () => false) => {
  snapshot.history.observations = snapshot.history.observations.filter(
    (item) => item.objectiveId !== objectiveId || keep(item),
  );
};

const statusOf = (result, targetId) => result.statuses.find((item) => item.targetId === targetId);
const codes = (reasons) => [...new Set(reasons.map((reason) => reason.code))].sort();
const slotIds = (result) => result.observations.slots.map((slot) => slot.entryId);
const outcomeOf = (result, id) =>
  result.observations.reports.find((report) => report.observationId === id)?.outcome;

function assertWithheld(side, expectedCodes) {
  assert.equal(side.status, 'withheld');
  assert.deepEqual(codes(side.reasons), expectedCodes);
  for (const field of ['total', 'members', 'excluded']) assert.equal(field in side, false, `${field} must be omitted`);
}

function assertSame(before, after, ids) {
  for (const id of ids) assert.deepEqual(after.get(id), before.get(id), `${id} must not change`);
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

const ALL_REQUESTS = [
  'workshop-run-a',
  'workshop-run-b',
  'insignia-run-a',
  'atlas-run-a',
  'journal-standard',
  'journal-challenge',
];
const except = (...ids) => ALL_REQUESTS.filter((id) => !ids.includes(id));

/** Builds the named checks around one comparison function, so a changed one can be tried in memory. */
export function createChecks(compare = compareSnapshot) {
  const run = (snapshot) => new Map(compare(snapshot).map((result) => [result.requestId, result]));
  const baseline = () => run(fresh());

  return {
    'A. Four examples, reordering, renaming and one added slot': () => {
      const base = baseline();
      assert.deepEqual([...base.keys()], ALL_REQUESTS);

      const workshop = base.get('workshop-run-a');
      assert.equal(workshop.definition.from.total, 3);
      assert.deepEqual(workshop.definition.to, {
        revisionId: 'v2',
        status: 'supported',
        unit: 'tool slot',
        total: 4,
        members: ['tool-lathe', 'tool-mallet', 'tool-plane', 'tool-saw'],
        excluded: [],
      });
      assert.deepEqual(workshop.changes, {
        status: 'supported',
        shared: ['tool-mallet', 'tool-plane', 'tool-saw'],
        added: ['tool-lathe'],
        removed: [],
      });
      assert.deepEqual(workshop.observations.slots, [
        {
          entryId: 'tool-mallet',
          observationIds: ['obs-mallet-plain', 'obs-mallet-tempered'],
          formIds: ['mallet-plain', 'mallet-tempered'],
          formDisputed: false,
        },
      ]);
      assert.deepEqual(workshop.history.counts, [
        {
          countId: 'count-workshop',
          runId: 'run-a',
          modeId: 'standard',
          revisionId: 'v1',
          unit: 'tool slot',
          certainty: 'exact',
          count: 2,
          outOf: 3,
        },
      ]);

      const insignia = base.get('insignia-run-a');
      assert.deepEqual([insignia.definition.from.total, insignia.definition.to.total], [2, 3]);
      assert.deepEqual(insignia.changes.added, ['emblem-moth']);
      assert.deepEqual(insignia.progress, {
        status: 'supported',
        recorded: ['emblem-heron', 'emblem-moth'],
        conflicted: [],
        unrecorded: ['emblem-otter'],
      });
      assert.equal(statusOf(insignia, 'insignia-award').status, 'unrecorded');

      const atlas = base.get('atlas-run-a');
      assert.equal(atlas.definition.from.total, 2);
      assertWithheld(atlas.definition.to, ['disputed-membership', 'unit-not-countable']);
      assert.deepEqual(slotIds(atlas), []);
      assert.equal(outcomeOf(atlas, 'obs-tide-purchase'), 'event-not-qualifying');

      const [standard, challenge] = [base.get('journal-standard'), base.get('journal-challenge')];
      assert.deepEqual([standard.definition.from.total, standard.definition.to.total], [3, 5]);
      assert.deepEqual([challenge.definition.from.total, challenge.definition.to.total], [4, 6]);

      const reordered = fresh();
      for (const list of ['sources', 'modes', 'events', 'revisions']) reordered.catalog[list].reverse();
      for (const revision of reordered.catalog.revisions) {
        revision.objectives.reverse();
        for (const objective of revision.objectives) {
          objective.entries.reverse();
          objective.targets.reverse();
          for (const entry of objective.entries) {
            entry.forms.reverse();
            entry.claims.reverse();
          }
        }
      }
      for (const list of ['runs', 'observations', 'counts', 'statusReports']) reordered.history[list].reverse();
      assert.deepEqual(run(reordered), base);

      // Swapped labels would mislead any matching by label or position.
      const renamed = fresh();
      const originals = objectiveOf(renamed, 'v2', 'workshop').entries;
      [originals[0].label, originals[1].label] = [originals[1].label, originals[0].label];
      objectiveOf(renamed, 'v2', 'journal').label = 'Renamed objective';
      assert.deepEqual(run(renamed), base);

      const extended = fresh();
      objectiveOf(extended, 'v2', 'workshop').entries.unshift(newTool('tool-clamp', 'Bar clamp', 'workshop-notice'));
      const after = run(extended);
      assertSame(base, after, except('workshop-run-a', 'workshop-run-b'));
      const expected = structuredClone(workshop);
      expected.definition.to.total = 5;
      expected.definition.to.members = ['tool-clamp', 'tool-lathe', 'tool-mallet', 'tool-plane', 'tool-saw'];
      expected.changes.added = ['tool-clamp', 'tool-lathe'];
      expected.progress.unrecorded = ['tool-clamp', 'tool-lathe', 'tool-plane', 'tool-saw'];
      assert.deepEqual(after.get('workshop-run-a'), expected);
    },

    'B. Equal-size identity replacement': () => {
      const snapshot = fresh();
      const target = objectiveOf(snapshot, 'v2', 'insignia');
      without(target.entries, 'emblem-moth');
      const heron = withId(target.entries, 'emblem-heron');
      heron.id = 'emblem-crane';
      heron.forms[0].id = 'crane-plain';
      snapshot.history.observations = snapshot.history.observations.filter((item) => !item.id.startsWith('obs-moth'));
      const result = run(snapshot).get('insignia-run-a');
      assert.deepEqual([result.definition.from.total, result.definition.to.total], [2, 2]);
      assert.deepEqual(result.changes, {
        status: 'supported',
        shared: ['emblem-otter'],
        added: ['emblem-crane'],
        removed: ['emblem-heron'],
      });
      assert.deepEqual(result.progress.recorded, []);
      assert.deepEqual(result.progress.unrecorded, ['emblem-crane', 'emblem-otter']);
      assert.equal(outcomeOf(result, 'obs-heron'), 'definition-incompatible');

      // The same ID counted in another unit is not the same identity either.
      const resized = fresh();
      objectiveOf(resized, 'v2', 'insignia').unit = 'emblem half';
      for (const entry of objectiveOf(resized, 'v2', 'insignia').entries) entry.unit = 'emblem half';
      const held = run(resized).get('insignia-run-a');
      assert.equal(held.changes.status, 'held');
      assert.deepEqual(codes(held.changes.reasons), ['identity-unit-changed']);
      assert.equal('shared' in held.changes, false);
      assert.equal(outcomeOf(held, 'obs-heron'), 'definition-incompatible');
    },

    'C. Historical counts keep their certainty': () => {
      const base = baseline().get('workshop-run-a');
      const cases = [
        ['exact', 2, 3],
        ['at-least', 1, 3],
        ['estimated', 2, 3],
        ['unknown', null, 3],
        ['unverified', 3, 3],
      ];
      for (const [certainty, count, outOf] of cases) {
        const snapshot = fresh();
        Object.assign(withId(snapshot.history.counts, 'count-workshop'), { certainty, count, outOf });
        const result = run(snapshot).get('workshop-run-a');
        const [reported] = result.history.counts;
        assert.deepEqual(
          [reported.certainty, reported.count, reported.outOf, reported.revisionId],
          [certainty, count, outOf, 'v1'],
        );
        assert.deepEqual({ ...result, history: null }, { ...base, history: null });
      }
      assert.deepEqual(Object.keys(base.progress), ['status', 'recorded', 'conflicted', 'unrecorded']);

      const unchecked = fresh();
      observe(unchecked, 'obs-lathe', 'workshop', 'acquired', [['lathe-plain', 'mill-floor']], { state: 'unchecked' });
      const result = run(unchecked).get('workshop-run-a');
      assert.equal(outcomeOf(result, 'obs-lathe'), 'unrecorded');
      assert.deepEqual(result.progress, base.progress);
      assert.deepEqual(result.progress.unrecorded, ['tool-lathe', 'tool-plane', 'tool-saw']);
      assert.deepEqual(result.observations.conflicts, []);

      // Clearing a box says nothing about an earlier report of the same slot.
      const cleared = fresh();
      observe(cleared, 'obs-clear', 'insignia', 'acquired', [['heron-plain', 'heron-gate']], { state: 'unchecked' });
      assert.deepEqual(slotIds(run(cleared).get('insignia-run-a')), ['emblem-heron', 'emblem-moth']);

      // An item with only a denial is neither unreported nor proven absent.
      const lathe = [['lathe-plain', 'mill-floor']];
      const denied = (refs, extra = {}, prepare = () => {}) => {
        const snapshot = fresh();
        prepare(snapshot);
        observe(snapshot, 'obs-denied', 'workshop', 'acquired', refs, { state: 'denied', timing: live(50), ...extra });
        return run(snapshot).get('workshop-run-a');
      };
      const denialOnly = denied(lathe);
      assert.deepEqual(denialOnly.progress, {
        status: 'supported',
        recorded: ['tool-mallet'],
        conflicted: [],
        denied: ['tool-lathe'],
        unrecorded: ['tool-plane', 'tool-saw'],
      });
      assert.equal(outcomeOf(denialOnly, 'obs-denied'), 'denied');
      assert.deepEqual(denialOnly.observations.slots, base.observations.slots);
      assert.deepEqual(denialOnly.observations.conflicts, []);

      const nonqualifying = denied(lathe, { event: 'sighted' });
      assert.equal(outcomeOf(nonqualifying, 'obs-denied'), 'event-not-qualifying');
      assert.deepEqual(nonqualifying.progress, base.progress);
      const eitherItem = denied([...lathe, ['saw-plain', 'loft-rack']]);
      assert.equal(outcomeOf(eitherItem, 'obs-denied'), 'denied');
      assert.deepEqual(eitherItem.progress, base.progress);
      assert.deepEqual(denied(lathe, { runId: 'run-b' }), base);

      const addReport = (step) => (snapshot) => observe(snapshot, 'obs-lathe', 'workshop', 'acquired', lathe, { timing: live(step) });
      const later = denied(lathe, {}, addReport(60)).progress;
      assert.deepEqual([later.recorded, later.conflicted, 'denied' in later], [['tool-lathe', 'tool-mallet'], [], false]);
      const contradicted = denied(lathe, {}, addReport(40)).progress;
      assert.deepEqual([contradicted.recorded, contradicted.conflicted], [['tool-mallet'], ['tool-lathe']]);
      assert.equal('denied' in contradicted, false);

      // A denial belongs to an item only when every reading of it is qualifying evidence about that item.
      const eitherForm = [
        ['mallet-plain', 'yard-bench'],
        ['mallet-tempered', 'yard-bench'],
      ];
      const bothForms = denied(eitherForm, {}, (snapshot) => {
        acceptEither(snapshot);
        clearObservations(snapshot, 'workshop');
      });
      assert.equal(outcomeOf(bothForms, 'obs-denied'), 'denied');
      assert.deepEqual(bothForms.progress.denied, ['tool-mallet']);
      const oneForm = denied(eitherForm, {}, (snapshot) => clearObservations(snapshot, 'workshop'));
      assert.equal(outcomeOf(oneForm, 'obs-denied'), 'ambiguous-variant');
      assert.equal('denied' in oneForm.progress, false);
    },

    'D. Pending, upgraded, conflicting and evolved forms': () => {
      const base = baseline();
      // Two forms in each case, one slot each.
      assert.deepEqual(slotIds(base.get('workshop-run-a')), ['tool-mallet']);
      assert.deepEqual(slotIds(base.get('insignia-run-a')), ['emblem-heron', 'emblem-moth']);

      const only = (id, refs, event = 'acquired', prepare = () => {}) => {
        const snapshot = fresh();
        prepare(snapshot);
        snapshot.history.observations = [];
        observe(snapshot, id, 'workshop', event, refs);
        return run(snapshot).get('workshop-run-a');
      };
      const pending = only('obs-pending', [['mallet-tempered', 'yard-bench']], 'upgrade-pending');
      assert.deepEqual(slotIds(pending), []);
      assert.equal(outcomeOf(pending, 'obs-pending'), 'event-not-qualifying');

      const upgraded = only('obs-upgraded', [['mallet-tempered', 'yard-bench']], 'upgraded');
      assert.deepEqual(slotIds(upgraded), ['tool-mallet']);

      const eitherForm = [
        ['mallet-plain', 'yard-bench'],
        ['mallet-tempered', 'yard-bench'],
      ];
      const common = only('obs-either-form', eitherForm, 'acquired', acceptEither);
      assert.deepEqual(common.observations.slots, [
        { entryId: 'tool-mallet', observationIds: ['obs-either-form'], formIds: [], formDisputed: true },
      ]);

      // One reading of this report proves nothing, so the slot is not common to every reading.
      const partial = only('obs-partial', eitherForm);
      assert.deepEqual(slotIds(partial), []);
      assert.equal(outcomeOf(partial, 'obs-partial'), 'ambiguous-variant');

      const eitherSlot = only('obs-either-slot', [
        ['mallet-plain', 'yard-bench'],
        ['saw-plain', 'loft-rack'],
      ]);
      assert.deepEqual(slotIds(eitherSlot), []);
      assert.equal(outcomeOf(eitherSlot, 'obs-either-slot'), 'ambiguous-variant');
      assert.deepEqual(eitherSlot.progress.recorded, []);

      const twoPlaces = [
        ['saw-plain', 'loft-rack'],
        ['saw-plain', 'attic-hook'],
      ];
      const eitherPlace = only('obs-either-place', twoPlaces, 'acquired', (snapshot) => {
        for (const revisionId of ['v1', 'v2']) {
          entryOf(snapshot, revisionId, 'workshop', 'tool-saw').occurrences.push('attic-hook');
        }
      });
      assert.deepEqual(slotIds(eitherPlace), []);
      assert.equal(outcomeOf(eitherPlace, 'obs-either-place'), 'ambiguous-variant');

      const alias = only('obs-alias', [['starter-mallet', 'yard-bench']]);
      assert.deepEqual(alias.observations.slots[0].formIds, ['mallet-plain']);

      // An event that counted in v1 but no longer counts in v2 gives no v2 credit.
      const stricter = fresh();
      entryOf(stricter, 'v2', 'insignia', 'emblem-heron').forms[0].qualifyingEvents = ['evolved'];
      const heron = run(stricter).get('insignia-run-a');
      assert.equal(outcomeOf(heron, 'obs-heron'), 'event-not-qualifying');
      assert.deepEqual(heron.progress.recorded, ['emblem-moth']);
      assert.deepEqual(heron.progress.unrecorded, ['emblem-heron', 'emblem-otter']);

      // Nor does an event that only v2 accepts, when the report was recorded under v1.
      const looser = fresh();
      entryOf(looser, 'v1', 'insignia', 'emblem-heron').forms[0].qualifyingEvents = ['evolved'];
      const early = run(looser).get('insignia-run-a');
      assert.equal(outcomeOf(early, 'obs-heron'), 'event-not-qualifying');
      assert.deepEqual(early.progress.recorded, ['emblem-moth']);
      assert.deepEqual(early.progress.unrecorded, ['emblem-heron', 'emblem-otter']);
    },

    'E. Runs, profiles and lists do not share credit': () => {
      const base = baseline();
      const nextRun = base.get('workshop-run-b');
      assert.deepEqual(nextRun.observations, { status: 'evaluated', slots: [], conflicts: [], reports: [] });
      assert.deepEqual(nextRun.history, { status: 'unrecorded', counts: [] });
      assert.deepEqual(nextRun.progress.recorded, []);
      assert.equal(statusOf(nextRun, 'workshop-award').status, 'reported');

      const snapshot = fresh();
      const [scope] = snapshot.history.scopes;
      snapshot.history.scopes.push(
        { ...scope, id: 'moss-harbor', profileId: 'moss' },
        { ...scope, id: 'ivy-other-list', listId: 'other-list' },
      );
      snapshot.history.runs.push(
        { id: 'run-a', scopeId: 'moss-harbor', label: 'run A', modeId: 'standard' },
        { id: 'run-a', scopeId: 'ivy-other-list', label: 'run A', modeId: 'standard' },
      );
      addRequest(snapshot, 'other-profile', 'workshop-run-a', { profileId: 'moss' });
      const elsewhere = { scopeId: 'ivy-other-list' };
      observe(snapshot, 'obs-other-list', 'workshop', 'acquired', [['saw-plain', 'loft-rack']], elsewhere);
      reportAward(snapshot, 'report-other-list', 'denied', live(90), elsewhere);
      const after = run(snapshot);
      assertSame(base, after, ALL_REQUESTS);
      const moss = after.get('other-profile');
      assert.deepEqual(moss.observations.reports, []);
      assert.deepEqual(moss.history, { status: 'unrecorded', counts: [] });
      assert.equal(statusOf(moss, 'workshop-award').status, 'unrecorded');

      const unmatched = fresh();
      addRequest(unmatched, 'wrong-list', 'workshop-run-a', { listId: 'other-list' });
      addRequest(unmatched, 'wrong-game', 'workshop-run-a', { gameId: 'other-game' });
      addRequest(unmatched, 'wrong-platform', 'workshop-run-a', { platform: 'other-console' });
      addRequest(unmatched, 'wrong-profile', 'workshop-run-a', { profileId: 'nobody' });
      addRequest(unmatched, 'wrong-run', 'workshop-run-a', { runId: 'run-z' });
      addRequest(unmatched, 'wrong-objective', 'workshop-run-a', { objectiveId: 'nothing' });
      const held = run(unmatched);
      assertSame(base, held, ALL_REQUESTS);
      for (const id of ['wrong-list', 'wrong-game', 'wrong-platform']) {
        assertWithheld(held.get(id).definition.to, ['scope-unmatched']);
        assert.equal(held.get(id).history.status, 'withheld');
        assert.equal(held.get(id).observations.status, 'withheld');
      }
      assertWithheld(held.get('wrong-objective').definition.to, ['objective-unmatched']);
      const wrongProfile = held.get('wrong-profile');
      assert.equal(wrongProfile.definition.to.total, 4);
      assert.deepEqual(codes(wrongProfile.observations.reasons), ['profile-unmatched']);
      assert.deepEqual(codes(wrongProfile.progress.reasons), ['profile-unmatched']);
      assert.equal(statusOf(wrongProfile, 'workshop-award').status, 'withheld');
      const wrongRun = held.get('wrong-run');
      assert.equal(wrongRun.definition.to.total, 4);
      assert.deepEqual(codes(wrongRun.progress.reasons), ['run-unmatched']);
      assert.equal(statusOf(wrongRun, 'workshop-award').status, 'reported');

      const marked = fresh();
      reportAward(marked, 'report-mark', 'reported', live(70), {
        runId: 'run-a',
        objectiveId: 'journal',
        targetId: 'journal-mark',
      });
      const journal = run(marked).get('journal-standard');
      assert.equal(statusOf(journal, 'journal-mark').status, 'reported');
      assert.equal(statusOf(journal, 'journal-token').status, 'reported');
      assert.equal(statusOf(journal, 'journal-award').status, 'unrecorded');
      assert.deepEqual(journal.progress, base.get('journal-standard').progress);
      assert.equal(statusOf(run(marked).get('journal-challenge'), 'journal-mark').status, 'unrecorded');
      assert.equal(statusOf(run(marked).get('journal-challenge'), 'journal-token').status, 'unrecorded');

      const visitors = { 'journal-run-b': 'run-b', 'journal-run-z': 'run-z', 'journal-no-run': null };
      for (const [id, runId] of Object.entries(visitors)) addRequest(marked, id, 'journal-standard', { runId });
      const visited = run(marked);
      for (const id of Object.keys(visitors)) {
        const expected = id === 'journal-run-b' ? 'unrecorded' : 'withheld';
        for (const targetId of ['journal-mark', 'journal-token']) {
          assert.equal(statusOf(visited.get(id), targetId).status, expected);
        }
        assert.doesNotMatch(JSON.stringify(visited.get(id)), /report-mark|report-journal-token|obs-fern|count-journal/);
      }

      // Removing the objective from v2 holds credit but keeps what the matching run recorded under v1.
      const removed = fresh();
      without(withId(removed.catalog.revisions, 'v2').objectives, 'insignia');
      clearObservations(removed, 'insignia', (item) => item.revisionId === 'v1');
      addRequest(removed, 'insignia-run-b', 'insignia-run-a', { runId: 'run-b' });
      addRequest(removed, 'insignia-run-z', 'insignia-run-a', { runId: 'run-z' });
      addRequest(removed, 'insignia-no-run', 'insignia-run-a', { runId: null });
      const gone = run(removed);
      assertSame(base, gone, except('insignia-run-a'));
      const insignia = gone.get('insignia-run-a');
      assert.equal(insignia.definition.from.total, 2);
      assertWithheld(insignia.definition.to, ['objective-unmatched']);
      assert.deepEqual(insignia.observations, {
        status: 'withheld',
        reasons: [{ code: 'objective-unmatched' }],
        reports: [
          {
            observationId: 'obs-heron',
            revisionId: 'v1',
            event: 'acquired',
            state: 'reported',
            outcome: 'not-evaluated',
            entryIds: [],
          },
        ],
      });
      assert.equal(insignia.progress.status, 'withheld');
      assert.equal('recorded' in insignia.progress, false);
      assert.deepEqual(gone.get('insignia-run-b').observations.reports, []);
      for (const id of ['insignia-run-z', 'insignia-no-run']) {
        assert.deepEqual(gone.get(id).observations, { status: 'withheld', reasons: [{ code: 'run-unmatched' }] });
      }
    },

    'F. Forward, reverse, backfilled and unordered reports': () => {
      const awardCase = (reports) => {
        const forwards = fresh();
        const backwards = fresh();
        for (const snapshot of [forwards, backwards]) snapshot.history.statusReports = [];
        for (const [id, state, timing] of reports) reportAward(forwards, id, state, timing);
        for (const [id, state, timing] of [...reports].reverse()) reportAward(backwards, id, state, timing);
        const status = statusOf(run(forwards).get('workshop-run-b'), 'workshop-award');
        const swapped = statusOf(run(backwards).get('workshop-run-b'), 'workshop-award');
        assert.deepEqual(swapped, status, 'import order must not matter');
        assert.deepEqual(status.reports.map((item) => [item.reportId, item.state]), reports.map(([id, state]) => [id, state]));
        return [status.status, status.reason, status.pursuitPaused];
      };
      const steady = ['reported', undefined, undefined];
      const backfill = { basis: 'backfill', capturedAt: 80 };
      assert.deepEqual(awardCase([['r1', 'denied', live(10)], ['r2', 'reported', live(20)]]), steady);
      assert.deepEqual(awardCase([['r1', 'reported', live(20)], ['r2', 'denied', live(30)]]), [
        'conflict',
        'reverse-order',
        true,
      ]);
      assert.deepEqual(awardCase([['r1', 'reported', live(20)], ['r2', 'denied', { ...backfill, at: 5 }]]), steady);
      const unordered = ['conflict', 'unordered', true];
      assert.deepEqual(awardCase([['r1', 'reported', live(20)], ['r2', 'denied', backfill]]), unordered);
      assert.deepEqual(awardCase([['r1', 'reported', live(20)], ['r2', 'denied', { basis: 'unknown' }]]), unordered);
      assert.deepEqual(awardCase([['r1', 'reported', live(20)], ['r2', 'denied', live(20)]]), unordered);
      assert.deepEqual(awardCase([['r1', 'denied', live(20)]]), ['denied', undefined, undefined]);

      const slotCase = (timing) => {
        const snapshot = fresh();
        const denial = { state: 'denied', timing };
        observe(snapshot, 'obs-heron-denied', 'insignia', 'acquired', [['heron-plain', 'heron-gate']], denial);
        return run(snapshot).get('insignia-run-a');
      };
      assert.deepEqual(slotIds(slotCase(at(3))), ['emblem-heron', 'emblem-moth']);
      for (const [timing, reason] of [[live(50), 'reverse-order'], [{ basis: 'unknown' }, 'unordered']]) {
        const result = slotCase(timing);
        assert.deepEqual(result.observations.conflicts, [
          {
            entryId: 'emblem-heron',
            observationIds: ['obs-heron'],
            formIds: ['heron-plain'],
            formDisputed: false,
            reason,
            pursuitPaused: true,
          },
        ]);
        assert.deepEqual(result.progress, {
          status: 'supported',
          recorded: ['emblem-moth'],
          conflicted: ['emblem-heron'],
          unrecorded: ['emblem-otter'],
        });
        assert.equal(outcomeOf(result, 'obs-heron'), 'proves-slot');
      }

      // A repeated positive is not a correction, so an open conflict stays open.
      const unknown = { basis: 'unknown' };
      const reversed = ['conflict', 'reverse-order', true];
      const repeated = (first, denied, last) => [['r1', 'reported', first], ['r2', 'denied', denied], ['r3', 'reported', last]];
      assert.deepEqual(awardCase(repeated(live(10), live(20), live(30))), reversed);
      assert.deepEqual(awardCase(repeated(live(10), unknown, live(30))), unordered);
      assert.deepEqual(awardCase(repeated(unknown, live(20), live(30))), unordered);
      assert.deepEqual(awardCase([['r0', 'denied', live(5)], ...repeated(live(10), live(20), live(30))]), reversed);
      assert.deepEqual(awardCase([['r1', 'denied', live(10)], ['r2', 'reported', live(20)], ['r3', 'reported', live(30)]]), steady);

      const [plain, tempered, saw] = [
        ['mallet-plain', 'yard-bench'],
        ['mallet-tempered', 'yard-bench'],
        ['saw-plain', 'loft-rack'],
      ];
      // Rows are [id, state, timing, readings, extra fields]; both import orders must agree.
      const itemCase = (rows, prepare = () => {}) => {
        const [result, swapped] = [rows, [...rows].reverse()].map((ordered) => {
          const snapshot = fresh();
          prepare(snapshot);
          snapshot.history.observations = snapshot.history.observations.filter((item) => item.objectiveId !== 'workshop');
          for (const [id, state, timing, refs, extra] of ordered) {
            observe(snapshot, id, 'workshop', 'acquired', refs, { state, timing, ...extra });
          }
          return run(snapshot).get('workshop-run-a');
        });
        assert.deepEqual(swapped, result, 'import order must not matter');
        return result;
      };
      const itemRows = (first, denied, last) => [
        ['m1', 'reported', first, [plain]],
        ['m2', 'denied', denied, [plain]],
        ['m3', 'reported', last, [plain]],
      ];
      const base = baseline().get('workshop-run-a');
      for (const [first, denied, reason] of [
        [live(10), live(20), 'reverse-order'],
        [live(10), unknown, 'unordered'],
        [unknown, live(20), 'unordered'],
      ]) {
        const result = itemCase(itemRows(first, denied, live(30)));
        assert.deepEqual(result.observations.slots, []);
        assert.deepEqual(result.observations.conflicts, [
          {
            entryId: 'tool-mallet',
            observationIds: ['m1', 'm3'],
            formIds: ['mallet-plain'],
            formDisputed: false,
            reason,
            pursuitPaused: true,
          },
        ]);
        assert.deepEqual(result.progress, {
          status: 'supported',
          recorded: [],
          conflicted: ['tool-mallet'],
          unrecorded: ['tool-lathe', 'tool-plane', 'tool-saw'],
        });
        assert.deepEqual(
          result.observations.reports.map((report) => [report.observationId, report.state, report.outcome]),
          [['m1', 'reported', 'proves-slot'], ['m2', 'denied', 'denied'], ['m3', 'reported', 'proves-slot']],
        );
        for (const part of ['definition', 'history', 'statuses']) assert.deepEqual(result[part], base[part]);
      }

      const forward = itemCase([
        ['m1', 'denied', live(10), [plain]],
        ['m2', 'reported', live(20), [plain]],
        ['m3', 'reported', live(30), [plain]],
      ]);
      assert.deepEqual([slotIds(forward), forward.observations.conflicts], [['tool-mallet'], []]);

      // A denial reaches only the form, occurrence, slot and run it covers.
      const conflictRows = itemRows(live(10), live(20), live(30));
      const otherForm = itemCase([...conflictRows, ['m4', 'reported', live(14), [tempered], { event: 'upgraded' }]]);
      assert.deepEqual([slotIds(otherForm), otherForm.observations.conflicts], [['tool-mallet'], []]);

      const otherPlace = itemCase([...conflictRows, ['m4', 'reported', live(14), [['mallet-plain', 'attic-hook']]]], (snapshot) => {
        for (const revisionId of ['v1', 'v2']) {
          entryOf(snapshot, revisionId, 'workshop', 'tool-mallet').occurrences.push('attic-hook');
        }
      });
      assert.deepEqual([slotIds(otherPlace), otherPlace.observations.conflicts], [['tool-mallet'], []]);

      const otherSlot = itemCase([
        ['m1', 'reported', live(10), [plain]],
        ['m2', 'denied', live(20), [plain, saw]],
        ['m3', 'reported', live(30), [plain]],
        ['s1', 'reported', live(30), [saw]],
      ]);
      assert.deepEqual(slotIds(otherSlot), ['tool-saw']);
      assert.deepEqual(otherSlot.observations.conflicts.map((slot) => slot.entryId), ['tool-mallet']);

      const deniedElsewhere = conflictRows.map(([id, state, timing, refs]) => [
        id,
        state,
        timing,
        refs,
        { runId: state === 'denied' ? 'run-b' : 'run-a' },
      ]);
      const otherRun = itemCase(deniedElsewhere);
      assert.deepEqual([slotIds(otherRun), otherRun.observations.conflicts], [['tool-mallet'], []]);

      // A possible denied reading is enough to stop a report proving credit on its own.
      const either = [plain, tempered];
      const inAttic = (refs) => refs.map(([ref]) => [ref, 'attic-hook']);
      const formCase = (rows) => {
        const { observations } = itemCase(rows.map((row, index) => [`m${index}`, ...row]), (snapshot) => {
          acceptEither(snapshot);
          for (const revisionId of ['v1', 'v2']) {
            entryOf(snapshot, revisionId, 'workshop', 'tool-mallet').occurrences.push('attic-hook');
          }
        });
        assert.equal(observations.reports.length, rows.length, 'every report is kept');
        return [
          observations.slots.map((slot) => slot.entryId),
          observations.conflicts.map((slot) => [slot.entryId, slot.reason, slot.pursuitPaused]),
        ];
      };
      const says = (timing, refs) => ['reported', timing, refs];
      const denies = (timing, refs) => ['denied', timing, refs];
      const held = (reason) => [[], [['tool-mallet', reason, true]]];
      const credited = [['tool-mallet'], []];
      const formCases = [
        ['both readings denied in turn', held('reverse-order'), says(live(10), either), denies(live(20), [plain]), denies(live(30), [tempered])],
        ['unclear repeat after a conflict', held('reverse-order'), says(live(10), [plain]), denies(live(20), [plain]), says(live(30), either)],
        ['one of two readings denied', held('reverse-order'), says(live(10), either), denies(live(20), [plain])],
        ['unclear denial of a clear report', held('reverse-order'), says(live(10), [plain]), denies(live(20), either)],
        ['open denial still reaches a later report', held('reverse-order'), says(live(10), either), denies(live(20), [tempered]), says(live(30), [tempered])],
        ['report order unknown', held('unordered'), says(unknown, either), denies(live(20), [plain]), denies(live(30), [tempered])],
        ['denial order unknown', held('unordered'), says(live(10), either), denies(unknown, [plain]), denies(unknown, [tempered])],
        ['unclear repeat, denial order unknown', held('unordered'), says(live(10), [plain]), denies(unknown, [plain]), says(live(30), either)],
        ['older denials', credited, denies(live(5), [plain]), denies(live(6), [tempered]), says(live(10), either)],
        ['clear proof outside the denial', credited, says(live(10), either), denies(live(20), [plain]), says(live(14), [tempered])],
        ['proof at another occurrence', credited, says(live(10), either), denies(live(20), [plain]), denies(live(30), [tempered]), says(live(10), inAttic(either))],
        ['denial at another occurrence', credited, says(live(10), either), denies(live(20), inAttic([plain]))],
      ];
      for (const [name, expected, ...rows] of formCases) assert.deepEqual(formCase(rows), expected, name);

      // A renamed form is still the same form, whichever spelling a denial uses.
      const crestCase = (ref, extra) => {
        const snapshot = fresh();
        Object.assign(entryOf(snapshot, 'v2', 'insignia', 'emblem-heron').forms[0], { id: 'heron-crest', aliases: ['heron-plain'] });
        if (ref) {
          const denial = { state: 'denied', timing: live(50), ...extra };
          observe(snapshot, 'obs-crest-denied', 'insignia', 'acquired', [[ref, 'heron-gate']], denial);
        }
        return run(snapshot).get('insignia-run-a');
      };
      const crest = crestCase(null);
      assert.deepEqual(crest, baseline().get('insignia-run-a'));
      for (const ref of ['heron-crest', 'heron-plain']) {
        const result = crestCase(ref);
        assert.deepEqual(result.observations.conflicts, [
          {
            entryId: 'emblem-heron',
            observationIds: ['obs-heron'],
            formIds: ['heron-plain'],
            formDisputed: false,
            reason: 'reverse-order',
            pursuitPaused: true,
          },
        ]);
        assert.deepEqual(result.progress.recorded, ['emblem-moth']);
        assert.deepEqual(crestCase(ref, { runId: 'run-b' }), crest);
      }

      const sameStep = { basis: 'backfill', capturedAt: 80, at: 80 };
      assert.deepEqual(awardCase([['r1', 'reported', live(20)], ['r2', 'denied', sameStep]]), reversed);
      assert.deepEqual(awardCase([['r1', 'denied', sameStep], ['r2', 'reported', live(90)]]), steady);
    },

    'G. Atlas dispute outlives its objection': () => {
      const base = baseline();
      const atlas = base.get('atlas-run-a');
      assert.deepEqual(atlas.changes, {
        status: 'held',
        reasons: [{ code: 'definition-withheld', revisionId: 'v2' }],
        shared: ['chart-coast', 'chart-reef'],
      });
      assert.deepEqual(atlas.progress, {
        status: 'withheld',
        reasons: [{ code: 'definition-withheld', revisionId: 'v2' }],
      });

      const withdrawn = fresh();
      setSource(withdrawn, 'tide-objection', { availability: 'withdrawn' });
      const during = run(withdrawn);
      assertWithheld(during.get('atlas-run-a').definition.to, [
        'disputed-membership',
        'source-withdrawn',
        'unit-not-countable',
      ]);
      assertSame(base, during, except('atlas-run-a'));
      setSource(withdrawn, 'tide-objection', { availability: 'available' });
      assert.deepEqual(run(withdrawn), base);

      const dropped = fresh();
      without(entryOf(dropped, 'v2', 'atlas', 'bundle-tide').claims, 'tide-out');
      assertWithheld(run(dropped).get('atlas-run-a').definition.to, ['disputed-membership', 'unit-not-countable']);

      // Opposing claims stay disputed without the explicit marker, too.
      const unmarked = fresh();
      delete entryOf(unmarked, 'v2', 'atlas', 'bundle-tide').dispute;
      assert.deepEqual(run(unmarked), base);

      // Even a settled inclusion gives no total while the size of the bundle is unstated.
      const settled = fresh();
      const bundle = entryOf(settled, 'v2', 'atlas', 'bundle-tide');
      bundle.dispute = 'resolved';
      without(bundle.claims, 'tide-out');
      assertWithheld(run(settled).get('atlas-run-a').definition.to, ['unit-not-countable']);

      assert.doesNotMatch(JSON.stringify([...base.values(), ...during.values()]), /restart|new game|start over/i);
    },

    'H. Journal modes, optional page and exclusive page': () => {
      const base = baseline();
      const [standard, challenge] = [base.get('journal-standard'), base.get('journal-challenge')];
      assert.deepEqual(standard.definition.to.members, [
        'page-comet',
        'page-ember',
        'page-fern',
        'page-gull',
        'page-tarn',
      ]);
      assert.deepEqual(challenge.definition.to.members, [
        'page-comet',
        'page-ember',
        'page-fern',
        'page-gull',
        'page-storm',
        'page-tarn',
      ]);
      for (const result of [standard, challenge]) {
        assert.deepEqual(result.changes.added, ['page-comet', 'page-ember']);
        assert.deepEqual(result.definition.to.excluded, ['page-doodle']);
      }
      assert.deepEqual(standard.progress.recorded, ['page-comet', 'page-fern']);
      assert.equal(outcomeOf(standard, 'obs-gull'), 'event-not-qualifying');
      assert.equal(standard.observations.reports.some((report) => report.observationId === 'obs-storm'), false);
      assert.deepEqual(challenge.progress.recorded, ['page-storm']);

      const snapshot = fresh();
      observe(snapshot, 'obs-doodle', 'journal', 'completed', [['doodle-entry', 'doodle-desk']]);
      observe(snapshot, 'obs-storm-here', 'journal', 'completed', [['storm-entry', 'storm-mast']]);
      addRequest(snapshot, 'unknown-mode', 'journal-standard', { modeId: null });
      addRequest(snapshot, 'unlisted-mode', 'journal-standard', { modeId: 'relaxed' });
      addRequest(snapshot, 'borrowed-run', 'journal-standard', { runId: 'run-c' });
      const after = run(snapshot);
      const optional = after.get('journal-standard');
      assert.equal(optional.definition.to.total, 5);
      assert.deepEqual(optional.progress, standard.progress);
      assert.deepEqual(slotIds(optional), ['page-comet', 'page-doodle', 'page-fern']);
      assert.equal(outcomeOf(optional, 'obs-storm-here'), 'not-in-mode');
      assertSame(base, after, except('journal-standard'));

      for (const [id, code] of [['unknown-mode', 'mode-unknown'], ['unlisted-mode', 'mode-unmatched']]) {
        const result = after.get(id);
        assertWithheld(result.definition.from, [code]);
        assertWithheld(result.definition.to, [code]);
        assert.equal(result.progress.status, 'withheld');
        assert.equal('slots' in result.observations, false);
        assert.equal(result.observations.reports.length, 6);
        assert.equal(statusOf(result, 'journal-award').status, 'unrecorded');
      }
      assert.equal(after.get('unknown-mode').history.counts[0].countId, 'count-journal-standard');

      const borrowed = after.get('borrowed-run');
      assert.equal(borrowed.definition.to.total, 5);
      assert.deepEqual(codes(borrowed.progress.reasons), ['mode-mismatch']);
      assert.equal('slots' in borrowed.observations, false);

      // An alternative from another mode keeps a denial unclear; it does not leave a denial of the other page.
      const [fern, storm] = [
        ['fern-entry', 'fern-hollow'],
        ['storm-entry', 'storm-mast'],
      ];
      const denyPages = (refs, prepare = () => {}) => {
        const pages = fresh();
        prepare(pages);
        observe(pages, 'obs-pages-denied', 'journal', 'completed', refs, { state: 'denied', timing: live(50) });
        return run(pages).get('journal-standard');
      };
      const withoutFern = (pages) => without(pages.history.observations, 'obs-fern');
      for (const refs of [[fern, storm], [storm, fern]]) {
        const { observations, progress } = denyPages(refs, withoutFern);
        const report = observations.reports.find((item) => item.observationId === 'obs-pages-denied');
        assert.deepEqual([report.state, report.outcome], ['denied', 'ambiguous-variant']);
        assert.deepEqual(report.entryIds, ['page-fern', 'page-storm']);
        assert.equal('denied' in progress, false);
        assert.deepEqual(progress.unrecorded, ['page-ember', 'page-fern', 'page-gull', 'page-tarn']);

        // Matching stays cautious: the same denial still holds an earlier Fern report.
        const cautious = denyPages(refs);
        assert.deepEqual(
          cautious.observations.conflicts.map((slot) => [slot.entryId, slot.reason, slot.pursuitPaused]),
          [['page-fern', 'reverse-order', true]],
        );
        assert.deepEqual(cautious.progress.recorded, ['page-comet']);
      }
      const onlyFern = denyPages([fern], withoutFern);
      assert.equal(outcomeOf(onlyFern, 'obs-pages-denied'), 'denied');
      assert.deepEqual(onlyFern.progress.denied, ['page-fern']);
      assert.deepEqual(onlyFern.progress.unrecorded, ['page-ember', 'page-gull', 'page-tarn']);
    },

    'I. Withdraw, restore and renew field notes': () => {
      const base = baseline();
      const journals = ['journal-standard', 'journal-challenge'];
      const stage = (state) => {
        const snapshot = fresh();
        setSource(snapshot, 'field-notes', state);
        const result = run(snapshot);
        assert.deepEqual(run(snapshot), result, 'repeats must match');
        assertSame(base, result, except(...journals));
        return result;
      };
      const held = [
        [stage({ availability: 'withdrawn' }), 'source-withdrawn'],
        [stage({ availability: 'available', review: 'suspended' }), 'source-suspended'],
      ];
      for (const [result, code] of held) {
        for (const id of journals) {
          const [before, after] = [base.get(id), result.get(id)];
          assertWithheld(after.definition.to, [code]);
          assert.deepEqual(after.definition.to.reasons, [
            { code, entryId: 'page-comet', claimId: 'comet-in', stance: 'include', sourceId: 'field-notes' },
            { code, entryId: 'page-ember', claimId: 'ember-in', stance: 'include', sourceId: 'field-notes' },
          ]);
          assert.deepEqual(after.definition.from, before.definition.from);
          assert.equal(after.changes.status, 'held');
          assert.equal('added' in after.changes, false);
          assert.equal(after.progress.status, 'withheld');
          assert.equal('unrecorded' in after.progress, false);
          for (const part of ['history', 'observations', 'statuses']) assert.deepEqual(after[part], before[part]);
        }
      }
      assert.deepEqual(slotIds(held[0][0].get('journal-standard')), ['page-comet', 'page-fern']);
      assert.deepEqual(stage({ availability: 'available', review: 'accepted' }), base);
    },

    'J. Shared historical support and exclusion support': () => {
      const base = baseline();
      const shared = fresh();
      setSource(shared, 'first-ledger', { availability: 'withdrawn' });
      const after = run(shared);
      for (const id of ALL_REQUESTS) {
        const result = after.get(id);
        assertWithheld(result.definition.from, ['source-withdrawn']);
        assert.equal(result.definition.to.status, 'withheld');
        assert.equal('total' in result.definition.to, false);
        assert.equal(result.changes.status, 'held');
        assert.equal('shared' in result.changes, false);
        for (const part of ['history', 'observations', 'statuses']) {
          assert.deepEqual(result[part], base.get(id)[part], `${id} must keep its reports`);
        }
      }

      const exclusion = fresh();
      setSource(exclusion, 'journal-scope-note', { availability: 'withdrawn' });
      const scoped = run(exclusion);
      assertSame(base, scoped, except('journal-standard', 'journal-challenge'));
      for (const [id, total] of [['journal-standard', 3], ['journal-challenge', 4]]) {
        const { from, to } = scoped.get(id).definition;
        assert.equal(from.total, total);
        assertWithheld(to, ['source-withdrawn']);
        assert.deepEqual([to.reasons[0].entryId, to.reasons[0].stance], ['page-doodle', 'exclude']);
      }

      const unsupported = fresh();
      entryOf(unsupported, 'v2', 'workshop', 'tool-lathe').claims = [];
      assertWithheld(run(unsupported).get('workshop-run-a').definition.to, ['claim-missing']);

      // A claim that lists two sources needs both.
      const paired = fresh();
      entryOf(paired, 'v2', 'workshop', 'tool-lathe').claims[0].sourceIds.push('insignia-notice');
      assert.equal(run(paired).get('workshop-run-a').definition.to.total, 4);
      setSource(paired, 'insignia-notice', { availability: 'withdrawn' });
      const { to } = run(paired).get('workshop-run-a').definition;
      assertWithheld(to, ['source-withdrawn']);
      assert.deepEqual(to.reasons.map((reason) => [reason.claimId, reason.sourceId]), [['lathe-in', 'insignia-notice']]);
    },

    'K. Rejected input and untouched inputs': () => {
      const marker = 'RAW-INPUT-MARKER';
      const mallet = (snapshot) => entryOf(snapshot, 'v2', 'workshop', 'tool-mallet');
      const firstOf = (list) => (snapshot) => snapshot.history[list][0];
      const [observation, count, report] = ['observations', 'counts', 'statusReports'].map(firstOf);
      const token = (snapshot, revisionId) => withId(objectiveOf(snapshot, revisionId, 'journal').targets, 'journal-token');
      const repeatFirst = (list) => list.push(structuredClone(list[0]));
      const cases = [
        ['malformed-input', (s) => delete s.catalog.sources],
        ['malformed-input', (s) => delete s.history.observations[0]],
        ['malformed-input', (s) => (s.history.requests[0].objectiveId = 7)],
        ['malformed-input', (s) => (observation(s).candidates = [])],
        ['malformed-input', (s) => (report(s).runId = 'run-a')],
        ['malformed-input', (s) => (withId(s.history.statusReports, 'report-journal-token').runId = null)],
        [
          'malformed-input',
          (s) => reportAward(s, 'report-mark', 'reported', live(70), { objectiveId: 'journal', targetId: 'journal-mark' }),
        ],
        ['inconsistent-target-kind', (s) => (token(s, 'v2').kind = 'award')],
        ['inconsistent-target-kind', (s) => (token(s, 'v1').kind = 'completion')],
        ['duplicate-id', (s) => repeatFirst(s.catalog.sources)],
        ['duplicate-id', (s) => repeatFirst(s.catalog.revisions)],
        ['duplicate-id', (s) => repeatFirst(objectiveOf(s, 'v2', 'workshop').entries)],
        ['duplicate-id', (s) => repeatFirst(mallet(s).forms)],
        ['duplicate-id', (s) => repeatFirst(mallet(s).claims)],
        ['duplicate-id', (s) => repeatFirst(s.history.scopes)],
        ['duplicate-id', (s) => repeatFirst(s.history.runs)],
        ['duplicate-id', (s) => repeatFirst(s.history.observations)],
        ['duplicate-id', (s) => repeatFirst(s.history.counts)],
        ['duplicate-id', (s) => repeatFirst(s.history.statusReports)],
        ['duplicate-id', (s) => repeatFirst(s.history.requests)],
        ['dangling-reference', (s) => (mallet(s).claims[0].sourceIds = [marker])],
        ['dangling-reference', (s) => (mallet(s).forms[0].qualifyingEvents = [marker])],
        ['dangling-reference', (s) => (s.catalog.pairs[0].toRevisionId = marker)],
        ['dangling-reference', (s) => (observation(s).candidates[0].ref = marker)],
        ['dangling-reference', (s) => (observation(s).candidates[0].occurrence = marker)],
        ['dangling-reference', (s) => (observation(s).runId = marker)],
        ['dangling-reference', (s) => (observation(s).event = marker)],
        ['dangling-reference', (s) => (count(s).objectiveId = marker)],
        ['dangling-reference', (s) => (report(s).targetId = marker)],
        ['ambiguous-alias', (s) => mallet(s).forms[1].aliases.push('starter-mallet')],
        ['ambiguous-alias', (s) => entryOf(s, 'v2', 'insignia', 'emblem-heron').forms[0].aliases.push('saw-plain')],
        ['invalid-status', (s) => (s.catalog.sources[0].availability = marker)],
        ['invalid-status', (s) => (s.catalog.sources[0].review = marker)],
        ['invalid-status', (s) => (mallet(s).claims[0].stance = marker)],
        ['invalid-status', (s) => (entryOf(s, 'v2', 'atlas', 'bundle-tide').dispute = marker)],
        ['invalid-status', (s) => (observation(s).state = marker)],
        ['invalid-status', (s) => (report(s).state = 'unchecked')],
        ['invalid-status', (s) => (count(s).certainty = marker)],
        ['invalid-timing', (s) => (observation(s).timing = { basis: 'live' })],
        ['invalid-timing', (s) => (report(s).timing = { basis: 'backfill', capturedAt: 20, at: 21 })],
        ['invalid-timing', (s) => (observation(s).timing = { basis: 'backfill', capturedAt: 20, at: 21 })],
        ['invalid-count', (s) => (count(s).count = -1)],
        ['invalid-count', (s) => (count(s).count = 1.5)],
        ['invalid-count', (s) => (count(s).count = 4)],
        ['invalid-count', (s) => (count(s).outOf = 0)],
        ['invalid-count', (s) => (count(s).certainty = 'unknown')],
        ['unsupported-revision-pair', (s) => (s.history.requests.at(-1).toRevisionId = marker)],
        [
          'unsupported-revision-pair',
          (s) => Object.assign(s.history.requests.at(-1), { fromRevisionId: 'v2', toRevisionId: 'v1' }),
        ],
      ];
      cases.forEach(([code, damage], index) => {
        const snapshot = fresh();
        damage(snapshot);
        const before = structuredClone(snapshot);
        deepFreeze(snapshot);
        let output = null;
        let caught = null;
        try {
          output = compare(snapshot);
        } catch (error) {
          caught = error;
        }
        assert.equal(output, null, `case ${index} must return nothing`);
        assert.deepEqual([caught.name, caught.code], ['ChecklistInputError', code], `case ${index}`);
        assert.match(caught.message, /^Checklist input rejected: [a-z-]+ in [a-z ]+\.$/);
        assert.equal(JSON.stringify(caught).includes(marker), false);
        assert.deepEqual(snapshot, before);
      });
      assert.throws(() => compare(undefined), { code: 'malformed-input' });

      const accepted = fresh();
      const before = structuredClone(accepted);
      assert.equal(compare(deepFreeze(accepted)).length, 6);
      assert.deepEqual(accepted, before);

      for (const at of [undefined, 19, 20]) {
        const timed = fresh();
        report(timed).timing = { basis: 'backfill', capturedAt: 20, ...(at === undefined ? {} : { at }) };
        assert.equal(compare(timed).length, 6);
      }

      // One alias may serve two forms when their modes never overlap.
      const split = fresh();
      for (const revisionId of ['v1', 'v2']) {
        entryOf(split, revisionId, 'journal', 'page-storm').forms[0].aliases.push('last-page');
        const tarn = entryOf(split, revisionId, 'journal', 'page-tarn');
        tarn.modes = ['standard'];
        tarn.forms[0].aliases.push('last-page');
      }
      observe(split, 'obs-last', 'journal', 'completed', [['last-page', 'tarn-shore']]);
      assert.deepEqual(slotIds(run(split).get('journal-standard')), ['page-comet', 'page-fern', 'page-tarn']);

      // Withdrawn support is a normal, reportable state rather than a broken reference.
      const withdrawn = fresh();
      setSource(withdrawn, 'workshop-notice', { availability: 'withdrawn' });
      assertWithheld(run(withdrawn).get('workshop-run-a').definition.to, ['source-withdrawn']);
    },

    'L. Formatter follows changed data': () => {
      const render = ({ catalog, history }) => formatReport(buildReport(catalog, history, 'field-notes', compare));
      const lineOf = (snapshot, start) => {
        const line = render(snapshot).split('\n').find((item) => item.startsWith(`  ${start}`));
        assert.ok(line, `expected a line for ${start}`);
        return line;
      };
      const parts = (output) => {
        const start = output.indexOf('\nIf ');
        const end = output.indexOf('\nTakeaway');
        assert.ok(start > 0 && end > start);
        return { summary: output.slice(0, start), withdrawal: output.slice(start, end) };
      };
      const original = render(fresh());
      assert.equal(render(fresh()), original);
      assert.ok(original.split('\n').filter((line) => line.trim()).length <= 24);
      assert.match(original, /fictional/);
      assert.match(original, /Workshop tools: 3 to 4 tool slots; added Treadle lathe/);
      assert.match(original, /Field journal \(standard\): 3 to 5 journal pages/);
      assert.match(original, /Field journal \(challenge\): 4 to 6 journal pages/);
      assert.match(original, /Atlas: v1 total 2; v2 total withheld \(Tide bundle inclusion disputed/);
      assert.match(original, /v1 tool slot count 2\/3 exact/);
      assert.doesNotMatch(original, /Workshop[^\n]*\d\/4|\d\/[56]\b/, 'no revised fraction');
      assert.doesNotMatch(parts(original).withdrawal, /\b[56]\b/);

      const changed = fresh();
      const journal = objectiveOf(changed, 'v2', 'journal');
      const comet = structuredClone(withId(journal.entries, 'page-comet'));
      comet.id = 'page-dune';
      comet.label = 'Dune page';
      comet.forms[0].id = 'dune-entry';
      comet.claims[0].id = 'dune-in';
      journal.entries.push(comet);
      withId(changed.catalog.sources, 'field-notes').label = 'Shore notes';
      withId(changed.history.counts, 'count-workshop').count = 1;
      const { summary, withdrawal } = parts(render(changed));
      assert.match(summary, /\(standard\): 3 to 6 journal pages; added Comet page, Dune page, Ember page/);
      assert.match(summary, /\(challenge\): 4 to 7 journal pages/);
      assert.match(summary, /v1 tool slot count 1\/3 exact/);
      assert.match(withdrawal, /If Shore notes is withdrawn/);
      assert.match(withdrawal, /\(standard\): v1 total 3; v2 total withheld \(Shore notes source withdrawn\)/);
      assert.match(withdrawal, /\(challenge\): v1 total 4; v2 total withheld \(Shore notes source withdrawn\)/);
      assert.match(withdrawal, /Historical counts, observations and statuses: unchanged/);
      assert.match(withdrawal, /review still suspended: still withheld; after explicit simulated renewal: as first shown/);
      assert.doesNotMatch(withdrawal, /\b[5-7]\b/);

      const conflicting = fresh();
      reportAward(conflicting, 'report-late', 'denied', live(90));
      assert.match(render(conflicting), /Workshop award \(profile\) earlier report kept, pursuit paused/);

      // Wording follows the requested destination revision, wherever it sits in the file.
      const relabelled = fresh();
      entryOf(relabelled, 'v2', 'workshop', 'tool-mallet').label = 'Copper mallet';
      without(objectiveOf(relabelled, 'v2', 'workshop').entries, 'tool-saw');
      const wording = render(relabelled);
      assert.match(wording, /1 slot observed \(Copper mallet\)/);
      assert.match(wording, /removed Tenon saw/);
      relabelled.catalog.revisions.reverse();
      assert.equal(render(relabelled), wording);

      const removed = fresh();
      without(withId(removed.catalog.revisions, 'v2').objectives, 'insignia');
      clearObservations(removed, 'insignia', (item) => item.revisionId === 'v1');
      assert.match(
        lineOf(removed, 'Insignia, run A'),
        /run credit withheld \(objective not on this list\); 1 report kept, not evaluated;/,
      );

      const unclear = fresh();
      clearObservations(unclear, 'workshop');
      observe(unclear, 'obs-unclear', 'workshop', 'acquired', [
        ['mallet-plain', 'yard-bench'],
        ['mallet-tempered', 'yard-bench'],
      ]);
      const unclearLine = lineOf(unclear, 'Workshop tools, run A');
      assert.match(unclearLine, /no slot proven; Mallet report unclear, nothing proven;/);
      assert.doesNotMatch(unclearLine, /acquired/);

      const denials = fresh();
      const denial = { state: 'denied' };
      observe(denials, 'obs-lathe-denied', 'workshop', 'acquired', [['lathe-plain', 'mill-floor']], denial);
      observe(denials, 'obs-tide-denied', 'atlas', 'flag-recorded', [['tide-pack', 'tide-stall']], denial);
      observe(denials, 'obs-tarn-denied', 'journal', 'sighted', [['tarn-entry', 'tarn-shore']], denial);
      assert.match(
        lineOf(denials, 'Workshop tools, run A'),
        /\(Mallet\); denial reported for Treadle lathe, nothing proven; unrecorded Block plane, Tenon saw;/,
      );
      assert.match(lineOf(denials, 'Atlas, run A'), /denial reported for Tide bundle, nothing proven;/);
      assert.match(lineOf(denials, 'Field journal (standard), run A'), /Tarn page reported not sighted; unrecorded .*Tarn page/);

      const uncounted = fresh();
      Object.assign(withId(uncounted.history.counts, 'count-workshop'), { certainty: 'unknown', count: null });
      assert.match(lineOf(uncounted, 'Workshop tools, run A'), /; v1 tool slot count unknown;/);

      // A count without a run says so wherever it appears, and still proves nothing for any run.
      const runless = fresh();
      Object.assign(withId(runless.history.counts, 'count-workshop'), { runId: null, modeId: null });
      const [before, after] = [baseline(), run(runless)];
      for (const [id, name] of [['workshop-run-a', 'run A'], ['workshop-run-b', 'run B']]) {
        assert.match(lineOf(runless, `Workshop tools, ${name}`), /; v1 tool slot count 2\/3 exact \(run not stated\);/);
        assert.deepEqual(after.get(id).history.counts, [
          {
            countId: 'count-workshop',
            runId: null,
            modeId: null,
            revisionId: 'v1',
            unit: 'tool slot',
            certainty: 'exact',
            count: 2,
            outOf: 3,
          },
        ]);
        assert.deepEqual({ ...after.get(id), history: null }, { ...before.get(id), history: null });
      }
      assertSame(before, after, except('workshop-run-a', 'workshop-run-b'));
      assert.equal(render(runless).split('run not stated').length - 1, 2);
      assert.doesNotMatch(original, /run not stated/);
      assert.doesNotMatch(lineOf(fresh(), 'Workshop tools, run B'), /count/);

      // An unclear denial stays visible until every item it could mean is accounted for.
      const [mallet, lathe] = [
        ['mallet-plain', 'yard-bench'],
        ['lathe-plain', 'mill-floor'],
      ];
      const denialCase = (step, refs, reported, copies = 1) => {
        const snapshot = fresh();
        clearObservations(snapshot, 'workshop');
        for (let copy = 0; copy < copies; copy += 1) {
          observe(snapshot, `obs-denied-${copy}`, 'workshop', 'acquired', refs, { state: 'denied', timing: live(step) });
        }
        reported.forEach((ref, index) => {
          observe(snapshot, `obs-reported-${index}`, 'workshop', 'acquired', [ref], { timing: live(10) });
        });
        return { line: lineOf(snapshot, 'Workshop tools, run A'), result: run(snapshot).get('workshop-run-a') };
      };
      const shown = 'unclear denial naming Treadle lathe or Mallet';
      const none = denialCase(5, [mallet, lathe], []);
      assert.match(none.line, new RegExp(`no slot proven; ${shown}; unrecorded Treadle lathe, Mallet,`));
      for (const refs of [[mallet, lathe], [lathe, mallet]]) {
        const { line, result } = denialCase(5, refs, [mallet], 2);
        assert.match(line, new RegExp(`1 slot observed \\(Mallet\\); ${shown}; unrecorded Treadle lathe,`));
        assert.equal(line.split('denial').length - 1, 1, 'shown once');
        assert.doesNotMatch(line, /nothing proven|paused/);
        assert.deepEqual(result.progress.recorded, ['tool-mallet']);
        assert.equal('denied' in result.progress, false);
        assert.deepEqual(result.progress.unrecorded, ['tool-lathe', 'tool-plane', 'tool-saw']);
        assert.deepEqual(
          result.observations.reports.map((report) => [report.observationId, report.outcome]),
          [['obs-denied-0', 'denied'], ['obs-denied-1', 'denied'], ['obs-reported-0', 'proves-slot']],
        );
      }
      const settledCases = [
        denialCase(5, [mallet, lathe], [mallet, lathe]),
        denialCase(5, [mallet], [mallet]),
      ];
      for (const { line, result } of settledCases) {
        assert.doesNotMatch(line, /denial|denied/);
        assert.equal(result.observations.reports[0].state, 'denied');
      }
      const paused = denialCase(20, [mallet, lathe], [mallet]);
      assert.match(paused.line, new RegExp(`Mallet pursuit paused \\(a later report disagrees\\); ${shown};`));
      const alone = denialCase(20, [mallet], [mallet]);
      assert.match(alone.line, /Mallet pursuit paused \(a later report disagrees\); unrecorded/);

      const pages = fresh();
      const eitherPage = [
        ['fern-entry', 'fern-hollow'],
        ['storm-entry', 'storm-mast'],
      ];
      observe(pages, 'obs-pages-denied', 'journal', 'completed', eitherPage, { state: 'denied', timing: live(5) });
      assert.match(
        lineOf(pages, 'Field journal (standard), run A'),
        /\(Comet page, Fern page\); Gull page sighted only; unclear denial naming Fern page or Storm page;/,
      );
    },
  };
}

function main() {
  const lines = [];
  let failed = 0;
  for (const [name, check] of Object.entries(createChecks())) {
    try {
      check();
      lines.push(`PASS ${name}`);
    } catch (error) {
      failed += 1;
      lines.push(`FAIL ${name}`);
      process.stderr.write(`${name}\n${error?.message ?? 'unknown failure'}\n`);
    }
  }
  lines.push(failed === 0 ? `All ${lines.length} checks passed.` : `${failed} of ${lines.length} checks failed.`);
  process.stdout.write(`${lines.join('\n')}\n`);
  if (failed > 0) process.exitCode = 1;
}

// The path comparison covers Node.js releases without import.meta.main.
if (import.meta.main ?? (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) main();
