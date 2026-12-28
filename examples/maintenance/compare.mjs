// Pure comparison of two explicit checklist revisions. No I/O, clock, randomness or input mutation.

const AVAILABILITY = ['available', 'withdrawn'];
const REVIEW = ['accepted', 'suspended'];
const STANCES = ['include', 'exclude'];
const DISPUTES = ['open', 'resolved'];
const TARGET_KINDS = ['award', 'reward', 'completion'];
const OBSERVATION_STATES = ['reported', 'denied', 'unchecked'];
const REPORT_STATES = ['reported', 'denied'];
const CERTAINTIES = ['exact', 'at-least', 'estimated', 'unverified', 'unknown'];
const TIMING_BASES = ['event', 'live', 'backfill', 'unknown'];

/** Carries a fixed code and area only, so rejected input is never echoed. */
export class ChecklistInputError extends Error {
  constructor(code, area) {
    super(`Checklist input rejected: ${code} in ${area}.`);
    this.name = 'ChecklistInputError';
    this.code = code;
    this.area = area;
  }
}

// ---- Validation -----------------------------------------------------------

const reject = (code, area) => {
  throw new ChecklistInputError(code, area);
};
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const scopedKey = (...parts) => JSON.stringify(parts);

function record(value, area) {
  if (!isRecord(value)) reject('malformed-input', area);
  return value;
}

function records(value, area) {
  // Spreading turns holes into undefined, which every() alone would skip.
  if (!Array.isArray(value) || ![...value].every(isRecord)) reject('malformed-input', area);
  return value;
}

function text(value, area) {
  if (typeof value !== 'string' || value.trim() === '') reject('malformed-input', area);
  return value;
}

function textOrNull(value, area) {
  return value === null ? null : text(value, area);
}

function unique(values, area) {
  if (new Set(values).size !== values.length) reject('duplicate-id', area);
  return new Set(values);
}

function texts(value, area, { allowEmpty = false } = {}) {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) reject('malformed-input', area);
  for (const item of value) text(item, area);
  return unique(value, area);
}

function known(value, allowed, area) {
  if (!allowed.has(text(value, area))) reject('dangling-reference', area);
}

function status(value, allowed, area) {
  if (!allowed.includes(value)) reject('invalid-status', area);
}

function uniqueIds(items, area) {
  return unique(items.map((item) => text(item.id, area)), area);
}

function validateEntry(entry, objectiveModes, eventNames, sourceIds) {
  text(entry.label, 'catalog entries');
  text(entry.unit, 'catalog entries');
  for (const modeId of texts(entry.modes, 'catalog entries')) known(modeId, objectiveModes, 'catalog entries');
  texts(entry.occurrences, 'catalog entries');
  if (entry.dispute !== undefined) status(entry.dispute, DISPUTES, 'catalog disputes');
  if (records(entry.forms, 'catalog forms').length === 0) reject('malformed-input', 'catalog forms');
  for (const form of entry.forms) {
    text(form.id, 'catalog forms');
    texts(form.aliases, 'catalog forms', { allowEmpty: true });
    for (const name of texts(form.qualifyingEvents, 'catalog forms')) known(name, eventNames, 'catalog forms');
  }
  for (const claim of records(entry.claims, 'catalog claims')) {
    text(claim.id, 'catalog claims');
    status(claim.stance, STANCES, 'catalog claims');
    for (const sourceId of texts(claim.sourceIds, 'catalog claims')) known(sourceId, sourceIds, 'catalog claims');
  }
}

// A name may lead to one form only within a revision and mode, whichever objective holds it.
function validateFormNames(revision) {
  const entries = revision.objectives.flatMap((objective) => objective.entries);
  unique(entries.flatMap((entry) => entry.forms.map((form) => form.id)), 'catalog forms');
  const owners = new Map();
  for (const entry of entries) {
    for (const modeId of entry.modes) {
      for (const form of entry.forms) {
        for (const name of new Set([form.id, ...form.aliases])) {
          const key = scopedKey(modeId, name);
          if (owners.has(key)) reject('ambiguous-alias', 'catalog forms');
          owners.set(key, form.id);
        }
      }
    }
  }
}

