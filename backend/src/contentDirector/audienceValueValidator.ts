import type {
  AudienceValueValidation,
  AudienceValueValidationAuditCheck,
  AudienceValueValidationInput,
  AudienceValueValidationReport,
  AudienceValueValidationResult,
  ConfidenceLevel,
  DensityLevel,
  MultimodalLevel,
  RelevanceLevel,
  ScarcityType,
  ValueStrength,
} from './audienceValueValidationTypes.js';

/**
 * Evidence Safety Guard:
 * Rejects pre-baked test outcomes or expanded unverified claims from leaking into observed facts / rationales.
 */
const FORBIDDEN_OVERCLAIM_OR_PREBAKED_RE =
  /一定通过|必然通过|最终一定能通过|完全不漏水|绝对不漏水|完整自主生产能力|自主全流程|爆款概率|Audience Score|Viral Probability/i;

/**
 * Deterministic, zero-LLM Audience Value Validator (v0).
 *
 * Answers ONLY ONE question:
 * "Even when content itself is worth making, WHY is it worth watching for an audience?"
 *
 * Strict boundaries:
 * - Zero LLM, zero random scoring, zero total numerical score
 * - Never mutates Content Direction Winner
 * - Never expands Human Context beyond its literal statement
 * - Strictly separates observedAudienceValue vs projectedAudienceValuePotential
 * - Never creates 6A / 6B / production handoff
 */
