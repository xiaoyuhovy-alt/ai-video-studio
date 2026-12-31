import type { AudienceValueValidationResult } from './audienceValueValidationTypes.js';
import type { DistributionGoalV0, GoalFitSummary } from './goalFitTypes.js';
import type { InputSourceKind } from './types.js';

export type ProductionPathId =
  | 'PATH_1_ATOMIC'
  | 'PATH_2_COMPOSITE'
  | 'PATH_3_HUMAN_CONTEXT_COMPOSITE'
  | 'PATH_4_CONTENT_DESIGN'
  | 'PATH_5_ABORT';

export type RatingLevel = 'high' | 'medium' | 'low' | 'negligible';
export type ConfidenceLevel = 'high' | 'medium' | 'low' | 'none';
export type ExecutionCostLevel =
  | 'none_abort'
  | 'zero_reshoot'
  | 'low_context_only'
  | 'low_reshoot'
  | 'medium_reshoot'
  | 'high_reshoot';
export type UncertaintyLevel = 'none_abort' | 'low' | 'medium' | 'high';

export interface PathCandidateSummary {
  pathId: ProductionPathId;
  available: boolean;
  summary: string;
  evidenceBasis: string[];
  requiredNewActions: string[];
  /** Optional read-only Audience Value validation result (used when goalFitEnabled=true) */
  audienceValidation?: AudienceValueValidationResult | null;
}

export interface PathEvaluation {
  pathId: ProductionPathId;
  applicable: boolean;
  contentReward: RatingLevel;
  evidenceConfidence: ConfidenceLevel;
  executionCost: ExecutionCostLevel;
  outcomeUncertainty: UncertaintyLevel;
  rationale: string;
  strengths: string[];
  weaknesses: string[];
  prerequisites: string[];
  downsideIfFails: string;
}

export interface AlternativeRejection {
  pathId: ProductionPathId;
  reason: string;
}

export interface UpgradeOption {
  pathId: ProductionPathId;
  role: 'UPGRADE_OPTION';
  whyNotImmediateWinner: string;
  whenWorthUpgrading: string;
}

export interface ContentDirectionWinnerResult {
  winnerPath: ProductionPathId;
  whyWinnerWins: string;
  whyAlternativesLose: AlternativeRejection[];
  runnerUp: ProductionPathId | null;
  upgradePath: UpgradeOption | null;
  abortReason: string | null;
}

export interface ContentDirectionPocInput {
  caseId: string;
  domainLabel: string;
  sourceKind: InputSourceKind;
  syntheticNote?: string | null;
  existingFactsSummary: string[];
  humanContext: string[];
  candidatesByPath: PathCandidateSummary[];
  /** Optional Distribution Goal v0 input (if omitted or goalFitEnabled=false -> exact Baseline fallback) */
  distributionGoal?: DistributionGoalV0 | null;
  /** Explicit kill-switch for Goal-Fit evaluation (defaults to true only when distributionGoal is provided) */
  goalFitEnabled?: boolean;
  /**
   * Optional upstream candidate evaluations (Stage 1 output).
   * When provided, runContentDirectionSelectionPoc() skips re-running Stage 1 LLM evaluation
   * and feeds these evaluations directly into GoalFitEvaluator (if enabled) and the single
   * formal Candidate Selection stage.
   */
  preEvaluatedPaths?: PathEvaluation[] | null;
}

export interface ContentDirectionAuditCheck {
  checkName: string;
  passed: boolean;
  detail: string;
}

export interface ContentDirectionPocResult {
  schemaVersion: 'content_direction_poc_v1_1';
  caseId: string;
  domainLabel: string;
  sourceKind: InputSourceKind;
  syntheticNote: string | null;
  pathEvaluations: PathEvaluation[];
  winnerSelection: ContentDirectionWinnerResult;
  /** Optional Goal-Fit diagnostic summary (null or enabled=false when omitted/disabled) */
  goalFitSummary?: GoalFitSummary | null;
  auditChecks: ContentDirectionAuditCheck[];
  allAuditChecksPassed: boolean;
  model: string;
  tokenUsage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}
