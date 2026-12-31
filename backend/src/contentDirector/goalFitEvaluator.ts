import type { AudienceValueValidation } from './audienceValueValidationTypes.js';
import type { RatingLevel } from './contentDirectionTypes.js';
import type {
  GoalFitEvaluationInput,
  GoalFitReasonCode,
  GoalFitResult,
  GoalFitVerdict,
  RewardAdjustmentSignal,
} from './goalFitTypes.js';

/**
 * Evidence Governance Guard:
 * Ensures GoalFitEvaluator never passes through pre-baked future outcomes,
 * expanded unverified Human Context prose, or fabricated numeric/viral scores.
 */
const FORBIDDEN_EVIDENCE_OVERCLAIM_RE =
  /一定通过|必然通过|最终一定能通过|完全不漏水|绝对不漏水|完整自主生产能力|自主全流程|全流程自主|爆款概率|Audience Score|Viral Probability/i;

function getActiveAudiencePayload(
  input: GoalFitEvaluationInput
): { payload: AudienceValueValidation | null; isProjected: boolean } {
  const av = input.audienceValidation;
  if (!av) return { payload: null, isProjected: false };
  if (av.evaluationMode === 'NOT_YET_OCCURRED_PROPOSAL') {
    return { payload: av.projectedAudienceValuePotential, isProjected: true };
  }
  return { payload: av.observedAudienceValue, isProjected: false };
}

/**
 * Independent, deterministic GoalFitEvaluator (v1.0).
 *
 * Strict Boundaries:
 * - Returns ONLY GoalFitResult (aligned / partial_fit / mismatch + reasonCode)
 * - NEVER selects Winner directly
 * - ZERO total score formula, ZERO probability score, ZERO LLM
 * - Explicitly ignores goal.desiredViewerAction as a bonus (outcome constraint only)
 * - Enforces evidence safety (rejects pre-baked future outcomes & overclaims)
 */
