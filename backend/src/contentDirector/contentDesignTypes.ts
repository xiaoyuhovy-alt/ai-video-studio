import type { AtomicFactRef, CompositeRelationType } from './synthesisTypes.js';
import type { HumanMotivation, InputSourceKind } from './types.js';

export type ContentDesignTriggerVerdict =
  | 'TRIGGER_CONTENT_DESIGN'
  | 'SKIP_DESIGN_EXISTING_MATERIAL_SUFFICIENT';

export type DesignedEventType =
  | 'real_world_test'
  | 'challenge_or_qa'
  | 'process_capture'
  | 'comparison_experiment'
  | 'human_interaction'
  | 'environment_event';

export type ExecutionFeasibility =
  | 'low_cost_immediate'
  | 'weather_or_site_dependent'
  | 'requires_coordination';

export type AvailabilityRequirement =
  | 'STANDARD_AVAILABLE'
  | 'OPTIONAL_IF_AVAILABLE';

/**
 * Bucket 1: Existing Facts (L0/L1 — already observed in pixels, AI can state now)
 */
export interface ExistingFactItem {
  atomicId: string;
  shotId: string;
  clipName: string;
  timeRangeSec: [number, number];
  observedFact: string;
  epistemicLevel: 'L0_L1_OBSERVED';
}

/**
 * Bucket 2: Human Context (L2_HUMAN_ATTESTED — known & confirmed by user, invisible in pixels)
 */
export interface HumanContextItem {
  contextId: string;
  statement: string;
  epistemicLevel: 'L2_HUMAN_ATTESTED';
}

/**
 * Bucket 3: Designed Event (NOT YET OCCURRED — concrete real-world task proposed for the user to shoot/execute)
 * Strictly structured as: Test Protocol -> Capture Plan -> Observation Dimensions (NO pre-baked outcomes).
 */
export interface DesignedEventProposal {
  designId: string;
  /** Hard-locked status: MUST NOT be treated as already-filmed fact */
  status: 'NOT_YET_OCCURRED_PROPOSAL';
  designType: DesignedEventType;
  title: string;
  /** Which specific weakness/gap in existing footage this design resolves */
  missingElementTargeted: string;
  /** Concrete, realistic Test Protocol (who with real identity, where, what neutral action to run) */
  testProtocol: string;
  /** Exact visual/audio evidence to capture during execution (without pre-scripting favorable outcomes) */
  capturePlan: string[];
  /** Neutral observation dimensions to record honestly during execution */
  observationDimensions: string[];
  /** How it combines with existing shots if executed */
  pairsWithAtomicIds: string[];
  expectedUnlockedRelation: CompositeRelationType;
  executionFeasibility: ExecutionFeasibility;
  /** Contingent premises (weather, competitor on site, special vehicle) MUST be marked OPTIONAL_IF_AVAILABLE */
  availabilityRequirement: AvailabilityRequirement;
  /** Required when OPTIONAL_IF_AVAILABLE: explicit instruction to skip if unavailable */
  skipConditionIfUnavailable: string | null;
  /** What must NOT be pre-claimed before actually filming */
  honestyGuardrail: string;
}

export interface ConditionalOutcomeBranches {
  /** How the content can be framed ONLY IF real observation supports the hypothesis */
  if_observation_supports_claim: string;
  /** How to handle or pivot honestly IF real observation does NOT support the hypothesis */
  if_observation_does_not_support_claim: string;
}

/**
 * Bucket 4: Projected Content Hypothesis (CONDITIONAL — 1:1 with each DesignedEvent)
 */
export interface ProjectedContentHypothesis {
  hypothesisId: string;
  linkedDesignedEventId: string;
  /** Hard-locked flag: this hypothesis is conditional on real execution */
  conditionalOnExecution: true;
  /** Explicit statement that the result has NOT yet occurred */
  resultNotYetOccurredNotice: string;
  projectedHook: string;
  projectedAudienceQuestion: string;
  projectedStructure: string[];
  conditionalBranches: ConditionalOutcomeBranches;
  humanMotivation: HumanMotivation[];
  whyStrongerThanExistingMaterial: string;
  executionRiskIfOutcomeFlat: string;
}

export interface ContentDesignAuditCheck {
  checkName: string;
  passed: boolean;
  detail: string;
}

export interface ContentDesignPocInput {
  caseId: string;
  domainLabel: string;
  sourceKind: InputSourceKind;
  syntheticNote?: string | null;
  atomicFacts: AtomicFactRef[];
  humanContext: string[];
  unsupportedClaims?: string[];
  /** Result from prior Discovery + Synthesis step proving existing material is insufficient */
  priorSynthesisVerdict: 'TRUE_EMERGENCE_FOUND' | 'NO_ELIGIBLE_COMPOSITE';
  priorSynthesisSummary: string;
  priorRejectedSyntheses: Array<{
    attemptedRelation: string;
    atomicIds: string[];
    rejectionReason: string;
  }>;
}

export interface ContentDesignPocResult {
  schemaVersion: 'content_design_poc_v1_1';
  caseId: string;
  domainLabel: string;
  sourceKind: InputSourceKind;
  syntheticNote: string | null;
  triggerVerdict: ContentDesignTriggerVerdict;
  materialGapDiagnosis: {
    whyExistingMaterialIsInsufficient: string;
    rejectedPseudoAngles: string[];
    missingValueDimensions: string[];
  };
  /** Four strictly separated epistemic buckets */
  existingFacts: ExistingFactItem[];
  humanContext: HumanContextItem[];
  designedEvents: DesignedEventProposal[];
  projectedContentHypotheses: ProjectedContentHypothesis[];
  recommendedFirstDesignId: string | null;
  whyRecommendedFirst: string;
  auditChecks: ContentDesignAuditCheck[];
  allAuditChecksPassed: boolean;
  model: string;
  tokenUsage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}