// A shared status target keeps its kind across a pair, so a run's token can never be read as a profile award.
function validateSharedTargets(catalog, { fromRevisionId, toRevisionId }) {
  for (const objective of catalog.revisions.find((revision) => revision.id === fromRevisionId).objectives) {
    const later = findObjective(catalog, toRevisionId, objective.id)?.targets ?? [];
    for (const target of objective.targets) {
      const match = later.find((item) => item.id === target.id);
      if (match && match.kind !== target.kind) reject('inconsistent-target-kind', 'catalog targets');
    }
  }
}

function validateCatalog(catalog) {
  record(catalog, 'catalog');
  text(record(catalog.game, 'catalog game').id, 'catalog game');
  text(catalog.game.title, 'catalog game');
  text(catalog.platform, 'catalog');
  text(catalog.listId, 'catalog');
  const modes = texts(catalog.modes, 'catalog modes');
  const eventNames = texts(catalog.events, 'catalog events');

  const sourceIds = uniqueIds(records(catalog.sources, 'catalog sources'), 'catalog sources');
  for (const source of catalog.sources) {
    text(source.label, 'catalog sources');
    status(source.availability, AVAILABILITY, 'catalog sources');
    status(source.review, REVIEW, 'catalog sources');
  }

  const revisionIds = uniqueIds(records(catalog.revisions, 'catalog revisions'), 'catalog revisions');
  for (const revision of catalog.revisions) {
    uniqueIds(records(revision.objectives, 'catalog objectives'), 'catalog objectives');
    for (const objective of revision.objectives) {
      text(objective.label, 'catalog objectives');
      text(objective.unit, 'catalog objectives');
      const objectiveModes = texts(objective.modes, 'catalog objectives');
      for (const modeId of objectiveModes) known(modeId, modes, 'catalog objectives');
      uniqueIds(records(objective.targets, 'catalog targets'), 'catalog targets');
      for (const target of objective.targets) {
        text(target.label, 'catalog targets');
        status(target.kind, TARGET_KINDS, 'catalog targets');
      }
      uniqueIds(records(objective.entries, 'catalog entries'), 'catalog entries');
      for (const entry of objective.entries) validateEntry(entry, objectiveModes, eventNames, sourceIds);
      uniqueIds(objective.entries.flatMap((entry) => entry.claims), 'catalog claims');
    }
    validateFormNames(revision);
  }

  const pairs = records(catalog.pairs, 'catalog pairs');
  for (const pair of pairs) {
    known(pair.fromRevisionId, revisionIds, 'catalog pairs');
    known(pair.toRevisionId, revisionIds, 'catalog pairs');
  }
  unique(pairs.map((pair) => scopedKey(pair.fromRevisionId, pair.toRevisionId)), 'catalog pairs');
  for (const pair of pairs) validateSharedTargets(catalog, pair);
}

function validateTiming(timing, area) {
  record(timing, area);
  status(timing.basis, TIMING_BASES, area);
  const step = (value) => {
    if (!Number.isSafeInteger(value) || value < 0) reject('invalid-timing', area);
  };
  if (timing.basis === 'event') step(timing.at);
  if (timing.basis === 'live' || timing.basis === 'backfill') step(timing.capturedAt);
  if (timing.basis === 'backfill' && timing.at !== undefined) {
    step(timing.at);
    if (timing.at > timing.capturedAt) reject('invalid-timing', area);
  }
}

function validateCount(count) {
  const area = 'history counts';
  text(count.unit, area);
  status(count.certainty, CERTAINTIES, area);
  const whole = (value) => Number.isSafeInteger(value) && value >= 0;
  if (count.outOf !== null && !(whole(count.outOf) && count.outOf > 0)) reject('invalid-count', area);
  if (count.certainty === 'unknown') {
    if (count.count !== null) reject('invalid-count', area);
  } else if (!whole(count.count) || (count.outOf !== null && count.count > count.outOf)) {
    reject('invalid-count', area);
  }
}

