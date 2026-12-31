import type {
  ConditionalOutcomeBranches,
  DesignedEventProposal,
} from './contentDesignTypes.js';
import type {
  ContentDirectionPocInput,
  ContentDirectionPocResult,
  ProductionPathId,
} from './contentDirectionTypes.js';

export type ContentPlanStatus =
  | 'READY_FOR_USER_DECISION'
  | 'USER_ACCEPTED'
  | 'USER_REJECTED'
  | 'WAITING_FOR_EXECUTION'
  | 'READY_FOR_HANDOFF'
  | 'STOPPED';

export type UserPlanDecisionAction =
  | 'ACCEPT'
  | 'REJECT'
  | 'REQUEST_ALTERNATIVE'
  | 'EXECUTE_CAPTURE_TASK';

export type DownstreamHandoffTarget =
  | 'PHASE_6A_TO_6B_PRODUCTION'
  | 'CAPTURE_TASK_THEN_NEW_MATERIAL_DISCOVERY'
  | 'CONTENT_DIRECTION_REEVALUATION'
  | 'NONE_STOPPED';

export interface UserFacingDecisionSummary {
  whatWeRecommend: string;
  why: string;
  whatTheFinalContentWillCommunicate: string;
  whatYouNeedToDo: string;
  whatWeAreNotClaiming: string[];
}

export interface ContentPlanTraceability {
  sourceIds: {
    directionId: string;
    caseId: string;
    evidenceRefs: string[];
    humanContextIds: string[];
    designIds: string[];
  };
  sourceTypes: string[];
  relevantEvidenceReferences: string[];
  winnerPath: ProductionPathId;
  decisionRationale: string;
}

/**
 * Production Handoff Payload (ONLY valid for PATH_1_ATOMIC, PATH_2_COMPOSITE, PATH_3_HUMAN_CONTEXT_COMPOSITE).
 * Strictly read-only explanation & evidence handoff: NEVER mutates 6A or 6B.
 */
export interface ProductionHandoffSpec {
  handoffTarget: 'PHASE_6A_TO_6B_PRODUCTION';
  requiresReshoot: false;
  participatingMaterials: string[];
  /** Path 2 specific: emergent value summary & why single clip is insufficient */
  compositeContext?: {
    emergentValueSummary: string;
    whySingleClipInsufficient: string;
  };
  /** Path 3 specific: strict separation of AI-observed facts vs Human-attested context */
  humanContextBoundary?: {
    aiObservedFacts: string[];
    humanAttestedContext: string[];
    unlockedRelationSummary: string;
    humanContextExpandedBeyondLiteral: false;
  };
  /** Explicit guardrail marker: Content Plan MUST NOT carry 6A/6B mutation fields */
  prohibitedMutations?: {
    audienceOverride?: string;
    corePromiseOverride?: string;
    communicationTaskOverride?: string;
    shotSelectionOverride?: string[];
    timingOverride?: string;
  };
}

/**
 * Capture Task Spec (ONLY valid for PATH_4_CONTENT_DESIGN).
 * Capture Task != Production. After execution: New Material -> Discovery -> Synthesis -> Content Direction.
 */
export interface CaptureTaskSpec {
  notYetOccurred: true;
  handoffTarget: 'CAPTURE_TASK_THEN_NEW_MATERIAL_DISCOVERY';
  directHandoffTo6BForbidden: true;
  designedEvent: {
    designId: string;
    title: string;
    designType: DesignedEventProposal['designType'];
    availabilityRequirement: DesignedEventProposal['availabilityRequirement'];
    skipConditionIfUnavailable: string | null;
  };
  whyThisEventMatters: string;
  executionInstructions: string;
  observationDimensions: string[];
  captureRequirements: string[];
  conditionalOutcomeBranches: ConditionalOutcomeBranches;
  /** Strictly confirmed facts already existing BEFORE shooting (must NEVER include future test outcomes) */
  confirmedExistingFacts: string[];
  nextStepAfterExecution: 'NEW_MATERIAL_TO_DISCOVERY_SYNTHESIS_DIRECTION';
}

/**
 * Abort Report (ONLY valid for PATH_5_ABORT).
 */
export interface AbortPlanReport {
  handoffTarget: 'NONE_STOPPED';
  abortReason: string;
  whatWasConsidered: Array<{
    pathId: ProductionPathId;
    applicable: boolean;
    summary: string;
  }>;
  whyNoProductionPathIsWorthwhile: string;
}

export interface ContentPlan {
  schemaVersion: 'content_plan_contract_v1';
  planId: string;
  sourceWinnerPath: ProductionPathId;
  sourceDirectionId: string;
  status: ContentPlanStatus;
  allowedUserActions: UserPlanDecisionAction[];
  userFacingDecision: UserFacingDecisionSummary;
  traceability: ContentPlanTraceability;
  /** Populated ONLY for PATH_1 / PATH_2 / PATH_3 */
  productionHandoff: ProductionHandoffSpec | null;
  /** Populated ONLY for PATH_4_CONTENT_DESIGN */
  captureTask: CaptureTaskSpec | null;
  /** Populated ONLY for PATH_5_ABORT */
  abortReport: AbortPlanReport | null;
  /** Optional non-binding upgrade hint carried verbatim from Direction (never overrides Winner) */
  upgradeNote: {
    pathId: ProductionPathId;
    whenWorthUpgrading: string;
  } | null;
}

export interface ContentPlanBuildInput {
  directionId: string;
  directionInput: ContentDirectionPocInput;
  directionResult: ContentDirectionPocResult;
  /** Required when Winner is PATH_4_CONTENT_DESIGN: frozen Content Design v1.1 proposal + hypothesis */
  selectedDesignProposal?: {
    event: DesignedEventProposal;
    conditionalBranches: ConditionalOutcomeBranches;
    whyEventMatters: string;
  } | null;
  /** Explicit non-claims inherited from upstream unsupportedClaims / honesty guardrails */
  notClaimingList?: string[];
}

export interface UserDecisionTransitionResult {
  accepted: boolean;
  action: UserPlanDecisionAction;
  previousStatus: ContentPlanStatus;
  nextStatus: ContentPlanStatus;
  handoffTarget: DownstreamHandoffTarget;
  controlReturnedTo: 'DOWNSTREAM_6A_6B_PRODUCTION' | 'USER_REAL_WORLD_CAPTURE' | 'CONTENT_DIRECTION' | 'NONE_STOPPED';
  rejectionReason: string | null;
}

export interface ContentPlanAuditCheck {
  checkName: string;
  passed: boolean;
  detail: string;
}

export interface ContentPlanAuditResult {
  allPassed: boolean;
  checks: ContentPlanAuditCheck[];
}
