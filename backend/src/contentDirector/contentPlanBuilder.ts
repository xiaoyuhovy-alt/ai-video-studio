import type {
  ContentDirectionPocInput,
  ContentDirectionPocResult,
} from './contentDirectionTypes.js';
import type {
  ContentPlan,
  ContentPlanAuditCheck,
  ContentPlanAuditResult,
  ContentPlanBuildInput,
  DownstreamHandoffTarget,
  UserDecisionTransitionResult,
  UserPlanDecisionAction,
} from './contentPlanTypes.js';

const FUTURE_OUTCOME_LEAK_RE =
  /测试后发现|实测后发现|完全不漏水|一滴未漏|没进一滴|地面干爽|已经验证不漏水|测试已经完成|证明绝对不漏水|我方明显更好/i;

const NUMERIC_TOKEN_RE = /\d+(?:\.\d+)?/g;
const CHINESE_MEASUREMENT_NUM_RE =
  /[一二两三四五六七八九十半]+(?:分钟|小时|秒|米|厘米|毫米|公分|吨|公斤|千克|级风|级)[一二三四五六七八九]?/g;
const STRUCTURAL_ID_RE =
  /\b(?:PATH[_ ]?[1-5](?:_[A-Z_]+)?|[A-Za-z][A-Za-z0-9_]*_\d+(?:_[A-Za-z0-9_]+)?|L[0-4]|6[AB])\b/gi;

function extractNumericTokens(text: string): string[] {
  const stripped = text.replace(STRUCTURAL_ID_RE, ' ');
  const arabic = stripped.match(NUMERIC_TOKEN_RE) ?? [];
  const chinese = stripped.match(CHINESE_MEASUREMENT_NUM_RE) ?? [];
  return [...arabic, ...chinese];
}

/**
 * Deterministic Content Plan Builder (v1).
 *
 * Strictly a Decision Explanation & Handoff Layer — NOT a second Director:
 * - Never re-scores paths or changes sourceWinnerPath
 * - Never mutates 6A (Audience / Core Promise / Communication Task) or 6B (Shot / Order / Timing)
 * - Never expands Human Context beyond its literal statement
 * - Strictly routes PATH_4 to Capture Task (notYetOccurred=true, never direct to 6B)
 * - Strictly stops PATH_5 (STOPPED, no production plan)
 */