function validateHistory(history, catalog) {
  record(history, 'history');
  const modes = new Set(catalog.modes);
  const eventNames = new Set(catalog.events);
  const scopeIds = uniqueIds(records(history.scopes, 'history scopes'), 'history scopes');
  for (const scope of history.scopes) {
    for (const field of ['gameId', 'platform', 'listId', 'profileId']) text(scope[field], 'history scopes');
  }
  unique(
    history.scopes.map((scope) => scopedKey(scope.gameId, scope.platform, scope.listId, scope.profileId)),
    'history scopes',
  );

  for (const run of records(history.runs, 'history runs')) {
    text(run.id, 'history runs');
    text(run.label, 'history runs');
    known(run.scopeId, scopeIds, 'history runs');
    if (run.modeId !== null) known(run.modeId, modes, 'history runs');
  }
  const runKeys = unique(history.runs.map((run) => scopedKey(run.scopeId, run.id)), 'history runs');

  // Records for another game, platform or list are kept, but this catalog cannot resolve their objectives.
  const describedScopes = new Set(
    history.scopes.filter((scope) => inCatalogScope(scope, catalog)).map((scope) => scope.id),
  );
  const locate = (item, area) => {
    known(item.scopeId, scopeIds, area);
    if (item.runId !== null && !runKeys.has(scopedKey(item.scopeId, text(item.runId, area)))) {
      reject('dangling-reference', area);
    }
    text(item.revisionId, area);
    text(item.objectiveId, area);
    if (!describedScopes.has(item.scopeId)) return null;
    return findObjective(catalog, item.revisionId, item.objectiveId) ?? reject('dangling-reference', area);
  };

  uniqueIds(records(history.observations, 'history observations'), 'history observations');
  for (const observation of history.observations) {
    const area = 'history observations';
    text(observation.runId, area);
    const objective = locate(observation, area);
    if (observation.modeId !== null) known(observation.modeId, modes, area);
    known(observation.event, eventNames, area);
    status(observation.state, OBSERVATION_STATES, area);
    validateTiming(observation.timing, area);
    if (records(observation.candidates, area).length === 0) reject('malformed-input', area);
    for (const candidate of observation.candidates) {
      text(candidate.ref, area);
      text(candidate.occurrence, area);
      const resolves = (entry) =>
        entry.occurrences.includes(candidate.occurrence) && entry.forms.some((form) => namesForm(form, candidate.ref));
      if (objective && !objective.entries.some(resolves)) reject('dangling-reference', area);
    }
  }

  uniqueIds(records(history.counts, 'history counts'), 'history counts');
  for (const count of history.counts) {
    locate(count, 'history counts');
    if (count.modeId !== null) known(count.modeId, modes, 'history counts');
    validateCount(count);
  }

  uniqueIds(records(history.statusReports, 'history status reports'), 'history status reports');
  for (const report of history.statusReports) {
    const area = 'history status reports';
    const objective = locate(report, area);
    text(report.targetId, area);
    status(report.state, REPORT_STATES, area);
    validateTiming(report.timing, area);
    if (!objective) continue;
    const target = objective.targets.find((item) => item.id === report.targetId);
    if (!target) reject('dangling-reference', area);
    // Awards belong to a profile; rewards and completion marks belong to one run.
    if ((target.kind === 'award') !== (report.runId === null)) reject('malformed-input', area);
  }

  uniqueIds(records(history.requests, 'history requests'), 'history requests');
  for (const request of history.requests) {
    const area = 'history requests';
    for (const field of ['gameId', 'platform', 'listId', 'profileId', 'objectiveId']) text(request[field], area);
    textOrNull(request.runId, area);
    textOrNull(request.modeId, area);
    const supported = catalog.pairs.some(
      (pair) => pair.fromRevisionId === request.fromRevisionId && pair.toRevisionId === request.toRevisionId,
    );
    if (!supported) reject('unsupported-revision-pair', area);
  }
}

// ---- Shared lookups -------------------------------------------------------

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (values) => [...new Set(values)].sort(byText);
const byId = (a, b) => byText(a.id, b.id);
const inCatalogScope = (item, catalog) =>
  item.gameId === catalog.game.id && item.platform === catalog.platform && item.listId === catalog.listId;
