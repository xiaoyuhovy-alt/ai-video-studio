/**
 * Content-First Pipeline Orchestrator (唯一上游生产入口)
 *
 * Raw video -> Phase 2 Vision -> Phase 5 Content Intelligence -> Discovery (Content Director v1)
 *   -> Synthesis (multi-angle, true emergence vs pseudo) -> Content Design (if material insufficient)
 *   -> candidatesByPath (deterministic builder) -> Content Direction Run (Baseline [+ Goal-Fit])
 *   -> PATH_5 ABORT gate -> Content Plan (user sign-off before 6A/6B/render).
 *
 * Pure composition layer: it ONLY calls existing frozen modules through their public functions
 * and never changes their internal behavior.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../config.js';
import { getProject, listAssets, listShotsByProject } from '../db/database.js';
import { jobQueue } from '../queue/jobQueue.js';
import { runContentIntelligence } from '../intelligence/opportunityDirector.js';
import type { ContentIntelligenceReport, TrendSignalInput } from '../intelligence/types.js';
import { runContentDirectorIntelligenceV1 } from '../contentDirector/contentDirectorEngine.js';
import type {
  ContentDirectorInput,
  ContentDirectorIntelligenceReport,
} from '../contentDirector/types.js';
import {
  runOpportunitySynthesisPoc,
  type EmergencePocResult,
} from '../contentDirector/opportunitySynthesizer.js';
import type { AtomicFactRef } from '../contentDirector/synthesisTypes.js';
import { runContentDesignPoc } from '../contentDirector/contentDesigner.js';
import type { ContentDesignPocResult } from '../contentDirector/contentDesignTypes.js';
import type { PathCandidateSummary } from '../contentDirector/contentDirectionTypes.js';
import {
  createContentDirectionRun,
  createContentPlanFromRun,
  type ContentPlanWithRunTrace,
} from '../distributionGoal/contentDirectionRunService.js';
import type { ContentDirectionRunRecord } from '../distributionGoal/contentDirectionRunRepo.js';
import type { Asset, ShotRecord } from '../../../shared/types.js';
import type { OpenFilmHandoffPackage } from './openfilmHandoffBuilder.js';

export type PipelineStepId =
  | 'vision'
  | 'intelligence'
  | 'discovery'
  | 'synthesis'
  | 'design'
  | 'direction_baseline'
  | 'direction_goal'
  | 'content_plan';

export type PipelineStepStatus = 'pending' | 'running' | 'done' | 'skipped' | 'failed';

export interface PipelineStep {
  id: PipelineStepId;
  label: string;
  status: PipelineStepStatus;
  startedAt: string | null;
  finishedAt: string | null;
  note: string | null;
  error: string | null;
}

export interface ContentFirstRunRequest {
  projectId: string;
  humanContext?: string[];
  distributionGoal?: unknown;
  domainLabel?: string;
}

export interface ContentPlanApprovalRecord {
  decision: 'approved' | 'rejected';
  decidedBy: string;
  decidedAt: string;
  sourcePlanId: string;
  sourcePipelineId: string;
  note: string | null;
}

export type ProductionAuthorizationScope =
  | 'openfilm_handoff_only'
  | 'openfilm_handoff_and_render';

export interface ProductionAuthorizationRecord {
  authorized: true;
  authorizedBy: string;
  authorizedAt: string;
  scope: ProductionAuthorizationScope;
  sourcePlanId: string;
  sourcePipelineId: string;
  note: string | null;
}

export interface ContentFirstPipelineState {
  pipelineId: string;
  projectId: string;
  status: 'running' | 'completed' | 'failed' | 'interrupted_by_restart';
  createdAt: string;
  finishedAt: string | null;
  request: { humanContext: string[]; distributionGoal: unknown; domainLabel: string };
  trendHonestyNotice: string;
  steps: PipelineStep[];
  outputs: {
    shotSummaries: Array<{ shotId: string; clipName: string; startSec: number; endSec: number; scene: string; subject: string; visualFocus: string }>;
    intelligence: ContentIntelligenceReport | null;
    discovery: ContentDirectorIntelligenceReport | null;
    synthesis: EmergencePocResult | null;
    synthesisWithHumanContext: EmergencePocResult | null;
    design: ContentDesignPocResult | null;
    candidatesByPath: PathCandidateSummary[];
    baselineRun: ContentDirectionRunRecord | null;
    goalRun: ContentDirectionRunRecord | null;
    contentPlan: ContentPlanWithRunTrace | null;
  };
  finalDecision: {
    winnerPath: string | null;
    aborted: boolean;
    reason: string | null;
  };
  /** Gate 1: Backend-persisted Content Plan approval (approval != production execution) */
  contentPlanApproval?: ContentPlanApprovalRecord | null;
  /** Gate 2: Independent, explicit, auditable production execution authorization */
  productionAuthorization?: ProductionAuthorizationRecord | null;
  openfilmHandoff?: OpenFilmHandoffPackage | null;
  error: string | null;
}