export function evaluateGoalFit(input: GoalFitEvaluationInput): GoalFitResult {
  const { pathId, applicable, evidenceConfidence, distributionGoal } = input;
  const { payload: av, isProjected } = getActiveAudiencePayload(input);

  const evidenceRefs = av ? [...av.evidenceRefs] : [];
  const safetyText = [
    ...evidenceRefs,
    av?.relevance.rationale ?? '',
    av?.reward.rationale ?? '',
    av?.audienceValueSummary.mainFinding ?? '',
  ].join(' ');
  const safetyHit = FORBIDDEN_EVIDENCE_OVERCLAIM_RE.exec(safetyText);
  const evidenceSafetyPassed = !safetyHit;
  const evidenceSafetyViolation = safetyHit
    ? `Detected forbidden pre-baked outcome / expanded claim / fake score: "${safetyHit[0]}"`
    : null;

  if (!applicable || pathId === 'PATH_5_ABORT') {
    return {
      schemaVersion: 'goal_fit_result_v1',
      pathId,
      goalFit: 'not_applicable',
      reasonCode: 'PATH_NOT_APPLICABLE_OR_ABORT',
      effectiveAudienceValue: 'N/A',
      rewardAdjustment: 'keep',
      rationale: '不可用路径或终止路径，不参与目标适配诊断。',
      evidenceRefs,
      isProjectedNotYetOccurred: isProjected,
      desiredViewerActionIgnoredAsBonus: true,
      evidenceSafetyPassed,
      evidenceSafetyViolation,
    };
  }

  if (!av) {
    return {
      schemaVersion: 'goal_fit_result_v1',
      pathId,
      goalFit: 'partial_fit',
      reasonCode: 'NO_AUDIENCE_VALIDATION_FALLBACK',
      effectiveAudienceValue: 'N/A',
      rewardAdjustment: 'keep',
      rationale: '未提供 Audience Value 诊断，保持原有基础内容回报（不强行降级或加分）。',
      evidenceRefs,
      isProjectedNotYetOccurred: isProjected,
      desiredViewerActionIgnoredAsBonus: true,
      evidenceSafetyPassed,
      evidenceSafetyViolation,
    };
  }

  const rel = av.relevance.level;
  const profile = av.audienceValueSummary.profileLabel;
  const entry = av.entryPoint.type;
  const prac = av.reward.practicalValue;
  const emo = av.reward.emotionalValue;
  const timeToCore = av.informationDensity.timeToCore;
  const waiting = av.informationDensity.unnecessaryWaiting;
  const hasQ = av.curiosity.questionPresent;

  let goalFit: GoalFitVerdict = 'partial_fit';
  let reasonCode: GoalFitReasonCode = 'GENERAL_PARTIAL_FIT';
  let effectiveAudienceValue: GoalFitResult['effectiveAudienceValue'] = profile;
  let rationale = `与 ${distributionGoal.targetAudienceStage}/${distributionGoal.primaryObjective} 部分匹配。`;

  // 1. Cold Public Goals
  if (distributionGoal.targetAudienceStage === 'cold_public') {
    const isIndustryOrLowMismatch =
      (rel === 'industry_only' || rel === 'low_relevance') &&
      (profile === 'WEAK' || entry === 'none');
    const isSlowNoEntryMismatch =
      timeToCore === 'weak' && waiting && !hasQ && entry === 'none';

    if (isIndustryOrLowMismatch) {
      goalFit = 'mismatch';
      reasonCode = 'COLD_PUBLIC_INDUSTRY_ONLY_MISMATCH';
      effectiveAudienceValue = 'WEAK';
      rationale = `目标为 cold_public/${distributionGoal.primaryObjective}，但该路径 relevance=${rel}、profile=${profile}、entryPoint=${entry}，存在明显目标—受众错配。`;
    } else if (isSlowNoEntryMismatch) {
      goalFit = 'mismatch';
      reasonCode = 'COLD_PUBLIC_SLOW_INTRO_NO_ENTRY_MISMATCH';
      effectiveAudienceValue = 'WEAK';
      rationale = `目标为 cold_public/${distributionGoal.primaryObjective}，但该路径开场铺垫过慢（timeToCore=${timeToCore}, unnecessaryWaiting=true）且缺少问题与入口，存在目标—受众错配。`;
    } else if (
      distributionGoal.primaryObjective === 'brand_awareness' &&
      (rel === 'broad' || rel === 'target_audience') &&
      (emo === 'strong' || prac === 'strong' || profile === 'STRONG' || profile === 'POTENTIAL_STRONG')
    ) {
      goalFit = 'aligned';
      reasonCode = 'COLD_PUBLIC_BRAND_AWARENESS_ALIGNED';
      effectiveAudienceValue = profile;
      rationale = `公域品牌曝光（brand_awareness）下，${rel} 相关性与强情绪/实用表达（emo=${emo}, prac=${prac}）高度适配，不因另一维度或稀缺偏弱而误杀。`;
    } else if (
      (rel === 'broad' || rel === 'target_audience') &&
      (profile === 'STRONG' || profile === 'POTENTIAL_STRONG')
    ) {
      goalFit = 'aligned';
      reasonCode = 'COLD_PUBLIC_ACQUISITION_ALIGNED';
      effectiveAudienceValue = profile;
      rationale = `该路径具备 ${rel} 相关性与 ${profile} 观众收益（entryPoint=${entry}），与 cold_public/${distributionGoal.primaryObjective} 目标匹配。`;
    } else {
      goalFit = 'partial_fit';
      reasonCode = 'COLD_PUBLIC_PARTIAL_FIT';
      effectiveAudienceValue = profile;
      rationale = `在 cold_public/${distributionGoal.primaryObjective} 下部分匹配（relevance=${rel}, profile=${profile}）。`;
    }
  }
  // 2. Internal Brand Goals (explicitly covered in v1.0)
  else if (distributionGoal.targetAudienceStage === 'internal_brand') {
    if (rel === 'low_relevance' && prac === 'weak' && emo === 'weak') {
      goalFit = 'mismatch';
      reasonCode = 'INTERNAL_BRAND_EMPTY_MISMATCH';
      effectiveAudienceValue = 'WEAK';
      rationale = `目标为 internal_brand/${distributionGoal.primaryObjective}，但该路径无人物、无事件且实用/情绪收益均弱，无法承载内部文化或品牌宣贯。`;
    } else if (
      (rel === 'industry_only' || rel === 'target_audience' || rel === 'broad') &&
      (evidenceConfidence === 'high' || emo === 'strong' || prac === 'strong')
    ) {
      goalFit = 'aligned';
      reasonCode = 'INTERNAL_BRAND_CULTURE_OR_PROOF_ALIGNED';
      effectiveAudienceValue =
        profile === 'WEAK'
          ? isProjected
            ? 'POTENTIAL_MODERATE'
            : 'MODERATE'
          : profile;
      rationale = `目标为 internal_brand/${distributionGoal.primaryObjective}，真实团队/工艺/文化实录与内部品牌建设高度适配，不因非公域爆点而降级。`;
    }
  }
  // 3. Targeted Industry / Existing Prospect / Existing Customer Goals
  else {
    const isTrustOrCapability =
      distributionGoal.primaryObjective === 'trust_building' ||
      distributionGoal.primaryObjective === 'capability_proof';
    const isConversionOrLead =
      distributionGoal.primaryObjective === 'demand_conversion' ||
      distributionGoal.primaryObjective === 'lead_generation';

    if (rel === 'low_relevance') {
      goalFit = 'mismatch';
      reasonCode = 'LOW_RELEVANCE_STATIC_MISMATCH';
      effectiveAudienceValue = 'WEAK';
      rationale = `即便面向 ${distributionGoal.targetAudienceStage}，该路径 relevance=low_relevance（静态无事件/无证据增量），无法支撑 ${distributionGoal.primaryObjective}。`;
    } else if (
      isTrustOrCapability &&
      (rel === 'industry_only' || rel === 'target_audience' || rel === 'broad') &&
      (evidenceConfidence === 'high' || profile === 'POTENTIAL_STRONG')
    ) {
      goalFit = 'aligned';
      reasonCode = 'WARM_TRUST_OR_CAPABILITY_ALIGNED';
      effectiveAudienceValue =
        profile === 'WEAK'
          ? isProjected
            ? 'POTENTIAL_MODERATE'
            : 'MODERATE'
          : profile;
      rationale = `目标为 ${distributionGoal.targetAudienceStage}/${distributionGoal.primaryObjective}，${rel} 级真实证据与工艺/案例互证完全匹配当前信任或能力证明诉求。`;
    } else if (isConversionOrLead) {
      if (prac === 'strong' || profile === 'STRONG' || profile === 'POTENTIAL_STRONG') {
        goalFit = 'aligned';
        reasonCode = 'CONVERSION_PRACTICAL_PROOF_ALIGNED';
        effectiveAudienceValue =
        profile === 'WEAK'
          ? isProjected
            ? 'POTENTIAL_MODERATE'
            : 'MODERATE'
          : profile;
        rationale = `目标为 ${distributionGoal.targetAudienceStage}/${distributionGoal.primaryObjective}，该路径具备强实用验证或明确受众收益（prac=${prac}, profile=${profile}），不因情绪偏弱而误降级。`;
      } else if (prac === 'weak' && !hasQ && entry === 'none') {
        goalFit = 'mismatch';
        reasonCode = 'CONVERSION_LACKS_PRACTICAL_PROOF_MISMATCH';
        effectiveAudienceValue = 'WEAK';
        rationale = `目标为 ${distributionGoal.targetAudienceStage}/${distributionGoal.primaryObjective}，但该路径 practical=${prac}、无问题悬念且无入口，缺少促成转化的实证依据。`;
      }
    }
  }

  const rewardAdjustment: RewardAdjustmentSignal =
    goalFit === 'mismatch' ? 'downgrade_to_low' : 'keep';

  // Projected Audience Value Safety: never downgrade conditional tag or blur into observed fact
  const safeEffectiveAudienceValue: GoalFitResult['effectiveAudienceValue'] =
    isProjected && effectiveAudienceValue === 'STRONG'
      ? 'POTENTIAL_STRONG'
      : isProjected && effectiveAudienceValue === 'MODERATE'
        ? 'POTENTIAL_MODERATE'
        : effectiveAudienceValue;

  const safeRationale = isProjected
    ? `【条件性预测/尚未发生，仅用于路径潜力诊断，不构成已实现事实】${rationale}`
    : rationale;

  return {
    schemaVersion: 'goal_fit_result_v1',
    pathId,
    goalFit,
    reasonCode,
    effectiveAudienceValue: safeEffectiveAudienceValue,
    rewardAdjustment,
    rationale: safeRationale,
    evidenceRefs,
    isProjectedNotYetOccurred: isProjected,
    desiredViewerActionIgnoredAsBonus: true,
    evidenceSafetyPassed,
    evidenceSafetyViolation,
  };
}