const findObjective = (catalog, revisionId, objectiveId) =>
  catalog.revisions.find((item) => item.id === revisionId)?.objectives.find((item) => item.id === objectiveId);
const namesForm = (form, name) => form.id === name || form.aliases.includes(name);

// ---- Definition -----------------------------------------------------------

function assessEntry(entry, objective, sources) {
  const reasons = [];
  const stances = new Set(entry.claims.map((claim) => claim.stance));
  // Opposing claims stay a dispute whatever their support; an open dispute also outlives a removed claim.
  const disputed = entry.dispute === 'open' || stances.size > 1;
  if (disputed) reasons.push({ code: 'disputed-membership', entryId: entry.id });
  if (entry.claims.length === 0) reasons.push({ code: 'claim-missing', entryId: entry.id });
  for (const claim of [...entry.claims].sort(byId)) {
    for (const sourceId of sorted(claim.sourceIds)) {
      const source = sources.get(sourceId);
      const code =
        source.availability === 'withdrawn'
          ? 'source-withdrawn'
          : source.review === 'suspended'
            ? 'source-suspended'
            : null;
      if (code) reasons.push({ code, entryId: entry.id, claimId: claim.id, stance: claim.stance, sourceId });
    }
  }
  const membership = disputed
    ? 'disputed'
    : reasons.length > 0
      ? 'unsupported'
      : stances.has('include')
        ? 'included'
        : 'excluded';
  if (membership !== 'excluded' && entry.unit !== objective.unit) {
    reasons.push({ code: 'unit-not-countable', entryId: entry.id });
  }
  return { membership, unit: entry.unit, reasons };
}

function assessDefinition(objective, revisionId, modeId, scopeMatches, sources) {
  const hold = !scopeMatches
    ? 'scope-unmatched'
    : !objective
      ? 'objective-unmatched'
      : modeId === null
        ? 'mode-unknown'
        : !objective.modes.includes(modeId)
          ? 'mode-unmatched'
          : null;
  if (hold) return { entries: null, view: { revisionId, status: 'withheld', reasons: [{ code: hold }] } };

  const entries = new Map();
  for (const entry of [...objective.entries].sort(byId)) {
    if (entry.modes.includes(modeId)) entries.set(entry.id, assessEntry(entry, objective, sources));
  }
  const reasons = [...entries.values()].flatMap((entry) => entry.reasons);
  if (reasons.length > 0) return { entries, view: { revisionId, status: 'withheld', unit: objective.unit, reasons } };
  const idsWith = (membership) => [...entries].filter(([, entry]) => entry.membership === membership).map(([id]) => id);
  const members = idsWith('included');
  return {
    entries,
    view: {
      revisionId,
      status: 'supported',
      unit: objective.unit,
      total: members.length,
      members,
      excluded: idsWith('excluded'),
    },
  };
}

function compareDefinitions(from, to) {
  const reasons = [from, to]
    .filter((side) => side.view.status === 'withheld')
    .map((side) => ({ code: 'definition-withheld', revisionId: side.view.revisionId }));
  if (!from.entries || !to.entries) return { status: 'withheld', reasons };

  const lists = { shared: [], added: [], removed: [] };
  for (const entryId of sorted([...from.entries.keys(), ...to.entries.keys()])) {
    const before = from.entries.get(entryId);
    const after = to.entries.get(entryId);
    if (before && after && before.unit !== after.unit) {
      reasons.push({ code: 'identity-unit-changed', entryId });
      continue;
    }
    const wasIn = before?.membership === 'included';
    const wasOut = !before || before.membership === 'excluded';
    const isIn = after?.membership === 'included';
    const isOut = !after || after.membership === 'excluded';
    if (wasIn && isIn) lists.shared.push(entryId);
    if (wasOut && isIn) lists.added.push(entryId);
    if (wasIn && isOut) lists.removed.push(entryId);
  }
  if (reasons.length === 0) return { status: 'supported', ...lists };
  // A held comparison lists only what is individually supported; a missing list means "not established".
  const supported = Object.fromEntries(Object.entries(lists).filter(([, ids]) => ids.length > 0));
  return { status: 'held', reasons, ...supported };
}

