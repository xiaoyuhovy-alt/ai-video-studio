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
  auditChecks: ContentDirectionAuditCheck[];
  allAuditChecksPassed: boolean;
  model: string;
  tokenUsage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}
