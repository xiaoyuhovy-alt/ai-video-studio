/**
 * Content-First -> OpenFilm Editing Handoff & Prompt Builder
 *
 * Triggered ONLY when the user explicitly approves a non-aborted Content Plan.
 * Runs the frozen downstream pipeline without modifying any frozen module:
 *   Approved Content Plan
 *     -> Phase 6A Content Strategy (generateContentStrategyV2)
 *     -> Phase 6B Strategy-Bound Edit Director (generateStrategyBoundEditPlan)
 *     -> Viewer-Facing Copy v1.1 (collect -> translate -> audit)
 *     -> OpenFilm Integration v1 (compileEditPlanToOpenFilm -> film.html + assets/)
 *     -> Detailed OpenFilm-Native Editing Prompt (OPENFILM_EDIT_PROMPT.md)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DATA_DIR, STORAGE_DIR } from '../config.js';
import { getProject, listAssets, listShotsByProject } from '../db/database.js';
import { generateContentStrategyV2 } from '../strategy/contentStrategyEngine.js';
import type { ContentStrategy, ConversionGoal } from '../strategy/types.js';
import { generateStrategyBoundEditPlan } from '../editDirector/editDirectorEngine.js';
import type { StrategyBoundEditPlan } from '../editDirector/types.js';
import { collectCopyCandidates } from '../copy/copyCandidateCollector.js';
import { translateCandidatesToViewerCopy } from '../copy/viewerCopyTranslator.js';
import { auditAndFinalizeViewerCopyPlan } from '../copy/viewerCopyAuditor.js';
import type { ViewerCopyPlan } from '../copy/types.js';
import {
  compileEditPlanToOpenFilm,
  type OpenFilmCompileResult,
} from '../openfilm/openfilmCompiler.js';
import type { RenderTargetSpec } from '../render/renderCompiler.js';
import type {
  Asset,
  EditPlan,
  EditPlanRole,
  SelectedShot,
  ShotRecord,
} from '../../../shared/types.js';
import type { ContentIntelligenceReport } from '../intelligence/types.js';
import type { ContentFirstPipelineState } from './contentFirstOrchestrator.js';
import {
  OPENFILM_PINNED_SPEC,
  runOpenFilmAiEditor,
  type OpenFilmAiEditResult,
} from './openfilmAiEditor.js';

export interface OpenFilmRenderOutput {
  handoffId: string;
  outputMp4Path: string;
  outputMp4Url: string;
  sha256: string;
  sizeBytes: number;
  mtimeMs: number;
  renderedAt: string;
  reviewSummary: string;
}

export interface OpenFilmHandoffPackage {
  handoffId: string;
  projectId: string;
  sourcePipelineId: string;
  sourcePlanId: string;
  createdAt: string;
  targetSpec: RenderTargetSpec;
  strategy: ContentStrategy;
  editPlan6B: StrategyBoundEditPlan;
  viewerCopy: ViewerCopyPlan;
  openfilmProjectDir: string;
  openfilmFilmHtmlPath: string;
  openfilmPromptPath: string;
  openfilmCompile: OpenFilmCompileResult;
  /** Full, copy-ready, OpenFilm-native detailed editing prompt (Markdown) */
  openfilmPromptMarkdown: string;
  aiEditResult?: OpenFilmAiEditResult | null;
  renderOutput?: OpenFilmRenderOutput | null;
  studioUrl?: string | null;
}

const VALID_ROLES = new Set<EditPlanRole>([
  'hook',
  'establishing',
  'process',
  'detail',
  'craftsmanship',
  'transition',
  'climax',
  'ending',
]);

function mapStageToRole(stage: string, rawRole: string): EditPlanRole {
  if (VALID_ROLES.has(rawRole as EditPlanRole)) return rawRole as EditPlanRole;
  switch (stage) {
    case 'hook':
      return 'hook';
    case 'proof':
      return 'detail';
    case 'turn':
      return 'climax';
    case 'payoff':
    case 'cta':
      return 'ending';
    default:
      return 'process';
  }
}

function mapObjectiveToConversionGoal(obj?: string | null): ConversionGoal {
  switch (obj) {
    case 'lead_generation':
    case 'demand_conversion':
      return 'lead_gen';
    case 'trust_building':
    case 'capability_proof':
      return 'trust';
    case 'cold_acquisition':
      return 'engagement';
    default:
      return 'awareness';
  }
}

function parseMomentRange(rangeStr: string | undefined, shot: ShotRecord): [number, number] {
  const m = String(rangeStr || '').match(/(\d+(?:\.\d+)?)\s*[-–~至]\s*(\d+(?:\.\d+)?)/);
  if (m) {
    const a = Math.max(0, Number(m[1]));
    const b = Math.min(shot.durationSec, Number(m[2]));
    if (Number.isFinite(a) && Number.isFinite(b) && b - a >= 1.0) {
      return [a, b];
    }
  }
  const start = Math.max(0, shot.usableStart || 0);
  const end = Math.min(shot.durationSec, Math.max(start + 1.5, Math.min(shot.usableEnd || shot.durationSec, start + 6.0)));
  return [start, end];
}

