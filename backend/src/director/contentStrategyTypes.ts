/**
 * Phase 5 — Content Director v1: Content Strategy Contract.
 * Strictly separated from Edit Director (Phase 3A) and Expression Layer (Subtitles/TTS/Stabilization).
 */

export type NarrativeBeatRole =
  | 'hook'
  | 'problem'
  | 'promise'
  | 'context'
  | 'proof'
  | 'process'
  | 'detail'
  | 'comparison'
  | 'result'
  | 'payoff'
  | 'cta';

export type InfoPriority = 'P0' | 'P1' | 'P2' | 'P3';

export interface NarrativeBeat {
  id: string;
  role: NarrativeBeatRole;
  startIntent: string;
  endIntent: string;
  viewerQuestion: string;
  informationDelivered: string;
  requiredProof: string;
  preferredShotTypes: string[];
  approximateDuration: number;
  status: 'supported' | 'hypothesis' | 'unsupported';
}

export interface InformationHierarchyItem {
  priority: InfoPriority;
  information: string;
  rationale: string;
  supportingShotIds: string[];
}

export interface ProofPoint {
  claim: string;
  evidenceShotIds: string[];
  evidenceClipNames: string[];
  whatShotProves: string;
  strength: 'strong' | 'moderate' | 'weak';
}

export interface RepetitionAvoidanceItem {
  groupLabel: string;
  shotIds: string[];
  clipNames: string[];
  redundantInformation: string;
  keepShotId: string;
  keepClipName: string;
  reason: string;
}

export interface ShotRequirement {
  id: string;
  informationGoal: string;
  narrativeRole: NarrativeBeatRole;
  proofFor: string;
  priority: InfoPriority;
  preferredShotType: string;
  avoidIf: string[];
  candidateShotIds: string[];
  rescueCandidate: boolean;
  rescuePriority: 'none' | 'low' | 'medium' | 'high';
  rescueReason?: string;
}

export interface AudioBeatIntent {
  timeRangeSec: string;
  bgmAction: string;
  ambientAction: string;
  purpose: string;
}

export interface AudioStrategy {
  bgmRole: string;
  ambientRole: string;
  voiceoverRequired: boolean;
  sfxRequired: boolean;
  duckingMoments: string[];
  silenceMoments: string[];
  audioBeats: AudioBeatIntent[];
}

export interface SubtitleStrategy {
  required: boolean;
  keyMessages: string[];
  timingIntent: Array<{ timeRangeSec: string; message: string; purpose: string }>;
  styleIntent: string;
  expressionLayerStatus: 'expression_layer_pending';
}

export interface VoiceoverStrategy {
  required: boolean;
  script: string;
  timing: Array<{ timeRangeSec: string; line: string }>;
  expressionLayerStatus: 'expression_layer_pending';
}

export interface UnsupportedClaimItem {
  claim: string;
  reason: string;
  neededFromUser: string;
}

export interface ContentStrategy {
  audience: string;
  objective: string;
  corePromise: string;

  hook: string;
  hookType: string;
  hookReason: string;
  hookCandidateShotIds: string[];

  narrativeStructure: NarrativeBeat[];
  informationHierarchy: InformationHierarchyItem[];
  proofPoints: ProofPoint[];

  selectedMessage: string;
  payoff: string;
  cta: string;

  visualStrategy: string;
  audioStrategy: AudioStrategy;
  subtitleStrategy: SubtitleStrategy;
  voiceoverStrategy: VoiceoverStrategy;

  repetitionAvoidance: RepetitionAvoidanceItem[];
  shotRequirements: ShotRequirement[];
  unsupportedClaims: UnsupportedClaimItem[];
  baselineImprovements: string[];

  confidence: number; // 0 - 1
}

export interface ContentStrategyValidationCheck {
  name: string;
  status: 'PASS' | 'FAIL';
  detail: string;
}

export interface ContentStrategyValidationReport {
  passed: boolean;
  checks: ContentStrategyValidationCheck[];
}
