import type { AudienceValueValidationResult } from './audienceValueValidationTypes.js';
import type {
  ConfidenceLevel,
  ExecutionCostLevel,
  ProductionPathId,
  RatingLevel,
  UncertaintyLevel,
} from './contentDirectionTypes.js';

export type TargetAudienceStage =
  | 'cold_public'
  | 'targeted_industry'
  | 'existing_prospect'
  | 'existing_customer'
  | 'internal_brand';

export type PrimaryObjective =
  | 'cold_acquisition'
  | 'lead_generation'
  | 'trust_building'
  | 'capability_proof'
  | 'brand_awareness'
  | 'demand_conversion';

export type DesiredViewerAction =
  | 'watch_retention'
  | 'follow'
  | 'comment'
  | 'dm'
  | 'inquiry'
  | 'lead_form'
  | 'purchase';

/**
 * Distribution Goal v0 — Formal Optional Input Contract.
 * Strictly 3 fields:
 * - targetAudienceStage: who we are trying to reach
 * - primaryObjective: what this content is meant to achieve
 * - desiredViewerAction: outcome constraint of primaryObjective (NEVER an independent bonus/score)
 */
export interface DistributionGoalV0 {
  targetAudienceStage: TargetAudienceStage;
  primaryObjective: PrimaryObjective;
  desiredViewerAction: DesiredViewerAction;
}

export type GoalFitVerdict = 'aligned' | 'partial_fit' | 'mismatch' | 'not_applicable';

export type GoalFitReasonCode =
  | 'PATH_NOT_APPLICABLE_OR_ABORT'
  | 'NO_AUDIENCE_VALIDATION_FALLBACK'
  | 'COLD_PUBLIC_INDUSTRY_ONLY_MISMATCH'
  | 'COLD_PUBLIC_SLOW_INTRO_NO_ENTRY_MISMATCH'
  | 'COLD_PUBLIC_BRAND_AWARENESS_ALIGNED'
  | 'COLD_PUBLIC_ACQUISITION_ALIGNED'
  | 'COLD_PUBLIC_PARTIAL_FIT'
  | 'LOW_RELEVANCE_STATIC_MISMATCH'
  | 'WARM_TRUST_OR_CAPABILITY_ALIGNED'
  | 'CONVERSION_PRACTICAL_PROOF_ALIGNED'
  | 'CONVERSION_LACKS_PRACTICAL_PROOF_MISMATCH'
  | 'INTERNAL_BRAND_CULTURE_OR_PROOF_ALIGNED'
  | 'INTERNAL_BRAND_EMPTY_MISMATCH'
  | 'GENERAL_PARTIAL_FIT';

export type RewardAdjustmentSignal = 'keep' | 'downgrade_to_low';

export interface GoalFitEvaluationInput {
  pathId: ProductionPathId;
  applicable: boolean;
  baseContentReward: RatingLevel;
  evidenceConfidence: ConfidenceLevel;
  executionCost: ExecutionCostLevel;
  outcomeUncertainty: UncertaintyLevel;
  audienceValidation?: AudienceValueValidationResult | null;
  distributionGoal: DistributionGoalV0;
}

/**
 * Formal GoalFitResult Contract.
 * Strictly diagnostic — NEVER selects Winner, NEVER outputs a total score or viral probability.
 */
export interface GoalFitResult {
  schemaVersion: 'goal_fit_result_v1';
  pathId: ProductionPathId;
  goalFit: GoalFitVerdict;
  reasonCode: GoalFitReasonCode;
  effectiveAudienceValue:
    | 'STRONG'
    | 'MODERATE'
    | 'WEAK'
    | 'POTENTIAL_STRONG'
    | 'POTENTIAL_MODERATE'
    | 'N/A';
  rewardAdjustment: RewardAdjustmentSignal;
  rationale: string;
  evidenceRefs: string[];
  /** Explicit governance markers */
  isProjectedNotYetOccurred: boolean;
  desiredViewerActionIgnoredAsBonus: true;
  evidenceSafetyPassed: boolean;
  evidenceSafetyViolation: string | null;
}

export interface GoalFitSummary {
  enabled: boolean;
  goal: DistributionGoalV0 | null;
  evaluationsByPath: Partial<Record<ProductionPathId, GoalFitResult>>;
}
