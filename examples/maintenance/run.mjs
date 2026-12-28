import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { compareSnapshot } from './compare.mjs';

const WITHDRAWN_SOURCE = 'field-notes';

const REASONS = {
  'claim-missing': 'no evidence listed',
  'definition-incompatible': 'definition not compatible',
  'disputed-membership': 'inclusion disputed',
  'mode-mismatch': 'run uses another mode',
  'mode-unknown': 'mode unknown',
  'mode-unmatched': 'mode not on this list',
  'not-in-mode': 'not part of this mode',
  'objective-unmatched': 'objective not on this list',
  'profile-unmatched': 'profile not matched',
  'reverse-order': 'a later report disagrees',
  'run-unmatched': 'run not matched',
  'scope-unmatched': 'list not matched',
  'source-suspended': 'review suspended',
  'source-withdrawn': 'source withdrawn',
  'unit-not-countable': 'counted size not stated',
  unordered: 'order of reports unclear',
};
const STATUS_TEXT = { denied: 'reported not earned', reported: 'reported' };
const COUNT_TEXT = {
  exact: (value) => `${value} exact`,
  'at-least': (value) => `at least ${value}`,
  estimated: (value) => `about ${value}, estimated`,
  unverified: (value) => `${value} unverified`,
  unknown: () => 'unknown',
};

const reasonText = (code) => REASONS[code] ?? code;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

function createNames(catalog, history) {
  // The requested destination revision supplies the wording; the earlier one covers whatever it no longer has.
  const objectivesOf = ({ definition, objectiveId }) =>
    [definition.to, definition.from].flatMap(({ revisionId }) => {
      const revision = catalog.revisions.find((item) => item.id === revisionId);
      return revision?.objectives.find((item) => item.id === objectiveId) ?? [];
    });
  const labelIn = (result, list, id) =>
    objectivesOf(result)
      .flatMap((objective) => objective[list])
      .find((item) => item.id === id)?.label;
  const sources = new Map(catalog.sources.map((source) => [source.id, source.label]));
  const inScope = (scope, result) =>
    scope.profileId === result.profileId &&
    scope.gameId === catalog.game.id &&
    scope.platform === catalog.platform &&
    scope.listId === catalog.listId;
  return {
    entry: (result, id) => labelIn(result, 'entries', id) ?? 'unlisted entry',
    target: (result, id) => labelIn(result, 'targets', id) ?? 'unlisted status',
    source: (id) => sources.get(id) ?? 'unlisted source',
    objective: (result) => {
      const [objective] = objectivesOf(result);
      if (!objective) return 'Unlisted objective';
      return objective.modes.length > 1 ? `${objective.label} (${result.modeId ?? 'mode unknown'})` : objective.label;
    },
    run: (result) => {
      const scope = history.scopes.find((item) => inScope(item, result));
      const run = scope && history.runs.find((item) => item.scopeId === scope.id && item.id === result.runId);
      return run ? run.label : 'unmatched run';
    },
  };
}

function describeReasons(reasons, result, names) {
  const bySubject = new Map();
  for (const reason of reasons) {
    const subject = reason.sourceId
      ? `${names.source(reason.sourceId)} `
      : reason.entryId
        ? `${names.entry(result, reason.entryId)} `
        : '';
    bySubject.set(subject, (bySubject.get(subject) ?? new Set()).add(reasonText(reason.code)));
  }
  return [...bySubject].map(([subject, phrases]) => `${subject}${[...phrases].join(', ')}`).join('; ');
}

const describeSide = (side, result, names) =>
  side.status === 'supported'
    ? `${side.revisionId} total ${side.total}`
    : `${side.revisionId} total withheld (${describeReasons(side.reasons, result, names)})`;

