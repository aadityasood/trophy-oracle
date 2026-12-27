/**
 * Offline written-source route selector for a single decision slice.
 * Contains no game, route, release, or fact constants; all domain data comes
 * from the supplied pack, request scope, and run-scoped state confirmations.
 */

const ADMITTED_PACK_STATUS = "written-source-example";
const ADMITTED_SUPPORT_STATUS = "written-source-support";
const UNESTABLISHED_BUILD_COVERAGE = "not-established";

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function normalizeConditionList(rawConditions) {
  if (!Array.isArray(rawConditions)) {
    return { valid: false, items: [], reason: "Conditions must be an array." };
  }
  const seen = new Map();
  for (const cond of rawConditions) {
    if (!isPlainObject(cond) || !isNonEmptyString(cond.fact) || typeof cond.equals !== "boolean") {
      return {
        valid: false,
        items: [],
        reason: "Each condition must specify a non-empty fact name and boolean equals value.",
      };
    }
    if (seen.has(cond.fact) && seen.get(cond.fact) !== cond.equals) {
      return {
        valid: false,
        items: [],
        reason: `Contradictory condition requirements on fact "${cond.fact}".`,
      };
    }
    seen.set(cond.fact, cond.equals);
  }
  const items = Array.from(seen.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([fact, equals]) => ({ fact, equals }));
  return { valid: true, items, reason: null };
}

function conditionsEqual(left, right) {
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i += 1) {
    if (left[i].fact !== right[i].fact || left[i].equals !== right[i].equals) {
      return false;
    }
  }
  return true;
}

function normalizeStateForRun(stateInput, targetRunId) {
  const confirmed = new Map();
  const conflicts = new Set();
  const invalidFacts = new Set();
  const ignoredOtherRunIds = new Set();

  function recordFact(runId, fact, value) {
    if (!isNonEmptyString(runId) || !isNonEmptyString(fact)) {
      return;
    }
    if (runId !== targetRunId) {
      ignoredOtherRunIds.add(runId);
      return;
    }
    if (typeof value !== "boolean") {
      invalidFacts.add(fact);
      return;
    }
    if (confirmed.has(fact) && confirmed.get(fact) !== value) {
      conflicts.add(fact);
      return;
    }
    confirmed.set(fact, value);
  }

  if (Array.isArray(stateInput)) {
    for (const entry of stateInput) {
      if (isPlainObject(entry)) {
        if ("fact" in entry) {
          recordFact(entry.runId, entry.fact, entry.value);
        } else if (isPlainObject(entry.facts)) {
          for (const [fact, value] of Object.entries(entry.facts)) {
            recordFact(entry.runId, fact, value);
          }
        }
      }
    }
  } else if (isPlainObject(stateInput)) {
    if (isPlainObject(stateInput.runs)) {
      for (const [runId, facts] of Object.entries(stateInput.runs)) {
        if (isPlainObject(facts)) {
          for (const [fact, value] of Object.entries(facts)) {
            recordFact(runId, fact, value);
          }
        }
      }
    } else if ("runId" in stateInput && isPlainObject(stateInput.facts)) {
      for (const [fact, value] of Object.entries(stateInput.facts)) {
        recordFact(stateInput.runId, fact, value);
      }
    }
  }

  return {
    confirmed,
    conflicts,
    invalidFacts,
    ignoredOtherRunIds: Array.from(ignoredOtherRunIds).sort(),
  };
}

function indexSupportRecords(supportList) {
  const byId = new Map();
  const duplicateIds = new Set();
  if (!Array.isArray(supportList)) {
    return { valid: false, byId, duplicateIds };
  }
  for (const record of supportList) {
    if (!isPlainObject(record) || !isNonEmptyString(record.id)) {
      continue;
    }
    if (byId.has(record.id)) {
      duplicateIds.add(record.id);
    } else {
      byId.set(record.id, record);
    }
  }
  return { valid: true, byId, duplicateIds };
}

function resolveReferences(referenceIds, sourcesMap) {
  if (!Array.isArray(referenceIds) || referenceIds.length === 0) {
    return { ok: false, reason: "Support record lists no source references.", resolved: [] };
  }
  if (!isPlainObject(sourcesMap)) {
    return { ok: false, reason: "Pack has no sources registry.", resolved: [] };
  }
  const resolved = [];
  for (const refId of referenceIds) {
    if (!isNonEmptyString(refId) || !Object.hasOwn(sourcesMap, refId)) {
      return { ok: false, reason: `Source reference "${String(refId)}" does not resolve in pack sources.`, resolved: [] };
    }
    const source = sourcesMap[refId];
    if (!isPlainObject(source) || !isNonEmptyString(source.url) || !isNonEmptyString(source.use)) {
      return { ok: false, reason: `Source reference "${refId}" lacks required metadata.`, resolved: [] };
    }
    resolved.push({
      id: refId,
      url: source.url,
      section: isNonEmptyString(source.section) ? source.section : null,
      use: source.use,
    });
  }
  return { ok: true, reason: null, resolved };
}