function adapt6BToEditPlan(
  projectId: string,
  strategy: ContentStrategy,
  plan6B: StrategyBoundEditPlan,
  shots: ShotRecord[],
  intel: ContentIntelligenceReport
): { editPlan: EditPlan; rescueFallbackUsed: boolean; rescueFallbackNote: string | null } {
  let selectedShots: SelectedShot[] = plan6B.selectedShots.map((s, idx) => ({
    id: `sb_${idx + 1}_${s.shotId}`,
    shotId: s.shotId,
    assetId: s.assetId,
    clipName: s.clipName,
    sourceStart: s.sourceStart,
    sourceEnd: s.sourceEnd,
    duration: s.duration,
    timelineStart: s.timelineStart,
    timelineEnd: s.timelineEnd,
    role: mapStageToRole(s.stage, s.role),
    reason: s.reason,
    priority: s.priority,
    transitionIntent: s.transitionIntent,
    cropBottomPct: s.cropBottomPct,
    anomalyHandling: s.anomalyHandling,
  }));

  let rescueFallbackUsed = false;
  let rescueFallbackNote: string | null = null;

  // Honest fallback when 6B returned 0 shots (e.g. single-clip project marked HIGH risk + RESCUE_CANDIDATE):
  // never modify frozen 6B; use the approved moment's observed range and surface the risk warning explicitly to OpenFilm.
  if (selectedShots.length === 0) {
    const moment = intel.topInterestingMoments[0];
    const targetShot =
      shots.find((s) => s.id === moment?.shotId && s.status === 'completed') ||
      shots.find((s) => s.status === 'completed');
    if (targetShot) {
      const [srcStart, srcEnd] = parseMomentRange(moment?.timeRangeSec, targetShot);
      const dur = Math.round((srcEnd - srcStart) * 1000) / 1000;
      const cv = intel.contentValueAssessments.find((c) => c.shotId === targetShot.id);
      rescueFallbackUsed = true;
      rescueFallbackNote = `单镜/高风险 Rescue 降级选段：6B 因技术风险策略（${cv?.technicalRisk || 'HIGH'} / ${cv?.technicalDecision || 'RESCUE_CANDIDATE'}${cv?.lowResWarning ? `，${cv.lowResWarning}` : ''}）未直接授权常规 Hook；因用户已明确批准 Content Plan，按已验证看点区间 [${srcStart.toFixed(2)}s–${srcEnd.toFixed(2)}s] 交接给 OpenFilm，请在剪辑时严格控制短切时长与画面稳定性。`;
      selectedShots = [
        {
          id: `rescue_1_${targetShot.id}`,
          shotId: targetShot.id,
          assetId: targetShot.assetId,
          clipName: moment?.clipName || targetShot.id,
          sourceStart: srcStart,
          sourceEnd: srcEnd,
          duration: dur,
          timelineStart: 0,
          timelineEnd: dur,
          role: 'hook',
          reason: moment?.momentTitle || strategy.communicationArc.corePromise.statement,
          priority: 1,
          transitionIntent: 'fade_out',
          cropBottomPct: 0,
          anomalyHandling: rescueFallbackNote,
        },
      ];
    }
  }

  const actualDurationSec =
    selectedShots.length > 0
      ? Math.round(selectedShots.reduce((acc, s) => acc + s.duration, 0) * 1000) / 1000
      : plan6B.durationBudget.actualDurationSec;

  const avgDur =
    selectedShots.length > 0
      ? Math.round((actualDurationSec / selectedShots.length) * 100) / 100
      : 0;

  const durations = selectedShots.map((s) => s.duration);
  const minDur = durations.length > 0 ? Math.min(...durations) : 0;
  const maxDur = durations.length > 0 ? Math.max(...durations) : 0;

  const editPlan: EditPlan = {
    id: plan6B.planId,
    projectId,
    styleKey: 'modern_industrial',
    styleLabel: '内容优先 · OpenFilm 交接方案',
    isActive: true,
    projectGoal: strategy.communicationArc.corePromise.statement,
    style: strategy.creativeConstraints.toneAndVoice || '克制真实叙事',
    targetDuration: plan6B.durationBudget.targetDurationSec,
    actualDuration: actualDurationSec,
    durationBudget: {
      targetDuration: plan6B.durationBudget.targetDurationSec,
      minAcceptableDuration: plan6B.durationBudget.minAcceptableDurationSec,
      maxTotalDuration: plan6B.durationBudget.maxAcceptableDurationSec,
      maxSingleShotDuration: plan6B.durationBudget.maxSingleShotSec,
      durationTolerance: 2,
      actualDuration: actualDurationSec,
      withinBudget:
        actualDurationSec >= plan6B.durationBudget.minAcceptableDurationSec &&
        actualDurationSec <= plan6B.durationBudget.maxAcceptableDurationSec,
      sufficientForTarget: plan6B.sufficientForTarget,
    },
    timeline: selectedShots.map((s) => ({
      id: s.id,
      shotId: s.shotId,
      assetId: s.assetId,
      clipLabel: s.clipName,
      role: s.role,
      sourceStart: s.sourceStart,
      sourceEnd: s.sourceEnd,
      timelineStart: s.timelineStart,
      timelineEnd: s.timelineEnd,
      duration: s.duration,
      transitionIntent: s.transitionIntent,
    })),
    hook: {
      shotId: selectedShots[0]?.shotId || strategy.communicationArc.hook.visualAnchorShotId,
      clipName: selectedShots[0]?.clipName || strategy.communicationArc.hook.visualAnchorClipName,
      description: strategy.communicationArc.hook.viewerQuestionTriggered,
      durationSec: selectedShots[0]?.duration ?? 0,
    },
    pacing: {
      avgShotDurationSec: avgDur,
      minShotDurationSec: minDur,
      maxShotDurationSec: maxDur,
      rhythmStyle: strategy.creativeConstraints.toneAndVoice || '克制真实节奏',
      notes: `6A/6B 策略绑定（sufficientForTarget=${plan6B.sufficientForTarget}${rescueFallbackUsed ? '，RESCUE_FALLBACK' : ''}）`,
    },
    emotionalCurve: plan6B.emotionalCurve.map((label, i) => ({
      timeSec: selectedShots[i]?.timelineStart ?? 0,
      energy: 0.65,
      phase: selectedShots[i]?.role || 'process',
      label,
    })),
    selectedShots,
    rejectedShots: plan6B.rejectedShots.map((r) => ({
      shotId: r.shotId,
      assetId: '',
      clipName: r.clipName,
      reason: r.reason,
      anomalies: [],
    })),
    continuityNotes: strategy.narrativeBeats.map(
      (b) => `Beat #${b.beatIndex} [${b.stage}]：${b.narrativeJob}（增量：${b.informationDelta}）`
    ),
    directorReasoning: `${strategy.communicationArc.corePromise.statement}｜${strategy.communicationArc.corePromise.groundingSummary}`,
    directorModel: plan6B.model,
    tokenUsage: plan6B.tokenUsage,
    createdAt: plan6B.generatedAt,
  };

  return { editPlan, rescueFallbackUsed, rescueFallbackNote };
}