// ---- History --------------------------------------------------------------

// The simulated step a report speaks about. Capture time orders live reports only.
function orderOf(timing) {
  if (timing.basis === 'event') return timing.at;
  if (timing.basis === 'live') return timing.capturedAt;
  if (timing.basis === 'backfill') return timing.at ?? null;
  return null;
}
const isBefore = (a, b) => a !== null && b !== null && a < b;

// A denial touches a report when they share any possible reading. One that is not reliably older than a report it
// touches stays open for every report it touches, so neither an unclear nor a repeated report can clear the conflict.
// A report stands when no open denial touches it.
function settle(claims, denials) {
  const touches = (denial, claim) => claim.keys.some((key) => denial.keys.includes(key));
  const against = (claim) =>
    denials.filter((denial) => touches(denial, claim) && !isBefore(denial.order, claim.order));
  const open = claims.flatMap(against);
  if (claims.some((claim) => !open.some((denial) => touches(denial, claim)))) return { status: 'reported' };
  const reversed = claims.some((claim) => against(claim).some((denial) => isBefore(claim.order, denial.order)));
  return { status: 'conflict', reason: reversed ? 'reverse-order' : 'unordered', pursuitPaused: true };
}

function matchRun(request, scopeMatches, objective, history) {
  const scope = scopeMatches
    ? history.scopes.find((item) =>
        ['gameId', 'platform', 'listId', 'profileId'].every((field) => item[field] === request[field]),
      )
    : undefined;
  const run = scope && history.runs.find((item) => item.scopeId === scope.id && item.id === request.runId);
  const hold = !scopeMatches
    ? 'scope-unmatched'
    : !objective
      ? 'objective-unmatched'
      : !scope
        ? 'profile-unmatched'
        : !run
          ? 'run-unmatched'
          : request.modeId === null || run.modeId === null
            ? 'mode-unknown'
            : !objective.modes.includes(request.modeId)
              ? 'mode-unmatched'
              : run.modeId !== request.modeId
                ? 'mode-mismatch'
                : null;
  return { scope, run, hold };
}

// Reads one candidate through the definition it was recorded under, then through the target definition.
function readCandidate(candidate, observation, recorded, target, modeId) {
  const find = (objective, matchesEntry, name) => {
    for (const entry of objective.entries) {
      const usable = entry.modes.includes(modeId) && entry.occurrences.includes(candidate.occurrence);
      const form = usable && matchesEntry(entry) ? entry.forms.find((item) => namesForm(item, name)) : undefined;
      if (form) return { entry, form };
    }
    return null;
  };
  const source = find(recorded, () => true, candidate.ref);
  if (!source) {
    // Still names what it refers to in another mode, so the alternative is not lost.
    const named = recorded.entries.filter(
      ({ occurrences, forms }) =>
        occurrences.includes(candidate.occurrence) && forms.some((form) => namesForm(form, candidate.ref)),
    );
    return { outcome: 'not-in-mode', entryIds: named.map((item) => item.id) };
  }
  const { entry } = source;
  const goal = find(target, (item) => item.id === entry.id && item.unit === entry.unit, source.form.id);
  if (!goal) return { outcome: 'definition-incompatible', entryId: entry.id };
  const qualifies = [source.form, goal.form].every((form) => form.qualifyingEvents.includes(observation.event));
  if (!qualifies) return { outcome: 'event-not-qualifying', entryId: entry.id };
  return {
    outcome: 'proves-slot',
    entryId: entry.id,
    formId: source.form.id,
    slot: scopedKey(entry.id, candidate.occurrence),
    // Reports are matched by the target's form ID; formId keeps the name the report was recorded under.
    key: scopedKey(entry.id, candidate.occurrence, goal.form.id),
  };
}