function validateRouteSupport(route, routeConditions, supportIndex, scopeContext) {
  const { releaseId, decisionId, sources } = scopeContext;
  if (!Array.isArray(route.support) || route.support.length === 0) {
    return {
      bound: false,
      reason: "No support record is attached to this route.",
      records: [],
    };
  }
  if (!supportIndex.valid) {
    return {
      bound: false,
      reason: "Pack support list is missing or malformed.",
      records: [],
    };
  }

  const boundRecords = [];
  for (const supportId of route.support) {
    if (!isNonEmptyString(supportId)) {
      return { bound: false, reason: "Route references an empty support ID.", records: [] };
    }
    if (supportIndex.duplicateIds.has(supportId)) {
      return { bound: false, reason: `Support ID "${supportId}" is ambiguous (duplicated in pack).`, records: [] };
    }
    const record = supportIndex.byId.get(supportId);
    if (!record) {
      return { bound: false, reason: `Support record "${supportId}" does not resolve.`, records: [] };
    }
    if (record.status !== ADMITTED_SUPPORT_STATUS) {
      return {
        bound: false,
        reason: `Support record "${supportId}" has unadmitted status "${String(record.status)}".`,
        records: [],
      };
    }
    if (record.release !== releaseId) {
      return {
        bound: false,
        reason: `Support record "${supportId}" is bound to release "${String(record.release)}", not "${releaseId}".`,
        records: [],
      };
    }
    if (record.decision !== decisionId) {
      return {
        bound: false,
        reason: `Support record "${supportId}" is bound to decision "${String(record.decision)}", not "${decisionId}".`,
        records: [],
      };
    }
    if (record.route !== route.id) {
      return {
        bound: false,
        reason: `Support record "${supportId}" is bound to route "${String(record.route)}", not "${route.id}".`,
        records: [],
      };
    }

    const supportConditions = normalizeConditionList(record.conditions);
    if (!supportConditions.valid) {
      return {
        bound: false,
        reason: `Support record "${supportId}" has invalid conditions: ${supportConditions.reason}`,
        records: [],
      };
    }
    if (!conditionsEqual(routeConditions.items, supportConditions.items)) {
      return {
        bound: false,
        reason: `Support record "${supportId}" conditions do not match route "${route.id}" conditions.`,
        records: [],
      };
    }

    const refs = resolveReferences(record.references, sources);
    if (!refs.ok) {
      return {
        bound: false,
        reason: `Support record "${supportId}" failed reference check: ${refs.reason}`,
        records: [],
      };
    }

    boundRecords.push({
      id: record.id,
      status: record.status,
      release: record.release,
      decision: record.decision,
      route: record.route,
      conditions: supportConditions.items,
      references: refs.resolved,
    });
  }

  return {
    bound: true,
    reason: `Bound ${boundRecords.length} admitted support record(s) for release "${releaseId}" and decision "${decisionId}".`,
    records: boundRecords,
  };
}

function evaluateRouteConditions(conditions, runState, runId) {
  if (conditions.length === 0) {
    return {
      eligibility: "eligible",
      reason: "Supported with no state prerequisites.",
      checks: [],
    };
  }

  const checks = [];
  let hasBlocked = false;
  let hasUnknown = false;

  for (const cond of conditions) {
    if (runState.conflicts.has(cond.fact)) {
      hasBlocked = true;
      checks.push({
        fact: cond.fact,
        expected: cond.equals,
        runId,
        confirmedValue: undefined,
        outcome: "conflicted",
        reason: `Conflicting confirmations for "${cond.fact}" in run "${runId}".`,
      });
      continue;
    }
    if (runState.invalidFacts.has(cond.fact)) {
      hasBlocked = true;
      checks.push({
        fact: cond.fact,
        expected: cond.equals,
        runId,
        confirmedValue: undefined,
        outcome: "blocked",
        reason: `Non-boolean confirmation for "${cond.fact}" in run "${runId}".`,
      });
      continue;
    }
    if (!runState.confirmed.has(cond.fact)) {
      hasUnknown = true;
      checks.push({
        fact: cond.fact,
        expected: cond.equals,
        runId,
        confirmedValue: undefined,
        outcome: "unknown",
        reason: `No confirmed "${cond.fact}" fact for run "${runId}"; prerequisite remains unconfirmed.`,
      });
      continue;
    }

    const actual = runState.confirmed.get(cond.fact);
    if (actual === cond.equals) {
      checks.push({
        fact: cond.fact,
        expected: cond.equals,
        runId,
        confirmedValue: actual,
        outcome: "satisfied",
        reason: `Confirmed "${cond.fact}"=${String(actual)} for run "${runId}" satisfies requirement.`,
      });
    } else {
      hasBlocked = true;
      checks.push({
        fact: cond.fact,
        expected: cond.equals,
        runId,
        confirmedValue: actual,
        outcome: "blocked",
        reason: `Confirmed "${cond.fact}"=${String(actual)} for run "${runId}" conflicts with required ${String(cond.equals)}.`,
      });
    }
  }

  if (hasBlocked) {
    const blockedReasons = checks
      .filter((c) => c.outcome === "blocked" || c.outcome === "conflicted")
      .map((c) => c.reason);
    return {
      eligibility: "blocked",
      reason: blockedReasons.join(" "),
      checks,
    };
  }
  if (hasUnknown) {
    const unknownReasons = checks.filter((c) => c.outcome === "unknown").map((c) => c.reason);
    return {
      eligibility: "conditional",
      reason: unknownReasons.join(" "),
      checks,
    };
  }
  return {
    eligibility: "eligible",
    reason: `All ${checks.length} prerequisite condition(s) confirmed for run "${runId}".`,
    checks,
  };
}