function resolveAssetAbsPath(asset: Asset): string {
  return path.isAbsolute(asset.storageKey)
    ? asset.storageKey
    : path.join(STORAGE_DIR, asset.storageKey);
}

/**
 * Generates an OpenFilm-native, exhaustive editing prompt (Markdown) that strictly follows
 * OpenFilm's `openfilm/film` architecture:
 *   - Project & canvas spec (width/height/fps, relative `assets/`, non-destructive trims)
 *   - Approved Content Direction + Goal-Fit + strict L0-L3 evidence guardrails
 *   - Layered `<section>` track hierarchy (top-down: Title/Hook `<iframe>` with deterministic `window.film.frame(t)`,
 *     WebVTT captions track, primary `<video>` track, `<audio>` mix track)
 *   - Shot-by-shot timeline spec (`#t=in,out`, `at=`, CSS crop, transition, viewer copy, evidence)
 *   - Exact compiled `film.html` preview + OpenFilm CLI check/render commands
 */
export function buildOpenFilmEditingPrompt(params: {
  projectName: string;
  pipeline: ContentFirstPipelineState;
  strategy: ContentStrategy;
  editPlan6B: StrategyBoundEditPlan;
  viewerCopy: ViewerCopyPlan;
  compileResult: OpenFilmCompileResult;
  target: RenderTargetSpec;
  openfilmProjectDir: string;
  rescueFallbackNote?: string | null;
}): string {
  const {
    projectName,
    pipeline,
    strategy,
    editPlan6B,
    viewerCopy,
    compileResult,
    target,
    openfilmProjectDir,
    rescueFallbackNote,
  } = params;

  const finalRun = pipeline.outputs.goalRun || pipeline.outputs.baselineRun;
  const plan = pipeline.outputs.contentPlan?.record?.plan;
  const goal = finalRun?.distributionGoalSnapshot ?? null;
  const cueByShotKey = new Map(
    viewerCopy.cues.map((c) => [
      `${c.targetShotId}@${Math.round(c.sourceStart * 1000) / 1000}-${Math.round(c.sourceEnd * 1000) / 1000}`,
      c,
    ])
  );

  const lines: string[] = [];
  lines.push(`# OpenFilm 剪辑执行提示词（已批准 Content Plan 交接包）`);
  lines.push('');
  lines.push(`> **定位**：本提示词由 AI Video Studio 在用户正式批准 Content Plan 后生成，严格遵循 OpenFilm (\`openfilm/film\`) 原生规范（\`film.html\` + \`assets/\` + \`window.film.frame(t)\` + WebVTT 字幕轨 + 零时长漂移时间轴）。`);
  lines.push(`> **铁律**：OpenFilm 负责**忠实执行已批准的导演方案与视觉/音画包装**，不得擅自更改镜头顺序、不得虚构画面中未发生的事实、不得绕过 \`whatWeAreNotClaiming\` 证据红线。`);
  lines.push('');

  // 1. Project & Canvas Spec
  lines.push(`## 1. 项目与画布规格（Project & Canvas Spec）`);
  lines.push(`- **项目名称**：${projectName}`);
  lines.push(`- **OpenFilm 工作目录**：\`${openfilmProjectDir.replace(/\\/g, '/')}\``);
  lines.push(`- **已批准方向（Winner Path）**：\`${finalRun?.winnerPath || 'PATH_1_ATOMIC'}\``);
  lines.push(`- **画布尺寸与帧率**：\`${target.width}×${target.height}\`（${target.width < target.height ? '9:16 竖屏短视频' : '16:9 横屏'}），\`${target.fps} fps\``);
  lines.push(`- **时长预算与诚实声明**：目标 \`${editPlan6B.durationBudget.targetDurationSec}s\`，实际可用素材总长 **\`${compileResult.totalDurationSec.toFixed(2)}s\`**（\`sufficientForTarget = ${editPlan6B.sufficientForTarget}\`${editPlan6B.insufficiencyReason ? `；原因：${editPlan6B.insufficiencyReason}` : ''}）。**严禁为了凑满目标时长而重复镜头、拉慢语速/帧率或塞入未授权素材。**`);
  lines.push(`- **媒体资产原则**：所有原片已复制到项目 \`assets/\` 目录，保留原片不可重编码；所有裁切必须用 HTML/CSS（\`object-fit\` / \`object-position\`）与 \`#t=in,out\` 实现，保持完全可逆。`);
  if (rescueFallbackNote) {
    lines.push(`- **⚠️ 技术风险与 Rescue 特别提示**：${rescueFallbackNote}`);
  }
  lines.push('');

  // 2. Content Direction, Goal-Fit & Evidence Guardrails
  lines.push(`## 2. 已批准的内容命题、受众目标与证据红线`);
  lines.push(`- **目标受众定位**：${strategy.audiencePositioning.primaryAudience}`);
  lines.push(`- **受众痛点 / 观看动机**：${strategy.audiencePositioning.audienceNeedOrTension}（为什么现在看：${strategy.audiencePositioning.whyWatchNow}）`);
  if (goal) {
    lines.push(`- **发布目标（Distribution Goal）**：受众阶段 \`${goal.targetAudienceStage}\`｜核心目标 \`${goal.primaryObjective}\`｜期望动作 \`${goal.desiredViewerAction}\``);
  } else {
    lines.push(`- **发布目标（Distribution Goal）**：Baseline（未设定特定发布目标）`);
  }
  lines.push(`- **核心 Hook 观看问题**：${strategy.communicationArc.hook.viewerQuestionTriggered}`);
  lines.push(`- **核心承诺（Core Promise）**：${strategy.communicationArc.corePromise.statement}`);
  lines.push(`- **Payoff 兑现点**：${strategy.communicationArc.payoff}`);
  lines.push(`- **CTA 策略**：类型 \`${strategy.communicationArc.cta.type}\`（${strategy.communicationArc.cta.intent}）${strategy.communicationArc.cta.type === 'none' ? '——**严禁自行添加询盘/私信/购买 CTA**。' : ''}`);
  lines.push(`- **叙事语调**：${strategy.creativeConstraints.toneAndVoice}`);
  if (plan?.userFacingDecision?.whatWeAreNotClaiming?.length) {
    lines.push(`- **严禁宣称的证据红线（\`whatWeAreNotClaiming\`，画面/标题/字幕/口播均不得出现）**：`);
    for (const nc of plan.userFacingDecision.whatWeAreNotClaiming) {
      lines.push(`  - ❌ ${nc}`);
    }
  }
  lines.push('');

  // 3. OpenFilm Track Architecture
  lines.push(`## 3. OpenFilm 轨道层级架构（\`<section>\` 自顶向下）`);
  lines.push(`遵循 OpenFilm 规范：\`film.html\` 中**第一个 \`<section>\` 在最顶层**，同轨道内片段不可重叠，相邻镜头必须精确首尾相接（下一镜 \`at\` = 上一镜结束时间）：`);
  lines.push(`1. **Track 1（顶层 · 标题与 Hook 卡片层）**：仅在需要时放置轻量 \`<iframe>\` 页面（\`#t=0,<duration>\` + \`at="..."\`），页面内必须通过 \`<script>window.film = { duration, frame(t) {} }</script>\` 驱动视觉；**唯一铁律：画面仅取决于 \`t\`**，严禁 CSS \`animation\` 自由播放、\`setInterval\`、\`autoplay\` 或独立循环。`);
  lines.push(`2. **Track 2（字幕层 · WebVTT）**：所有观众向文案必须以独立 \`.vtt\` 字幕轨挂载，**严禁在 \`<iframe>\` 页面内手绘字幕**；每条字幕严格对齐对应镜头的 \`[timelineStart, timelineEnd]\`，留出首尾呼吸间隙（建议各缩进 \`0.12s\`）。`);
  lines.push(`3. **Track 3（主画面视频轨）**：放置已授权的 \`<video>\` 片段，使用 \`src="assets/<file>#t=<sourceStart>,<sourceEnd>"\` 与 \`at="<timelineStart>"\`；构图通过行内 \`style\` 精确控制 \`object-fit\`、\`object-position\` 与底部裁切。`);
  lines.push(`4. **Track 4（底层 · 音频与环境音混合轨）**：保留合理原声环境音（\`volume\`），如需铺底 BGM 或过渡环境音，使用 \`<audio>\` 并配 \`overrides='[{"fade":[0.3,0.6]}]' \` 平滑边沿；严禁在每个切点机械加音效。`);
  lines.push('');

  // 4. Shot-by-Shot Timeline Specification
  lines.push(`## 4. 逐镜时间轴与包装指令（Shot-by-Shot Spec，共 ${compileResult.shotsTrace.length} 镜）`);
  for (let i = 0; i < compileResult.shotsTrace.length; i++) {
    const tr = compileResult.shotsTrace[i];
    const sb = editPlan6B.selectedShots[i];
    const beat = strategy.narrativeBeats.find((b) => b.beatIndex === sb?.beatIndex);
    const key = `${tr.shotId}@${Math.round(tr.plannedSourceStart * 1000) / 1000}-${Math.round(tr.plannedSourceEnd * 1000) / 1000}`;
    const cue = cueByShotKey.get(key);
    const copyText =
      cue && cue.approved && cue.text
        ? `「${cue.text}」（角色：\`${cue.role}\`，显示窗 \`${tr.plannedTimelineStart.toFixed(2)}s – ${tr.plannedTimelineEnd.toFixed(2)}s\`）`
        : `NO_COPY（本镜不强加文案，保持画面自足${cue?.skipReason ? `；原因：${cue.skipReason}` : ''}）`;

    lines.push(`### Shot ${i + 1}：\`${tr.elementId}\`（\`${tr.clipName}\`）`);
    lines.push(`- **OpenFilm 标签参数**：\`src="${tr.compiledSrc}"\`｜\`at="${tr.compiledAt}"\`｜时长 \`${tr.plannedDuration.toFixed(2)}s\`（时间轴 \`${tr.plannedTimelineStart.toFixed(2)}s → ${tr.plannedTimelineEnd.toFixed(2)}s\`）`);
    lines.push(`- **叙事阶段与任务**：\`${sb?.stage || tr.role}\`${beat ? ` — ${beat.narrativeJob}（本镜信息增量：${beat.informationDelta}）` : ''}`);
    lines.push(`- **画面构图与裁切**：显示尺寸 \`${tr.displayWidth}×${tr.displayHeight}\`（rotation \`${tr.rotation}°\`），模式 \`${tr.framingMode}\`，底部裁切 \`${tr.executedCropBottomPct}%\`，CSS：\`left:${tr.cssBox.leftPx}px; top:${tr.cssBox.topPx}px; width:${tr.cssBox.widthPx}px; height:${tr.cssBox.heightPx}px; object-fit:${tr.cssBox.objectFit}; object-position:${tr.cssBox.objectPosition}\``);
    lines.push(`- **转场与技术风险处理**：转场 \`${sb?.transitionIntent || 'hard_cut'}\`（零时长漂移）｜风险策略 \`${sb?.technicalRiskPolicy || 'READY'}\`${sb?.anomalyHandling ? `｜异常处理：${sb.anomalyHandling}` : ''}`);
    lines.push(`- **观众向文案 / 字幕（严格绑定本镜）**：${copyText}`);
    if (beat?.mustAvoid) {
      lines.push(`- **本镜禁忌**：${beat.mustAvoid}`);
    }
    lines.push('');
  }

  // 5. Visual Packaging & Typography Rules
  lines.push(`## 5. 视觉层级、排版安全区与音画混音要求`);
  lines.push(`- **安全区（9:16 竖屏抖音/视频号/小红书）**：顶部留白 \`>= 14%\`（避开状态栏与顶部标签），底部留白 \`>= 22%\`（避开底栏文案与头像），右侧留白 \`>= 12%\`（避开点赞/评论图标）；标题与字幕严禁遮挡人物面部、眼睛与核心动作焦点。`);
  lines.push(`- **标题与文字层级**：Hook 标题仅在首镜出现，简洁克制（高对比度半透明深色底衬或轻描边，不堆砌花字/弹跳特效）；单行不超过 16 个汉字，禁止生硬截断词组。`);
  lines.push(`- **音画混合**：保留真实原声质感；片尾最后一镜使用平滑 \`fade\` 收尾（不突兀切断音频）；若后续叠加 BGM，人声/主体环境音优先，BGM 需做 ducking 压低。`);
  lines.push('');

  // 6. Compiled film.html & Verification Commands
  lines.push(`## 6. 已预编译 \`film.html\` 与 OpenFilm 执行/验收命令`);
  lines.push(`系统已按以上时间轴预生成确定性 \`film.html\` 与 \`assets/\`，可直接在 OpenFilm 中打开微调视觉包装或渲染输出：`);
  lines.push('```bash');
  lines.push(`cd "${openfilmProjectDir.replace(/\\/g, '/')}"`);
  lines.push(`# 1. 打开 OpenFilm Studio 实时预览与微调`);
  lines.push(`npx -y ${OPENFILM_PINNED_SPEC} open .`);
  lines.push(`# 2. 校验时间轴、切点与画面构图（必跑）`);
  lines.push(`npx -y ${OPENFILM_PINNED_SPEC} film look --check`);
  lines.push(`# 3. 渲染最终成片并生成 review 验收单`);
  lines.push(`npx -y ${OPENFILM_PINNED_SPEC} film render --fps ${target.fps} --out output.mp4 --review`);
  lines.push('```');
  lines.push('');
  lines.push(`### 验收检查清单（交付前逐项核对）`);
  lines.push(`1. 画面是否 100% 无黑边、无拉伸、无错误旋转、无遮挡人物/核心动作焦点；`);
  lines.push(`2. 首镜 Hook 文本与画面是否一致且完整无截断，未出现任何 \`whatWeAreNotClaiming\` 红线表述；`);
  lines.push(`3. 镜头顺序与 \`#t=in,out\` / \`at=\` 是否与上表 0 漂移一致；`);
  lines.push(`4. 片尾收口干净、无黑帧/白闪、音频边沿平滑无爆音。`);
  lines.push('');

  return lines.join('\n');
}

