import type { CarrierBindingKind } from '../openfilm/packaging/types.js';

export type ViewerCopyRole = 'hook' | 'information' | 'proof' | 'payoff' | 'cta';

export type CopyFactLevel = 'L0' | 'L1' | 'L2' | 'L3';

export type CopyStatus = 'approved' | 'skipped' | 'blocked';

export type CopyDensityMode = 'no_copy' | 'single_cue' | 'multiple_cues';

export type InformationGainStatus = 'pass' | 'uncertain' | 'blocked';

export type CopySkipReason =
  | 'NO_VALID_SHOT_BINDING'
  | 'NO_APPROVED_SOURCE'
  | 'NO_INFORMATION_GAIN'
  | 'EVIDENCE_LEVEL_TOO_LOW'
  | 'SEMANTIC_DRIFT_RISK'
  | 'SEGMENT_GROUNDING_UNCERTAIN'
  | 'PURPOSE_USED_AS_EVIDENCE'
  | 'COPY_LAYOUT_UNSAFE'
  | 'DUPLICATE_INFORMATION'
  | 'CTA_NOT_APPROVED';

export interface CopySourceRef {
  sourceLayer: 'phase5_intelligence' | 'phase6a_strategy' | 'phase6b_editplan' | 'e2e_manifest';
  fieldPath: string;
  sourceShotId: string;
  sourceMomentId?: string | null;
  proofPointId?: string | null;
  strategyRef?: string | null;
  bindingKind: CarrierBindingKind;
  verbatimSourceText: string;
}

/**
 * Stage 1 output: deterministically collected, strictly shot-bound candidate eligible for translation.
 */
export interface CopyCandidate {
  candidateId: string;
  role: ViewerCopyRole;
  targetShotId: string;
  targetClipName: string;
  beatIndex: number;
  sourceStart: number;
  sourceEnd: number;
  shotDurationSec: number;
  evidenceTimeRangeSec: [number, number] | null;
  segmentCoverageRatio: number | null;
  hasMultiStageProgression: boolean;
  /** Strictly separated: ONLY allowedFacts may be used for factual claims in Viewer Copy */
  allowedFacts: string[];
  /** Strictly non-evidence: narrative/communication purpose ONLY, NEVER a fact source */
  purpose: string;
  sourceText: string;
  sourceRef: CopySourceRef;
  evidenceSources: string[];
  factLevel: CopyFactLevel;
  proofPointId: string | null;
  sourceMomentId: string | null;
  strategyRef: string | null;
  beatPurpose: string;
}

export interface Stage1SkipRecord {
  shotIndex: number;
  shotId: string;
  clipName: string;
  role: ViewerCopyRole;
  skipReason: CopySkipReason;
  detail: string;
}

export interface Stage1CollectionResult {
  editPlanId: string;
  strategyId: string | null;
  totalShots: number;
  candidates: CopyCandidate[];
  skippedInStage1: Stage1SkipRecord[];
  ctaDecision: {
    ctaIntent: 'lead_inquiry' | 'soft_engagement' | 'none';
    ctaApprovedText: string | null;
    ctaCarrierShotId: string | null;
    copyStatus: CopyStatus;
    skipReason: CopySkipReason | null;
  };
  approvedStrategyContext: {
    corePromiseStatement: string | null;
    toneAndVoice: string | null;
    targetAudience: string | null;
  };
  inheritedForbiddenCopyPhrases: string[];
  inheritedUnsupportedClaims: string[];
}

export interface ViewerCopyCue {
  copyId: string;
  candidateId: string;
  role: ViewerCopyRole;
  text: string | null;
  targetShotId: string;
  targetClipName: string;
  beatIndex: number;
  sourceStart: number;
  sourceEnd: number;
  shotDurationSec: number;
  sourceRef: CopySourceRef;
  factLevel: CopyFactLevel;
  evidenceSources: string[];
  allowedFacts: string[];
  purpose: string;
  sourceTextRef: string;
  informationGainStatus: InformationGainStatus;
  informationGainRationale: string;
  copyStatus: CopyStatus;
  approved: boolean;
  skipReason: CopySkipReason | null;
  auditNotes: string[];
}

export interface ViewerCopyAuditCheck {
  name:
    | 'strategy_fidelity'
    | 'shot_binding_integrity'
    | 'segment_grounding_integrity'
    | 'purpose_is_not_evidence'
    | 'evidence_traceability'
    | 'unsupported_claims'
    | 'semantic_drift'
    | 'information_gain'
    | 'copy_source_integrity'
    | 'cta_integrity'
    | 'director_scope_violation'
    | 'packaging_scope_violation'
    | 'honest_skip_behavior';
  status: 'PASS' | 'FAIL';
  detail: string;
}

export interface ViewerCopyAuditReport {
  passed: boolean;
  approvedCount: number;
  skippedCount: number;
  blockedCount: number;
  traceabilityPct: number;
  unsupportedClaimsHits: number;
  semanticDriftHits: number;
  segmentGroundingViolations: number;
  purposeEvidenceLeakHits: number;
  directorScopeViolations: number;
  packagingScopeViolations: number;
  checks: ViewerCopyAuditCheck[];
}

export interface ViewerCopyPlan {
  copyVersion: 'v1.1';
  copyPlanId: string;
  editPlanId: string;
  strategyId: string | null;
  model: string;
  tokenUsage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  copyDensity: CopyDensityMode;
  totalShots: number;
  stage1CandidateCount: number;
  stage2GeneratedCount: number;
  approvedCueCount: number;
  skippedCueCount: number;
  blockedCueCount: number;
  cues: ViewerCopyCue[];
  stage1Skipped: Stage1SkipRecord[];
  ctaDecision: Stage1CollectionResult['ctaDecision'];
  audit: ViewerCopyAuditReport;
}
