import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { selectRoute } from './selector.mjs';

const fixturesDir = new URL('./fixtures/', import.meta.url);
const readFixture = (name) => readFileSync(new URL(name, fixturesDir));
const digest = (value) => createHash('sha256').update(value).digest('hex');
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function recordPin(catalog, record) {
  const refs = record?.references;
  if (!Array.isArray(refs) || refs.length === 0 || !isPlainObject(catalog?.sources)
      || refs.some((id) => typeof id !== 'string' || !Object.hasOwn(catalog.sources, id))) {
    return null;
  }
  return digest(JSON.stringify([record, refs.map((id) => catalog.sources[id])]));
}

function isApprovedDraftDigest(review, rawBytes) {
  const pins = review?.draftSha256;
  if (!isPlainObject(pins)) return false;
  const actual = digest(rawBytes);
  return [pins.lf, pins.crlf].some((pin) => typeof pin === 'string' && pin.length > 0 && pin === actual);
}

function inspect(draftBytes, catalog, review, request, state) {
  const draft = JSON.parse(draftBytes);
  const admitted = draft.status === 'draft'
    && draft.releaseId === catalog.release.id
    && draft.decisionId === catalog.decision.id
    && isPlainObject(review)
    && review.mode === 'simulated-maintainer-review'
    && review.disposition === 'admit-for-offline-example'
    && isApprovedDraftDigest(review, draftBytes);

  // Compare each record against baseline pins stored once in the receipt.
  const approved = admitted ? catalog.records.filter((record) => {
    if (record.status !== 'written-source-support'
        || record.release !== catalog.release.id
        || record.decision !== catalog.decision.id) {
      return false;
    }
    const pin = recordPin(catalog, record);
    return pin !== null
      && isPlainObject(review.recordPins)
      && Object.hasOwn(review.recordPins, record.id)
      && review.recordPins[record.id] === pin;
  }) : [];

  const result = selectRoute({
    revision: catalog.revision,
    status: 'written-source-example',
    release: catalog.release,
    decision: catalog.decision,
    sources: catalog.sources,
    routes: [draft.route],
    support: approved.filter(({ kind }) => kind === 'route-support'),
  }, request, state);
  assert.equal(result.scope.buildCoverage, 'not-established');
  if (!result.scope.supported) {
    return { outcome: 'unsupported-scope', routeId: null, recommendation: null, independentNote: null };
  }

  return {
    outcome: !admitted ? 'unreviewed' : result.routes[0].eligibility,
    routeId: result.recommendation.routeId,
    recommendation: result.recommendation.label,
    independentNote: approved.find(({ kind }) => kind === 'context-note')?.message ?? null,
  };
}

const draftBytes = readFixture('silksong-draft.json');
const draft = JSON.parse(draftBytes);
const catalog = JSON.parse(readFixture('silksong-evidence.json'));
const review = JSON.parse(readFixture('silksong-review.json'));
const request = { releaseId: catalog.release.id, decisionId: catalog.decision.id, runId: 'phantom-save' };
const state = {
  runId: request.runId,
  facts: {
    'act-2-confirmed': true,
    'phantom-entry-confirmed': true,
    'grand-gate-open': false,
    'needolin-acquired': true,
    'five-bellshrines-rung': true,
  },
};

function withoutFact(fact) {
  const facts = { ...state.facts };
  delete facts[fact];
  return facts;
}

function withFact(fact, value) {
  return { ...state.facts, [fact]: value };
}

const expectedRouteId = 'return-for-last-judge';
const expectedLabel = draft.route.label;
const expectedNote = catalog.records.find((record) => record.id === 'caravan-dependency')?.message;
assert.equal(draft.route.id, expectedRouteId);
assert.ok(typeof expectedLabel === 'string' && expectedLabel.length > 0);
assert.ok(typeof expectedNote === 'string' && expectedNote.length > 0);

function revise(id, changes) {
  return { ...catalog, records: catalog.records.map((record) => record.id === id ? { ...record, ...changes } : record) };
}

