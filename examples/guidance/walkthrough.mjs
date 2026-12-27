import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { selectRoute } from './selector.mjs';
import { checkReportedChoice } from './reported-choice.mjs';

const readPackFile = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const requestFor = (pack, runId) => ({ releaseId: pack.release.id, decisionId: pack.decision.id, runId });

function routeCase(pack, runId, stateInput, expectedRoute, context) {
  const result = selectRoute(pack, requestFor(pack, runId), stateInput);
  assert.equal(result.scope.supported, true);
  assert.equal(result.scope.buildCoverage, 'not-established');
  assert.equal(result.recommendation.routeId, expectedRoute);
  assert.equal(result.recommendation.status, expectedRoute === null ? 'none' : 'recommended');
  console.log(`  ${context}: ${result.recommendation.label ?? 'No recommendation'}.`);
  return result;
}

console.log('Offline guidance examples');
console.log('Three real-game, written-source cases. Player state is simulated; no installed build or gameplay checked.');

const scholar = readPackFile('cardinal-tower.json');
const door = { 'return-door-passable': true };
console.log(`\n1. ${scholar.release.title} (${scholar.release.platform})`);
const ds2Unknown = routeCase(scholar, 'scholar-save', { runId: 'scholar-save', facts: {} }, 'fort-route', 'Shortcut not confirmed on this run');
assert.equal(ds2Unknown.routes.find((r) => r.id === 'lower-return-door')?.eligibility, 'conditional');
routeCase(scholar, 'scholar-save', { runId: 'scholar-save', facts: door }, 'lower-return-door', 'Door confirmed and evidence intact');
const ds2Withdrawn = routeCase({
  ...scholar,
  support: scholar.support.filter(({ route }) => route !== 'lower-return-door'),
}, 'scholar-save', { runId: 'scholar-save', facts: door }, 'fort-route', 'Door still confirmed, but shortcut evidence withdrawn');
assert.equal(ds2Withdrawn.routes.find((r) => r.id === 'lower-return-door')?.eligibility, 'unsupported');

const replay = readPackFile('ps5-chapter-replay.json');
const chapter = { 'beyond-the-wall-selectable': true };
console.log(`\n2. ${replay.release.title} (${replay.release.platform})`);
routeCase(replay, 'story-save', { runId: 'story-save', facts: chapter }, null, 'Chapter selectable, separate return save unconfirmed');
routeCase(replay, 'story-save', {
  runId: 'story-save',
  facts: { ...chapter, 'separate-story-complete-return-save-confirmed': true },
}, 'chapter-select-beyond-the-wall', 'Both confirmations belong to this playthrough');

const gate = readPackFile('silksong-gate.json');
const cue = readPackFile('silksong-cue.json');
const request = requestFor(gate, 'blind-save');
const currentReport = { runId: request.runId, current: true };
const specificReport = {
  ...currentReport,
  situation: 'post-fight-choice',
  encounterLabel: cue.encounterLabel,
  actionLabels: cue.actionLabels,
};
const escapeTerm = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function buildProtectedLabel(data) {
  const wholeWord = data.wholeWordActionLabelIndexes ?? [];
  assert.ok(Array.isArray(data.actionLabels) && data.actionLabels.length > 0 && Array.isArray(data.extraProtectedTerms) && Array.isArray(wholeWord));
  assert.ok(wholeWord.every((i) => Number.isInteger(i) && i >= 0 && i < data.actionLabels.length));
  const terms = [[data.encounterLabel, false], ...data.actionLabels.map((t, i) => [t, wholeWord.includes(i)]), ...data.extraProtectedTerms.map((t) => [t, false])];
  return new RegExp(terms.map(([t, word]) => { assert.ok(typeof t === 'string' && t.trim()); return word ? `\\b${escapeTerm(t)}\\b` : escapeTerm(t); }).join('|'), 'iu');
}
const protectedLabel = buildProtectedLabel(cue);
const header = `\n3. ${gate.release.title} (${gate.release.platform})`;
if (protectedLabel.test(header)) throw new Error('Silksong blind header contains protected wording.');
console.log(header);
for (const [context, report, expectedStatus] of [
  ['Early in the run', { ...currentReport, situation: 'no-choice' }, 'not-triggered'],
  ['Only one option reported', { ...specificReport, actionLabels: cue.actionLabels.slice(0, 1) }, 'unconfirmed'],
  ['Current choice and encounter confirmed', specificReport, 'warning'],
]) {
  const result = checkReportedChoice(gate, cue, request, report);
  assert.equal(result.status, expectedStatus);
  assert.deepEqual(Object.keys(result).sort(), ['message', 'status']);
  const line = `  ${context}: ${result.message}`;
  if (protectedLabel.test(line)) throw new Error('Silksong blind output contains protected wording.');
  console.log(line);
}

// Silent negative controls: scope mismatches, cross-save isolation, and blind output boundaries.
const unsupportedRelease = selectRoute(
  scholar,
  { releaseId: 'dark-souls-ii-vanilla-ps3', decisionId: scholar.decision.id, runId: 'scholar-save' },
  { runId: 'scholar-save', facts: door },
);
assert.equal(unsupportedRelease.scope.supported, false);
assert.equal(unsupportedRelease.recommendation.status, 'none');
assert.equal(unsupportedRelease.recommendation.routeId, null);
assert.equal(unsupportedRelease.routes.length, 0);

const mismatchedReplay = selectRoute(replay, requestFor(replay, 'story-save'), {
  runs: {
    'story-save': chapter,
    'other-save': { 'separate-story-complete-return-save-confirmed': true },
  },
});
assert.equal(mismatchedReplay.scope.supported, true);
assert.equal(mismatchedReplay.recommendation.status, 'none');
assert.equal(mismatchedReplay.recommendation.routeId, null);
assert.deepEqual(mismatchedReplay.playerState.ignoredOtherRunIds, ['other-save']);

let detailRead = false;
const readDetail = () => {
  detailRead = true;
  return {
    releaseId: gate.release.id,
    decisionId: gate.decision.id,
    routeId: gate.routes[0].id,
    packRevision: gate.revision,
    message: 'Hidden detail',
  };
};

const otherSaveCue = checkReportedChoice(gate, cue, request, { ...specificReport, runId: 'other-save' }, readDetail);
assert.equal(otherSaveCue.status, 'unconfirmed');
assert.deepEqual(Object.keys(otherSaveCue).sort(), ['message', 'status']);
assert.equal(protectedLabel.test(otherSaveCue.message), false);

const customEntered = checkReportedChoice(
  gate,
  cue,
  request,
  { ...currentReport, situation: 'post-fight-choice', encounterLabel: 'CustomEnteredBoss', actionLabels: ['CustomActionOne'] },
  readDetail,
);
assert.equal(customEntered.status, 'unconfirmed');
assert.deepEqual(Object.keys(customEntered).sort(), ['message', 'status']);
assert.equal(customEntered.message.includes('CustomEnteredBoss'), false);
assert.equal(customEntered.message.includes('CustomActionOne'), false);

const blindWarning = checkReportedChoice(gate, cue, request, specificReport, readDetail);
assert.equal(blindWarning.status, 'warning');
assert.deepEqual(Object.keys(blindWarning).sort(), ['message', 'status']);
assert.equal(detailRead, false);

for (const line of [
  '',
  'Same offline selector throughout. No game was run and no external advice service was called.',
  'The Silksong cue still needs verification on an identified PS5 build.',
]) {
  if (protectedLabel.test(line)) throw new Error('Silksong blind output contains protected wording.');
  console.log(line);
}