function readObservation(observation, catalog, target, modeId) {
  const recorded = findObjective(catalog, observation.revisionId, observation.objectiveId);
  const readings = observation.candidates.map((item) => readCandidate(item, observation, recorded, target, modeId));
  const proving = readings.filter((item) => item.outcome === 'proves-slot');
  const slots = new Set(proving.map((item) => item.slot));
  const outcomes = sorted(readings.map((item) => item.outcome));
  const outcome =
    observation.modeId !== modeId
      ? 'mode-mismatch'
      : observation.state === 'unchecked'
        ? 'unrecorded'
        : observation.state === 'denied' && proving.length === readings.length
          ? 'denied'
          : proving.length === readings.length && slots.size === 1
            ? 'proves-slot'
            : outcomes.length === 1 && proving.length === 0
              ? outcomes[0]
              : 'ambiguous-variant';
  return {
    outcome,
    entryIds: sorted(readings.flatMap((item) => item.entryIds ?? item.entryId)),
    formIds: sorted(proving.map((item) => item.formId)),
    keys: proving.map((item) => item.key),
    order: orderOf(observation.timing),
  };
}

function readObservations(request, match, catalog, history, target) {
  if (!match.run) return { status: 'withheld', reasons: [{ code: match.hold }] };
  // A matched run keeps its reports even when the target revision no longer has the objective.
  const hold = match.hold ?? (target ? null : 'objective-unmatched');
  const rows = history.observations
    .filter(
      (item) =>
        item.scopeId === match.scope.id &&
        item.runId === match.run.id &&
        item.objectiveId === request.objectiveId &&
        [request.fromRevisionId, request.toRevisionId].includes(item.revisionId),
    )
    .sort(byId)
    .map((item) => ({ item, reading: hold ? null : readObservation(item, catalog, target, request.modeId) }));
  const reports = rows.map(({ item, reading }) => ({
    observationId: item.id,
    revisionId: item.revisionId,
    event: item.event,
    state: item.state,
    outcome: reading ? reading.outcome : 'not-evaluated',
    entryIds: reading ? reading.entryIds : [],
  }));
  if (hold) return { status: 'withheld', reasons: [{ code: hold }], reports };

  const proofs = rows.filter(({ reading }) => reading.outcome === 'proves-slot');
  // Conflicts use every qualifying reading of a denial, even of one too unclear to be attributed to an item.
  const denials = rows
    .filter(({ item, reading }) => item.state === 'denied' && reading.outcome !== 'mode-mismatch')
    .map(({ reading }) => ({ keys: reading.keys, order: reading.order }));
  const slots = [];
  const conflicts = [];
  for (const entryId of sorted(proofs.map(({ reading }) => reading.entryIds[0]))) {
    const own = proofs.filter(({ reading }) => reading.entryIds[0] === entryId);
    const verdict = settle(own.map(({ reading }) => reading), denials);
    const slot = {
      entryId,
      observationIds: own.map(({ item }) => item.id),
      formIds: sorted(own.flatMap(({ reading }) => (reading.formIds.length === 1 ? reading.formIds : []))),
      formDisputed: own.some(({ reading }) => reading.formIds.length > 1),
    };
    if (verdict.status === 'reported') slots.push(slot);
    else conflicts.push({ ...slot, reason: verdict.reason, pursuitPaused: verdict.pursuitPaused });
  }
  return { status: 'evaluated', slots, conflicts, reports };
}

function readProgress(definition, observations) {
  const reasons = [];
  if (definition.status === 'withheld') {
    reasons.push({ code: 'definition-withheld', revisionId: definition.revisionId });
  }
  if (observations.status === 'withheld') reasons.push(...observations.reasons);
  if (reasons.length > 0) return { status: 'withheld', reasons };
  const seen = new Set(observations.slots.map((slot) => slot.entryId));
  const paused = new Set(observations.conflicts.map((slot) => slot.entryId));
  const open = definition.members.filter((id) => !seen.has(id) && !paused.has(id));
  // Only a denial that names one item is attributed to it. It does not mean the item is out of reach.
  const denials = observations.reports.filter((item) => item.outcome === 'denied' && item.entryIds.length === 1);
  const deniedIds = new Set(denials.map((item) => item.entryIds[0]));
  const denied = open.filter((id) => deniedIds.has(id));
  return {
    status: 'supported',
    recorded: definition.members.filter((id) => seen.has(id)),
    conflicted: definition.members.filter((id) => paused.has(id)),
    ...(denied.length > 0 ? { denied } : {}),
    unrecorded: open.filter((id) => !deniedIds.has(id)),
  };
}