const STEP_LABELS: Record<PipelineStepId, string> = {
  vision: '镜头切分与画面识别（Phase 2）',
  intelligence: '看到了什么：内容智能（Phase 5）',
  discovery: '内容机会发现 + 观众动机 + 内容价值',
  synthesis: '多角度组合：真涌现 / 伪组合判别',
  design: '素材不足时：设计可拍摄的真实事件',
  direction_baseline: '方向决策（Baseline）：最值得做 / 拒绝生产',
  direction_goal: '用户目标匹配（Goal-Fit）',
  content_plan: 'Content Plan（待用户拍板）',
};

const STEP_ORDER: PipelineStepId[] = [
  'vision',
  'intelligence',
  'discovery',
  'synthesis',
  'design',
  'direction_baseline',
  'direction_goal',
  'content_plan',
];

export const TREND_HONESTY_NOTICE =
  '趋势信号为模型估计，非真实市场趋势（model_estimated_hypothesis），不代表平台实时热度或外部验证数据。';

/** Neutral, explicitly model-estimated trend priors (never presented as verified external data). */
const DEFAULT_TREND_PRIORS: TrendSignalInput[] = [
  {
    id: 'prior_process_reveal',
    category: 'format_trend',
    title: '过程揭秘 / 从无到有（模型估计，非真实市场趋势）',
    description: '展示一个事物如何被做出来或发生变化的过程型短视频',
    platform: '抖音/视频号/小红书',
    trendStrength: 60,
    saturationRisk: 55,
    trendSource: 'model_estimate',
    trendStrengthBasis: 'model_estimated_hypothesis',
    trendEvidence: '模型估计，非真实市场趋势（未经外部数据验证）',
    trendConfidence: 0.4,
  },
  {
    id: 'prior_before_after',
    category: 'format_trend',
    title: '前后对比 / 状态变化（模型估计，非真实市场趋势）',
    description: '同一对象在操作前后出现可见变化',
    platform: '抖音/视频号/小红书',
    trendStrength: 60,
    saturationRisk: 60,
    trendSource: 'model_estimate',
    trendStrengthBasis: 'model_estimated_hypothesis',
    trendEvidence: '模型估计，非真实市场趋势（未经外部数据验证）',
    trendConfidence: 0.4,
  },
  {
    id: 'prior_real_moment',
    category: 'audience_conversation',
    title: '真实瞬间 / 生活化记录（模型估计，非真实市场趋势）',
    description: '未经摆拍的真实人物、动物或现场瞬间',
    platform: '抖音/视频号/小红书',
    trendStrength: 55,
    saturationRisk: 50,
    trendSource: 'model_estimate',
    trendStrengthBasis: 'model_estimated_hypothesis',
    trendEvidence: '模型估计，非真实市场趋势（未经外部数据验证）',
    trendConfidence: 0.4,
  },
];

const PIPELINE_DIR = path.join(DATA_DIR, 'content_first');
const inMemory = new Map<string, ContentFirstPipelineState>();
const runningByProject = new Map<string, string>();

function nowIso(): string {
  return new Date().toISOString();
}

