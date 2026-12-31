export type ProjectPurpose =
  | '企业宣传'
  | '产品展示'
  | '工程展示'
  | '获客'
  | '社交媒体'
  | '';

export type ProjectVibe =
  | 'ai_decide'
  | '新颖'
  | '稳重'
  | '高级'
  | '专业'
  | '纪实';

export type AssetKind = 'video' | 'image' | 'audio';

export type AnalysisStatus = 'pending' | 'analyzing' | 'completed' | 'failed';

export type ShotType = 'wide' | 'medium' | 'close_up' | 'detail' | 'aerial' | 'unknown';

export type CameraMotionType =
  | 'static'
  | 'slow_pan'
  | 'fast_pan'
  | 'tilt'
  | 'dolly'
  | 'tracking'
  | 'handheld'
  | 'drone'
  | 'mixed'
  | 'unknown';

export interface RecommendedUse {
  suitable: string[];
  avoid: string[];
}

export interface ClipAnalysis {
  scene: string;
  subject: string;
  shotType: ShotType;
  cameraMotion: CameraMotionType;
  composition: string;
  lighting: string;
  color: string;
  qualityScore: number; // 0 - 100
  visualFocus?: string;
  visualQuality?: number; // 0 - 100
  usableStart?: number;
  usableEnd?: number;
  continuity?: string;
  anomalies?: string[];
  visualTags: string[];
  recommendedUse: RecommendedUse;
  confidence: number; // 0 - 1
}

export type LightingEventType = 'welding_flash' | 'brightness_spike' | 'lighting_shift';

export interface LightingEvent {
  type: LightingEventType;
  startSec: number;
  endSec: number;
  peakTimeSec: number;
  deltaY: number;
  peakYHigh: number;
  description: string;
}

export interface ShotSegment {
  index: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  kind: 'stable_hold' | 'smooth_motion' | 'active_motion' | 'high_shake' | 'flash_event';
  meanMafd: number;
  peakMafd: number;
  stabilityScore: number; // 0 - 100
  isUsableCandidate: boolean;
  reason: string;
}

export interface ShotMotionStats {
  sampleFps: number;
  sampleCount: number;
  meanMafd: number;
  rawMeanMafd: number;
  peakMafd: number;
  peakTimeSec: number;
  startThirdMafd: number;
  middleThirdMafd: number;
  endThirdMafd: number;
  flashAffectedFrames: number;
  lightingEvents: LightingEvent[];
  motionProfile: 'static' | 'steady_low' | 'steady_moderate' | 'burst_middle' | 'high_dynamic' | 'unknown';
  summary: string;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  imageCount: number;
  cacheHit: boolean;
}

export type VisionMode = 'mock' | 'api';
export type VisionProviderType = 'mock' | 'openai_compatible';

export interface ShotKeyframeUrls {
  start: string | null;
  mid: string | null;
  end: string | null;
}