const appliesToRequest = (item, request, match) =>
  item.scopeId === match.scope.id &&
  item.objectiveId === request.objectiveId &&
  [request.fromRevisionId, request.toRevisionId].includes(item.revisionId) &&
  (item.runId === null || item.runId === match.run?.id);

// Counts are passed through as reported. They are never merged, converted to items or measured against a new total.
function readCounts(request, match, history) {
  if (!match.scope) return { status: 'withheld', reasons: [{ code: match.hold }] };
  const counts = history.counts
    .filter((item) => appliesToRequest(item, request, match))
    .filter((item) => item.modeId === null || request.modeId === null || item.modeId === request.modeId)
    .sort(byId)
    .map(({ id, runId, modeId, revisionId, unit, certainty, count, outOf }) => ({
      countId: id,
      runId,
      modeId,
      revisionId,
      unit,
      certainty,
      count,
      outOf,
    }));
  return { status: counts.length > 0 ? 'reported' : 'unrecorded', counts };
}

function readStatus(target, request, match, history) {
  const base = { targetId: target.id, kind: target.kind };
  if (!match.scope) return { ...base, status: 'withheld', reason: match.hold };
  const rows = history.statusReports
    .filter((item) => item.targetId === target.id && appliesToRequest(item, request, match))
    .filter((item) => item.runId === null || !match.hold)
    .sort(byId);
  const reports = rows.map((item) => ({ reportId: item.id, state: item.state, revisionId: item.revisionId }));
  if (rows.length === 0) {
    const runBound = target.kind !== 'award' && match.hold;
    return runBound ? { ...base, status: 'withheld', reason: match.hold } : { ...base, status: 'unrecorded', reports };
  }
  const asClaims = (state) =>
    rows.filter((item) => item.state === state).map((item) => ({ keys: [target.id], order: orderOf(item.timing) }));
  const claims = asClaims('reported');
  if (claims.length === 0) return { ...base, status: 'denied', reports };
  return { ...base, ...settle(claims, asClaims('denied')), reports };
}

// ---- Entry point ----------------------------------------------------------

function compareRequest(request, catalog, history, sources) {
  const scopeMatches = inCatalogScope(request, catalog);
  const objectives = [request.fromRevisionId, request.toRevisionId].map((revisionId) =>
    scopeMatches ? findObjective(catalog, revisionId, request.objectiveId) : undefined,
  );
  const [from, to] = [request.fromRevisionId, request.toRevisionId].map((revisionId, index) =>
    assessDefinition(objectives[index], revisionId, request.modeId, scopeMatches, sources),
  );
  const match = matchRun(request, scopeMatches, objectives[1] ?? objectives[0], history);
  const observations = readObservations(request, match, catalog, history, objectives[1]);
  const targets = new Map(objectives.flatMap((item) => (item ? item.targets : [])).map((item) => [item.id, item]));
  return {
    requestId: request.id,
    objectiveId: request.objectiveId,
    profileId: request.profileId,
    runId: request.runId,
    modeId: request.modeId,
    definition: { from: from.view, to: to.view },
    changes: compareDefinitions(from, to),
    history: readCounts(request, match, history),
    observations,
    progress: readProgress(to.view, observations),
    statuses: [...targets.values()].sort(byId).map((target) => readStatus(target, request, match, history)),
  };
}

/** Validates one complete snapshot, then returns one structured result per request, in request order. */
export function compareSnapshot(snapshot) {
  const { catalog, history } = record(snapshot, 'snapshot');
  validateCatalog(catalog);
  validateHistory(history, catalog);
  const sources = new Map(catalog.sources.map((source) => [source.id, source]));
  return history.requests.map((request) => compareRequest(request, catalog, history, sources));
}