function describeDefinition(result, names) {
  const { from, to } = result.definition;
  const parts = [
    from.status === 'supported' && to.status === 'supported' && from.unit === to.unit
      ? `${from.total} to ${plural(to.total, to.unit)}`
      : `${describeSide(from, result, names)}; ${describeSide(to, result, names)}`,
  ];
  for (const change of ['added', 'removed']) {
    const ids = result.changes[change] ?? [];
    if (ids.length > 0) parts.push(`${change} ${ids.map((id) => names.entry(result, id)).join(', ')}`);
  }
  return `  ${names.objective(result)}: ${parts.join('; ')}`;
}

// Reports that prove nothing are still named, without wording an unclear one as something that happened.
function describeReport({ state, outcome, event, entryIds }, subject) {
  if (outcome === 'proves-slot' || state === 'unchecked') return [];
  if (outcome === 'denied' && entryIds.length === 1) return [`denial reported for ${subject}, nothing proven`];
  if (outcome === 'denied' || (outcome === 'ambiguous-variant' && state === 'denied')) {
    return [`unclear denial naming ${subject}`];
  }
  if (outcome === 'event-not-qualifying') {
    return [state === 'denied' ? `${subject} reported not ${event}` : `${subject} ${event} only`];
  }
  if (outcome === 'ambiguous-variant') return [`${subject} report unclear, nothing proven`];
  return [`${subject} report not used (${reasonText(outcome)})`];
}

function describeObservations(result, names) {
  const { observations } = result;
  const label = (id) => names.entry(result, id);
  if (observations.status === 'withheld') {
    const kept = observations.reports?.length ?? 0;
    return [
      `run credit withheld (${describeReasons(observations.reasons, result, names)})`,
      ...(kept > 0 ? [`${plural(kept, 'report')} kept, not evaluated`] : []),
    ];
  }
  const parts = [];
  if (observations.slots.length > 0) {
    const slots = observations.slots.map((slot) => `${label(slot.entryId)}${slot.formDisputed ? ' (form unclear)' : ''}`);
    parts.push(`${plural(slots.length, 'slot')} observed (${slots.join(', ')})`);
  } else {
    parts.push(observations.reports.length > 0 ? 'no slot proven' : 'no items recorded');
  }
  for (const slot of observations.conflicts) {
    parts.push(`${label(slot.entryId)} pursuit paused (${reasonText(slot.reason)})`);
  }
  const settled = new Set([...observations.slots, ...observations.conflicts].map((slot) => slot.entryId));
  // A denial is redundant only once every item it could mean is already shown as observed or in conflict.
  const isRedundant = ({ state, outcome, entryIds }) =>
    state === 'denied' && ['denied', 'ambiguous-variant'].includes(outcome) && entryIds.every((id) => settled.has(id));
  const others = observations.reports
    .filter((report) => !isRedundant(report))
    .flatMap((report) => describeReport(report, report.entryIds.map(label).join(' or ') || 'an entry'));
  return [...parts, ...new Set(others)];
}

function describeHistory(result, names) {
  const parts = describeObservations(result, names);
  if (result.progress.status === 'supported' && result.observations.reports.length > 0) {
    const missing = result.progress.unrecorded.map((id) => names.entry(result, id));
    if (missing.length > 0) parts.push(`unrecorded ${missing.join(', ')}`);
  }
  for (const item of result.history.counts ?? []) {
    const value = item.outOf === null ? `${item.count}` : `${item.count}/${item.outOf}`;
    const origin = item.runId === null ? ' (run not stated)' : '';
    parts.push(`${item.revisionId} ${item.unit} count ${COUNT_TEXT[item.certainty](value)}${origin}`);
  }
  const statusName = (item) => `${names.target(result, item.targetId)}${item.kind === 'award' ? ' (profile)' : ''}`;
  for (const item of result.statuses.filter(({ status }) => status !== 'unrecorded')) {
    const text =
      item.status === 'conflict'
        ? `earlier report kept, pursuit paused (${reasonText(item.reason)})`
        : item.status === 'withheld'
          ? `withheld (${reasonText(item.reason)})`
          : STATUS_TEXT[item.status];
    parts.push(`${statusName(item)} ${text}`);
  }
  const silent = result.statuses.filter(({ status }) => status === 'unrecorded').map(statusName);
  if (silent.length > 0) parts.push(`no report of ${silent.join(', ')}`);
  return `  ${names.objective(result)}, ${names.run(result)}: ${parts.join('; ')}`;
}