const cases = [
  {
    title: 'Draft with no review receipt',
    receipt: null,
    expected: { outcome: 'unreviewed', routeId: null, recommendation: null, independentNote: null },
  },
  {
    title: 'Simulated review on current evidence',
    expected: { outcome: 'eligible', routeId: expectedRouteId, recommendation: expectedLabel, independentNote: expectedNote },
  },
  {
    title: 'Bellshrine confirmation absent',
    state: { runId: request.runId, facts: withoutFact('five-bellshrines-rung') },
    expected: { outcome: 'conditional', routeId: null, recommendation: null, independentNote: expectedNote },
  },
  {
    title: 'Bellshrines explicitly incomplete',
    state: { runId: request.runId, facts: withFact('five-bellshrines-rung', false) },
    expected: { outcome: 'blocked', routeId: null, recommendation: null, independentNote: expectedNote },
  },
  {
    title: 'Needolin confirmation absent',
    state: { runId: request.runId, facts: withoutFact('needolin-acquired') },
    expected: { outcome: 'conditional', routeId: null, recommendation: null, independentNote: expectedNote },
  },
  {
    title: 'Needolin explicitly unavailable',
    state: { runId: request.runId, facts: withFact('needolin-acquired', false) },
    expected: { outcome: 'blocked', routeId: null, recommendation: null, independentNote: expectedNote },
  },
  {
    title: 'Bellshrine confirmation only on another save',
    state: {
      runs: {
        [request.runId]: withoutFact('five-bellshrines-rung'),
        'other-save': { 'five-bellshrines-rung': true },
      },
    },
    expected: { outcome: 'conditional', routeId: null, recommendation: null, independentNote: expectedNote },
  },
  { title: 'Return evidence withdrawn; same save state', evidence: revise('later-return', { status: 'withdrawn' }), expected: { outcome: 'unsupported', routeId: null, recommendation: null, independentNote: expectedNote } },
  { title: 'Return evidence revised but still listed', evidence: revise('later-return', { revision: 'return-r3' }), expected: { outcome: 'unsupported', routeId: null, recommendation: null, independentNote: expectedNote } },
  {
    title: 'Referenced source locator changed without a revision bump',
    evidence: {
      ...catalog,
      sources: {
        ...catalog.sources,
        'return-guide': { ...catalog.sources['return-guide'], section: 'Changed locator' },
      },
    },
    expected: { outcome: 'unsupported', routeId: null, recommendation: null, independentNote: expectedNote },
  },
  {
    title: 'Secondary supporting source changed without a revision bump',
    evidence: {
      ...catalog,
      sources: {
        ...catalog.sources,
        'patch-3-notes': { ...catalog.sources['patch-3-notes'], section: 'Changed note locator' },
      },
    },
    expected: { outcome: 'unsupported', routeId: null, recommendation: null, independentNote: expectedNote },
  },
  { title: 'Only the independent note changed', evidence: revise('caravan-dependency', { message: 'Changed context note.' }), expected: { outcome: 'eligible', routeId: expectedRouteId, recommendation: expectedLabel, independentNote: null } },
  {
    title: 'Draft edited after review',
    changedDraft: Buffer.from(JSON.stringify({
      ...draft,
      route: { ...draft.route, label: 'A changed recommendation.' },
    })),
    expected: { outcome: 'unreviewed', routeId: null, recommendation: null, independentNote: null },
  },
  {
    title: 'Confirmations only on another save',
    state: { runId: 'other-save', facts: state.facts },
    expected: { outcome: 'conditional', routeId: null, recommendation: null, independentNote: expectedNote },
  },
  {
    title: 'Requested edition does not match',
    scope: { releaseId: 'hollow-knight-silksong-steam' },
    expected: { outcome: 'unsupported-scope', routeId: null, recommendation: null, independentNote: null },
  },
  {
    title: 'Requested verified build',
    scope: { requireVerifiedBuild: true },
    expected: { outcome: 'unsupported-scope', routeId: null, recommendation: null, independentNote: null },
  },
];

console.log('=== Silksong: one claim from draft to withdrawal ===');
console.log('Illustrative authored draft and simulated maintainer review. Variations run in memory; no build or gameplay was checked.');
for (const test of cases) {
  const result = inspect(
    test.changedDraft ?? draftBytes,
    test.evidence ?? catalog,
    test.receipt === null ? null : review,
    { ...request, ...test.scope },
    test.state ?? state,
  );
  assert.deepEqual(result, test.expected, test.title);
  console.log(`${test.title}: ${result.outcome}. ${result.recommendation ?? 'No route recommended.'}`);
  if (result.independentNote) {
    console.log(`  Still supported, separately: ${result.independentNote}`);
  }
}
// Silent in-memory controls: LF/CRLF baseline byte pins and one-byte valid JSON drift.
const draftLf = Buffer.from(draftBytes.toString('utf8').replace(/\r\n/g, '\n'));
const draftCrlf = Buffer.from(draftLf.toString('utf8').replace(/\n/g, '\r\n'));
assert.equal(draftLf.length, 786);
assert.equal(draftCrlf.length, 804);
const oneByteDraft = Buffer.from(draftLf);
const labelPos = oneByteDraft.indexOf('"Return');
assert.ok(labelPos >= 0);
oneByteDraft[labelPos + 1] = 0x72;
assert.equal(oneByteDraft.length, draftLf.length);
assert.equal(oneByteDraft.filter((b, i) => b !== draftLf[i]).length, 1);
JSON.parse(oneByteDraft);
const eligible = { outcome: 'eligible', routeId: expectedRouteId, recommendation: expectedLabel, independentNote: expectedNote };
assert.deepEqual(inspect(draftLf, catalog, review, request, state), eligible, 'LF baseline control');
assert.deepEqual(inspect(draftCrlf, catalog, review, request, state), eligible, 'CRLF baseline control');
assert.deepEqual(inspect(oneByteDraft, catalog, review, request, state),
  { outcome: 'unreviewed', routeId: null, recommendation: null, independentNote: null }, 'One-byte drift control');
console.log(`Summary: ${cases.length} cases passed. Missing or blocked prerequisites apply only to this documented route, not a lockout or restart.`);
console.log('Digests check drift only; they prove neither factual accuracy nor authenticated approval.');
