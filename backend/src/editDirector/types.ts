/**
 * Phase 6B — Edit Director Contract (StrategyBoundEditPlan).
 * Consumes frozen Phase 5 Content Intelligence + frozen Phase 6A Content Strategy + Phase 2 Shot metadata.
 * Strictly compatible with Phase 3A/3B EditPlan core fields; ZERO modifications to Phase 1–6A frozen modules.
 */

import type { Asset, ShotRecord } from '../../../shared/types.js';
import type { ContentIntelligenceReport, UnsupportedClaim } from '../intelligence/types.js';
import type { ContentStrategy, NarrativeStage, TechnicalRiskPolicy } from '../strategy/types.js';

export type EditTransitionIntent =
  | 'hard_cut'
  | 'action_match'
  | 'dissolve'
  | 'flash_cut'
  | 'fade_out';

export interface EditDirectorInput {
  projectId: string;
  strategy: ContentStrategy;
  intelligenceReport: ContentIntelligenceReport;
  shots: ShotRecord[];
  assets: Asset[];
}

export interface StrategyBoundSelectedShot {
  // Phase 3A/3B compatible core fields
  shotId: string;
  assetId: string;
  clipName: string;
  sourceStart: number;
  sourceEnd: number;
  duration: number;
  timelineStart: number;
  timelineEnd: number;
  role: string;
  reason: string;
  priority: number;
  transitionIntent: EditTransitionIntent;
  cropBottomPct: number;
  anomalyHandling: string;

  // Phase 6B Strategy -> EditPlan traceability fields
  beatIndex: number;
  stage: NarrativeStage;
  proofPointId: string | null;
  informationDeltaServed: string;
  sourceMomentId: string | null;
  technicalRiskPolicy: TechnicalRiskPolicy | 'READY';
  technicalRiskNote: string | null;
  beatAllocatedDurationSec: number;
  rescueMaxDurationSec: number | null;
}

export interface StrategyBoundRejectedShot {
  shotId: string;
  clipName: string;
  reason: string;
  category:
    | 'not_authorized_by_strategy'
    | 'technical_risk_excluded'
    | 'repetition_group_deduped'
    | 'no_safe_usable_interval'
    | 'outside_duration_budget';
}

export type EditDirectorGateGroup =
  | 'A_Strategy_Fidelity'
  | 'B_Physical_And_Interval_Validity'
  | 'C_Duration_Budget_And_Honesty'
  | 'D_Technical_Risk_Compliance'
  | 'E_Factual_Boundary_Preservation';

export interface EditDirectorValidationCheck {
  group: EditDirectorGateGroup;
  name: string;
  status: 'PASS' | 'FAIL';
  detail: string;
}

export interface StrategyBoundEditPlan {
  planId: string;
  projectId: string;
  generatedAt: string;
  model: string;
  tokenUsage: { promptTokens: number; completionTokens: number; totalTokens: number };

  strategyBinding: {
    strategyId: string;
    sourceOpportunityId: string;
    sourceStoryId: string;
    hookShotId: string;
    hookFallbackRequired: boolean;
    hookFallbackReason: string | null;
    authorizedShotIds: string[];
    requiredProofShotIds: string[];
    proofCoverageFailure: string[];
    inheritedUnsupportedClaims: UnsupportedClaim[];
    inheritedForbiddenCopyPhrases: string[];
  };

  durationBudget: {
    targetDurationSec: number;
    minAcceptableDurationSec: number;
    maxAcceptableDurationSec: number;
    maxSingleShotSec: number;
    actualDurationSec: number;
  };

  sufficientForTarget: boolean;
  insufficiencyReason: string | null;

  selectedShots: StrategyBoundSelectedShot[];
  rejectedShots: StrategyBoundRejectedShot[];
  emotionalCurve: string[];

  validation: {
    passed: boolean;
    checks: EditDirectorValidationCheck[];
  };
}