function describeWithdrawal(current, withdrawal, names) {
  const { sourceId, withdrawn, restored, renewed } = withdrawal;
  const affected = current.map((result, index) => index).filter((index) => !same(current[index], withdrawn[index]));
  const recordsOf = ({ history, observations, statuses }) => ({ history, observations, statuses });
  const kept = affected.every((index) => same(recordsOf(current[index]), recordsOf(withdrawn[index])));
  const lines = [`If ${names.source(sourceId)} is withdrawn (simulated)`];
  for (const index of affected) {
    const { from, to } = withdrawn[index].definition;
    const sides = [from, to].map((side) => describeSide(side, withdrawn[index], names));
    lines.push(`  ${names.objective(withdrawn[index])}: ${sides.join('; ')}`);
  }
  if (affected.length === 0) lines.push('  No comparison depends on it.');
  lines.push(`  Historical counts, observations and statuses: ${kept ? 'unchanged' : 'changed'}; other comparisons unchanged`);
  const isHeld = ({ definition }) => [definition.from, definition.to].some((side) => side.status === 'withheld');
  const heldAgain = affected.length > 0 && affected.every((index) => isHeld(restored[index]));
  lines.push(
    `  Source restored, review still suspended: ${heldAgain ? 'still withheld' : 'no hold'}; ` +
      `after explicit simulated renewal: ${same(renewed, current) ? 'as first shown' : 'differs from first shown'}`,
  );
  return lines;
}

/** Pure: turns structured results into report text. Every number comes from the results passed in. */
export function formatReport({ catalog, history, current, withdrawal }) {
  const names = createNames(catalog, history);
  const pairs = [...new Set(current.map(({ definition }) => `${definition.from.revisionId} to ${definition.to.revisionId}`))];
  return [
    `${catalog.game.title}: checklist update demo (fictional game, synthetic records)`,
    '',
    `Definition changes, ${pairs.join(', ')}`,
    ...new Set(current.map((result) => describeDefinition(result, names))),
    '',
    'Recorded history, kept apart from the definition',
    ...current.map((result) => describeHistory(result, names)),
    '',
    ...describeWithdrawal(current, withdrawal, names),
    '',
    'Takeaway: an update can change the target, but never what was recorded; an unsupported target is withheld, not shrunk.',
    '',
  ].join('\n');
}

/** Compares complete in-memory snapshots that differ only in the state of one source. */
export function buildReport(catalog, history, sourceId = WITHDRAWN_SOURCE, compare = compareSnapshot) {
  const compareWith = (state) =>
    compare({
      catalog: {
        ...catalog,
        sources: catalog.sources.map((source) => (source.id === sourceId ? { ...source, ...state } : source)),
      },
      history,
    });
  return {
    catalog,
    history,
    current: compare({ catalog, history }),
    withdrawal: {
      sourceId,
      withdrawn: compareWith({ availability: 'withdrawn' }),
      restored: compareWith({ availability: 'available', review: 'suspended' }),
      renewed: compareWith({ availability: 'available', review: 'accepted' }),
    },
  };
}

function main() {
  const readFixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
  try {
    process.stdout.write(formatReport(buildReport(readFixture('catalog.json'), readFixture('history.json'))));
  } catch (error) {
    // Validation messages hold fixed text only; anything else is reported without its details.
    process.stderr.write(`${error?.name === 'ChecklistInputError' ? error.message : 'Demo could not run.'}\n`);
    process.exitCode = 1;
  }
}

// The path comparison covers Node.js releases without import.meta.main.
if (import.meta.main ?? (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) main();