function persist(state: ContentFirstPipelineState): void {
  inMemory.set(state.pipelineId, state);
  const dir = path.join(PIPELINE_DIR, state.projectId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${state.pipelineId}.json`), JSON.stringify(state, null, 2), 'utf8');
  fs.writeFileSync(path.join(dir, 'latest.txt'), state.pipelineId, 'utf8');
}

export function persistPipelineState(state: ContentFirstPipelineState): void {
  persist(state);
}

export function getLatestPipeline(projectId: string): ContentFirstPipelineState | null {
  const runningId = runningByProject.get(projectId);
  if (runningId && inMemory.has(runningId)) return inMemory.get(runningId)!;
  const dir = path.join(PIPELINE_DIR, projectId);
  const latestFile = path.join(dir, 'latest.txt');
  if (!fs.existsSync(latestFile)) return null;
  const id = fs.readFileSync(latestFile, 'utf8').trim();
  if (inMemory.has(id)) return inMemory.get(id)!;
  const f = path.join(dir, `${id}.json`);
  if (!fs.existsSync(f)) return null;
  const loaded = JSON.parse(fs.readFileSync(f, 'utf8')) as ContentFirstPipelineState;
  if (!loaded.trendHonestyNotice) {
    loaded.trendHonestyNotice = TREND_HONESTY_NOTICE;
  }
  // Restart recovery: if a disk snapshot says `running` but this process is NOT running it,
  // recover cleanly as `interrupted_by_restart` without re-triggering duplicate execution.
  if (loaded.status === 'running' && runningByProject.get(projectId) !== loaded.pipelineId) {
    loaded.status = 'interrupted_by_restart';
    loaded.finishedAt = nowIso();
    loaded.error = '后端进程重启导致异步任务中断；已安全恢复状态，未自动重复执行。';
    for (const s of loaded.steps) {
      if (s.status === 'running') {
        s.status = 'failed';
        s.error = '后端重启中断';
        s.finishedAt = loaded.finishedAt;
      } else if (s.status === 'pending') {
        s.status = 'skipped';
        s.note = '因重启中断未执行';
      }
    }
    persist(loaded);
  }
  inMemory.set(loaded.pipelineId, loaded);
  return loaded;
}

/**
 * Gate 1: Backend-persisted Content Plan Approval.
 * Strictly records approval/rejection of content direction ONLY.
 * ZERO LLM calls, ZERO OpenFilm calls, ZERO render calls, ZERO cost.
 */
export function recordContentPlanApproval(params: {
  projectId: string;
  decision: 'approved' | 'rejected';
  decidedBy: string;
  note?: string | null;
}): ContentFirstPipelineState {
  const state = getLatestPipeline(params.projectId);
  if (!state) {
    throw Object.assign(new Error('尚未运行内容发现，无待审批的 Content Plan'), {
      status: 404,
      code: 'PIPELINE_NOT_FOUND',
    });
  }
  if (state.status !== 'completed' || !state.outputs.contentPlan?.record) {
    throw Object.assign(new Error('内容发现尚未完成或缺少 Content Plan，无法审批'), {
      status: 409,
      code: 'CONTENT_PLAN_NOT_READY',
    });
  }
  if (params.decision === 'approved' && state.finalDecision.aborted) {
    throw Object.assign(
      new Error(`当前 Content Plan 判定为 PATH_5_ABORT（不建议生产），禁止批准：${state.finalDecision.reason || ''}`),
      { status: 409, code: 'CONTENT_PLAN_ABORTED' }
    );
  }
  const decidedBy = String(params.decidedBy || '').trim();
  if (!decidedBy) {
    throw Object.assign(new Error('decidedBy 必填（用于审计记录审批人）'), {
      status: 400,
      code: 'DECIDED_BY_REQUIRED',
    });
  }
  state.contentPlanApproval = {
    decision: params.decision,
    decidedBy,
    decidedAt: nowIso(),
    sourcePlanId: state.outputs.contentPlan.record.planId,
    sourcePipelineId: state.pipelineId,
    note: params.note ? String(params.note).trim() : null,
  };
  if (params.decision === 'rejected') {
    // Rejecting the plan revokes any prior production authorization
    state.productionAuthorization = null;
  }
  persist(state);
  return state;
}

/**
 * Gate 2: Independent, Explicit, Auditable Production Execution Authorization.
 * Requires Gate 1 (`contentPlanApproval.decision === 'approved'`).
 * ZERO LLM calls, ZERO render calls, ZERO cost.
 */
export function recordProductionAuthorization(params: {
  projectId: string;
  authorizedBy: string;
  scope: ProductionAuthorizationScope;
  note?: string | null;
}): ContentFirstPipelineState {
  const state = getLatestPipeline(params.projectId);
  if (!state) {
    throw Object.assign(new Error('尚未运行内容发现'), {
      status: 404,
      code: 'PIPELINE_NOT_FOUND',
    });
  }
  if (state.contentPlanApproval?.decision !== 'approved') {
    throw Object.assign(
      new Error('必须先完成第 3 步 Content Plan 审批（approved），才能授予生产执行授权'),
      { status: 403, code: 'CONTENT_PLAN_NOT_APPROVED' }
    );
  }
  if (state.finalDecision.aborted) {
    throw Object.assign(new Error('PATH_5_ABORT 计划禁止授予生产执行授权'), {
      status: 409,
      code: 'CONTENT_PLAN_ABORTED',
    });
  }
  const authorizedBy = String(params.authorizedBy || '').trim();
  if (!authorizedBy) {
    throw Object.assign(new Error('authorizedBy 必填（用于审计记录授权人）'), {
      status: 400,
      code: 'AUTHORIZED_BY_REQUIRED',
    });
  }
  const scope: ProductionAuthorizationScope =
    params.scope === 'openfilm_handoff_and_render'
      ? 'openfilm_handoff_and_render'
      : 'openfilm_handoff_only';
  state.productionAuthorization = {
    authorized: true,
    authorizedBy,
    authorizedAt: nowIso(),
    scope,
    sourcePlanId: state.contentPlanApproval.sourcePlanId,
    sourcePipelineId: state.pipelineId,
    note: params.note ? String(params.note).trim() : null,
  };
  persist(state);
  return state;
}

/**
 * Backend hard enforcement for both Gate 1 (Content Plan Approval) and Gate 2 (Production Authorization).
 */
export function assertProductionAuthorized(
  state: ContentFirstPipelineState,
  options?: { requireRenderScope?: boolean }
): void {
  if (state.finalDecision.aborted) {
    throw Object.assign(new Error('当前 Content Plan 为 PATH_5_ABORT，拒绝任何生产执行'), {
      status: 403,
      code: 'CONTENT_PLAN_ABORTED',
    });
  }
  if (state.contentPlanApproval?.decision !== 'approved') {
    throw Object.assign(
      new Error('后端审批门拦截：Content Plan 尚未获批（contentPlanApproval != approved），禁止进入剪辑或出片'),
      { status: 403, code: 'CONTENT_PLAN_NOT_APPROVED' }
    );
  }
  if (
    !state.productionAuthorization?.authorized ||
    state.productionAuthorization.sourcePipelineId !== state.pipelineId
  ) {
    throw Object.assign(
      new Error('后端生产执行授权门拦截：内容批准不等于生产执行授权，请先显式授予独立的生产执行授权'),
      { status: 403, code: 'PRODUCTION_NOT_AUTHORIZED' }
    );
  }
  if (
    options?.requireRenderScope &&
    state.productionAuthorization.scope !== 'openfilm_handoff_and_render'
  ) {
    throw Object.assign(
      new Error('当前生产授权范围仅限 openfilm_handoff_only，未授权渲染成片（需 openfilm_handoff_and_render）'),
      { status: 403, code: 'RENDER_SCOPE_NOT_AUTHORIZED' }
    );
  }
}

function step(state: ContentFirstPipelineState, id: PipelineStepId): PipelineStep {
  return state.steps.find((s) => s.id === id)!;
}

async function runStep<T>(
  state: ContentFirstPipelineState,
  id: PipelineStepId,
  fn: () => Promise<{ value: T; note?: string | null }>
): Promise<T> {
  const s = step(state, id);
  s.status = 'running';
  s.startedAt = nowIso();
  persist(state);
  try {
    const { value, note } = await fn();
    s.status = 'done';
    s.note = note ?? null;
    s.finishedAt = nowIso();
    persist(state);
    return value;
  } catch (err) {
    s.status = 'failed';
    s.error = err instanceof Error ? err.message : String(err);
    s.finishedAt = nowIso();
    persist(state);
    throw err;
  }
}

function skipStep(state: ContentFirstPipelineState, id: PipelineStepId, note: string): void {
  const s = step(state, id);
  s.status = 'skipped';
  s.note = note;
  s.finishedAt = nowIso();
  persist(state);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Ensure Phase 2 Vision analysis finished using the existing job queue (no change to Phase 2). */
async function ensureVisionAnalysis(projectId: string): Promise<ShotRecord[]> {
  const analyzed = () =>
    listShotsByProject(projectId).filter((s) => s.status === 'completed' && s.clipAnalysis);
  const assets = listAssets(projectId).filter((a) => a.kind === 'video' || a.kind === 'image');
  if (assets.length === 0) throw new Error('项目中没有视频素材，请先上传视频');

  const pending = assets.filter((a) => a.analysisStatus === 'pending' || a.analysisStatus === 'failed');
  if (pending.length > 0) {
    const job = jobQueue.enqueue(projectId, 'analysis', { assetIds: pending.map((a) => a.id), force: false });
    const deadline = Date.now() + 30 * 60 * 1000;
    while (Date.now() < deadline) {
      const j = jobQueue.getJob(job.id);
      if (j && (j.status === 'completed' || j.status === 'failed')) break;
      await sleep(3000);
    }
  } else {
    // Wait if analysis is currently running from another trigger
    const deadline = Date.now() + 30 * 60 * 1000;
    while (
      Date.now() < deadline &&
      listAssets(projectId).some((a) => a.analysisStatus === 'analyzing')
    ) {
      await sleep(3000);
    }
  }
  const shots = analyzed();
  if (shots.length === 0) throw new Error('画面识别未产出任何可用镜头（Phase 2 分析失败或素材无法解析）');
  return shots;
}

function clipNameFor(assets: Asset[], shot: ShotRecord): string {
  const a = assets.find((x) => x.id === shot.assetId);
  const base = a?.originalName || shot.assetId;
  return `${base}#${shot.shotIndex}`;
}

function parseRange(range: string, fallback: [number, number]): [number, number] {
  const m = String(range || '').match(/(\d+(?:\.\d+)?)\s*[-–~至]\s*(\d+(?:\.\d+)?)/);
  if (!m) return fallback;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return Number.isFinite(a) && Number.isFinite(b) && b > a ? [a, b] : fallback;
}

function buildDirectorInput(
  projectId: string,
  domainLabel: string,
  assets: Asset[],
  shots: ShotRecord[],
  intel: ContentIntelligenceReport
): ContentDirectorInput {
  return {
    caseId: `cf_${projectId}`,
    projectId,
    domainLabel,
    sourceKind: 'real_frozen',
    syntheticNote: null,
    accountContext: null,
    shots: shots.map((s) => ({
      shotId: s.id,
      clipName: clipNameFor(assets, s),
      durationSec: s.durationSec,
      usableRangeSec: [s.usableStart, s.usableEnd] as [number, number],
      scene: s.clipAnalysis?.scene || '',
      subject: s.clipAnalysis?.subject || '',
      visualFocus: s.clipAnalysis?.visualFocus || '',
      cameraMotion: String(s.clipAnalysis?.cameraMotion || ''),
      visualQuality: s.clipAnalysis?.visualQuality ?? s.clipAnalysis?.qualityScore ?? 0,
      anomalies: s.clipAnalysis?.anomalies || [],
    })),
    moments: intel.topInterestingMoments.map((m) => ({
      id: m.id,
      shotId: m.shotId,
      clipName: m.clipName,
      timeRangeSec: m.timeRangeSec,
      momentTitle: m.momentTitle,
      evidence: m.evidence,
      evidenceLevel: m.evidenceLevel,
    })),
    relationships: intel.relationships.map((r) => ({
      type: r.type,
      fromClipName: r.fromClipName,
      toClipName: r.toClipName,
      description: r.description,
    })),
    unsupportedClaims: intel.unsupportedClaims.map((u) => u.claim),
  };
}

function buildAtomicFacts(shots: ShotRecord[], intel: ContentIntelligenceReport): AtomicFactRef[] {
  const valueByShot = new Map(intel.contentValueAssessments.map((v) => [v.shotId, v.overallContentValue]));
  return intel.topInterestingMoments
    .filter((m) => m.evidenceLevel !== 'L4')
    .map((m, i) => {
      const shot = shots.find((s) => s.id === m.shotId);
      const fallback: [number, number] = shot ? [shot.usableStart, shot.usableEnd] : [0, 0];
      const v = valueByShot.get(m.shotId) ?? 0;
      return {
        atomicId: `A${i + 1}`,
        shotId: m.shotId,
        clipName: m.clipName,
        timeRangeSec: parseRange(m.timeRangeSec, fallback),
        observedFact: m.evidence || m.momentTitle,
        standaloneValueLevel: v >= 80 ? 'strong' : v >= 60 ? 'ordinary' : 'weak',
      } as AtomicFactRef;
    });
}

/** Deterministic Path 1–5 candidate builder from real upstream outputs (no LLM, no invented facts). */
export function buildCandidatesByPath(params: {
  discovery: ContentDirectorIntelligenceReport;
  synthesis: EmergencePocResult;
  synthesisWithHumanContext: EmergencePocResult | null;
  design: ContentDesignPocResult | null;
  humanContext: string[];
}): PathCandidateSummary[] {
  const { discovery, synthesis, synthesisWithHumanContext, design, humanContext } = params;
  const passingOpps = discovery.opportunities.filter((o) => o.evidenceGate.verdict === 'PASS');
  const tierById = new Map(discovery.valueEvaluations.map((v) => [v.opportunityId, v.overallTier]));
  const winner = discovery.winnerSelection.winner;

  const p1: PathCandidateSummary = {
    pathId: 'PATH_1_ATOMIC',
    available: passingOpps.length > 0,
    summary:
      passingOpps.length === 0
        ? '没有通过证据门槛的单镜内容机会'
        : winner
          ? `单镜/单事实内容：${winner.corePromise}（Hook：${winner.hook}）`
          : `最强单镜机会：${passingOpps[0].audienceQuestion}`,
    evidenceBasis: passingOpps
      .slice(0, 5)
      .map((o) => `[${tierById.get(o.opportunityId) || 'unrated'}] ${o.factualBasis}（镜头 ${o.evidenceShotIds.join(',')}）`),
    requiredNewActions: [],
  };

  const composites = synthesis.eligibleComposites;
  const p2: PathCandidateSummary = {
    pathId: 'PATH_2_COMPOSITE',
    available: composites.length > 0,
    summary:
      composites.length > 0
        ? `跨镜组合命题（${composites[0].relationType}）：${composites[0].newProposition}`
        : `无合法组合：${synthesis.rejectedSyntheses.map((r) => r.rejectionReason).slice(0, 2).join('；') || '现有事实之间没有可验证的新关系'}`,
    evidenceBasis: composites
      .slice(0, 3)
      .map((c) => `${c.newProposition}（事实 ${c.sourceAtomicFacts.map((a) => `${a.atomicId}@${a.clipName}`).join(' + ')}）`),
    requiredNewActions: [],
  };

  const hcComposites = synthesisWithHumanContext?.eligibleComposites ?? [];
  const p3: PathCandidateSummary = {
    pathId: 'PATH_3_HUMAN_CONTEXT_COMPOSITE',
    available: humanContext.length > 0 && hcComposites.length > composites.length,
    summary:
      humanContext.length === 0
        ? '用户未提供画面外真实背景，无法解锁'
        : hcComposites.length > composites.length
          ? `背景信息解锁的新组合：${hcComposites[0].newProposition}`
          : '提供的背景没有解锁新的合法组合',
    evidenceBasis: [...humanContext.map((h) => `[L2_HUMAN_ATTESTED] ${h}`), ...hcComposites.slice(0, 2).map((c) => c.newProposition)],
    requiredNewActions: humanContext.length > 0 ? ['确认背景信息真实无误'] : [],
  };

  const events = design?.designedEvents ?? [];
  const p4: PathCandidateSummary = {
    pathId: 'PATH_4_CONTENT_DESIGN',
    available: events.length > 0,
    summary:
      events.length > 0
        ? `补拍设计：${events[0].title}（尚未发生，结果未知）`
        : design
          ? `无需/无法设计：${design.materialGapDiagnosis.whyExistingMaterialIsInsufficient || design.triggerVerdict}`
          : '未运行内容设计',
    evidenceBasis: design ? design.materialGapDiagnosis.missingValueDimensions.map((d) => `缺失维度：${d}`) : [],
    requiredNewActions: events.slice(0, 3).map((e) => `${e.title}：${e.testProtocol}`),
  };

  const p5: PathCandidateSummary = {
    pathId: 'PATH_5_ABORT',
    available: true,
    summary: '不生产：当现有素材与可行补拍都不足以形成值得观众看的内容时',
    evidenceBasis: discovery.winnerSelection.noProductionReason
      ? [discovery.winnerSelection.noProductionReason]
      : [],
    requiredNewActions: [],
  };

  return [p1, p2, p3, p4, p5];
}

export function startContentFirstPipeline(req: ContentFirstRunRequest): ContentFirstPipelineState {
  const project = getProject(req.projectId);
  if (!project) throw Object.assign(new Error('项目不存在'), { status: 404 });
  const running = runningByProject.get(req.projectId);
  if (running && inMemory.get(running)?.status === 'running') {
    return inMemory.get(running)!;
  }
  const humanContext = (req.humanContext || []).map((s) => String(s).trim()).filter(Boolean);
  const state: ContentFirstPipelineState = {
    pipelineId: `cfp_${crypto.randomUUID()}`,
    projectId: project.id,
    status: 'running',
    createdAt: nowIso(),
    finishedAt: null,
    request: {
      humanContext,
      distributionGoal: req.distributionGoal ?? null,
      domainLabel: req.domainLabel?.trim() || project.name,
    },
    trendHonestyNotice: TREND_HONESTY_NOTICE,
    steps: STEP_ORDER.map((id) => ({
      id,
      label: STEP_LABELS[id],
      status: 'pending',
      startedAt: null,
      finishedAt: null,
      note: null,
      error: null,
    })),
    outputs: {
      shotSummaries: [],
      intelligence: null,
      discovery: null,
      synthesis: null,
      synthesisWithHumanContext: null,
      design: null,
      candidatesByPath: [],
      baselineRun: null,
      goalRun: null,
      contentPlan: null,
    },
    finalDecision: { winnerPath: null, aborted: false, reason: null },
    contentPlanApproval: null,
    productionAuthorization: null,
    openfilmHandoff: null,
    error: null,
  };
  runningByProject.set(project.id, state.pipelineId);
  persist(state);
  void executePipeline(state).finally(() => {
    if (runningByProject.get(project.id) === state.pipelineId) runningByProject.delete(project.id);
  });
  return state;
}

async function executePipeline(state: ContentFirstPipelineState): Promise<void> {
  const projectId = state.projectId;
  const project = getProject(projectId)!;
  const { humanContext, distributionGoal, domainLabel } = state.request;
  try {
    const shots = await runStep(state, 'vision', async () => {
      const s = await ensureVisionAnalysis(projectId);
      return { value: s, note: `${s.length} 个可用镜头` };
    });
    const assets = listAssets(projectId);
    state.outputs.shotSummaries = shots.map((s) => ({
      shotId: s.id,
      clipName: clipNameFor(assets, s),
      startSec: s.startSec,
      endSec: s.endSec,
      scene: s.clipAnalysis?.scene || '',
      subject: s.clipAnalysis?.subject || '',
      visualFocus: s.clipAnalysis?.visualFocus || '',
    }));

    const intel = await runStep(state, 'intelligence', async () => {
      const r = await runContentIntelligence({
        project,
        assets,
        shots,
        trends: DEFAULT_TREND_PRIORS,
        targetPlatform: '抖音/视频号/小红书竖屏短视频',
        targetAudience: '由素材内容决定（不预设行业）',
        projectGoal: `基于「${project.name}」真实素材，先发现真正值得讲的内容，再决定是否生产`,
      });
      state.outputs.intelligence = r;
      return { value: r, note: `${r.topInterestingMoments.length} 个真实看点，${r.contentOpportunities.length} 个候选机会` };
    });

    const discovery = await runStep(state, 'discovery', async () => {
      const r = await runContentDirectorIntelligenceV1(buildDirectorInput(projectId, domainLabel, assets, shots, intel));
      state.outputs.discovery = r;
      return {
        value: r,
        note: `${r.opportunities.length} 个机会，${r.hypotheses.length} 个内容假设，结论 ${r.winnerSelection.decisionStatus}`,
      };
    });

    const atomicFacts = buildAtomicFacts(shots, intel);
    const unsupported = intel.unsupportedClaims.map((u) => u.claim);
    const synthesis = await runStep(state, 'synthesis', async () => {
      const r = await runOpportunitySynthesisPoc({
        caseId: `cf_${projectId}`,
        domainLabel,
        sourceKind: 'real_frozen',
        atomicFacts,
        unsupportedClaims: unsupported,
      });
      state.outputs.synthesis = r;
      let note = `${r.emergenceVerdict}：${r.eligibleComposites.length} 个合法组合，拒绝 ${r.rejectedSyntheses.length} 个伪组合`;
      if (humanContext.length > 0) {
        const r2 = await runOpportunitySynthesisPoc({
          caseId: `cf_${projectId}_hc`,
          domainLabel,
          sourceKind: 'real_frozen',
          humanContext,
          atomicFacts,
          unsupportedClaims: unsupported,
        });
        state.outputs.synthesisWithHumanContext = r2;
        note += `；加入背景后 ${r2.eligibleComposites.length} 个合法组合`;
      }
      return { value: r, note };
    });

    const design = await runStep(state, 'design', async () => {
      const r = await runContentDesignPoc({
        caseId: `cf_${projectId}`,
        domainLabel,
        sourceKind: 'real_frozen',
        atomicFacts,
        humanContext,
        unsupportedClaims: unsupported,
        priorSynthesisVerdict: synthesis.emergenceVerdict,
        priorSynthesisSummary: synthesis.rankingDecision
          ? JSON.stringify(synthesis.rankingDecision).slice(0, 600)
          : synthesis.emergenceVerdict,
        priorRejectedSyntheses: synthesis.rejectedSyntheses.map((r0) => ({
          attemptedRelation: r0.attemptedRelation,
          atomicIds: r0.atomicIds,
          rejectionReason: r0.rejectionReason,
        })),
      });
      state.outputs.design = r;
      return { value: r, note: `${r.triggerVerdict}：${r.designedEvents.length} 个可拍摄事件设计` };
    });

    const candidatesByPath = buildCandidatesByPath({
      discovery,
      synthesis,
      synthesisWithHumanContext: state.outputs.synthesisWithHumanContext,
      design,
      humanContext,
    });
    state.outputs.candidatesByPath = candidatesByPath;

    const existingFactsSummary = atomicFacts.map((a) => `${a.atomicId}[${a.clipName} ${a.timeRangeSec.join('-')}s] ${a.observedFact}`);
    const upstreamSnapshotRefs = { contentFirstPipelineId: state.pipelineId };

    const baseline = await runStep(state, 'direction_baseline', async () => {
      const out = await createContentDirectionRun({
        projectId,
        caseId: `cf_${projectId}`,
        domainLabel,
        sourceKind: 'real_frozen',
        existingFactsSummary,
        humanContext,
        candidatesByPath,
        upstreamSnapshotRefs,
        distributionGoal: null,
        goalFitEnabled: false,
      });
      state.outputs.baselineRun = out.run;
      return { value: out.run, note: `Winner：${out.run.winnerPath}` };
    });

    let finalRun = baseline;
    if (distributionGoal) {
      finalRun = await runStep(state, 'direction_goal', async () => {
        const out = await createContentDirectionRun({
          projectId,
          caseId: `cf_${projectId}`,
          domainLabel,
          sourceKind: 'real_frozen',
          existingFactsSummary,
          humanContext,
          candidatesByPath,
          upstreamSnapshotRefs,
          parentRunId: baseline.runId,
          distributionGoal,
          goalFitEnabled: true,
        });
        state.outputs.goalRun = out.run;
        return { value: out.run, note: `目标匹配后 Winner：${out.run.winnerPath}（Baseline：${baseline.winnerPath}）` };
      });
    } else {
      skipStep(state, 'direction_goal', '未设置发布目标，仅 Baseline');
    }

    const winner = finalRun.result.winnerSelection;
    state.finalDecision = {
      winnerPath: finalRun.winnerPath,
      aborted: finalRun.winnerPath === 'PATH_5_ABORT',
      reason: winner.abortReason || winner.whyWinnerWins,
    };

    await runStep(state, 'content_plan', async () => {
      let selectedDesignProposal = null;
      if (finalRun.winnerPath === 'PATH_4_CONTENT_DESIGN' && design.designedEvents.length > 0) {
        const ev =
          design.designedEvents.find((e) => e.designId === design.recommendedFirstDesignId) ||
          design.designedEvents[0];
        const hyp = design.projectedContentHypotheses.find((h) => h.linkedDesignedEventId === ev.designId);
        if (hyp) {
          selectedDesignProposal = {
            event: ev,
            conditionalBranches: hyp.conditionalBranches,
            whyEventMatters: hyp.whyStrongerThanExistingMaterial,
          };
        }
      }
      const plan = createContentPlanFromRun({
        projectId,
        sourceRunId: finalRun.runId,
        selectedDesignProposal,
        notClaimingList: unsupported,
      });
      state.outputs.contentPlan = plan;
      return { value: plan, note: state.finalDecision.aborted ? '拒绝生产计划（STOPPED）' : '计划已生成，等待用户拍板' };
    });

    state.status = 'completed';
  } catch (err) {
    state.status = 'failed';
    state.error = err instanceof Error ? err.message : String(err);
    for (const s of state.steps) {
      if (s.status === 'pending') s.status = 'skipped';
    }
  } finally {
    state.finishedAt = nowIso();
    persist(state);
  }
}