/**
 * Pure helper applying GoalFitResult's rewardAdjustment signal to a baseContentReward.
 */
export function applyGoalFitRewardAdjustment(
  baseReward: RatingLevel,
  goalFitResult: GoalFitResult | null | undefined
): RatingLevel {
  if (!goalFitResult || goalFitResult.rewardAdjustment === 'keep') {
    return baseReward;
  }
  return baseReward === 'negligible' ? 'negligible' : 'low';
}

/**
 * Anti-Overreach Runtime Assertion for GoalFitEvaluator.
 * Verifies GoalFitResult NEVER selects a Winner, NEVER emits totalScore/viralProbability,
 * and NEVER creates 6A/6B/Production handoffs.
 */
export function assertGoalFitEvaluatorNoOverreach(result: GoalFitResult): {
  passed: boolean;
  violations: string[];
} {
  const raw = result as unknown as Record<string, unknown>;
  const forbiddenKeys = [
    'winnerPath',
    'selectedWinner',
    'runnerUp',
    'upgradePath',
    'totalScore',
    'audienceScore',
    'viralProbability',
    'productionHandoff',
    'editPlan',
  ];
  const violations: string[] = [];
  for (const key of forbiddenKeys) {
    if (key in raw) {
      violations.push(`GoalFitResult contains forbidden overreach key: "${key}"`);
    }
  }
  if (result.desiredViewerActionIgnoredAsBonus !== true) {
    violations.push('desiredViewerActionIgnoredAsBonus MUST be true');
  }
  if (!result.evidenceSafetyPassed) {
    violations.push(`Evidence safety violation: ${result.evidenceSafetyViolation}`);
  }
  return {
    passed: violations.length === 0,
    violations,
  };
}