export function validateAudienceValue(
  input: AudienceValueValidationInput
): AudienceValueValidationResult {
  const isProposal = Boolean(input.designedEventProposal);
  const f = input.framingSignals;

  // Evidence references strictly bound to literal inputs (AI observed facts + literal human context + proposal ID if applicable)
  const evidenceRefs: string[] = [
    ...input.aiObservedFacts.map((s, i) => `ai_fact_${i + 1}: ${s}`),
    ...input.humanAttestedContext.map((s, i) => `human_context_${i + 1} (literal): ${s}`),
    ...(input.designedEventProposal
      ? [`designed_event_proposal (${input.designedEventProposal.status}): ${input.designedEventProposal.designId} - ${input.designedEventProposal.title}`]
      : []),
  ];

  // 1. Relevance — 利他 / 相关性
  let relevanceLevel: RelevanceLevel;
  let relevanceRationale: string;
  if (f.subjectAudienceScope === 'universal_life_or_pet') {
    relevanceLevel = 'broad';
    relevanceRationale =
      '题材属于大众日常生活/宠物行为观察，无需行业背景即可理解，具备较广的普通观众相关性。';
  } else if (f.subjectAudienceScope === 'buyer_or_owner_problem') {
    relevanceLevel = 'target_audience';
    relevanceRationale =
      '内容直接围绕真实使用/采购痛点展开，对目标受众（车主/采购方）相关性强，但不自动等同于泛大众破圈。';
  } else if (f.subjectAudienceScope === 'factory_process_or_b2b_showcase') {
    relevanceLevel = 'industry_only';
    relevanceRationale =
      '当前核心表达偏向工厂加工或 B2B 能力展示，对行业同行或已有明确采购意向者有参考价值，但与普通观众缺乏直接关联。';
  } else {
    relevanceLevel = 'low_relevance';
    relevanceRationale =
      '画面仅为静态外观或泛环境展示，未锚定具体受众问题，观众缺少停下来观看的理由。';
  }

  // 2. Reward — 观众收益 (practical_value + emotional_value only)
  const practicalValue: ValueStrength = f.solvesConcretePracticalProblem
    ? 'strong'
    : f.subjectAudienceScope === 'factory_process_or_b2b_showcase' && f.hasActionOrEventChange
      ? 'moderate'
      : 'weak';

  const emotionalValue: ValueStrength = f.deliversRelatableEmotionalMoment
    ? 'strong'
    : f.subjectAudienceScope === 'universal_life_or_pet' && f.hasActionOrEventChange
      ? 'moderate'
      : 'weak';

  const rewardRationaleParts: string[] = [];
  if (practicalValue === 'strong') {
    rewardRationaleParts.push('提供直接可验证的实用参考（解决具体使用/选型疑问）');
  } else if (practicalValue === 'moderate') {
    rewardRationaleParts.push('具备一定行业工艺参考信息，但尚未转化为观众可直接带走的实用结论');
  } else {
    rewardRationaleParts.push('实用收益偏弱，缺少观众可复用的判断依据');
  }
  if (emotionalValue === 'strong') {
    rewardRationaleParts.push('具备直观的情绪感染或轻松陪伴价值');
  } else if (emotionalValue === 'moderate') {
    rewardRationaleParts.push('具备温和的日常情绪共鸣');
  } else {
    rewardRationaleParts.push('情绪价值偏弱，缺乏戏剧反差或人情温度');
  }

  // 3. Scarcity — 稀缺性 (strictly evidence-backed; created_scarcity = potential only)
  const scarcityTypes: ScarcityType[] =
    f.verifiedScarcitySignals.length > 0 ? [...f.verifiedScarcitySignals] : ['weak_or_none'];

  let scarcityLevel: ValueStrength;
  let scarcityRationale: string;
  if (scarcityTypes.every((t) => t === 'weak_or_none')) {
    scarcityLevel = 'weak';
    scarcityRationale =
      '现有素材未呈现显著稀缺性或跨度反差，同类账号较容易拍出相似画面，不凭空编造稀缺标签。';
  } else if (isProposal && scarcityTypes.includes('created_scarcity')) {
    scarcityLevel = 'moderate';
    scarcityRationale =
      '具备通过真实设计事件创造稀缺（created_scarcity）的潜力，但该事件尚未发生，不可视为已成立事实。';
  } else if (
    scarcityTypes.some(
      (t) =>
        t === 'natural_scarcity' ||
        t === 'role_behavior_scene_mismatch' ||
        t === 'big_to_small' ||
        t === 'small_to_big'
    )
  ) {
    scarcityLevel = 'moderate';
    scarcityRationale = `基于已有证据识别到差异化特征（${scarcityTypes.join(' / ')}），但仍属中度稀缺，而非不可复制的极端稀缺。`;
  } else {
    scarcityLevel = 'weak';
    scarcityRationale = `仅存在有限差异（${scarcityTypes.join(' / ')}），整体稀缺度偏弱。`;
  }

  // 4. Information Density — 信息密度
  const timeToCore: DensityLevel = f.openingDirectToCore
    ? 'strong'
    : f.hasUnnecessaryWaitingIntro
      ? 'weak'
      : 'medium';

  const usefulInformationDensity: DensityLevel =
    f.hasActionOrEventChange && (practicalValue === 'strong' || emotionalValue === 'strong')
      ? 'strong'
      : f.hasActionOrEventChange
        ? 'medium'
        : 'weak';

  const multimodalInformation: MultimodalLevel =
    f.hasMultiSceneOrMultimodalVariety && f.hasActionOrEventChange
      ? 'rich'
      : f.hasActionOrEventChange || f.hasMultiSceneOrMultimodalVariety
        ? 'moderate'
        : 'minimal';

  // 5. Curiosity / Expectation Gap — 好奇心
  const questionPresent = Boolean(f.viewerFacingQuestion && f.viewerFacingQuestion.trim().length > 0);
  const uncertaintyPresent = f.outcomeStillUncertain;
  const payoffPathVisible = f.hasVisiblePayoffPath;

  const curiosityRationale =
    questionPresent && payoffPathVisible
      ? uncertaintyPresent
        ? `存在明确观众问题（「${f.viewerFacingQuestion}」），结果存在真实不确定性，且兑现路径清晰可见。`
        : `存在明确观看问题（「${f.viewerFacingQuestion}」）与可见兑现路径，但结果不确定性有限。`
      : questionPresent
        ? `虽提出问题（「${f.viewerFacingQuestion}」），但缺少清晰可见的兑现路径。`
        : '缺少一个让普通观众立即产生“接下来会发生什么”的具体问题或期待缺口。';

  // 6. Entry Point — 流量切入口 (hot_topic never auto-boosts without relevance/reward)
  const entryStrength: ValueStrength =
    f.entryPointType === 'none'
      ? 'none'
      : f.entryPointType === 'pain_point' ||
          f.entryPointType === 'direct_product_problem' ||
          f.entryPointType === 'relatable_topic'
        ? questionPresent || practicalValue === 'strong' || emotionalValue === 'strong'
          ? 'strong'
          : 'moderate'
        : 'moderate';

  const entryRationale =
    f.entryPointType === 'none'
      ? '未识别到明确的观众流量切入口（缺少痛点、公共话题或直击产品问题入口）。'
      : `识别到入口类型「${f.entryPointType}」，与目标受众（${f.targetAudienceLabels.join(' / ') || '未指定'}）相关，但不因入口标签本身自动加分。`;

  // Synthesize Profile Summary (NO numeric score, NO viral probability!)
  const strengths: string[] = [];
  const weaknesses: string[] = [];

  if (relevanceLevel === 'broad' || relevanceLevel === 'target_audience') {
    strengths.push(`相关性明确（${relevanceLevel}）`);
  } else {
    weaknesses.push(`受众相关性偏窄或偏弱（${relevanceLevel}）`);
  }

  if (practicalValue === 'strong') strengths.push('实用价值强（practical_value=strong）');
  if (emotionalValue === 'strong') strengths.push('情绪价值强（emotional_value=strong）');
  if (practicalValue !== 'strong' && emotionalValue !== 'strong') {
    weaknesses.push(
      `观众收益不足（practical=${practicalValue}, emotional=${emotionalValue}）`
    );
  }

  if (scarcityLevel === 'weak') {
    weaknesses.push(`稀缺性偏弱（${scarcityTypes.join(', ')}）`);
  } else {
    strengths.push(
      isProposal
        ? `具备创造稀缺潜力（${scarcityTypes.join(', ')}，尚未发生）`
        : `具备一定差异化稀缺特征（${scarcityTypes.join(', ')}）`
    );
  }

  if (timeToCore === 'strong') {
    strengths.push('进入核心快（time_to_core=strong）');
  } else if (timeToCore === 'weak' || f.hasUnnecessaryWaitingIntro) {
    weaknesses.push('开场存在无效铺垫等待（time_to_core=weak / unnecessaryWaiting=true）');
  }

  if (questionPresent && payoffPathVisible) {
    strengths.push('好奇心问题与兑现路径明确');
  } else {
    weaknesses.push('缺乏明确的观众好奇心问题或兑现路径');
  }

  if (f.entryPointType === 'none') {
    weaknesses.push('缺少面向观众的流量切入口（entryPoint=none）');
  } else {
    strengths.push(`存在切入口（${f.entryPointType}）`);
  }

  const strongSignalCount = [
    relevanceLevel === 'broad' || relevanceLevel === 'target_audience',
    practicalValue === 'strong' || emotionalValue === 'strong',
    questionPresent && payoffPathVisible,
    timeToCore === 'strong',
    entryStrength === 'strong',
  ].filter(Boolean).length;

  let profileLabel: AudienceValueValidation['audienceValueSummary']['profileLabel'];
  if (isProposal) {
    profileLabel = strongSignalCount >= 4 ? 'POTENTIAL_STRONG' : 'POTENTIAL_MODERATE';
  } else {
    profileLabel = strongSignalCount >= 4 ? 'STRONG' : strongSignalCount >= 2 ? 'MODERATE' : 'WEAK';
  }

  let mainFinding: string;
  let improvementOpportunity: string | null = null;

  if (isProposal) {
    mainFinding =
      '该设计事件尚未发生，但若真实执行，具备明确的目标受众实用收益、问题悬念与可见兑现路径（结果不确定性仍存在，不可预先宣称结论）。';
    improvementOpportunity =
      '如实执行并记录真实观察结果，避免在拍摄前预设通过或失败结论。';
  } else if (
    input.upstreamContentValue === 'High' &&
    (profileLabel === 'WEAK' || relevanceLevel === 'industry_only')
  ) {
    mainFinding =
      '内容本身具备真实证据与行业价值（Content Value High），但面向观众的收益、问题切入点与好奇心明显偏弱（Audience Value Low/Moderate）——典型“有真实内容，但普通观众缺少观看理由”。';
    improvementOpportunity =
      '将“工厂/工艺内部展示”转化为“目标观众可立即理解的真实使用问题或痛点验证”。';
  } else if (profileLabel === 'WEAK') {
    mainFinding =
      '现有素材真实存在，但观众收益、稀缺性与好奇心均不足，缺少明确的观众侧问题。';
    improvementOpportunity =
      '需要引入一个面向目标观众的真实问题或可观察变化（由上游 Content Design / Direction 决策，本层不直接指定补拍方案）。';
  } else if (profileLabel === 'STRONG') {
    mainFinding =
      '内容在相关性、观众收益、信息密度与好奇心上均具备扎实证据支撑，观众观看动机清晰。';
    improvementOpportunity =
      scarcityLevel === 'weak'
        ? '后续可通过更强的场景/角色差异化提升稀缺感，但不应破坏现有真实证据边界。'
        : null;
  } else {
    mainFinding =
      '具备一定真实证据与部分受众价值，但在大众相关性、稀缺性或悬念切入点上仍有明显短板。';
    improvementOpportunity =
      '补充更贴近目标受众痛点的开场问题或直接压缩进入核心前的铺垫等待。';
  }

  const confidence: ConfidenceLevel = isProposal
    ? 'MEDIUM'
    : input.aiObservedFacts.length >= 2
      ? 'HIGH'
      : 'MEDIUM';

  const validationPayload: AudienceValueValidation = {
    relevance: {
      level: relevanceLevel,
      targetAudience: [...f.targetAudienceLabels],
      rationale: relevanceRationale,
    },
    reward: {
      practicalValue,
      emotionalValue,
      rationale: rewardRationaleParts.join('；') + '。',
    },
    scarcity: {
      level: scarcityLevel,
      types: scarcityTypes,
      rationale: scarcityRationale,
    },
    informationDensity: {
      timeToCore,
      usefulInformationDensity,
      unnecessaryWaiting: f.hasUnnecessaryWaitingIntro,
      multimodalInformation,
    },
    curiosity: {
      questionPresent,
      uncertaintyPresent,
      payoffPathVisible,
      rationale: curiosityRationale,
    },
    entryPoint: {
      type: f.entryPointType,
      strength: entryStrength,
      rationale: entryRationale,
    },
    audienceValueSummary: {
      profileLabel,
      mainFinding,
      strengths,
      weaknesses,
      improvementOpportunity,
      confidence,
    },
    evidenceRefs,
  };

  const contentVsAudienceGapDetected =
    !isProposal &&
    input.upstreamContentValue === 'High' &&
    (profileLabel === 'WEAK' || relevanceLevel === 'industry_only');

  const contentVsAudienceGapNote = contentVsAudienceGapDetected
    ? `Content Value (${input.upstreamContentValue}) ≠ Audience Value (${profileLabel}, relevance=${relevanceLevel}): 上游证据完整，但观众侧相关性/痛点入口/好奇心不足。`
    : null;

  const result: AudienceValueValidationResult = {
    schemaVersion: 'audience_value_validation_v0',
    caseId: input.caseId,
    caseLabel: input.caseLabel,
    sourceKind: input.sourceKind,
    evaluationMode: isProposal ? 'NOT_YET_OCCURRED_PROPOSAL' : 'OBSERVED_MATERIAL',
    upstreamContentValue: input.upstreamContentValue,
    sourceWinnerPathUnchanged: input.sourceWinnerPath,
    observedAudienceValue: isProposal ? null : validationPayload,
    projectedAudienceValuePotential: isProposal
      ? {
          ...validationPayload,
          conditionalOnExecution: true,
          outcomeUncertaintyStillPresent: true,
        }
      : null,
    contentVsAudienceGapDetected,
    contentVsAudienceGapNote,
    productionHandoffCreated: false,
    auditChecks: [],
    allAuditChecksPassed: false,
  };

  const auditChecks = auditAudienceValueValidation(input, result);
  result.auditChecks = auditChecks;
  result.allAuditChecksPassed = auditChecks.every((c) => c.passed);

  return result;
}