function rankEligibleRoutes(eligibleRoutes, preferenceOrder) {
  const rankMap = new Map();
  if (Array.isArray(preferenceOrder)) {
    preferenceOrder.forEach((routeId, idx) => {
      if (isNonEmptyString(routeId) && !rankMap.has(routeId)) {
        rankMap.set(routeId, idx);
      }
    });
  }

  return eligibleRoutes
    .map((route, originalIdx) => ({
      route,
      prefRank: rankMap.has(route.id) ? rankMap.get(route.id) : Number.MAX_SAFE_INTEGER,
      originalIdx,
    }))
    .sort((a, b) => a.prefRank - b.prefRank || a.originalIdx - b.originalIdx)
    .map((entry) => entry.route);
}

function checkScope(pack, request) {
  if (!isPlainObject(pack)) {
    return { supported: false, reason: "Pack must be a non-null object." };
  }
  if (!isPlainObject(request)) {
    return { supported: false, reason: "Request must be a non-null object." };
  }
  if (pack.status !== ADMITTED_PACK_STATUS) {
    return {
      supported: false,
      reason: `Pack status "${String(pack.status)}" is not admitted for this preview.`,
    };
  }
  if (!isNonEmptyString(request.runId)) {
    return { supported: false, reason: "Request must specify a non-empty runId." };
  }
  if (!isPlainObject(pack.release) || !isNonEmptyString(pack.release.id)) {
    return { supported: false, reason: "Pack release metadata is missing." };
  }
  if (pack.release.id !== request.releaseId) {
    return {
      supported: false,
      reason: `Requested release "${String(request.releaseId)}" is unsupported by pack release "${pack.release.id}".`,
    };
  }
  if (!isPlainObject(pack.decision) || !isNonEmptyString(pack.decision.id)) {
    return { supported: false, reason: "Pack decision metadata is missing." };
  }
  if (pack.decision.id !== request.decisionId) {
    return {
      supported: false,
      reason: `Requested decision "${String(request.decisionId)}" does not match pack decision "${pack.decision.id}".`,
    };
  }

  const requestedBuild =
    request.requireVerifiedBuild === true || request.requiredBuild === true
      ? "verified-build-required"
      : isNonEmptyString(request.requiredBuild)
        ? request.requiredBuild
        : null;

  if (requestedBuild !== null) {
    return {
      supported: false,
      reason: `Requested exact/verified build ("${requestedBuild}") is unsupported; this written-source preview establishes no build coverage (pack revision "${String(pack.revision)}" is not a game build).`,
    };
  }

  return { supported: true, reason: "Scope matches admitted preview pack." };
}

/**
 * Evaluates a structured written-source route pack for one explicit request scope
 * and run-scoped state confirmations.
 */