export async function runApprovedPlanToOpenFilmHandoff(params: {
  projectId: string;
  pipeline: ContentFirstPipelineState;
  targetDurationSec?: number;
  width?: number;
  height?: number;
  fps?: number;
  autoAiEdit?: boolean;
  autoRender?: boolean;
}): Promise<OpenFilmHandoffPackage> {
  const { projectId, pipeline } = params;
  const project = getProject(projectId);
  if (!project) throw Object.assign(new Error('项目不存在'), { status: 404 });

  if (pipeline.status !== 'completed') {
    throw Object.assign(new Error('内容发现尚未完成，无法交接给 OpenFilm'), { status: 400 });
  }
  if (pipeline.finalDecision.aborted) {
    throw Object.assign(
      new Error(`当前 Content Plan 判定为不建议生产（PATH_5_ABORT）：${pipeline.finalDecision.reason || ''}`),
      { status: 400 }
    );
  }
  const intel = pipeline.outputs.intelligence;
  const planRecord = pipeline.outputs.contentPlan?.record;
  if (!intel || !planRecord) {
    throw Object.assign(new Error('缺少 Phase 5 内容智能结果或 Content Plan'), { status: 400 });
  }

  const assets = listAssets(projectId);
  const shots = listShotsByProject(projectId);
  const finalRun = pipeline.outputs.goalRun || pipeline.outputs.baselineRun;
  const goal = finalRun?.distributionGoalSnapshot ?? null;

  const target: RenderTargetSpec = {
    width: params.width ?? 1080,
    height: params.height ?? 1920,
    fps: params.fps ?? 30,
  };

  // Step A: Phase 6A Content Strategy (frozen)
  const strategy = await generateContentStrategyV2({
    projectId,
    intelligenceReport: intel,
    userOverrides: {
      targetDurationSec: params.targetDurationSec ?? 15,
      targetPlatform: '抖音/视频号/小红书竖屏短视频',
      conversionGoal: mapObjectiveToConversionGoal(goal?.primaryObjective),
      brandConstraints: pipeline.request.humanContext,
    },
  });

  // Step B: Phase 6B Strategy-Bound Edit Director (frozen)
  const editPlan6B = await generateStrategyBoundEditPlan({
    projectId,
    strategy,
    intelligenceReport: intel,
    shots,
    assets,
  });

  const { editPlan, rescueFallbackNote } = adapt6BToEditPlan(
    projectId,
    strategy,
    editPlan6B,
    shots,
    intel
  );

  // Step C: Viewer-Facing Copy v1.1 (frozen)
  const stage1Copy = collectCopyCandidates({
    editPlan,
    strategy,
    intelligenceReport: intel,
    manifestContext: {
      q1HookQuestion: strategy.communicationArc.hook.viewerQuestionTriggered,
      oneSentenceStoryQ6: strategy.communicationArc.corePromise.statement,
      approvedCtaText: null,
    },
  });
  const translation = await translateCandidatesToViewerCopy(stage1Copy);
  const viewerCopy = auditAndFinalizeViewerCopyPlan({
    editPlan,
    stage1: stage1Copy,
    translation,
  });

  // Step D: OpenFilm Integration v1 Compile (frozen)
  const handoffId = `ofh_${Date.now()}`;
  const openfilmProjectDir = path.join(DATA_DIR, 'content_first', projectId, 'openfilm', handoffId);
  fs.mkdirSync(openfilmProjectDir, { recursive: true });

  const assetMap = new Map<string, { asset: Asset; absolutePath: string }>();
  for (const a of assets) {
    assetMap.set(a.id, { asset: a, absolutePath: resolveAssetAbsPath(a) });
  }

  const openfilmCompile = compileEditPlanToOpenFilm({
    plan: editPlan,
    assetMap,
    target,
    projectDir: openfilmProjectDir,
  });

  // Step D2: Enrich film.html with OpenFilm-native Hook title page, WebVTT caption track, and smooth ending fade
  enrichOpenFilmProjectWithPackaging({
    openfilmProjectDir,
    target,
    strategy,
    viewerCopy,
    compileResult: openfilmCompile,
  });

  // Step E: Build & persist the comprehensive OpenFilm-native Editing Prompt
  const openfilmPromptMarkdown = buildOpenFilmEditingPrompt({
    projectName: project.name,
    pipeline,
    strategy,
    editPlan6B,
    viewerCopy,
    compileResult: openfilmCompile,
    target,
    openfilmProjectDir,
    rescueFallbackNote,
  });

  const openfilmPromptPath = path.join(openfilmProjectDir, 'OPENFILM_EDIT_PROMPT.md');
  fs.writeFileSync(openfilmPromptPath, openfilmPromptMarkdown, 'utf8');

  // Step F: OpenFilm AI Editing Executor — DEFAULT OFF (`autoAiEdit === true` must be explicitly passed)
  let aiEditResult: OpenFilmAiEditResult | null = null;
  if (params.autoAiEdit === true) {
    const assetDurationsByRelPath: Record<string, number> = {};
    for (const tr of openfilmCompile.shotsTrace) {
      const a = assets.find((x) => x.id === tr.assetId);
      assetDurationsByRelPath[tr.assetRelativePath] = Number(a?.durationSec || tr.plannedSourceEnd || 30);
    }
    aiEditResult = await runOpenFilmAiEditor({
      openfilmProjectDir,
      openfilmPromptMarkdown,
      compileResult: openfilmCompile,
      target,
      assetDurationsByRelPath,
    });
  }

  // Also persist a handoff summary JSON beside film.html
  const pkg: OpenFilmHandoffPackage = {
    handoffId,
    projectId,
    sourcePipelineId: pipeline.pipelineId,
    sourcePlanId: planRecord.planId,
    createdAt: new Date().toISOString(),
    targetSpec: target,
    strategy,
    editPlan6B,
    viewerCopy,
    openfilmProjectDir,
    openfilmFilmHtmlPath: openfilmCompile.filmHtmlPath,
    openfilmPromptPath,
    openfilmCompile,
    openfilmPromptMarkdown,
    aiEditResult,
    renderOutput: null,
    studioUrl: null,
  };

  // Step G: OpenFilm Render — DEFAULT OFF (`autoRender === true` must be explicitly passed & authorized)
  if (params.autoRender === true) {
    pkg.renderOutput = await renderHandoffWithOpenFilm({
      projectId,
      handoff: pkg,
    });
  }

  fs.writeFileSync(
    path.join(openfilmProjectDir, 'openfilm_handoff.json'),
    JSON.stringify(pkg, null, 2),
    'utf8'
  );

  return pkg;
}

