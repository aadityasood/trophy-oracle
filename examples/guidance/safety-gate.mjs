import { selectRoute } from './selector.mjs';

export function checkSafetyGate(pack, request, state, readDetail) {
  const { scope, routes } = selectRoute(pack, request, state);
  const [gate] = routes;
  if (!scope.supported || routes.length !== 1 || gate.eligibility === 'unsupported'
      || gate.conditions.length !== 1 || gate.conditions[0].equals !== true || gate.label === gate.id) {
    return { status: 'unavailable', message: 'I do not have enough evidence to check this choice.' };
  }

  const [trigger] = gate.playerStateChecks;
  if (trigger?.confirmedValue === false) {
    return { status: 'not-triggered', message: 'No warning from this check. Other choices were not checked.' };
  }
  if (gate.eligibility !== 'eligible' || trigger?.confirmedValue !== true) {
    return { status: 'unconfirmed', message: 'I cannot tell whether a warning applies yet. What choice are you looking at?' };
  }

  // Project only approved wording, never the selector's diagnostic payload.
  const warning = { status: 'warning', message: gate.label };
  if (request.reveal !== true) return warning;

  const binding = {
    releaseId: scope.releaseId,
    decisionId: scope.decisionId,
    routeId: gate.id,
    packRevision: scope.packRevision,
  };
  try {
    const detail = readDetail?.(binding);
    if (detail && Object.entries(binding).every(([key, value]) => detail[key] === value)
        && typeof detail.message === 'string' && detail.message.trim()) {
      return { ...warning, detail: detail.message };
    }
  } catch {
    // Reader failures can contain hidden text. Keep the safe warning only.
  }
  return { ...warning, detailUnavailable: true };
}
