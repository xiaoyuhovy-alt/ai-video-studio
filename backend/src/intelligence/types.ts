/**
 * Phase 5 Upgrade — AI Content Intelligence / AI Content Director Core Types.
 * Strictly additive; zero modifications to Phase 1–4B CLOSED modules.
 */

export type FactLevel = 'L0' | 'L1' | 'L2' | 'L3' | 'L4';

export interface InterestingMoment {
  id: string;
  shotId: string;
  clipName: string;
  timeRangeSec: string;
  momentTitle: string;
  whyInteresting: string;
  nonObviousAngle: string;
  evidence: string;
  evidenceSources: string[]; // e.g. ["phase2.scene", "phase2.visualFocus", "phase2.subject"]
  evidenceLevel: FactLevel;
  confidence: number;
}

export type TechnicalRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';
export type TechnicalDecision =
  | 'READY'
  | 'USE_WITH_CAUTION'
  | 'RESCUE_CANDIDATE'
  | 'LOW_VALUE_RISK';

export interface ContentValueAssessment {
  shotId: string;
  clipName: string;
  resolution: string | null;
  visualQuality: number;
  technicalQuality: number;
  technicalRisk: TechnicalRiskLevel;
  lowResWarning: string | null;
  rescueCandidate: boolean;
  technicalDecision: TechnicalDecision;
  attentionValue: number;
  emotionalValue: number;
  informationalValue: number;
  proofValue: number;
  noveltyValue: number;
  transformationValue: number;
  humanValue: number;
  commercialValue: number;
  curiosityValue: number;
  trendPotential: number;
  replayPotential: number;
  sharePotential: number;
  overallContentValue: number;
  highValueEvidence: string;
  evidenceLevel: FactLevel;
  whyBeyondVisualQuality: string;
  confidence: number;
}

export type MinedValueType =
  | 'Product Value'
  | 'Business Value'
  | 'Visual Value'
  | 'Human Value'
  | 'Technical Value'
  | 'Emotional Value'
  | 'Curiosity Value'
  | 'Proof Value'
  | 'Transformation Value'
  | 'Contrast'
  | 'Conflict'
  | 'Surprise'
  | 'Before/After'
  | 'Hidden Detail'
  | 'Demonstrable Difference';

export interface MinedValue {
  id: string;
  valueType: MinedValueType;
  statement: string;
  evidence: string;
  evidenceShotIds: string[];
  evidenceLevel: FactLevel;
  isHypothesis?: boolean;
  audienceRelevance: number; // 0 - 100
  novelty: number; // 0 - 100
  proofStrength: number; // 0 - 100
  commercialRelevance: number; // 0 - 100
  confidence: number; // 0 - 1
}

export interface ShotRelationship {
  type:
    | 'process_sequence'
    | 'contrast'
    | 'before_after'
    | 'scale_context'
    | 'detail_to_whole'
    | 'environment_continuity';
  fromShotId: string;
  fromClipName: string;
  toShotId: string;
  toClipName: string;
  description: string;
  narrativeUse: string;
}

export interface RepetitionGroup {
  groupLabel: string;
  shotIds: string[];
  clipNames: string[];
  redundantInfo: string;
  keepShotId: string;
  keepClipName: string;
  reason: string;
}

export type TrendCategory =
  | 'topic_trend'
  | 'format_trend'
  | 'hook_trend'
  | 'visual_grammar'
  | 'audio_cultural_signal'
  | 'audience_conversation'
  | 'cultural_moment';

export type TrendSourceType = 'model_estimate' | 'curated_sample' | 'external_api';
export type TrendStrengthBasis = 'model_estimated_hypothesis' | 'external_verified';

export interface TrendSignalInput {
  id: string;
  category: TrendCategory;
  title: string;
  description: string;
  platform: string;
  region?: string;
  vertical?: string;
  timing?: string;
  typicalHook?: string;
  typicalVisualGrammar?: string;
  trendStrength: number; // 0 - 100
  saturationRisk: number; // 0 - 100
  trendSource?: TrendSourceType;
  trendStrengthBasis?: TrendStrengthBasis;
  trendEvidence?: string;
  trendTimeWindow?: string;
  trendConfidence?: number; // 0 - 1
}

