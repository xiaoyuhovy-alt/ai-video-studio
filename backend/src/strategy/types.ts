/**
 * Phase 6A — Content Strategy Contract (v2).
 * Bridges frozen Phase 5 Content Intelligence -> Phase 6A Content Strategy -> future Phase 6B Edit Director.
 * Strictly additive; ZERO modifications to Phase 1–5 frozen modules.
 */

import type {
  ContentIntelligenceReport,
  TechnicalRiskLevel,
  TrendStrengthBasis,
  UnsupportedClaim,
} from '../intelligence/types.js';

export type ConversionGoal = 'awareness' | 'trust' | 'lead_gen' | 'engagement';
export type CtaType = 'none' | 'soft_engagement' | 'lead_inquiry';
export type NarrativeStage = 'hook' | 'tension' | 'proof' | 'turn' | 'payoff' | 'cta';
export type PacingIntent = 'fast' | 'steady' | 'pause' | 'build';
export type TechnicalRiskPolicy = 'AVOID_AS_HOOK' | 'ALLOW_BRIEF_SUPPORT' | 'EXCLUDE';

export interface ContentStrategyInput {
  projectId: string;
  intelligenceReport: ContentIntelligenceReport;
  selectedOpportunityId?: string; // defaults to intelligenceReport.recommendedOpportunityId
  selectedStoryId?: string;       // defaults to intelligenceReport.recommendedStoryId
  userOverrides?: {
    targetDurationSec?: number;
    targetPlatform?: string;
    targetAudience?: string;
    conversionGoal?: ConversionGoal;
    brandConstraints?: string[];  // explicit L2 facts or forbidden phrases from user
  };
}

export interface StrategyProofPoint {
  id: string;
  shotId: string;
  clipName: string;
  evidenceSources: string[];      // inherited from Phase 5 phase2.* fields
  observedFact: string;           // STRICT L0/L1 only
  factLevel: 'L0' | 'L1';
  marketingFraming: string;       // STRICT L3 marketing angle only (never masquerades as L0/L1)
  framingLevel: 'L3';
}

export interface StrategyNarrativeBeat {
  beatIndex: number;
  stage: NarrativeStage;
  narrativeJob: string;
  informationDelta: string;       // explicit new info added vs previous beat (anti-photo-album)
  candidateShotIds: string[];
  pacingIntent: PacingIntent;
  mustAvoid: string;
}

export interface StrategyTechnicalRiskRule {
  shotId: string;
  clipName: string;
  technicalRisk: TechnicalRiskLevel;
  rescueCandidate: boolean;
  policy: TechnicalRiskPolicy;
  reason: string;
}

export type StrategyGateGroup =
  | 'A_Source_Integrity'
  | 'B_Evidence_Integrity'
  | 'C_Strategy_Integrity'
  | 'D_Narrative_Integrity'
  | 'E_Technical_Boundary';

export interface StrategyValidationCheck {
  group: StrategyGateGroup;
  name: string;
  status: 'PASS' | 'FAIL';
  detail: string;
}

export interface ContentStrategy {
  strategyId: string;
  projectId: string;
  generatedAt: string;
  model: string;
  tokenUsage: { promptTokens: number; completionTokens: number; totalTokens: number };

  sourceOpportunityId: string;
  sourceStoryId: string;
  targetPlatform: string;
  targetDurationSec: number;

  audiencePositioning: {
    primaryAudience: string;
    audienceNeedOrTension: string;
    whyWatchNow: string;
    conversionGoal: ConversionGoal;
  };

  communicationArc: {
    hook: {
      viewerQuestionTriggered: string;
      visualAnchorShotId: string;
      visualAnchorClipName: string;
      hookIntent: string;
    };
    corePromise: {
      statement: string;
      supportingProofIds: string[]; // MUST reference >=1 real proofPoints[].id
      groundingSummary: string;
    };
    proofPoints: StrategyProofPoint[];
    payoff: string;
    cta: {
      type: CtaType;
      intent: string;
    };
  };

  narrativeBeats: StrategyNarrativeBeat[];

  creativeConstraints: {
    toneAndVoice: string;
    audioDirection: {
      originalSoundPriority: 'high' | 'medium' | 'low';
      bgmMoodIntent: string;
      needsVoiceover: boolean;
      needsOnScreenText: boolean;
    };
    technicalRiskHandling: StrategyTechnicalRiskRule[];
  };

  factualGovernance: {
    /** Verbatim deep copy of Phase 5 unsupportedClaims — Phase 6A may NEVER reduce, soften, or rewrite them. */
    inheritedUnsupportedClaims: UnsupportedClaim[];
    additionalUnsupportedClaims: UnsupportedClaim[];
    forbiddenCopyPhrases: string[];
  };

  editDirectorHandoff: {
    requiredProofShotIds: string[];
    excludedShotIds: string[];
    /** Deterministically computed from targetDurationSec (never LLM-invented). */
    targetDurationRangeSec: [number, number];
    trendContext: {
      trendId: string | null;
      trendTitle: string | null;
      trendStrengthBasis: TrendStrengthBasis | 'none';
    };
  };

  validation: {
    passed: boolean;
    checks: StrategyValidationCheck[];
  };
}