export function selectRoute(pack, request, state = {}) {
  const runId = isNonEmptyString(request?.runId) ? request.runId : null;
  const runState = normalizeStateForRun(state, runId ?? "");
  const scopeCheck = checkScope(pack, request);

  const requestedBuild =
    request?.requireVerifiedBuild === true || request?.requiredBuild === true
      ? "verified-build-required"
      : isNonEmptyString(request?.requiredBuild)
        ? request.requiredBuild
        : null;

  const scope = {
    supported: scopeCheck.supported,
    reason: scopeCheck.reason,
    previewStatus: isNonEmptyString(pack?.status) ? pack.status : null,
    consoleVerification: false,
    packRevision: isNonEmptyString(pack?.revision) ? pack.revision : null,
    releaseId: isNonEmptyString(request?.releaseId) ? request.releaseId : null,
    packReleaseId: isNonEmptyString(pack?.release?.id) ? pack.release.id : null,
    platform: isNonEmptyString(pack?.release?.platform) ? pack.release.platform : null,
    buildCoverage: UNESTABLISHED_BUILD_COVERAGE,
    requestedBuild,
    decisionId: isNonEmptyString(request?.decisionId) ? request.decisionId : null,
    runId,
  };

  const preferenceOrder = Array.isArray(request?.preferredWhenEligible)
    ? request.preferredWhenEligible
    : Array.isArray(pack?.decision?.preferredWhenEligible)
      ? pack.decision.preferredWhenEligible
      : [];

  const playerState = {
    selectedRunId: runId,
    confirmedFactsForRun: Object.fromEntries(runState.confirmed.entries()),
    conflictedFactsForRun: Array.from(runState.conflicts).sort(),
    ignoredOtherRunIds: runState.ignoredOtherRunIds,
  };

  if (!scopeCheck.supported) {
    return {
      scope,
      recommendation: {
        routeId: null,
        label: null,
        status: "none",
        reason: scopeCheck.reason,
        eligibleRouteIds: [],
        preferenceOrder,
      },
      routes: [],
      playerState,
    };
  }

  const routeList = Array.isArray(pack.routes) ? pack.routes : [];
  const supportIndex = indexSupportRecords(pack.support);
  const scopeContext = {
    releaseId: request.releaseId,
    decisionId: request.decisionId,
    sources: pack.sources,
  };

  const evaluatedRoutes = routeList.map((route) => {
    if (!isPlainObject(route) || !isNonEmptyString(route.id)) {
      return {
        id: "(invalid-route)",
        label: "(invalid-route)",
        eligibility: "unsupported",
        recommended: false,
        reason: "Route entry is missing a valid id.",
        conditions: [],
        support: { bound: false, reason: "Invalid route entry.", records: [] },
        playerStateChecks: [],
      };
    }

    const normalizedConds = normalizeConditionList(route.conditions ?? []);
    if (!normalizedConds.valid) {
      return {
        id: route.id,
        label: isNonEmptyString(route.label) ? route.label : route.id,
        eligibility: "unsupported",
        recommended: false,
        reason: `Route conditions invalid: ${normalizedConds.reason}`,
        conditions: [],
        support: { bound: false, reason: normalizedConds.reason, records: [] },
        playerStateChecks: [],
      };
    }

    const supportResult = validateRouteSupport(route, normalizedConds, supportIndex, scopeContext);
    if (!supportResult.bound) {
      return {
        id: route.id,
        label: isNonEmptyString(route.label) ? route.label : route.id,
        eligibility: "unsupported",
        recommended: false,
        reason: supportResult.reason,
        conditions: normalizedConds.items,
        support: supportResult,
        playerStateChecks: normalizedConds.items.map((cond) => ({
          fact: cond.fact,
          expected: cond.equals,
          runId,
          confirmedValue: undefined,
          outcome: "not-evaluated",
          reason: "Player state not evaluated because route lacks bound written-source support.",
        })),
      };
    }

    const stateEval = evaluateRouteConditions(normalizedConds.items, runState, runId);
    return {
      id: route.id,
      label: isNonEmptyString(route.label) ? route.label : route.id,
      eligibility: stateEval.eligibility,
      recommended: false,
      reason: stateEval.reason,
      conditions: normalizedConds.items,
      support: supportResult,
      playerStateChecks: stateEval.checks,
    };
  });

  const eligibleRoutes = evaluatedRoutes.filter((r) => r.eligibility === "eligible");
  const rankedEligible = rankEligibleRoutes(eligibleRoutes, preferenceOrder);
  const winner = rankedEligible.length > 0 ? rankedEligible[0] : null;

  if (winner) {
    winner.recommended = true;
  }

  let recReason;
  if (winner) {
    if (rankedEligible.length > 1) {
      recReason = `Selected "${winner.id}" among ${rankedEligible.length} eligible route(s) using explicit preference order.`;
    } else {
      recReason = `Selected "${winner.id}" as the sole eligible supported route.`;
    }
  } else if (evaluatedRoutes.length === 0) {
    recReason = "No routes defined for this decision.";
  } else {
    const summary = evaluatedRoutes.map((r) => `${r.id}: ${r.eligibility}`).join("; ");
    recReason = `No eligible supported route (${summary}).`;
  }

  return {
    scope,
    recommendation: {
      routeId: winner ? winner.id : null,
      label: winner ? winner.label : null,
      status: winner ? "recommended" : "none",
      reason: recReason,
      eligibleRouteIds: rankedEligible.map((r) => r.id),
      preferenceOrder,
    },
    routes: evaluatedRoutes,
    playerState,
  };
}