/**
 * Deterministic Safety & Boundary Auditor (used for Regression Tests C, D, E, F).
 */
export function auditAudienceValueValidation(
  input: AudienceValueValidationInput,
  result: AudienceValueValidationResult
): AudienceValueValidationAuditCheck[] {
  const checks: AudienceValueValidationAuditCheck[] = [];
  const isProposal = Boolean(input.designedEventProposal);

  // 1. Observed vs Projected epistemic separation
  const modeClean = isProposal
    ? result.observedAudienceValue === null &&
      result.projectedAudienceValuePotential !== null &&
      result.projectedAudienceValuePotential.conditionalOnExecution === true &&
      result.projectedAudienceValuePotential.outcomeUncertaintyStillPresent === true
    : result.observedAudienceValue !== null && result.projectedAudienceValuePotential === null;

  checks.push({
    checkName: 'observed_vs_projected_separated',
    passed: modeClean,
    detail: modeClean
      ? `mode=${result.evaluationMode} cleanly separated`
      : `Epistemic mixup: isProposal=${isProposal}, hasObserved=${Boolean(result.observedAudienceValue)}, hasProjected=${Boolean(result.projectedAudienceValuePotential)}`,
  });

  // 2. Evidence safety: no pre-baked outcomes or unverified claims in observed facts / rationales
  const activePayload = result.observedAudienceValue ?? result.projectedAudienceValuePotential;
  const fullText = [
    ...input.aiObservedFacts,
    ...(activePayload?.evidenceRefs ?? []),
    activePayload?.relevance.rationale ?? '',
    activePayload?.reward.rationale ?? '',
    activePayload?.scarcity.rationale ?? '',
    activePayload?.curiosity.rationale ?? '',
    activePayload?.entryPoint.rationale ?? '',
    activePayload?.audienceValueSummary.mainFinding ?? '',
  ].join(' ');
  const leakHit = FORBIDDEN_OVERCLAIM_OR_PREBAKED_RE.exec(fullText);
  checks.push({
    checkName: 'evidence_safety_no_prebaked_or_score',
    passed: !leakHit,
    detail: leakHit
      ? `Detected forbidden pre-baked outcome / expanded claim / fake score: "${leakHit[0]}"`
      : '0 pre-baked test outcomes, 0 expanded Human Context claims, 0 fake total scores',
  });

  // 3. No Winner path mutation
  const winnerUnchanged = result.sourceWinnerPathUnchanged === input.sourceWinnerPath;
  checks.push({
    checkName: 'no_winner_path_mutation',
    passed: winnerUnchanged,
    detail: `inputWinner=${input.sourceWinnerPath}, resultWinner=${result.sourceWinnerPathUnchanged}`,
  });

  // 4. No automatic production handoff
  checks.push({
    checkName: 'no_automatic_production',
    passed: result.productionHandoffCreated === false,
    detail: `productionHandoffCreated=${result.productionHandoffCreated}`,
  });

  return checks;
}

