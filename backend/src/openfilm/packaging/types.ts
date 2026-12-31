import type { RenderTargetSpec } from '../../render/renderCompiler.js';

export type PackagingFactLevel = 'L0' | 'L1' | 'L2' | 'L3';

export type SafeAreaZone =
  | 'top_safe'
  | 'upper_mid'
  | 'lower_third'
  | 'bottom_cta';

export type CarrierBindingKind =
  | 'proof_point_shot_id'
  | 'moment_shot_id'
  | 'hook_shot_id'
  | 'manifest_q1_hook'
  | 'manifest_q6_hook'
  | 'approved_cta_carrier';

export interface PackagingSourceRef {
  sourceLayer: 'phase5_intelligence' | 'phase6a_strategy' | 'phase6b_editplan' | 'e2e_manifest';
  fieldPath: string;
  sourceShotId: string | null;
  bindingKind: CarrierBindingKind;
  verbatimSourceText: string;
  factLevel: PackagingFactLevel;
}

export interface BoundingBoxPx {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SubtitleCueSpec {
  id: string;
  shotIndex: number;
  shotId: string;
  clipName: string;
  lines: string[];
  text: string;
  fontSizePx: number;
  startSec: number;
  endSec: number;
  zone: SafeAreaZone;
  boxPx: BoundingBoxPx;
  sourceRef: PackagingSourceRef;
}

export interface DynamicTextSpec {
  id: string;
  kind: 'hook_question' | 'beat_callout' | 'payoff_tag';
  shotIndex: number;
  shotId: string;
  clipName: string;
  lines: string[];
  text: string;
  fontSizePx: number;
  startSec: number;
  endSec: number;
  zone: SafeAreaZone;
  boxPx: BoundingBoxPx;
  motionPreset: 'fade_up' | 'subtle_reveal' | 'none';
  sourceRef: PackagingSourceRef;
}

export interface TransitionSpec {
  cutIndex: number;
  fromShotId: string;
  toShotId: string | null;
  type: 'hard_cut' | 'fade_out_end' | 'subtle_opacity_in';
  durationSec: number;
  preservesZeroDrift: true;
}

export interface HookReinforcementSpec {
  enabled: boolean;
  targetShotId: string;
  clipName: string;
  startSec: number;
  endSec: number;
  visualTreatment: 'subtle_top_question';
  lines: string[];
  text: string;
  fontSizePx: number;
  zone: SafeAreaZone;
  boxPx: BoundingBoxPx;
  sourceRef: PackagingSourceRef;
}

export interface CtaCarrierSpec {
  strategyCtaType: 'lead_inquiry' | 'soft_engagement' | 'none';
  carrierRendered: boolean;
  carrierType: 'end_card_bar' | 'subtle_prompt' | 'none';
  targetShotId: string | null;
  startSec: number | null;
  endSec: number | null;
  text: string | null;
  fontSizePx: number | null;
  zone: SafeAreaZone;
  boxPx: BoundingBoxPx | null;
  sourceRef: PackagingSourceRef | null;
  missingApprovedCopyReason: string | null;
}

export interface SfxPlaceholderSlot {
  id: string;
  anchorTimeSec: number;
  trigger: 'hook_impact' | 'cut_whoosh' | 'cta_chime';
  status: 'reserved_v1b_not_implemented';
}

export interface SkippedShortShotNote {
  shotIndex: number;
  shotId: string;
  clipName: string;
  durationSec: number;
  reason: string;
}

export interface SkippedOverlayDecision {
  shotIndex: number;
  shotId: string;
  clipName: string;
  rendered: false;
  reason: 'SHORT_SHOT_UNDER_1_2S' | 'NO_VALID_SHOT_BINDING' | 'LAYOUT_EXCEEDS_SAFE_AREA';
  detail: string;
}

export interface VisualPackagingPlan {
  packagingVersion: 'v1-a.1';
  planId: string;
  editPlanId: string;
  strategyId: string | null;
  target: RenderTargetSpec;
  totalDurationSec: number;
  safeAreaPx: {
    top: number;
    bottom: number;
    left: number;
    right: number;
  };
  hookReinforcement: HookReinforcementSpec | null;
  subtitles: SubtitleCueSpec[];
  dynamicTexts: DynamicTextSpec[];
  transitions: TransitionSpec[];
  ctaCarrier: CtaCarrierSpec;
  sfxPlaceholders: SfxPlaceholderSlot[];
  skippedShortShots: SkippedShortShotNote[];
  skippedOverlayDecisions: SkippedOverlayDecision[];
  missingCopyNotes: string[];
  inheritedForbiddenCopyPhrases: string[];
  inheritedUnsupportedClaimsCount: number;
}

export interface PackagingOverlayTrace {
  id: string;
  kind: 'hook_reinforcement' | 'subtitle' | 'dynamic_text' | 'cta_carrier';
  overlayRelativePath: string;
  compiledSrc: string;
  compiledAt: number;
  durationSec: number;
  shotId: string | null;
  text: string;
  fontSizePx: number;
  zone: SafeAreaZone;
  boxPx: BoundingBoxPx;
  sourceRef: PackagingSourceRef;
}

export interface PackagingComposeResult {
  packagedProjectDir: string;
  filmHtmlPath: string;
  overlaysDir: string;
  packagingPlan: VisualPackagingPlan;
  overlayTraces: PackagingOverlayTrace[];
}

export interface PackagingAuditCheck {
  name:
    | 'director_fidelity'
    | 'shot_order_fidelity'
    | 'source_range_fidelity'
    | 'beat_fidelity'
    | 'content_fidelity'
    | 'cta_fidelity'
    | 'subtitle_traceability'
    | 'safe_area'
    | 'visual_collision'
    | 'unsupported_content'
    | 'packaging_scope_violation'
    | 'content_to_carrier_binding';
  status: 'PASS' | 'FAIL';
  detail: string;
}

export interface PackagingAuditReport {
  passed: boolean;
  directorFidelityPct: number;
  subtitleTraceabilityPct: number;
  unsupportedContentHits: number;
  packagingScopeViolations: number;
  contentToCarrierMismatches: number;
  visualCollisionCount: number;
  safeAreaViolationCount: number;
  checks: PackagingAuditCheck[];
}
