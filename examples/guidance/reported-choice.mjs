import { checkSafetyGate } from './safety-gate.mjs';

const label = (value) => typeof value === 'string' ? value.trim().toLowerCase() : '';

function observedTrigger(cue, report) {
  if (report.situation === 'no-choice' && report.actionLabels === undefined) return false;
  const encounter = label(cue.encounterLabel);
  if (report.situation !== 'post-fight-choice' || !encounter || label(report.encounterLabel) !== encounter
      || !Array.isArray(report.actionLabels) || report.actionLabels.length !== 2
      || !Array.isArray(cue.actionLabels) || cue.actionLabels.length !== 2) {
    return undefined;
  }
  const observed = new Set(report.actionLabels.map(label));
  return observed.size === 2 && !observed.has('') && cue.actionLabels.every((name) => observed.has(label(name)))
    && new Set(cue.actionLabels.map(label)).size === 2 ? true : undefined;
}

export function checkReportedChoice(pack, cue, request, report, readDetail) {
  const route = pack?.routes?.[0];
  const runId = request?.runId;
  const matchesPack = route && cue && cue.releaseId === pack.release?.id && cue.decisionId === pack.decision?.id
    && cue.routeId === route.id && cue.packRevision === pack.revision
    && cue.triggerFact === route.conditions?.[0]?.fact;
  const trigger = matchesPack && report?.current === true && report.runId === runId
    ? observedTrigger(cue, report) : undefined;
  const facts = typeof trigger === 'boolean' ? { [cue.triggerFact]: trigger } : {};
  const result = checkSafetyGate(pack, request, { runId, facts }, readDetail);
  if (result.status !== 'unconfirmed') return result;

  // Do not suggest labels the player has not seen or repeat untrusted report text.
  return {
    status: 'unconfirmed',
    message: 'What options are on screen right now? Include the encounter name only if the game has already shown it.',
  };
}
