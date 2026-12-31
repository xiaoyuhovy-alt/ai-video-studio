import type { ProductionPathId } from './contentDirectionTypes.js';
import type { InputSourceKind } from './types.js';

export type RelevanceLevel =
  | 'broad'
  | 'target_audience'
  | 'industry_only'
  | 'low_relevance';

export type ValueStrength = 'strong' | 'moderate' | 'weak' | 'none';

export type ScarcityType =
  | 'natural_scarcity'
  | 'role_behavior_scene_mismatch'
  | 'scale_difference'
  | 'big_to_small'
  | 'small_to_big'
  | 'created_scarcity'
  | 'weak_or_none';

export type DensityLevel = 'strong' | 'medium' | 'weak';
export type MultimodalLevel = 'rich' | 'moderate' | 'minimal';

export type EntryPointType =
  | 'pain_point'
  | 'hot_topic'
  | 'phenomenon'
  | 'celebrity_reference'
  | 'classic_reference'
  | 'relatable_topic'
  | 'direct_product_problem'
  | 'none';

export type ConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export type SubjectAudienceScope =
  | 'universal_life_or_pet'
  | 'buyer_or_owner_problem'
  | 'factory_process_or_b2b_showcase'
  | 'generic_static_environment';

export interface AudienceValueValidation {
  relevance: {
    level: RelevanceLevel;
    targetAudience: string[];
    rationale: string;
  };
  reward: {
    practicalValue: ValueStrength;
    emotionalValue: ValueStrength;
    rationale: string;
  };
  scarcity: {
    level: ValueStrength;
    types: ScarcityType[];
    rationale: string;
  };
  informationDensity: {
    timeToCore: DensityLevel;
    usefulInformationDensity: DensityLevel;
    unnecessaryWaiting: boolean;
    multimodalInformation: MultimodalLevel;
  };
  curiosity: {
    questionPresent: boolean;
    uncertaintyPresent: boolean;
    payoffPathVisible: boolean;
    rationale: string;
  };
  entryPoint: {
    type: EntryPointType;
    strength: ValueStrength;
    rationale: string;
  };
  audienceValueSummary: {
    profileLabel: 'STRONG' | 'MODERATE' | 'WEAK' | 'POTENTIAL_STRONG' | 'POTENTIAL_MODERATE';
    mainFinding: string;
    strengths: string[];
    weaknesses: string[];
    improvementOpportunity: string | null;
    confidence: ConfidenceLevel;
  };
  evidenceRefs: string[];
}

export interface AudienceValueValidationInput {
  caseId: string;
  caseLabel: string;
  sourceKind: InputSourceKind;
  /** Upstream read-only Content Value tier (never mutated) */
  upstreamContentValue: 'High' | 'Medium' | 'Low/Medium' | 'Potential';
  /** Upstream read-only Content Direction Winner (never mutated) */
  sourceWinnerPath: ProductionPathId;
  /** Strictly separated epistemic inputs */
  aiObservedFacts: string[];
  humanAttestedContext: string[];
  /** Present ONLY when evaluating a NOT_YET_OCCURRED Content Design proposal */
  designedEventProposal?: {
    designId: string;
    status: 'NOT_YET_OCCURRED_PROPOSAL';
    title: string;
    testProtocol: string;
    observationDimensions: string[];
    targetProblem: string;
  } | null;
  /** Domain-agnostic observable framing signals derived from upstream outputs */
  framingSignals: {
    subjectAudienceScope: SubjectAudienceScope;
    targetAudienceLabels: string[];
    viewerFacingQuestion: string | null;
    solvesConcretePracticalProblem: boolean;
    deliversRelatableEmotionalMoment: boolean;
    openingDirectToCore: boolean;
    hasUnnecessaryWaitingIntro: boolean;
    hasActionOrEventChange: boolean;
    hasMultiSceneOrMultimodalVariety: boolean;
    hasVisiblePayoffPath: boolean;
    outcomeStillUncertain: boolean;
    entryPointType: EntryPointType;
    verifiedScarcitySignals: ScarcityType[];
  };
}

export interface AudienceValueValidationAuditCheck {
  checkName: string;
  passed: boolean;
  detail: string;
}

export interface AudienceValueValidationResult {
  schemaVersion: 'audience_value_validation_v0';
  caseId: string;
  caseLabel: string;
  sourceKind: InputSourceKind;
  evaluationMode: 'OBSERVED_MATERIAL' | 'NOT_YET_OCCURRED_PROPOSAL';
  upstreamContentValue: AudienceValueValidationInput['upstreamContentValue'];
  /** Read-only echo of Direction Winner; Validator MUST NEVER mutate it */
  sourceWinnerPathUnchanged: ProductionPathId;
  /** Strictly separated: populated ONLY for observed footage */
  observedAudienceValue: AudienceValueValidation | null;
  /** Strictly separated: populated ONLY for NOT_YET_OCCURRED proposals */
  projectedAudienceValuePotential: (AudienceValueValidation & {
    conditionalOnExecution: true;
    outcomeUncertaintyStillPresent: true;
  }) | null;
  /** Explicit flag proving Content Value != Audience Value mismatch if detected */
  contentVsAudienceGapDetected: boolean;
  contentVsAudienceGapNote: string | null;
  /** Hard-locked read-only safety marker: Validator NEVER creates 6A/6B/production handoff */
  productionHandoffCreated: false;
  auditChecks: AudienceValueValidationAuditCheck[];
  allAuditChecksPassed: boolean;
}

export interface AudienceValueValidationReportRow {
  caseId: string;
  caseLabel: string;
  contentValue: string;
  audienceValue: string;
  mainGap: string;
  gapDetected: boolean;
}

export interface AudienceValueValidationReport {
  schemaVersion: 'audience_value_validation_report_v0';
  rows: AudienceValueValidationReportRow[];
  counterIntuitiveCaseVerified: boolean;
  allCasesAuditPassed: boolean;
}