const execFileAsync = promisify(execFile);

function resolveNpxInvocation(args: string[]): { command: string; argv: string[] } {
  const npxCliJs = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');
  if (fs.existsSync(npxCliJs)) {
    return { command: process.execPath, argv: [npxCliJs, ...args] };
  }
  return { command: 'npx', argv: args };
}

export function assertSafeOpenFilmDir(openfilmProjectDir: string): string {
  const root = path.resolve(path.join(DATA_DIR, 'content_first'));
  const resolved = path.resolve(openfilmProjectDir);
  if (!resolved.startsWith(root + path.sep)) {
    throw Object.assign(new Error('非法 OpenFilm 目录路径（越出受控沙箱范围）'), {
      status: 400,
      code: 'INVALID_OPENFILM_DIR',
    });
  }
  return resolved;
}

export function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export function verifyBoundRenderOutput(handoff: OpenFilmHandoffPackage): {
  valid: boolean;
  reason?: string;
} {
  const ro = handoff.renderOutput;
  if (!ro) return { valid: false, reason: 'NO_RENDER_OUTPUT' };
  if (ro.handoffId !== handoff.handoffId) {
    return { valid: false, reason: 'STALE_HANDOFF_ID_MISMATCH' };
  }
  const safeDir = assertSafeOpenFilmDir(handoff.openfilmProjectDir);
  const expectedMp4 = path.join(safeDir, 'output.mp4');
  if (path.resolve(ro.outputMp4Path) !== expectedMp4 || !fs.existsSync(expectedMp4)) {
    return { valid: false, reason: 'OUTPUT_FILE_MISSING_OR_PATH_MISMATCH' };
  }
  const stat = fs.statSync(expectedMp4);
  if (ro.sizeBytes !== stat.size) {
    return { valid: false, reason: 'OUTPUT_SIZE_CHANGED' };
  }
  const actualSha = computeFileSha256(expectedMp4);
  if (ro.sha256 !== actualSha) {
    return { valid: false, reason: 'OUTPUT_SHA256_MISMATCH' };
  }
  return { valid: true };
}

