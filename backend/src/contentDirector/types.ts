/**
 * Content Director Intelligence v1 — Schema Definitions (Aligned with the 3 Locked Decisions).
 *
 * Locked Architecture:
 * 1. Phase 2 / Phase 5 = objective fact / event / relationship / candidate perception layer (FROZEN).
 * 2. Content Director = decision layer consuming Phase 2/5 outputs (Human Motivation × Trend Placeholder × Operational × Content Value).
 * 3. Core Content Validity Hard Gates (4): Evidence + Attention + Reward + Closure.
 *    Winner Competition Factors (3, non-veto): Propagation + Operational Fit + Trend Fit.
 * 4. Culture / Trend Intelligence is explicitly marked NOT_IMPLEMENTED in v1 (placeholder only).
 */

export type InputSourceKind = 'real_frozen' | 'synthetic';

export type OpportunityType =
  | 'curiosity'
  | 'contrast'
  | 'transformation'
  | 'capability'
  | 'emotion'
  | 'conflict_tension'
  | 'discovery'
  | 'relationship'
  | 'visual_spectacle'
  | 'utility'
  | 'social_participation'
  | 'story_narrative';

export type HumanMotivation =
  | 'curiosity'
  | 'surprise'
  | 'contrast'
  | 'emotion'
  | 'identification'
  | 'desire'
  | 'utility'
  | 'status_identity'
  | 'participation'
  | 'voyeurism'
  | 'comparison';

export type EvidenceStrength = 'strong' | 'moderate' | 'weak' | 'insufficient';

export interface ShotTimeRangeRef {
  shotId: string;
  clipName: string;
  startSec: number;
  endSec: number;
  observedFactInRange: string;
}

/**
 * Normalized read-only perception input consumed from Frozen Phase 2 + Phase 5 (or explicitly marked synthetic).
 */
export interface PerceptionShotSummary {
  shotId: string;
  clipName: string;
  durationSec: number;
  usableRangeSec: [number, number];
  scene: string;
  subject: string;
  visualFocus: string;
  cameraMotion: string;
  visualQuality: number;
  anomalies: string[];
}

export interface PerceptionMomentSummary {
  id: string;
  shotId: string;
  clipName: string;
  timeRangeSec: string;
  momentTitle: string;
  evidence: string;
  evidenceLevel: string;
}

export interface ContentDirectorInput {
  caseId: string;
  projectId: string;
  domainLabel: string;
  sourceKind: InputSourceKind;
  syntheticNote?: string | null;
  accountContext?: string | null;
  shots: PerceptionShotSummary[];
  moments: PerceptionMomentSummary[];
  relationships: Array<{
    type: string;
    fromClipName: string;
    toClipName: string;
    description: string;
  }>;
  unsupportedClaims: string[];
}

/**
 * 1. Content Opportunity (grounded in Phase 2/5 facts)
 */
export interface ContentOpportunity {
  opportunityId: string;
  type: OpportunityType;
  factualBasis: string;
  evidenceShotIds: string[];
  evidenceTimeRanges: ShotTimeRangeRef[];
  trigger: string;
  audienceQuestion: string;
  expectedPayoff: string;
  humanMotivation: HumanMotivation[];
  evidenceStrength: EvidenceStrength;
  evidenceGate: {
    verdict: 'PASS' | 'REJECT';
    canFootageProveIt: boolean;
    rejectionReason: string | null;
  };
  risks: string[];
}

/**
 * 2. Human Motivation Analysis
 */
export interface HumanMotivationAnalysis {
  opportunityId: string;
  primaryMotivation: HumanMotivation;
  secondaryMotivations: HumanMotivation[];
  psychologicalMechanism: string;
  mindReadingRiskCheck: 'clean' | 'risk_flagged';
}

/**
 * 3. Content Value Evaluation
 * - 4 Core Hard Gates: Evidence + Attention + Reward + Closure
 * - 3 Non-Veto Competition Factors: Propagation + Operational Fit + Trend Fit
 */
export type CoreGateOutcome = 'PASS' | 'WEAK' | 'FAIL';

export interface ContentValueEvaluation {
  opportunityId: string;
  coreHardGates: {
    evidence: { outcome: 'PASS' | 'FAIL'; rationale: string };
    attention: { outcome: CoreGateOutcome; rationale: string };
    reward: { outcome: CoreGateOutcome; rationale: string };
    closure: { outcome: CoreGateOutcome; rationale: string };
  };
  competitionFactors: {
    propagation: {
      level: 'strong' | 'moderate' | 'weak';
      paths: Array<'share' | 'comment' | 'save' | 'follow' | 'imitate' | 'continue_watching'>;
      rationale: string;
    };
    operationalFit: {
      level: 'strong' | 'moderate' | 'weak' | 'unknown_no_account_context';
      rationale: string;
    };
    trendFit: {
      status: 'NOT_IMPLEMENTED';
      rationale: string;
    };
  };
  overallTier: 'high_value' | 'medium_conditional' | 'low_value' | 'rejected_evidence';
}

/**
 * 4. Content Hypothesis (at least 2 per high-value Opportunity)
 */
export interface ContentHypothesis {
  hypothesisId: string;
  opportunityId: string;
  hook: string;
  corePromise: string;
  storyStructure: string[];
  keyEvidence: ShotTimeRangeRef[];
  payoff: string;
  audience: string;
  humanMotivation: HumanMotivation[];
  trendAngle: 'NOT_IMPLEMENTED';
  propagationMechanism: string;
  evidenceRisk: string;
  operationalReason: string;
}

/**
 * 5. Winner Selection (explicitly supports NO_STRONG_CONTENT_OPPORTUNITY)
 */
export type WinnerDecisionStatus =
  | 'WINNER_SELECTED'
  | 'CONDITIONAL_MEDIUM_WINNER'
  | 'NO_STRONG_CONTENT_OPPORTUNITY';

export interface RejectedOpportunityRecord {
  opportunityId: string;
  reason: string;
  failedGate: string;
}

export interface WinnerTraceChain {
  winnerHypothesisId: string;
  opportunityId: string;
  humanMotivations: HumanMotivation[];
  coreHardGatesSummary: string;
  competitionFactorsSummary: string;
  evidenceSummary: string;
  sourceShotsAndRanges: ShotTimeRangeRef[];
}

export interface WinnerSelectionResult {
  decisionStatus: WinnerDecisionStatus;
  winner: ContentHypothesis | null;
  runnerUps: ContentHypothesis[];
  rejectedOpportunities: RejectedOpportunityRecord[];
  whyWinnerWins: string;
  whyAlternativesLose: Array<{
    hypothesisId: string;
    reason: string;
  }>;
  noProductionReason: string | null;
  traceChain: WinnerTraceChain | null;
}

/**
 * Top-level Content Director Intelligence v1 POC Report.
 */
export interface ContentDirectorIntelligenceReport {
  schemaVersion: 'content_director_intelligence_v1';
  caseId: string;
  projectId: string;
  domainLabel: string;
  sourceKind: InputSourceKind;
  syntheticNote: string | null;
  trendCultureStatus: 'NOT_IMPLEMENTED';
  model: string;
  tokenUsage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  opportunities: ContentOpportunity[];
  motivationAnalyses: HumanMotivationAnalysis[];
  valueEvaluations: ContentValueEvaluation[];
  hypotheses: ContentHypothesis[];
  winnerSelection: WinnerSelectionResult;
  openUncertainties: string[];
}