export type TrendFitVerdict = 'RECOMMENDED' | 'CONDITIONAL' | 'NOT_RECOMMENDED';

export interface TrendFitAssessment {
  trendId: string;
  trendTitle: string;
  category: TrendCategory;
  platform: string;
  trendStrength: number; // 0 - 100
  trendSource: TrendSourceType;
  trendStrengthBasis: TrendStrengthBasis;
  trendEvidence: string;
  trendTimeWindow: string;
  trendConfidence: number; // 0 - 1
  materialFit: number; // 0 - 100
  audienceFit: number; // 0 - 100
  commercialFit: number; // 0 - 100
  proofAvailability: number; // 0 - 100
  formatFit: number; // 0 - 100
  timingFit: number; // 0 - 100
  saturationRisk: number; // 0 - 100
  trendFitScore: number; // deterministic 0 - 100
  opportunityScore: number; // deterministic 0 - 100
  verdict: TrendFitVerdict;
  reason: string;
  matchingShotIds: string[];
}

export interface OpportunityEvidenceRef {
  shotId: string;
  clipName: string;
  evidence: string;
  evidenceLevel: FactLevel;
}

export interface ContentOpportunity {
  id: string;
  topic: string;
  angle: string;
  audience: string;
  hook: string;
  coreValue: string;
  supportingEvidence: OpportunityEvidenceRef[];
  relevantTrend: {
    trendId: string;
    trendTitle: string;
    verdict: TrendFitVerdict;
  } | null;
  trendFit: number; // 0 - 100
  format: string;
  novelty: number; // 0 - 100
  curiosity: number; // 0 - 100
  proofStrength: number; // 0 - 100
  commercialPotential: number; // 0 - 100
  timing: string;
  saturationRisk: number; // 0 - 100
  risk: string;
  confidence: number; // 0 - 1
  opportunityScore: number; // deterministic 0 - 100
  recommendedStoryStructure: string[];
}

export interface StoryBeatPlan {
  beatIndex: number;
  role: string;
  shotId: string;
  clipName: string;
  timeRangeIntent: string;
  whatViewerSees: string;
  whatViewerThinks: string;
  purpose: string;
  evidenceLevel: FactLevel;
}

export interface StoryCandidate {
  id: string;
  opportunityId: string;
  title: string;
  angle: string;
  coreMessage: string;
  estimatedDurationSec: number;
  beatSequence: StoryBeatPlan[];
  whyHumanDirectorWouldShootIt: string;
  confidence: number;
}

export interface UnsupportedClaim {
  claim: string;
  reason: string;
  neededFromUser: string;
}

export interface IntelligenceValidationCheck {
  name: string;
  status: 'PASS' | 'FAIL';
  detail: string;
}

export interface ContentIntelligenceReport {
  projectId: string;
  targetPlatform: string;
  targetAudience: string;
  generatedAt: string;
  model: string;
  tokenUsage: { promptTokens: number; completionTokens: number; totalTokens: number };

  // A - M required deliverables
  topInterestingMoments: InterestingMoment[];
  contentValueAssessments: ContentValueAssessment[];
  minedValues: MinedValue[];
  relationships: ShotRelationship[];
  repetitionGroups: RepetitionGroup[];
  trendCandidates: TrendSignalInput[];
  trendFits: TrendFitAssessment[];
  contentOpportunities: ContentOpportunity[];
  storyCandidates: StoryCandidate[];
  recommendedOpportunityId: string;
  recommendedStoryId: string;
  recommendationReasoning: string;
  unsupportedClaims: UnsupportedClaim[];
  confidence: number;

  validation: {
    passed: boolean;
    checks: IntelligenceValidationCheck[];
  };
}