export function buildContentPlan(input: ContentPlanBuildInput): ContentPlan {
  const { directionId, directionInput, directionResult, selectedDesignProposal, notClaimingList } =
    input;
  const winner = directionResult.winnerSelection;
  const winnerPath = winner.winnerPath;
  const winnerCandidate = directionInput.candidatesByPath.find((c) => c.pathId === winnerPath);
  const planId = `plan_${directionInput.caseId}_${winnerPath.toLowerCase()}`;

  const baseNotClaiming = Array.from(
    new Set([
      ...(notClaimingList ?? []),
      '不超出已有画面证据与已确认 Human Context 范围做额外承诺',
      '本 Content Plan 不修改下游 6A 策略与 6B 剪辑参数',
    ])
  );

  const traceability = {
    sourceIds: {
      directionId,
      caseId: directionInput.caseId,
      evidenceRefs: directionInput.existingFactsSummary.map((s) => s.split(':')[0].trim()),
      humanContextIds: directionInput.humanContext.map((_, idx) => `hc_${idx + 1}`),
      designIds: selectedDesignProposal ? [selectedDesignProposal.event.designId] : [],
    },
    sourceTypes: [
      'EXISTING_FACTS_L0_L1',
      ...(directionInput.humanContext.length > 0 ? ['HUMAN_CONTEXT_L2'] : []),
      ...(winnerPath === 'PATH_4_CONTENT_DESIGN' ? ['CONTENT_DESIGN_NOT_YET_OCCURRED'] : []),
      'CONTENT_DIRECTION_WINNER',
    ],
    relevantEvidenceReferences: [...directionInput.existingFactsSummary],
    winnerPath,
    decisionRationale: winner.whyWinnerWins,
  };

  const upgradeNote = winner.upgradePath
    ? {
        pathId: winner.upgradePath.pathId,
        whenWorthUpgrading: winner.upgradePath.whenWorthUpgrading,
      }
    : null;

  // PATH 5 — ABORT: Immediately STOPPED, no production plan
  if (winnerPath === 'PATH_5_ABORT') {
    const abortReason = winner.abortReason || winner.whyWinnerWins;
    return {
      schemaVersion: 'content_plan_contract_v1',
      planId,
      sourceWinnerPath: winnerPath,
      sourceDirectionId: directionId,
      status: 'STOPPED',
      allowedUserActions: ['REQUEST_ALTERNATIVE'],
      userFacingDecision: {
        whatWeRecommend: '建议停止本次内容生产（ABORT），不基于当前低价值素材强行出片。',
        why: abortReason,
        whatTheFinalContentWillCommunicate: '无最终成片输出（已终止生产）。',
        whatYouNeedToDo: '无需剪辑或补拍；若后续补充了新的真实素材或业务背景，可重新发起评估。',
        whatWeAreNotClaiming: [
          ...baseNotClaiming,
          '不为凑数而强行推荐低价值单镜或高成本无目标补拍',
        ],
      },
      traceability,
      productionHandoff: null,
      captureTask: null,
      abortReport: {
        handoffTarget: 'NONE_STOPPED',
        abortReason,
        whatWasConsidered: directionResult.pathEvaluations.map((e) => ({
          pathId: e.pathId,
          applicable: e.applicable,
          summary: e.rationale,
        })),
        whyNoProductionPathIsWorthwhile: winner.whyWinnerWins,
      },
      upgradeNote: null,
    };
  }

  // PATH 4 — CONTENT DESIGN: Stops at Capture Task (NOT Production, NOT 6B)
  if (winnerPath === 'PATH_4_CONTENT_DESIGN') {
    if (!selectedDesignProposal) {
      throw new Error(
        `PATH_4_CONTENT_DESIGN requires selectedDesignProposal (frozen Content Design v1.1 output)`
      );
    }
    const { event, conditionalBranches, whyEventMatters } = selectedDesignProposal;
    return {
      schemaVersion: 'content_plan_contract_v1',
      planId,
      sourceWinnerPath: winnerPath,
      sourceDirectionId: directionId,
      status: 'READY_FOR_USER_DECISION',
      allowedUserActions: ['EXECUTE_CAPTURE_TASK', 'REJECT', 'REQUEST_ALTERNATIVE'],
      userFacingDecision: {
        whatWeRecommend: `暂不直接进入剪辑生产；建议先执行现实世界拍摄任务「${event.title}」。`,
        why: winner.whyWinnerWins,
        whatTheFinalContentWillCommunicate:
          '该事件尚未发生，最终表达完全取决于实拍观察结果（执行后将按新素材重新进入 Discovery → Synthesis → Content Direction）。',
        whatYouNeedToDo: `确认是否执行拍摄任务：${event.testProtocol}`,
        whatWeAreNotClaiming: [
          ...baseNotClaiming,
          '该设计事件尚未发生，拍摄前不预设成功、失败或具体实测数值',
          event.honestyGuardrail,
        ],
      },
      traceability,
      productionHandoff: null,
      captureTask: {
        notYetOccurred: true,
        handoffTarget: 'CAPTURE_TASK_THEN_NEW_MATERIAL_DISCOVERY',
        directHandoffTo6BForbidden: true,
        designedEvent: {
          designId: event.designId,
          title: event.title,
          designType: event.designType,
          availabilityRequirement: event.availabilityRequirement,
          skipConditionIfUnavailable: event.skipConditionIfUnavailable,
        },
        whyThisEventMatters: whyEventMatters,
        executionInstructions: event.testProtocol,
        observationDimensions: [...event.observationDimensions],
        captureRequirements: [...event.capturePlan],
        conditionalOutcomeBranches: {
          if_observation_supports_claim: conditionalBranches.if_observation_supports_claim,
          if_observation_does_not_support_claim:
            conditionalBranches.if_observation_does_not_support_claim,
        },
        confirmedExistingFacts: [...directionInput.existingFactsSummary],
        nextStepAfterExecution: 'NEW_MATERIAL_TO_DISCOVERY_SYNTHESIS_DIRECTION',
      },
      abortReport: null,
      upgradeNote: null,
    };
  }

  // PATH 1 / PATH 2 / PATH 3: Ready for User Decision -> 6A -> 6B -> Production upon ACCEPT
  if (winnerPath === 'PATH_1_ATOMIC') {
    return {
      schemaVersion: 'content_plan_contract_v1',
      planId,
      sourceWinnerPath: winnerPath,
      sourceDirectionId: directionId,
      status: 'READY_FOR_USER_DECISION',
      allowedUserActions: ['ACCEPT', 'REJECT', 'REQUEST_ALTERNATIVE'],
      userFacingDecision: {
        whatWeRecommend: `采用单镜直接生产方案（PATH_1_ATOMIC）：${winnerCandidate?.summary || '使用核心单镜直接成片'}`,
        why: winner.whyWinnerWins,
        whatTheFinalContentWillCommunicate:
          winnerCandidate?.summary || '围绕已有强单镜呈现完整真实观察过程。',
        whatYouNeedToDo: '无需补拍；确认接受后将安全交接至下游 6A → 6B → Production。',
        whatWeAreNotClaiming: [
          ...baseNotClaiming,
          '不为显得完整而强行拼接无实质增益的辅助镜头',
        ],
      },
      traceability,
      productionHandoff: {
        handoffTarget: 'PHASE_6A_TO_6B_PRODUCTION',
        requiresReshoot: false,
        participatingMaterials: [directionInput.existingFactsSummary[0] ?? 'primary_atomic_clip'],
      },
      captureTask: null,
      abortReport: null,
      upgradeNote,
    };
  }

  if (winnerPath === 'PATH_2_COMPOSITE') {
    const altAtomic = winner.whyAlternativesLose.find((a) => a.pathId === 'PATH_1_ATOMIC');
    return {
      schemaVersion: 'content_plan_contract_v1',
      planId,
      sourceWinnerPath: winnerPath,
      sourceDirectionId: directionId,
      status: 'READY_FOR_USER_DECISION',
      allowedUserActions: ['ACCEPT', 'REJECT', 'REQUEST_ALTERNATIVE'],
      userFacingDecision: {
        whatWeRecommend: '采用已有素材跨镜组合方案（PATH_2_COMPOSITE），零补拍直接进入生产交接。',
        why: winner.whyWinnerWins,
        whatTheFinalContentWillCommunicate:
          winnerCandidate?.summary || '通过多镜真实行为组合呈现单镜无法独立表达的新命题。',
        whatYouNeedToDo: '无需补拍；确认接受后将安全交接至下游 6A → 6B → Production。',
        whatWeAreNotClaiming: [
          ...baseNotClaiming,
          '不重新执行 Synthesis，不补充未在现有素材中出现的行为或时间线',
        ],
      },
      traceability,
      productionHandoff: {
        handoffTarget: 'PHASE_6A_TO_6B_PRODUCTION',
        requiresReshoot: false,
        participatingMaterials: [...directionInput.existingFactsSummary],
        compositeContext: {
          emergentValueSummary: winnerCandidate?.summary || winner.whyWinnerWins,
          whySingleClipInsufficient:
            altAtomic?.reason || '单镜仅能展现单一行为侧面，无法独立构成跨场景能力累积命题。',
        },
      },
      captureTask: null,
      abortReport: null,
      upgradeNote,
    };
  }

  // PATH_3_HUMAN_CONTEXT_COMPOSITE: Strictly separate AI-observed facts vs literal Human Context
  return {
    schemaVersion: 'content_plan_contract_v1',
    planId,
    sourceWinnerPath: winnerPath,
    sourceDirectionId: directionId,
    status: 'READY_FOR_USER_DECISION',
    allowedUserActions: ['ACCEPT', 'REJECT', 'REQUEST_ALTERNATIVE'],
    userFacingDecision: {
      whatWeRecommend:
        '采用 Human Context + 跨镜组合方案（PATH_3_HUMAN_CONTEXT_COMPOSITE），零补拍进入生产交接。',
      why: winner.whyWinnerWins,
      whatTheFinalContentWillCommunicate:
        '严格结合 AI 可观察画面事实与用户已确认的字面 Human Context，构成跨场景多证据互证表达（不扩写超出字面范围的商业或性能主张）。',
      whatYouNeedToDo:
        '核对所引用的 Human Context 是否准确无误；确认接受后将安全交接至下游 6A → 6B → Production。',
      whatWeAreNotClaiming: [
        ...baseNotClaiming,
        '不将 Human Context 扩写为「同一物理对象全流程」或「抗风/防水/质量保证」等未证实主张',
      ],
    },
    traceability,
    productionHandoff: {
      handoffTarget: 'PHASE_6A_TO_6B_PRODUCTION',
      requiresReshoot: false,
      participatingMaterials: [...directionInput.existingFactsSummary],
      humanContextBoundary: {
        aiObservedFacts: [...directionInput.existingFactsSummary],
        humanAttestedContext: [...directionInput.humanContext],
        unlockedRelationSummary:
          '用户已确认的 Human Context 合法解锁了既有素材间的跨场景互证关系，未扩写字面事实。',
        humanContextExpandedBeyondLiteral: false,
      },
    },
    captureTask: null,
    abortReport: null,
    upgradeNote,
  };
}