export interface ShotRecord {
  id: string;
  assetId: string;
  projectId: string;
  shotIndex: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  visualStart: number;
  visualEnd: number;
  usableStart: number;
  usableEnd: number;
  segments: ShotSegment[];
  lightingEvents: LightingEvent[];
  contactSheetKey: string | null;
  contactSheetUrl: string | null;
  keyframeUrls: ShotKeyframeUrls;
  motionStats: ShotMotionStats | null;
  visionProvider: VisionProviderType | null;
  visionModel: string | null;
  visionRawJson: Record<string, unknown> | null;
  clipAnalysis: ClipAnalysis | null;
  tokenUsage: TokenUsage | null;
  analysisDurationMs: number | null;
  status: AnalysisStatus;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Asset {
  id: string;
  projectId: string;
  filename: string;
  originalName: string;
  mimeType: string;
  kind: AssetKind;
  sizeBytes: number;
  storageKey: string;
  thumbnailKey: string | null;
  contentHash: string | null;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  aspectRatio: number | null;
  fps: number | null;
  codec: string | null;
  hasAudio: boolean;
  audioCodec: string | null;
  rotation: number;
  colorSpace: string | null;
  colorTransfer: string | null;
  colorPrimaries: string | null;
  isHdr: boolean;
  proxyKey: string | null;
  proxyWidth: number | null;
  proxyHeight: number | null;
  proxyFps: number | null;
  analysisStatus: AnalysisStatus;
  analysisError: string | null;
  analyzedAt: string | null;
  shotCount?: number;
  primaryAnalysis?: ClipAnalysis | null;
  createdAt: string;
}

export interface AssetAnalysisDetail {
  asset: Asset;
  shots: ShotRecord[];
  summary: {
    totalShots: number;
    completedShots: number;
    failedShots: number;
    cacheHits: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
    totalTokens: number;
    totalImagesSent: number;
    totalDurationMs: number;
    visionProvider: VisionProviderType | null;
  };
}

export interface TimelineClipItem {
  id: string;
  assetId: string;
  clipLabel: string;
  sourceStart: number;
  sourceEnd: number;
  timelineStart: number;
  timelineEnd: number;
  reason?: string;
  transitionIn?: 'hard_cut' | 'crossfade' | 'dip_to_black';
}

export interface AudioTrackItem {
  id: string;
  kind: 'bgm' | 'sfx' | 'voiceover';
  label: string;
  assetId?: string;
  start: number;
  end: number;
  volume: number;
}

export interface ParameterizedTimeline {
  version: number;
  style: string;
  targetDurationSec: number;
  clips: TimelineClipItem[];
  audio: AudioTrackItem[];
  subtitles: Array<{ id: string; start: number; end: number; text: string }>;
  color: {
    preset: string;
    exposure: number;
    contrast: number;
    saturation: number;
  };
}

export interface QualityReport {
  visualConsistency: number;
  pacing: number;
  transitions: number;
  audioBalance: number;
  overallPolish: number;
  totalScore: number;
  issues: string[];
}

export type EditPlanStyleKey = 'modern_industrial' | 'pro_corporate';

export type EditPlanRole =
  | 'hook'
  | 'establishing'
  | 'process'
  | 'detail'
  | 'craftsmanship'
  | 'transition'
  | 'climax'
  | 'ending';

export type TransitionIntent =
  | 'hard_cut'
  | 'action_match'
  | 'flash_cut'
  | 'dissolve'
  | 'fade_out';

export interface SelectedShot {
  id: string;
  shotId: string;
  assetId: string;
  clipName: string;
  sourceStart: number;
  sourceEnd: number;
  duration: number;
  timelineStart: number;
  timelineEnd: number;
  role: EditPlanRole;
  reason: string;
  priority: number; // 1 - 10
  transitionIntent: TransitionIntent;
  anomalyHandling?: string;
  /** Structured deterministic bottom crop percentage (0-15) for watermark removal; Compiler executes this directly */
  cropBottomPct?: number;
  qualityOverrideReason?: string;
}

export interface RejectedShot {
  shotId: string;
  assetId: string;
  clipName: string;
  reason: string;
  anomalies: string[];
}

export interface EmotionalCurvePoint {
  timeSec: number;
  energy: number; // 0 - 1
  phase: string;
  label: string;
}

export interface DirectorPacing {
  avgShotDurationSec: number;
  minShotDurationSec: number;
  maxShotDurationSec: number;
  rhythmStyle: string;
  notes: string;
}

export interface DurationBudget {
  targetDuration: number;
  minAcceptableDuration: number;
  maxTotalDuration: number;
  maxSingleShotDuration: number;
  durationTolerance: number;
  actualDuration: number;
  withinBudget: boolean;
  sufficientForTarget: boolean;
}

export interface BgmBeatAnalysis {
  assetId: string;
  contentHash: string;
  durationSec: number;
  bpm: number;
  beats: number[];
  downbeats: number[];
  energyCurve: number[];
  analyzedAt: string;
}

export interface BeatSnapDecision {
  cutIndex: number;
  leftShotId: string;
  leftClipName: string;
  originalTime: number;
  snappedTime: number;
  targetBeat: number | null;
  beatKind: 'downbeat' | 'beat' | null;
  deltaSec: number;
  accepted: boolean;
  rejectReason?: string;
}

export interface BeatAlignmentPlan {
  enabled: boolean;
  maxShiftSec: number;
  decisions: BeatSnapDecision[];
}

export interface AudioPlan {
  bgmAssetId: string | null;
  bgmAssetName?: string | null;
  bgmOffsetSec: number;
  bgmGainDb: number;
  ambientGainDb: number;
  bgmFadeInSec: number;
  bgmFadeOutSec: number;
  beatAlignment: BeatAlignmentPlan;
}

export interface EditPlan {
  id: string;
  projectId: string;
  styleKey: EditPlanStyleKey;
  styleLabel: string;
  isActive: boolean;
  projectGoal: string;
  style: string;
  targetDuration: number;
  actualDuration: number;
  durationBudget: DurationBudget;
  materialSufficiency?: {
    sufficientForTarget: boolean;
    cleanUniqueFootageSec: number;
    shortfallReason: string;
  };
  hook: {
    shotId: string;
    clipName: string;
    description: string;
    durationSec: number;
  };
  selectedShots: SelectedShot[];
  rejectedShots: RejectedShot[];
  timeline: TimelineClipItem[];
  pacing: DirectorPacing;
  emotionalCurve: EmotionalCurvePoint[];
  continuityNotes: string[];
  directorReasoning: string;
  directorModel: string;
  tokenUsage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  } | null;
  /** Optional Phase 4A audio & beat-alignment plan; null/undefined preserves exact Phase 3B behavior */
  audioPlan?: AudioPlan | null;
  createdAt: string;
}

export interface EditPlanOption {
  id: string;
  label: string;
  styleKey: string;
  summary: string;
  durationSec: number;
  qualityReport: QualityReport | null;
  timeline: ParameterizedTimeline;
}