function formatVttTime(sec: number): string {
  const s = Math.max(0, sec);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function enrichOpenFilmProjectWithPackaging(params: {
  openfilmProjectDir: string;
  target: RenderTargetSpec;
  strategy: ContentStrategy;
  viewerCopy: ViewerCopyPlan;
  compileResult: OpenFilmCompileResult;
}): void {
  const { openfilmProjectDir, target, strategy, viewerCopy, compileResult } = params;
  const totalDur = Math.max(0.5, compileResult.totalDurationSec);
  const firstShotDur = compileResult.shotsTrace[0]?.plannedDuration ?? totalDur;
  const hookDur = Math.min(totalDur, Math.max(1.5, Math.min(firstShotDur, 4.0)));
  const hookText = (strategy.communicationArc.hook.viewerQuestionTriggered || '').trim();

  let hasHookPage = false;
  if (hookText) {
    const pagesDir = path.join(openfilmProjectDir, 'pages');
    fs.mkdirSync(pagesDir, { recursive: true });
    const hookHtml = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=${target.width}, height=${target.height}">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: ${target.width}px;
      height: ${target.height}px;
      background: transparent;
      overflow: hidden;
      font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif;
    }
    .hook-wrap {
      position: absolute;
      top: ${Math.round(target.height * 0.15)}px;
      left: 64px;
      right: 140px;
      display: flex;
      justify-content: flex-start;
      opacity: 0;
      transform: translateY(16px);
    }
    .hook-pill {
      display: inline-block;
      background: rgba(12, 14, 18, 0.72);
      border: 2px solid rgba(255, 255, 255, 0.18);
      border-radius: 18px;
      padding: 20px 30px;
      color: #ffffff;
      font-size: 44px;
      font-weight: 700;
      line-height: 1.3;
      text-shadow: 0 2px 10px rgba(0, 0, 0, 0.65);
    }
  </style>
</head>
<body>
  <div id="hook" class="hook-wrap"><div class="hook-pill">${escapeHtml(hookText)}</div></div>
  <script>
    const el = document.getElementById('hook');
    function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
    window.film = {
      duration: ${hookDur},
      frame(t) {
        const fadeIn = clamp01(t / 0.25);
        const fadeOut = clamp01((${hookDur} - t) / 0.4);
        const alpha = Math.min(fadeIn, fadeOut);
        el.style.opacity = String(alpha);
        el.style.transform = 'translateY(' + ((1 - fadeIn) * 16).toFixed(2) + 'px)';
      }
    };
  </script>
</body>
</html>
`;
    fs.writeFileSync(path.join(pagesDir, 'hook_title.html'), hookHtml, 'utf8');
    hasHookPage = true;
  }

  // Build WebVTT captions from approved shot-scoped Viewer Copy cues
  const cueByShotKey = new Map(
    viewerCopy.cues.map((c) => [
      `${c.targetShotId}@${Math.round(c.sourceStart * 1000) / 1000}-${Math.round(c.sourceEnd * 1000) / 1000}`,
      c,
    ])
  );
  const vttBlocks: string[] = [];
  let cueIdx = 1;
  for (const tr of compileResult.shotsTrace) {
    const key = `${tr.shotId}@${Math.round(tr.plannedSourceStart * 1000) / 1000}-${Math.round(tr.plannedSourceEnd * 1000) / 1000}`;
    const cue = cueByShotKey.get(key);
    if (cue && cue.approved && cue.text && cue.text.trim()) {
      const start = tr.plannedTimelineStart + Math.min(0.15, tr.plannedDuration * 0.1);
      const end = tr.plannedTimelineEnd - Math.min(0.15, tr.plannedDuration * 0.1);
      if (end > start + 0.1) {
        vttBlocks.push(
          `c${cueIdx++}\n${formatVttTime(start)} --> ${formatVttTime(end)} line:74% align:center\n${cue.text.trim()}`
        );
      }
    }
  }

  let hasCaptions = false;
  if (vttBlocks.length > 0) {
    const capDir = path.join(openfilmProjectDir, 'captions');
    fs.mkdirSync(capDir, { recursive: true });
    const vtt = [
      'WEBVTT',
      '',
      'STYLE',
      '::cue {',
      '  font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif;',
      '  font-size: 42px;',
      '  font-weight: 600;',
      '  color: #ffffff;',
      '  background-color: rgba(10, 12, 16, 0.72);',
      '  text-shadow: 0 2px 8px rgba(0, 0, 0, 0.85);',
      '}',
      '',
      ...vttBlocks.flatMap((b) => [b, '']),
    ].join('\n');
    fs.writeFileSync(path.join(capDir, 'zh.vtt'), vtt, 'utf8');
    hasCaptions = true;
  }

  // Rewrite film.html with top-down OpenFilm <section> tracks and smooth ending fade on last shot
  const videoLines = compileResult.shotsTrace.map((tr, idx) => {
    const isLast = idx === compileResult.shotsTrace.length - 1;
    const styleStr = `left: ${tr.cssBox.leftPx}px; top: ${tr.cssBox.topPx}px; width: ${tr.cssBox.widthPx}px; height: ${tr.cssBox.heightPx}px; object-fit: ${tr.cssBox.objectFit}; object-position: ${tr.cssBox.objectPosition}`;
    const fadeAttr = isLast && tr.plannedDuration >= 1.0 ? ` overrides='[{"fade":[0,0.4]}]'` : '';
    return `    <video id="${tr.elementId}" src="${tr.compiledSrc}" at="${tr.compiledAt}" volume="${tr.ambientVolumeLinear}"${fadeAttr} style="${styleStr}"></video>`;
  });

  const sections: string[] = [];
  if (hasHookPage) {
    sections.push(
      `  <section>\n    <iframe id="hook_title" src="pages/hook_title.html#t=0,${hookDur}" at="0" style="left: 0px; top: 0px; width: ${target.width}px; height: ${target.height}px; border: 0; background: transparent"></iframe>\n  </section>`
    );
  }
  if (hasCaptions) {
    sections.push(`  <section>\n    <track kind="captions" src="captions/zh.vtt" label="中文">\n  </section>`);
  }
  sections.push(`  <section>\n${videoLines.join('\n')}\n  </section>`);

  const filmHtml = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=${target.width}, height=${target.height}">
</head>
<body>
${sections.join('\n')}
</body>
</html>
`;
  fs.writeFileSync(path.join(openfilmProjectDir, 'film.html'), filmHtml, 'utf8');
}

export async function renderHandoffWithOpenFilm(params: {
  projectId: string;
  handoff: OpenFilmHandoffPackage;
}): Promise<OpenFilmRenderOutput> {
  const { projectId, handoff } = params;
  const cwd = assertSafeOpenFilmDir(handoff.openfilmProjectDir);
  if (!fs.existsSync(path.join(cwd, 'film.html'))) {
    throw Object.assign(new Error('OpenFilm film.html 不存在，请先重新生成交接包'), { status: 404 });
  }

  const fps = Math.max(15, Math.min(60, Math.round(Number(handoff.targetSpec?.fps || 30))));
  // 1. Format check (pinned version, shell: false)
  const checkInv = resolveNpxInvocation(['-y', OPENFILM_PINNED_SPEC, 'film', 'look', '--check']);
  await execFileAsync(checkInv.command, checkInv.argv, {
    cwd,
    shell: false,
    windowsHide: true,
    timeout: 60_000,
    maxBuffer: 4 * 1024 * 1024,
  });

  // 2. Render + review (pinned version, shell: false)
  const renderInv = resolveNpxInvocation([
    '-y',
    OPENFILM_PINNED_SPEC,
    'film',
    'render',
    '--fps',
    String(fps),
    '--out',
    'output.mp4',
    '--review',
  ]);
  const { stdout, stderr } = await execFileAsync(renderInv.command, renderInv.argv, {
    cwd,
    shell: false,
    windowsHide: true,
    timeout: 10 * 60_000,
    maxBuffer: 8 * 1024 * 1024,
  });

  const outputMp4Path = path.join(cwd, 'output.mp4');
  if (!fs.existsSync(outputMp4Path)) {
    throw new Error(`OpenFilm 渲染未生成 output.mp4：${stderr || stdout}`);
  }

  const stat = fs.statSync(outputMp4Path);
  const sha256 = computeFileSha256(outputMp4Path);
  const reviewSummary = `${stdout}\n${stderr}`.trim().slice(-2000);
  return {
    handoffId: handoff.handoffId,
    outputMp4Path,
    outputMp4Url: `/api/projects/${projectId}/content-first/openfilm/output.mp4?hid=${encodeURIComponent(handoff.handoffId)}&sha=${sha256.slice(0, 12)}`,
    sha256,
    sizeBytes: stat.size,
    mtimeMs: Math.floor(stat.mtimeMs),
    renderedAt: new Date().toISOString(),
    reviewSummary,
  };
}

const activeStudioByDir = new Map<string, string>();

export async function openHandoffInOpenFilmStudio(
  openfilmProjectDir: string
): Promise<{ studioUrl: string }> {
  const safeDir = assertSafeOpenFilmDir(openfilmProjectDir);
  if (!fs.existsSync(path.join(safeDir, 'film.html'))) {
    throw Object.assign(new Error('OpenFilm film.html 不存在'), { status: 404 });
  }
  const existing = activeStudioByDir.get(safeDir);
  if (existing) return { studioUrl: existing };

  return new Promise((resolve, reject) => {
    const inv = resolveNpxInvocation(['-y', OPENFILM_PINNED_SPEC, 'open', '.']);
    const child = spawn(inv.command, inv.argv, {
      cwd: safeDir,
      shell: false,
      windowsHide: true,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.unref();

    let buf = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`启动 OpenFilm Studio 超时：${buf.slice(-400)}`));
      }
    }, 30_000);

    const onChunk = (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      const m = buf.match(/https?:\/\/127\.0\.0\.1:\d+\/[^\s]+/);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        const studioUrl = m[0];
        activeStudioByDir.set(safeDir, studioUrl);
        resolve({ studioUrl });
      }
    };

    child.stdout?.on('data', onChunk);
    child.stderr?.on('data', onChunk);
    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    child.on('exit', () => {
      activeStudioByDir.delete(safeDir);
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`OpenFilm Studio 提前退出：${buf.slice(-400)}`));
      }
    });
  });
}