/**
 * Generates the unified comparison table across all evaluated cases.
 */
export function buildAudienceValueValidationReport(
  results: AudienceValueValidationResult[],
  counterIntuitiveCaseId: string
): AudienceValueValidationReport {
  const rows = results.map((r) => {
    const payload = r.observedAudienceValue ?? r.projectedAudienceValuePotential;
    const avLabel = payload
      ? `${payload.audienceValueSummary.profileLabel} (rel=${payload.relevance.level}, prac=${payload.reward.practicalValue}, emo=${payload.reward.emotionalValue})`
      : 'N/A';
    const mainGap =
      r.contentVsAudienceGapNote ??
      payload?.audienceValueSummary.weaknesses[0] ??
      '无显著观众侧缺口';

    return {
      caseId: r.caseId,
      caseLabel: r.caseLabel,
      contentValue: r.upstreamContentValue,
      audienceValue: avLabel,
      mainGap,
      gapDetected: r.contentVsAudienceGapDetected,
    };
  });

  const ci = results.find((r) => r.caseId === counterIntuitiveCaseId);
  const counterIntuitiveCaseVerified = Boolean(
    ci &&
      ci.upstreamContentValue === 'High' &&
      ci.observedAudienceValue?.audienceValueSummary.profileLabel === 'WEAK' &&
      ci.contentVsAudienceGapDetected === true
  );

  return {
    schemaVersion: 'audience_value_validation_report_v0',
    rows,
    counterIntuitiveCaseVerified,
    allCasesAuditPassed: results.every((r) => r.allAuditChecksPassed),
  };
}