export interface Project {
  id: string;
  name: string;
  purpose: ProjectPurpose;
  vibe: ProjectVibe;
  briefNote: string;
  status: 'draft' | 'analyzing' | 'ready' | 'rendering' | 'exported';
  assetCount?: number;
  totalDurationSec?: number;
  coverThumbnailUrl?: string | null;
  activeTimeline: ParameterizedTimeline | null;
  createdAt: string;
  updatedAt: string;
}

export type RenderPreset = 'auto' | 'portrait_1080p' | 'landscape_1080p';
export type RenderStatus = 'queued' | 'rendering' | 'completed' | 'failed';
export type RenderFramingMode = 'cover_crop' | 'contain_pad' | 'exact_fit';

export interface RenderSegmentVerification {
  index: number;
  shotId: string;
  clipName: string;
  role: EditPlanRole;
  plannedSourceStart: number;
  plannedSourceEnd: number;
  plannedDuration: number;
  actualSegmentDuration: number;
  driftSec: number;
  timelineStart: number;
  timelineEnd: number;
  hadSourceAudio: boolean;
  framingMode: RenderFramingMode;
  plannedCropBottomPct: number;
  executedCropBottomPct: number;
}

export interface RenderValidationCheck {
  name: string;
  status: 'PASS' | 'FAIL';
  detail: string;
}

export interface RenderAudioValidationSummary {
  hasBgmMix: boolean;
  bgmAssetId: string | null;
  bgmOffsetSec: number;
  bgmGainDb: number;
  ambientGainDb: number;
  bgmFadeInSec: number;
  bgmFadeOutSec: number;
  maxVolumeDb: number | null;
  meanVolumeDb: number | null;
  audioDurationSec: number | null;
  ambientPreMixMeanDb: number | null;
  ambientPreserved: boolean;
  beatAlignmentEnabled: boolean;
  snappedCutsCount: number;
  totalCutsCount: number;
  avgBeatDeltaSec: number | null;
}

export interface RenderValidationReport {
  passed: boolean;
  exists: boolean;
  playable: boolean;
  actualDurationSec: number | null;
  plannedDurationSec: number;
  totalDriftSec: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  videoCodec: string | null;
  hasAudio: boolean;
  audioCodec: string | null;
  fileSizeBytes: number;
  segments: RenderSegmentVerification[];
  checks: RenderValidationCheck[];
  audioSummary?: RenderAudioValidationSummary | null;
}

export interface RenderRecord {
  id: string;
  projectId: string;
  planId: string;
  styleKey: EditPlanStyleKey;
  styleLabel: string;
  preset: RenderPreset;
  status: RenderStatus;
  outputKey: string | null;
  mediaUrl: string | null;
  downloadUrl: string | null;
  targetWidth: number;
  targetHeight: number;
  targetFps: number;
  plannedDuration: number;
  actualDuration: number | null;
  renderDurationMs: number | null;
  validationReport: RenderValidationReport | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AppSettings {
  aiVisionMode: VisionMode;
  aiBaseUrl: string;
  aiApiKeyMasked: string;
  hasApiKey: boolean;
  aiDirectorModel: string;
  aiVisionModel: string;
  ffmpegAvailable: boolean;
  ffmpegVersion: string | null;
}

export interface UpdateSettingsPayload {
  aiVisionMode?: VisionMode;
  aiBaseUrl?: string;
  aiApiKey?: string;
  aiDirectorModel?: string;
  aiVisionModel?: string;
}

// --- Phase 4B-1: MusicIntent & Programmatic MusicCandidate ---

export interface MusicIntent {
  genre: string;
  mood: string[];
  energy: number; // 0 - 1
  bpmMin: number;
  bpmMax: number;
  vocalPreference: 'instrumental' | 'vocal_ok' | 'vocal_preferred';
  structure: string[];
  instrumentation: string[];
  reasoning: string;
}

export interface MusicScoreBreakdown {
  bpmScore: number;       // 0 - 100
  energyScore: number;    // 0 - 100
  moodScore: number;      // 0 - 100
  genreScore: number;     // 0 - 100
  structureScore: number; // 0 - 100
  durationScore: number;  // 0 - 100
}

export interface MusicPoolTrackInput {
  assetId: string;
  title: string;
  genre: string;
  mood: string[];
  energy: number; // 0 - 1
  vocal: boolean;
  structure: string[];
  instrumentation?: string[];
  /** Optional fallback if not yet analyzed by Phase 4A BgmAnalyzer */
  bpm?: number;
  duration?: number;
}

export interface MusicCandidate {
  assetId: string;
  title: string;
  bpm: number;
  duration: number;
  genre: string;
  mood: string[];
  energy: number;
  structure: string[];
  eligible: boolean;
  ineligibleReasons: string[];
  score: number; // totalScore 0 - 100
  scoreBreakdown: MusicScoreBreakdown;
  explanation: string;
}