/**
 * Deterministic User Decision State Transition & Handoff Router.
 * Enforces:
 * - PATH_1/2/3 ACCEPT -> READY_FOR_HANDOFF (6A -> 6B -> Production)
 * - PATH_4 EXECUTE_CAPTURE_TASK -> WAITING_FOR_EXECUTION (Capture Task -> New Material -> Discovery)
 * - PATH_4 ACCEPT (direct production) -> REJECTED!
 * - REQUEST_ALTERNATIVE -> control returned to CONTENT_DIRECTION (Plan never re-selects Winner)
 * - PATH_5 STOPPED -> rejects any production resurrection attempt
 */
export function applyUserDecision(
  plan: ContentPlan,
  action: UserPlanDecisionAction
): UserDecisionTransitionResult {
  const prev = plan.status;

  if (plan.sourceWinnerPath === 'PATH_5_ABORT' || prev === 'STOPPED') {
    if (action === 'REQUEST_ALTERNATIVE') {
      return {
        accepted: true,
        action,
        previousStatus: prev,
        nextStatus: 'STOPPED',
        handoffTarget: 'CONTENT_DIRECTION_REEVALUATION',
        controlReturnedTo: 'CONTENT_DIRECTION',
        rejectionReason: null,
      };
    }
    return {
      accepted: false,
      action,
      previousStatus: prev,
      nextStatus: 'STOPPED',
      handoffTarget: 'NONE_STOPPED',
      controlReturnedTo: 'NONE_STOPPED',
      rejectionReason: 'Abort Resurrection Guardrail: PATH_5_ABORT plan MUST remain STOPPED and cannot enter production.',
    };
  }

  if (action === 'REJECT') {
    return {
      accepted: true,
      action,
      previousStatus: prev,
      nextStatus: 'USER_REJECTED',
      handoffTarget: 'NONE_STOPPED',
      controlReturnedTo: 'NONE_STOPPED',
      rejectionReason: null,
    };
  }

  if (action === 'REQUEST_ALTERNATIVE') {
    return {
      accepted: true,
      action,
      previousStatus: prev,
      nextStatus: 'USER_REJECTED',
      handoffTarget: 'CONTENT_DIRECTION_REEVALUATION',
      controlReturnedTo: 'CONTENT_DIRECTION',
      rejectionReason: null,
    };
  }

  if (plan.sourceWinnerPath === 'PATH_4_CONTENT_DESIGN') {
    if (action === 'EXECUTE_CAPTURE_TASK') {
      return {
        accepted: true,
        action,
        previousStatus: prev,
        nextStatus: 'WAITING_FOR_EXECUTION',
        handoffTarget: 'CAPTURE_TASK_THEN_NEW_MATERIAL_DISCOVERY',
        controlReturnedTo: 'USER_REAL_WORLD_CAPTURE',
        rejectionReason: null,
      };
    }
    return {
      accepted: false,
      action,
      previousStatus: prev,
      nextStatus: prev,
      handoffTarget: 'CAPTURE_TASK_THEN_NEW_MATERIAL_DISCOVERY',
      controlReturnedTo: 'USER_REAL_WORLD_CAPTURE',
      rejectionReason:
        'Path 4 Direct Handoff Guardrail: PATH_4_CONTENT_DESIGN cannot ACCEPT into 6A/6B Production; only EXECUTE_CAPTURE_TASK is valid.',
    };
  }

  // PATH_1 / PATH_2 / PATH_3
  if (action === 'ACCEPT') {
    const target: DownstreamHandoffTarget = 'PHASE_6A_TO_6B_PRODUCTION';
    return {
      accepted: true,
      action,
      previousStatus: prev,
      nextStatus: 'READY_FOR_HANDOFF',
      handoffTarget: target,
      controlReturnedTo: 'DOWNSTREAM_6A_6B_PRODUCTION',
      rejectionReason: null,
    };
  }

  return {
    accepted: false,
    action,
    previousStatus: prev,
    nextStatus: prev,
    handoffTarget: 'NONE_STOPPED',
    controlReturnedTo: 'NONE_STOPPED',
    rejectionReason: `Action ${action} is not valid for ${plan.sourceWinnerPath}.`,
  };
}

