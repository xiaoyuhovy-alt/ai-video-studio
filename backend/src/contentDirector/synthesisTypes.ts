import type { HumanMotivation, ShotTimeRangeRef } from './types.js';

/**
 * Three-tier Opportunity hierarchy:
 * - atomic: stands alone on a single fact / single shot
 * - composite: emerges ONLY when >=2 atomic facts form a verifiable relation producing a NEW proposition & extra reward
 * - strategic: reserved future interface (account/series/campaign level — NOT implemented in v1)
 */
export type OpportunityTier = 'atomic' | 'composite' | 'strategic';

export type CompositeRelationType =
  | 'capability_accumulation'
  | 'contrast'
  | 'transformation'
  | 'progression'
  | 'before_after'
  | 'cross_context_consistency'
  | 'cause_effect'
  | 'hidden_trait_discovery'
  | 'multi_proof'
  | 'narrative_sequence';

export interface AtomicFactRef {
  atomicId: string;
  shotId: string;
  clipName: string;
  timeRangeSec: [number, number];
  /** Pure L0/L1 factual observation verifiable inside this shot */
  observedFact: string;
  standaloneValueLevel: 'strong' | 'ordinary' | 'weak';
}

export interface SynthesisEligibilityCheck {
  combinedAtomicIds: string[];
  relationFormed: CompositeRelationType;
  newProposition: string;
  whySingleFactCannotExpressIt: string;
  extraAudienceReward: string;
  hasCompleteRealEvidence: boolean;
  temporalCausalSemanticLeakFree: boolean;
  ordinaryWhenSplit: boolean;
  verdict: 'ELIGIBLE_COMPOSITE' | 'REJECT_SYNTHESIS';
  rejectionReason: string | null;
}

/**
 * Composite Opportunity Schema
 */
export interface CompositeOpportunity {
  compositeId: string;
  tier: 'composite';
  relationType: CompositeRelationType;
  secondaryRelations?: CompositeRelationType[];
  sourceAtomicFacts: AtomicFactRef[];
  evidenceTimeRanges: ShotTimeRangeRef[];
  /** New proposition that CANNOT be expressed by any single constituent atomic fact */
  newProposition: string;
  trigger: string;
  audienceQuestion: string;
  expectedPayoff: string;
  extraAudienceReward: string;
  humanMotivation: HumanMotivation[];
  eligibilityCheck: SynthesisEligibilityCheck;
  evidenceRisks: string[];
}

/**
 * Reserved future interface (NOT implemented in v1).
 */
export interface StrategicOpportunityPlaceholder {
  strategicId: string;
  tier: 'strategic';
  status: 'RESERVED_FUTURE_INTERFACE_NOT_IMPLEMENTED';
}

export type AtomicVsCompositeWinnerKind =
  | 'strong_atomic_beats_weak_composite'
  | 'strong_composite_beats_ordinary_atomics'
  | 'independent_atomics_no_merge'
  | 'no_strong_content_opportunity';

export interface OpportunityRankingDecision {
  winnerKind: AtomicVsCompositeWinnerKind;
  winnerId: string | null;
  winnerTier: 'atomic' | 'composite' | null;
  whyWinnerWins: string;
  whyOthersLose: Array<{
    candidateId: string;
    tier: 'atomic' | 'composite';
    reason: string;
  }>;
  rejectedSyntheses: Array<{
    attemptedRelation: CompositeRelationType;
    atomicIds: string[];
    rejectionReason: string;
  }>;
}