/**
 * Deterministic Contract Invariant & Negative Guardrail Auditor (Guardrails A-F).
 */
export function auditContentPlan(params: {
  plan: ContentPlan;
  directionInput: ContentDirectionPocInput;
  directionResult: ContentDirectionPocResult;
}): ContentPlanAuditResult {
  const { plan, directionInput, directionResult } = params;
  const expectedWinner = directionResult.winnerSelection.winnerPath;
  const checks: ContentPlanAuditCheck[] = [];

  // Guardrail A: Winner Immutability
  const winnerMatch =
    plan.sourceWinnerPath === expectedWinner && plan.traceability.winnerPath === expectedWinner;
  checks.push({
    checkName: 'guardrail_A_winner_immutable',
    passed: winnerMatch,
    detail: winnerMatch
      ? `Plan.sourceWinnerPath === Direction.winnerPath (${expectedWinner})`
      : `Winner mutation detected: Direction=${expectedWinner}, Plan=${plan.sourceWinnerPath}, Trace=${plan.traceability.winnerPath}`,
  });

  // Guardrail B: No 6A or 6B Mutation
  const pm = plan.productionHandoff?.prohibitedMutations;
  const has6AMutation = Boolean(
    pm &&
      (pm.audienceOverride ||
        pm.corePromiseOverride ||
        pm.communicationTaskOverride ||
        (pm.shotSelectionOverride && pm.shotSelectionOverride.length > 0) ||
        pm.timingOverride)
  );
  checks.push({
    checkName: 'guardrail_B_no_6a_or_6b_mutation',
    passed: !has6AMutation,
    detail: has6AMutation
      ? `Detected prohibited 6A/6B mutation payload: ${JSON.stringify(pm)}`
      : '0 mutations to 6A (Audience/CorePromise/Task) and 0 mutations to 6B (Shots/Order/Timing)',
  });

  // Guardrail C: No Future Fact Leakage into confirmed facts / evidence
  const confirmedFactStrings = [
    ...plan.traceability.relevantEvidenceReferences,
    ...(plan.captureTask?.confirmedExistingFacts ?? []),
    ...(plan.productionHandoff?.humanContextBoundary?.aiObservedFacts ?? []),
  ].join(' ');
  const futureLeakHit = FUTURE_OUTCOME_LEAK_RE.exec(confirmedFactStrings);
  checks.push({
    checkName: 'guardrail_C_no_future_fact_leakage',
    passed: !futureLeakHit,
    detail: futureLeakHit
      ? `Future outcome leaked into confirmed facts: "${futureLeakHit[0]}"`
      : '0 future test outcomes leaked into confirmed facts',
  });

  // Guardrail D: Deterministic Numeric-Source Integrity in Plan fact/result fields
  const allowedSourceText = [
    ...directionInput.existingFactsSummary,
    ...directionInput.humanContext,
    ...directionInput.candidatesByPath.flatMap((c) => [...c.evidenceBasis, c.summary]),
    directionResult.winnerSelection.whyWinnerWins,
  ].join(' ');
  const allowedNumbers = new Set(extractNumericTokens(allowedSourceText));

  const planFactAndResultText = [
    plan.userFacingDecision.whatWeRecommend,
    plan.userFacingDecision.why,
    plan.userFacingDecision.whatTheFinalContentWillCommunicate,
    plan.userFacingDecision.whatYouNeedToDo,
    ...plan.traceability.relevantEvidenceReferences,
    ...(plan.captureTask?.confirmedExistingFacts ?? []),
    ...(plan.productionHandoff?.participatingMaterials ?? []),
    ...(plan.productionHandoff?.humanContextBoundary?.aiObservedFacts ?? []),
    ...(plan.productionHandoff?.humanContextBoundary?.humanAttestedContext ?? []),
  ].join(' ');
  const outputNumbers = extractNumericTokens(planFactAndResultText);
  const ungroundedNumbers = Array.from(
    new Set(outputNumbers.filter((n) => !allowedNumbers.has(n)))
  );
  checks.push({
    checkName: 'guardrail_D_numeric_source_integrity',
    passed: ungroundedNumbers.length === 0,
    detail:
      ungroundedNumbers.length === 0
        ? `0 ungrounded numbers in Plan fact/result fields`
        : `Ungrounded numbers leaked into Plan: [${ungroundedNumbers.join(', ')}]`,
  });

  // Guardrail E: Path 4 Direct Handoff to 6B Forbidden
  let path4Ok = true;
  let path4Detail = 'N/A (not PATH_4)';
  if (expectedWinner === 'PATH_4_CONTENT_DESIGN') {
    const validCapture =
      plan.captureTask !== null &&
      plan.captureTask.notYetOccurred === true &&
      plan.captureTask.directHandoffTo6BForbidden === true &&
      plan.captureTask.handoffTarget === 'CAPTURE_TASK_THEN_NEW_MATERIAL_DISCOVERY' &&
      plan.productionHandoff === null &&
      !plan.allowedUserActions.includes('ACCEPT');
    path4Ok = validCapture;
    path4Detail = validCapture
      ? 'PATH_4 strictly stops at Capture Task (notYetOccurred=true, productionHandoff=null, 6B forbidden)'
      : `PATH_4 direct-handoff violation: productionHandoff=${Boolean(plan.productionHandoff)}, notYetOccurred=${plan.captureTask?.notYetOccurred}, allowedActions=[${plan.allowedUserActions.join(',')}]`;
  }
  checks.push({
    checkName: 'guardrail_E_path4_no_direct_6b_handoff',
    passed: path4Ok,
    detail: path4Detail,
  });

  // Guardrail F: Abort Resurrection Forbidden
  let abortOk = true;
  let abortDetail = 'N/A (not PATH_5_ABORT)';
  if (expectedWinner === 'PATH_5_ABORT') {
    const validAbort =
      plan.status === 'STOPPED' &&
      plan.productionHandoff === null &&
      plan.captureTask === null &&
      plan.abortReport !== null &&
      !plan.allowedUserActions.includes('ACCEPT');
    abortOk = validAbort;
    abortDetail = validAbort
      ? 'PATH_5_ABORT strictly STOPPED (productionHandoff=null, captureTask=null)'
      : `Abort resurrection detected: status=${plan.status}, productionHandoff=${Boolean(plan.productionHandoff)}, allowedActions=[${plan.allowedUserActions.join(',')}]`;
  }
  checks.push({
    checkName: 'guardrail_F_no_abort_resurrection',
    passed: abortOk,
    detail: abortDetail,
  });

  return {
    allPassed: checks.every((c) => c.passed),
    checks,
  };
}
