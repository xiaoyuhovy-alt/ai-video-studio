import crypto from 'node:crypto';
import { callOpenAIChatCompletion, getActiveOpenAIConfig } from './openaiClient.js';
import { extractStrictJson } from './visionAnalyzer.js';
import type {
  DurationBudget,
  EditPlan,
  EditPlanRole,
  EditPlanStyleKey,
  EmotionalCurvePoint,
  Project,
  RejectedShot,
  SelectedShot,
  ShotRecord,
  TimelineClipItem,
  TransitionIntent,
} from '../../../shared/types.js';

export type ProjectShotInput = ShotRecord & {
  assetName: string;
  assetWidth?: number | null;
  assetHeight?: number | null;
};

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

const VALID_TRANSITIONS = new Set<TransitionIntent>([
  'hard_cut',
  'action_match',
  'flash_cut',
  'dissolve',
  'fade_out',
]);

const ROLE_DEFAULT_ENERGY: Record<EditPlanRole, number> = {
  hook: 0.78,
  establishing: 0.65,
  process: 0.72,
  detail: 0.80,
  craftsmanship: 0.85,
  transition: 0.62,
  climax: 0.94,
  ending: 0.70,
};

const STYLE_PROFILES: Record<
  EditPlanStyleKey,
  {
    styleLabel: string;
    styleDesc: string;
    rhythmStyle: string;
    directorDirective: string;
  }
> = {
  modern_industrial: {
    styleLabel: '现代工业感',
    styleDesc: '节奏更快、视觉冲击强、强调工业制造张力与工艺高潮，允许长短镜头明显反差',
    rhythmStyle: '紧凑工业节奏',
    directorDirective: `风格要求【现代工业感】（目标总时长 {TARGET} 秒）：
- 核心目标：尽量自然接近 {TARGET} 秒，但**绝对禁止重复使用同一个 shotId**，也**绝对禁止为了凑时长塞入废片（高抖动/杂乱/低清）或使用 high_shake 区间**。
- 节奏设计：强对比节奏——高潮/焊接/细节段采用短切与闪切（1.2s–2.8s，允许 flash_cut / action_match / hard_cut），干净宽幅镜头按目标时长灵活控制（目标 15s 时单镜 1.5s–3.5s；目标 30s 时单镜 2.0s–6.5s）。
- 如果在不重复 shotId、不塞废片的前提下无法自然凑满 {TARGET} 秒，必须在 materialSufficiency.sufficientForTarget 诚实填 false。`,
  },
  pro_corporate: {
    styleLabel: '专业企业感',
    styleDesc: '节奏稳重克制、镜头完整大气、叙事线性、突出工程过程、可靠性与完整性',
    rhythmStyle: '稳重叙事节奏',
    directorDirective: `风格要求【专业企业感】（目标总时长 {TARGET} 秒）：
- 核心目标：尽量自然接近 {TARGET} 秒，**绝对禁止重复使用同一个 shotId**，**绝对禁止使用 high_shake 区间或明显手抖/杂乱/低清废片**。
- 节奏设计：稳重线性叙事，零 flash_cut（转场仅用 hard_cut / dissolve / fade_out），单镜头停留自然舒展（目标 15s 时 2.5s–4.0s；目标 30s 时 3.5s–7.5s），完整交代“成品建立 → 场景/制造 → 工艺 → 工程规模 → 稳重交付”。
- 若可用干净素材仍不足 {TARGET} 秒，必须在 materialSufficiency 中诚实报告，严禁硬塞废片。`,
  },
};

const DIRECTOR_SYSTEM_PROMPT = `你是一位经验丰富的商业宣传片与工业纪录片总导演（AI Director）。
你不直接看原始视频，而是基于 Phase 2 视觉理解层提供的严格结构化 Shot 数据，做出专业、可执行、零自相矛盾的剪辑导演决策。

必须严格遵守的硬约束（违反任何一条都视为失败）：
1. 只能使用输入列表中的 shotId，且**每个 shotId 最多只能出现一次**（严格禁止重复）。
2. **严格单连续区间**：当前 Phase 3A 每个 selectedShot 仅允许一个连续区间 [sourceStart, sourceEnd]，且**必须严格落在输入数据提供的 allowedCleanUsableIntervals 中某一个连续区间内部**（已同时扣除 high_shake 与 usableRange 之外的区间）。
3. **严禁 reason 文本与参数矛盾**：
   - 严禁在 reason 或 anomalyHandling 中设计“两段拼接”（例如禁止出现 "1.2–2.4 + 4.0–5.5" 或 "先取A段再取B段"）；
   - 严禁在 reason 中写出与你填写的 sourceStart / sourceEnd 不同的秒数或总时长数字（请聚焦阐述叙事作用、画面价值与衔接逻辑，不要在文本里做加减法）。
4. 尊重异常、时长预算与低清硬门槛：
   - allowedCleanUsableIntervals 为空、全程 high_shake 或严重杂乱的镜头，必须淘汰进 rejectedShots；
   - **低分辨率硬门槛（lowResGate = true，即短边 < 540p 如 420×960）**：默认必须淘汰进 rejectedShots！除非没有任何更高清镜头能替代其叙事职能，此时必须在 selectedShot 中填写非空的 "qualityOverrideReason" 明确说明为什么打破低清门槛重新启用；若未填写有效 qualityOverrideReason，后端将强制淘汰。
   - **硬时长预算（Duration Budget）**：单个镜头严禁超过 maxSingleShotDuration（15s 目标 ≤4.5s；30s/60s 目标 ≤8.5s），总时长严禁超过 targetDuration + 0.5s。
   - welding_flash（电焊闪光）是高价值工业工艺亮点，不可放在开场或结尾。
5. 严格遵守“导演叙事优先于纯画质排序”：禁止按 visualQuality 机械降序排列。
6. 严格只输出一个合法 JSON 对象，禁止 Markdown 代码块或任何额外自由文本。

必须严格符合以下 JSON 结构：
{
  "projectGoal": "本片核心传播目标总结",
  "style": "风格名称与核心视觉节奏定位",
  "hook": {
    "shotId": "开场第一个镜头的 shotId",
    "description": "为什么用这个镜头做 Hook"
  },
  "selectedShots": [
    {
      "shotId": "shot_xxx",
      "sourceStart": 1.2,
      "sourceEnd": 4.2,
      "role": "hook | establishing | process | detail | craftsmanship | transition | climax | ending",
      "reason": "清晰说明为什么选这个镜头、承担什么叙事职能（禁止写与 sourceStart/sourceEnd 冲突的时间数字或跨段拼接）",
      "priority": 9,
      "transitionIntent": "hard_cut | action_match | flash_cut | dissolve | fade_out",
      "energy": 0.78,
      "anomalyHandling": "如：裁切底部8%去除手机水印（无则空字符串）",
      "qualityOverrideReason": "仅当该镜头触发 lowResGate (<540p) 且确需破格启用时填写结构化理由，否则留空字符串"
    }
  ],
  "rejectedShots": [
    {
      "shotId": "shot_yyy",
      "reason": "明确的淘汰理由（包含 anomalies / quality / shake / watermark / resolution 等依据）"
    }
  ],
  "materialSufficiency": {
    "sufficientForTarget": true,
    "shortfallReason": "如能自然接近目标时长留空；若不足则诚实说明原因"
  },
  "continuityNotes": [
    "镜头衔接建议 1",
    "镜头衔接建议 2"
  ],
  "directorReasoning": "整体导演阐述：叙事结构与风格取舍逻辑（禁止在文本中手算总时长数字）"
}`;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Computes exact continuous intervals that are BOTH:
 * 1) inside [shot.usableStart, shot.usableEnd] (clamped to [visualStart, visualEnd]), AND
 * 2) completely free of any `high_shake` segment.
 */
export function computeAllowedCleanUsableIntervals(shot: ProjectShotInput): Array<[number, number]> {
  const uStart = Math.max(shot.visualStart, shot.usableStart);
  const uEnd = Math.min(shot.visualEnd, shot.usableEnd);
  if (uEnd - uStart < 0.8) return [];

  const shakeSegs = shot.segments
    .filter((s) => s.kind === 'high_shake')
    .sort((a, b) => a.startSec - b.startSec);

  const intervals: Array<[number, number]> = [];
  let cursor = uStart;
  for (const sh of shakeSegs) {
    if (sh.endSec <= uStart) continue;
    if (sh.startSec >= uEnd) break;
    if (sh.startSec - cursor >= 0.8) {
      intervals.push([round2(cursor), round2(sh.startSec)]);
    }
    cursor = Math.max(cursor, sh.endSec);
  }
  if (uEnd - cursor >= 0.8) {
    intervals.push([round2(cursor), round2(uEnd)]);
  }
  return intervals;
}

/**
 * Snaps a candidate [start, end] strictly inside one continuous interval from allowedIntervals.
 */
function snapToAllowedInterval(
  candStart: number,
  candEnd: number,
  allowedIntervals: Array<[number, number]>
): [number, number] | null {
  if (allowedIntervals.length === 0) return null;

  // Pick the allowed interval with maximum overlap with [candStart, candEnd]
  let bestInterval = allowedIntervals[0];
  let bestOverlap = -1;
  for (const [a, b] of allowedIntervals) {
    const ov = Math.min(candEnd, b) - Math.max(candStart, a);
    if (ov > bestOverlap) {
      bestOverlap = ov;
      bestInterval = [a, b];
    }
  }

  const [a, b] = bestInterval;
  if (bestOverlap >= 0.8) {
    const s = round2(Math.max(a, candStart));
    const e = round2(Math.min(b, candEnd));
    if (e - s >= 0.8) return [s, e];
  }

  // Fallback: take desired duration from the start of the longest allowed interval
  let longest = allowedIntervals[0];
  for (const iv of allowedIntervals) {
    if (iv[1] - iv[0] > longest[1] - longest[0]) longest = iv;
  }
  const desiredDur = Math.max(1.2, candEnd - candStart);
  const s = longest[0];
  const e = round2(Math.min(longest[1], s + desiredDur));
  return e - s >= 0.8 ? [s, e] : [longest[0], longest[1]];
}

function computeBudgetSpec(targetDuration: number) {
  const durationTolerance = 0.5;
  const maxTotalDuration = round2(targetDuration + durationTolerance);
  const minAcceptableDuration =
    targetDuration <= 15 ? 13.5 : targetDuration <= 30 ? 27.5 : round2(targetDuration - 2.0);
  const maxSingleShotDuration = targetDuration <= 15 ? 4.5 : 8.5;
  return {
    targetDuration,
    minAcceptableDuration,
    maxTotalDuration,
    maxSingleShotDuration,
    durationTolerance,
  };
}

function isLowResShot(shot: ProjectShotInput): boolean {
  const w = shot.assetWidth ?? 0;
  const h = shot.assetHeight ?? 0;
  if (w > 0 && h > 0) {
    return Math.min(w, h) < 540;
  }
  return (shot.clipAnalysis?.anomalies ?? []).some((a) => /420×960|420x960|<540p/i.test(a));
}

function buildShotBriefForDirector(shots: ProjectShotInput[]) {
  return shots.map((s) => ({
    shotId: s.id,
    clipName: s.assetName,
    resolution: s.assetWidth && s.assetHeight ? `${s.assetWidth}x${s.assetHeight}` : null,
    lowResGate: isLowResShot(s),
    visualRangeSec: [s.visualStart, s.visualEnd],
    durationSec: s.durationSec,
    usableRangeSec: [s.usableStart, s.usableEnd],
    allowedCleanUsableIntervals: computeAllowedCleanUsableIntervals(s),
    lightingEvents: s.lightingEvents.map((e) => ({
      type: e.type,
      rangeSec: [e.startSec, e.endSec],
    })),
    motionSummary: s.motionStats?.summary ?? null,
    clipAnalysis: s.clipAnalysis
      ? {
          scene: s.clipAnalysis.scene,
          subject: s.clipAnalysis.subject,
          shotType: s.clipAnalysis.shotType,
          cameraMotion: s.clipAnalysis.cameraMotion,
          composition: s.clipAnalysis.composition,
          lighting: s.clipAnalysis.lighting,
          color: s.clipAnalysis.color,
          visualFocus: s.clipAnalysis.visualFocus,
          visualQuality: s.clipAnalysis.visualQuality ?? s.clipAnalysis.qualityScore,
          visualTags: s.clipAnalysis.visualTags,
          recommendedUse: s.clipAnalysis.recommendedUse,
          continuity: s.clipAnalysis.continuity,
          anomalies: s.clipAnalysis.anomalies ?? [],
          confidence: s.clipAnalysis.confidence,
        }
      : null,
  }));
}

export interface ConsistencyCheckItem {
  name: string;
  status: 'PASS' | 'FAIL';
  detail: string;
}

export interface EditPlanConsistencyReport {
  passed: boolean;
  checks: ConsistencyCheckItem[];
}

export function validateEditPlanConsistency(
  plan: EditPlan,
  shots: ProjectShotInput[]
): EditPlanConsistencyReport {
  const shotMap = new Map(shots.map((s) => [s.id, s]));
  const checks: ConsistencyCheckItem[] = [];

  // 1. No duplicate shotId
  const seen = new Set<string>();
  const dupes: string[] = [];
  for (const s of plan.selectedShots) {
    if (seen.has(s.shotId)) dupes.push(s.shotId);
    seen.add(s.shotId);
  }
  checks.push({
    name: 'no_duplicate_shot_id',
    status: dupes.length === 0 ? 'PASS' : 'FAIL',
    detail: dupes.length === 0 ? `${plan.selectedShots.length} 个入选镜头均唯一` : `重复 shotId: ${dupes.join(', ')}`,
  });

  // 2. Source bounds within [visualStart, visualEnd]
  const visualViolations: string[] = [];
  for (const s of plan.selectedShots) {
    const src = shotMap.get(s.shotId);
    if (!src || s.sourceStart < src.visualStart - 0.01 || s.sourceEnd > src.visualEnd + 0.01 || s.sourceEnd <= s.sourceStart) {
      visualViolations.push(`${s.clipName}(${s.sourceStart}-${s.sourceEnd})`);
    }
  }
  checks.push({
    name: 'source_within_visual_bounds',
    status: visualViolations.length === 0 ? 'PASS' : 'FAIL',
    detail: visualViolations.length === 0 ? '全部 sourceStart/sourceEnd 在视觉边界内' : visualViolations.join('; '),
  });

  // 3. Source bounds within [usableStart, usableEnd]
  const usableViolations: string[] = [];
  for (const s of plan.selectedShots) {
    const src = shotMap.get(s.shotId);
    if (!src || s.sourceStart < src.usableStart - 0.01 || s.sourceEnd > src.usableEnd + 0.01) {
      usableViolations.push(`${s.clipName}(${s.sourceStart}-${s.sourceEnd} vs usable ${src?.usableStart}-${src?.usableEnd})`);
    }
  }
  checks.push({
    name: 'source_within_usable_bounds',
    status: usableViolations.length === 0 ? 'PASS' : 'FAIL',
    detail: usableViolations.length === 0 ? '全部 sourceStart/sourceEnd 严格落在 usableStart/usableEnd 内' : usableViolations.join('; '),
  });

  // 4. Zero high_shake overlap
  const shakeViolations: string[] = [];
  for (const s of plan.selectedShots) {
    const src = shotMap.get(s.shotId);
    if (!src) continue;
    for (const seg of src.segments.filter((x) => x.kind === 'high_shake')) {
      if (s.sourceStart < seg.endSec - 0.01 && s.sourceEnd > seg.startSec + 0.01) {
        shakeViolations.push(`${s.clipName}(${s.sourceStart}-${s.sourceEnd} overlaps high_shake ${seg.startSec}-${seg.endSec})`);
      }
    }
  }
  checks.push({
    name: 'zero_high_shake_overlap',
    status: shakeViolations.length === 0 ? 'PASS' : 'FAIL',
    detail: shakeViolations.length === 0 ? '0 秒落入 high_shake 区间' : shakeViolations.join('; '),
  });

  // 5. duration === sourceEnd - sourceStart
  const durViolations: string[] = [];
  for (const s of plan.selectedShots) {
    const expected = round2(s.sourceEnd - s.sourceStart);
    if (Math.abs(s.duration - expected) > 0.02) {
      durViolations.push(`${s.clipName}(duration=${s.duration} != ${expected})`);
    }
  }
  checks.push({
    name: 'duration_equals_source_delta',
    status: durViolations.length === 0 ? 'PASS' : 'FAIL',
    detail: durViolations.length === 0 ? '全部 selectedShots.duration === sourceEnd - sourceStart' : durViolations.join('; '),
  });

  // 6. Timeline continuity & exact sum
  let cursor = 0;
  const tlViolations: string[] = [];
  for (let i = 0; i < plan.selectedShots.length; i++) {
    const s = plan.selectedShots[i];
    if (Math.abs(s.timelineStart - cursor) > 0.02) {
      tlViolations.push(`#${i + 1} timelineStart=${s.timelineStart} != ${cursor}`);
    }
    const expectedEnd = round2(cursor + s.duration);
    if (Math.abs(s.timelineEnd - expectedEnd) > 0.02) {
      tlViolations.push(`#${i + 1} timelineEnd=${s.timelineEnd} != ${expectedEnd}`);
    }
    cursor = expectedEnd;
  }
  if (Math.abs(plan.actualDuration - cursor) > 0.02) {
    tlViolations.push(`actualDuration=${plan.actualDuration} != sum(${cursor})`);
  }
  checks.push({
    name: 'timeline_continuous_and_exact_sum',
    status: tlViolations.length === 0 ? 'PASS' : 'FAIL',
    detail: tlViolations.length === 0 ? `时间线 0.00s → ${plan.actualDuration}s 连续无空洞无重叠` : tlViolations.join('; '),
  });

  // 7. Pacing stats strictly match selectedShots
  const durs = plan.selectedShots.map((s) => s.duration);
  const expAvg = durs.length > 0 ? round2(plan.actualDuration / durs.length) : 0;
  const expMin = durs.length > 0 ? round2(Math.min(...durs)) : 0;
  const expMax = durs.length > 0 ? round2(Math.max(...durs)) : 0;
  const pacingOk =
    Math.abs(plan.pacing.avgShotDurationSec - expAvg) <= 0.02 &&
    Math.abs(plan.pacing.minShotDurationSec - expMin) <= 0.02 &&
    Math.abs(plan.pacing.maxShotDurationSec - expMax) <= 0.02;
  checks.push({
    name: 'pacing_matches_selected_shots',
    status: pacingOk ? 'PASS' : 'FAIL',
    detail: `avg=${plan.pacing.avgShotDurationSec}s, min=${plan.pacing.minShotDurationSec}s, max=${plan.pacing.maxShotDurationSec}s（后端精确计算）`,
  });

  // 8. emotionalCurve timeSec <= actualDuration
  const curveViolations = plan.emotionalCurve
    .filter((pt) => pt.timeSec < 0 || pt.timeSec > plan.actualDuration + 0.01)
    .map((pt) => `${pt.phase}@${pt.timeSec}s > ${plan.actualDuration}s`);
  checks.push({
    name: 'emotional_curve_within_actual_duration',
    status: curveViolations.length === 0 ? 'PASS' : 'FAIL',
    detail:
      curveViolations.length === 0
        ? `${plan.emotionalCurve.length} 个情绪节点全部落在 [0, ${plan.actualDuration}s]`
        : curveViolations.join('; '),
  });

  // 9. No split-segment syntax ("+") or out-of-bounds timestamps in reason text
  const reasonViolations: string[] = [];
  for (const s of plan.selectedShots) {
    if (/\d+(?:\.\d+)?\s*[–-]\s*\d+(?:\.\d+)?\s*s?\s*\+\s*\d+/.test(s.reason)) {
      reasonViolations.push(`${s.clipName} reason 含跨段拼接写法`);
    }
  }
  checks.push({
    name: 'no_reason_split_contradiction',
    status: reasonViolations.length === 0 ? 'PASS' : 'FAIL',
    detail: reasonViolations.length === 0 ? 'reason 与单连续区间参数无矛盾' : reasonViolations.join('; '),
  });

  // 10. Single shot duration <= maxSingleShotDuration
  const maxSingle = plan.durationBudget.maxSingleShotDuration;
  const singleViolations = plan.selectedShots
    .filter((s) => s.duration > maxSingle + 0.02)
    .map((s) => `${s.clipName}(${s.duration}s > ${maxSingle}s)`);
  checks.push({
    name: 'max_single_shot_duration',
    status: singleViolations.length === 0 ? 'PASS' : 'FAIL',
    detail:
      singleViolations.length === 0
        ? `全部单镜头 <= ${maxSingle}s`
        : singleViolations.join('; '),
  });

  // 11. Total duration within budget & sufficientForTarget exact
  const withinMax = plan.actualDuration <= plan.durationBudget.maxTotalDuration + 0.02;
  const expectedSufficient =
    plan.actualDuration >= plan.durationBudget.minAcceptableDuration - 0.02 && withinMax;
  const budgetOk =
    withinMax &&
    plan.durationBudget.withinBudget === withinMax &&
    plan.durationBudget.sufficientForTarget === expectedSufficient &&
    (plan.materialSufficiency ? plan.materialSufficiency.sufficientForTarget === expectedSufficient : true);
  checks.push({
    name: 'duration_budget_enforced',
    status: budgetOk ? 'PASS' : 'FAIL',
    detail: `actual=${plan.actualDuration}s <= max=${plan.durationBudget.maxTotalDuration}s, min=${plan.durationBudget.minAcceptableDuration}s, sufficient=${plan.durationBudget.sufficientForTarget}`,
  });

  // 12. Hook referential integrity (hook is structural position; role is narrative function, so role !== 'hook' is valid)
  const hookExists =
    plan.selectedShots.length === 0 ||
    plan.selectedShots.some((s) => s.shotId === plan.hook.shotId);
  const hookShotRef = plan.selectedShots.find((s) => s.shotId === plan.hook.shotId);
  checks.push({
    name: 'hook_shot_exists',
    status: hookExists ? 'PASS' : 'FAIL',
    detail: hookExists
      ? `hook.shotId (${plan.hook.clipName}, role=${hookShotRef?.role ?? '-'}) ∈ selectedShots`
      : `hook.shotId (${plan.hook.shotId}) 不在 selectedShots 中`,
  });

  return {
    passed: checks.every((c) => c.status === 'PASS'),
    checks,
  };
}

export function evaluateMaterialSufficiencyForTarget(
  shots: ProjectShotInput[],
  targetDuration: number
): {
  targetDurationSec: number;
  totalShots: number;
  cleanUsableShots: number;
  cleanUniqueFootageSec: number;
  maxRecommendedSinglePassSec: number;
  sufficientForTarget: boolean;
  reason: string;
} {
  let cleanUsableShots = 0;
  let cleanUniqueFootageSec = 0;
  let maxRecommendedSinglePassSec = 0;

  for (const s of shots) {
    const minDim = Math.min(
      Number((s.clipAnalysis as unknown as Record<string, unknown>)?.width ?? 720),
      720
    );
    void minDim;
    const intervals = computeAllowedCleanUsableIntervals(s);
    if (intervals.length === 0) continue;
    cleanUsableShots++;
    const longest = Math.max(...intervals.map(([a, b]) => b - a));
    const totalClean = intervals.reduce((acc, [a, b]) => acc + (b - a), 0);
    cleanUniqueFootageSec += totalClean;
    // A single continuous shot in a commercial cut rarely exceeds 8s without feeling static
    maxRecommendedSinglePassSec += Math.min(longest, 8.5);
  }

  cleanUniqueFootageSec = round2(cleanUniqueFootageSec);
  maxRecommendedSinglePassSec = round2(maxRecommendedSinglePassSec);
  const sufficientForTarget = maxRecommendedSinglePassSec >= targetDuration * 0.85;

  const reason = sufficientForTarget
    ? `可用无晃动独立镜头 ${cleanUsableShots} 个，单次连续可用上限约 ${maxRecommendedSinglePassSec}s，可自然满足 ${targetDuration}s 目标。`
    : `在不重复使用同一 Shot、不塞入废片且单镜头不强行拖长（上限 ≤8.5s/镜）的前提下，${cleanUsableShots} 个可用独立镜头的自然成片上限约 ${maxRecommendedSinglePassSec}s，明显低于 ${targetDuration}s 目标，需要补充更多不同景别/场景的素材。`;

  return {
    targetDurationSec: targetDuration,
    totalShots: shots.length,
    cleanUsableShots,
    cleanUniqueFootageSec,
    maxRecommendedSinglePassSec,
    sufficientForTarget,
    reason,
  };
}

export async function generateSingleEditPlan(params: {
  project: Project;
  shots: ProjectShotInput[];
  styleKey: EditPlanStyleKey;
  targetDuration: number;
  isActive: boolean;
}): Promise<EditPlan> {
  const cfg = getActiveOpenAIConfig();
  const profile = STYLE_PROFILES[params.styleKey];
  const shotMap = new Map(params.shots.map((s) => [s.id, s]));

  const budgetSpec = computeBudgetSpec(params.targetDuration);

  const userPayload = {
    project: {
      name: params.project.name,
      purpose: params.project.purpose || '企业宣传',
      vibe: params.project.vibe,
      briefNote: params.project.briefNote || '打造一条具有统一质感、自然节奏和专业说服力的商业宣传片',
      targetDurationSec: params.targetDuration,
    },
    durationBudget: {
      targetDuration: budgetSpec.targetDuration,
      minAcceptableDuration: budgetSpec.minAcceptableDuration,
      maxTotalDuration: budgetSpec.maxTotalDuration,
      maxSingleShotDuration: budgetSpec.maxSingleShotDuration,
      durationTolerance: budgetSpec.durationTolerance,
    },
    requestedStyle: {
      styleKey: params.styleKey,
      styleLabel: profile.styleLabel,
      description: profile.styleDesc,
    },
    availableShots: buildShotBriefForDirector(params.shots),
  };

  const completion = await callOpenAIChatCompletion({
    model: cfg.directorModel,
    expectJson: true,
    temperature: params.styleKey === 'modern_industrial' ? 0.35 : 0.2,
    maxTokens: 3600,
    messages: [
      { role: 'system', content: DIRECTOR_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `${profile.directorDirective.replaceAll('{TARGET}', String(params.targetDuration))}\n\n项目与全部已分析镜头数据：\n${JSON.stringify(userPayload, null, 2)}`,
      },
    ],
  });

  const raw = extractStrictJson(completion.content);

  const rawSelected = Array.isArray(raw.selectedShots) ? (raw.selectedShots as Record<string, unknown>[]) : [];
  const selectedShots: SelectedShot[] = [];
  const shotEnergies: number[] = [];
  const usedShotIds = new Set<string>();
  const autoRejectedReasons = new Map<string, string>();

  for (let i = 0; i < rawSelected.length; i++) {
    const item = rawSelected[i];
    const shotId = String(item.shotId ?? '');
    const shot = shotMap.get(shotId);
    if (!shot) continue;

    // Strictly enforce NO duplicate shotId
    if (usedShotIds.has(shotId)) continue;

    // Hard low-resolution gate (<540p): reject unless explicit qualityOverrideReason is provided
    const overrideReason = String(item.qualityOverrideReason ?? '').trim();
    if (isLowResShot(shot) && overrideReason.length < 10) {
      autoRejectedReasons.set(
        shotId,
        `触发低分辨率硬门槛（${shot.assetWidth ?? 420}×${shot.assetHeight ?? 960} < 540p），且未提供充分的 qualityOverrideReason，自动淘汰`
      );
      continue;
    }

    const allowed = computeAllowedCleanUsableIntervals(shot);
    if (allowed.length === 0) continue;

    const rawStart = Number(item.sourceStart ?? allowed[0][0]);
    const rawEnd = Number(item.sourceEnd ?? allowed[0][1]);
    const snapped = snapToAllowedInterval(
      Number.isFinite(rawStart) ? rawStart : allowed[0][0],
      Number.isFinite(rawEnd) ? rawEnd : allowed[0][1],
      allowed
    );
    if (!snapped) continue;

    const sourceStart = snapped[0];
    // Hard single-shot duration cap (<= 8.5s for 30s/60s, <= 4.5s for 15s)
    const sourceEnd = round2(Math.min(snapped[1], sourceStart + budgetSpec.maxSingleShotDuration));
    const duration = round2(sourceEnd - sourceStart);
    if (duration < 0.8) continue;

    const rawRole = String(item.role ?? 'process').toLowerCase() as EditPlanRole;
    const role: EditPlanRole = VALID_ROLES.has(rawRole) ? rawRole : 'process';

    let rawTrans = String(item.transitionIntent ?? 'hard_cut').toLowerCase() as TransitionIntent;
    if (!VALID_TRANSITIONS.has(rawTrans)) rawTrans = 'hard_cut';
    if (params.styleKey === 'pro_corporate' && rawTrans === 'flash_cut') {
      rawTrans = 'dissolve';
    }

    const priority = Math.max(1, Math.min(10, Math.round(Number(item.priority ?? 7) || 7)));
    const energyVal = Number(item.energy);
    const energy = Number.isFinite(energyVal)
      ? round2(Math.max(0.2, Math.min(1, energyVal)))
      : ROLE_DEFAULT_ENERGY[role];

    let cleanReason = String(item.reason ?? '服务整体叙事节奏').trim();
    if (/\d+(?:\.\d+)?\s*[–-]\s*\d+(?:\.\d+)?\s*s?\s*\+\s*\d+/.test(cleanReason)) {
      cleanReason = cleanReason.replace(
        /\d+(?:\.\d+)?\s*[–-]\s*\d+(?:\.\d+)?\s*s?(?:\s*\([^)]*\))?\s*\+\s*\d+(?:\.\d+)?\s*[–-]\s*\d+(?:\.\d+)?\s*s?(?:\s*\([^)]*\))?/g,
        `${sourceStart}–${sourceEnd}s 连续段`
      );
    }

    const rawCropBottom = Number(item.cropBottomPct);
    const cropBottomPct =
      Number.isFinite(rawCropBottom) && rawCropBottom > 0
        ? round2(Math.min(15, Math.max(0, rawCropBottom)))
        : 0;

    usedShotIds.add(shotId);
    shotEnergies.push(energy);
    selectedShots.push({
      id: `seg_${crypto.randomUUID().slice(0, 8)}`,
      shotId,
      assetId: shot.assetId,
      clipName: shot.assetName,
      sourceStart,
      sourceEnd,
      duration,
      timelineStart: 0,
      timelineEnd: 0,
      role,
      reason: cleanReason,
      priority,
      transitionIntent: rawTrans,
      anomalyHandling: item.anomalyHandling ? String(item.anomalyHandling).trim() : '',
      ...(cropBottomPct > 0 ? { cropBottomPct } : {}),
      ...(overrideReason ? { qualityOverrideReason: overrideReason } : {}),
    });
  }

  // Deterministic Duration Budget Enforcer:
  // If total duration > maxTotalDuration, trim longest / lower-priority shots proportionally down to targetDuration
  let sumDur = round2(selectedShots.reduce((acc, s) => acc + s.duration, 0));
  if (sumDur > budgetSpec.maxTotalDuration && selectedShots.length > 0) {
    const excess = round2(sumDur - budgetSpec.targetDuration);
    const minFloor = 1.4;
    const totalTrimmable = selectedShots.reduce((acc, s) => acc + Math.max(0, s.duration - minFloor), 0);
    if (totalTrimmable > 0) {
      let remainingExcess = excess;
      // Sort indices by longest duration first (tie-break: lower priority first)
      const order = selectedShots
        .map((s, idx) => ({ idx, dur: s.duration, prio: s.priority }))
        .sort((a, b) => b.dur - a.dur || a.prio - b.prio);

      for (const { idx } of order) {
        if (remainingExcess <= 0.01) break;
        const s = selectedShots[idx];
        const maxTrimHere = Math.max(0, round2(s.duration - minFloor));
        if (maxTrimHere <= 0) continue;
        const share = round2(Math.min(maxTrimHere, Math.max(0.2, (maxTrimHere / totalTrimmable) * excess)));
        const actualTrim = round2(Math.min(remainingExcess, share, maxTrimHere));
        s.sourceEnd = round2(s.sourceEnd - actualTrim);
        s.duration = round2(s.sourceEnd - s.sourceStart);
        remainingExcess = round2(remainingExcess - actualTrim);
      }
      // Final sweep if still slightly above maxTotalDuration
      sumDur = round2(selectedShots.reduce((acc, s) => acc + s.duration, 0));
      if (sumDur > budgetSpec.maxTotalDuration) {
        let over = round2(sumDur - budgetSpec.maxTotalDuration);
        for (const { idx } of order) {
          if (over <= 0.01) break;
          const s = selectedShots[idx];
          const avail = Math.max(0, round2(s.duration - minFloor));
          const cut = round2(Math.min(over, avail));
          if (cut > 0) {
            s.sourceEnd = round2(s.sourceEnd - cut);
            s.duration = round2(s.sourceEnd - s.sourceStart);
            over = round2(over - cut);
          }
        }
      }
    }
  }

  // Recompute exact continuous timeline positions after Duration Budget enforcement
  let cursor = 0;
  for (const s of selectedShots) {
    s.timelineStart = round2(cursor);
    s.timelineEnd = round2(cursor + s.duration);
    cursor = s.timelineEnd;
  }

  // Account for every non-selected shot in rejectedShots[]
  const rawRejected = Array.isArray(raw.rejectedShots) ? (raw.rejectedShots as Record<string, unknown>[]) : [];
  const rejectedMap = new Map<string, RejectedShot>();
  for (const item of rawRejected) {
    const shotId = String(item.shotId ?? '');
    const shot = shotMap.get(shotId);
    if (!shot || usedShotIds.has(shotId)) continue;
    rejectedMap.set(shotId, {
      shotId,
      assetId: shot.assetId,
      clipName: shot.assetName,
      reason: String(item.reason ?? '未入选本风格方案'),
      anomalies: shot.clipAnalysis?.anomalies ?? [],
    });
  }
  for (const shot of params.shots) {
    if (!usedShotIds.has(shot.id) && !rejectedMap.has(shot.id)) {
      const allowed = computeAllowedCleanUsableIntervals(shot);
      rejectedMap.set(shot.id, {
        shotId: shot.id,
        assetId: shot.assetId,
        clipName: shot.assetName,
        reason:
          autoRejectedReasons.get(shot.id) ||
          (allowed.length === 0
            ? '可用无晃动区间为空（high_shake 覆盖或无可用片段），自动淘汰'
            : '受目标时长与风格聚焦限制，未选入本方案'),
        anomalies: shot.clipAnalysis?.anomalies ?? [],
      });
    }
  }
  const rejectedShots = Array.from(rejectedMap.values());

  // 100% deterministically computed duration, pacing, and emotionalCurve (zero LLM arithmetic bugs!)
  const durations = selectedShots.map((s) => s.duration);
  const actualDuration = round2(cursor);
  const avgDur = durations.length > 0 ? round2(actualDuration / durations.length) : 0;
  const minDur = durations.length > 0 ? round2(Math.min(...durations)) : 0;
  const maxDur = durations.length > 0 ? round2(Math.max(...durations)) : 0;

  const transCounts = new Map<string, number>();
  for (const s of selectedShots) {
    transCounts.set(s.transitionIntent, (transCounts.get(s.transitionIntent) ?? 0) + 1);
  }
  const transSummary = Array.from(transCounts.entries())
    .map(([k, v]) => `${k}(${v})`)
    .join('、');

  const computedPacingNotes = `共 ${selectedShots.length} 个镜头，实际总时长 ${actualDuration}s（目标 ${params.targetDuration}s）；单镜头范围 ${minDur}s–${maxDur}s，均值 ${avgDur}s；转场分布：${transSummary || '无'}。`;

  const emotionalCurve: EmotionalCurvePoint[] = selectedShots.map((s, idx) => ({
    timeSec: s.timelineStart,
    energy: shotEnergies[idx] ?? ROLE_DEFAULT_ENERGY[s.role],
    phase: s.role,
    label: `${s.clipName} (${s.role}, ${s.duration}s)`,
  }));
  if (selectedShots.length > 0) {
    const last = selectedShots[selectedShots.length - 1];
    emotionalCurve.push({
      timeSec: actualDuration,
      energy: round2(Math.max(0.45, (shotEnergies[shotEnergies.length - 1] ?? 0.7) - 0.1)),
      phase: 'outro',
      label: `${last.clipName} 收尾落点`,
    });
  }

  const rawHook = (raw.hook ?? {}) as Record<string, unknown>;
  const firstShot = selectedShots[0];
  const hookShot = selectedShots.find((s) => s.shotId === String(rawHook.shotId ?? '')) ?? firstShot;

  const continuityNotes = Array.isArray(raw.continuityNotes)
    ? (raw.continuityNotes as unknown[]).map((x) => String(x).trim()).filter(Boolean)
    : [];

  const timeline: TimelineClipItem[] = selectedShots.map((s) => ({
    id: s.id,
    assetId: s.assetId,
    clipLabel: `${s.clipName} [${s.role}]`,
    sourceStart: s.sourceStart,
    sourceEnd: s.sourceEnd,
    timelineStart: s.timelineStart,
    timelineEnd: s.timelineEnd,
    reason: s.reason,
    transitionIn: s.transitionIntent === 'dissolve' ? 'crossfade' : 'hard_cut',
  }));

  const suffCheck = evaluateMaterialSufficiencyForTarget(params.shots, params.targetDuration);
  const withinBudget = actualDuration <= budgetSpec.maxTotalDuration + 0.01;
  const sufficientForTarget =
    actualDuration >= budgetSpec.minAcceptableDuration - 0.01 && withinBudget;

  const durationBudget: DurationBudget = {
    targetDuration: budgetSpec.targetDuration,
    minAcceptableDuration: budgetSpec.minAcceptableDuration,
    maxTotalDuration: budgetSpec.maxTotalDuration,
    maxSingleShotDuration: budgetSpec.maxSingleShotDuration,
    durationTolerance: budgetSpec.durationTolerance,
    actualDuration,
    withinBudget,
    sufficientForTarget,
  };

  const rawSuff = (raw.materialSufficiency ?? {}) as Record<string, unknown>;
  const materialSufficiency = {
    sufficientForTarget,
    cleanUniqueFootageSec: suffCheck.cleanUniqueFootageSec,
    shortfallReason: sufficientForTarget
      ? ''
      : String(rawSuff.shortfallReason ?? '').trim() ||
        `在所有硬约束（不重复 Shot、单镜 ≤${budgetSpec.maxSingleShotDuration}s、无 high_shake、无低清废片）下，实际自然成片时长为 ${actualDuration}s（低于 ${budgetSpec.targetDuration}s 达标线 ${budgetSpec.minAcceptableDuration}s）。`,
  };

  return {
    id: `plan_${crypto.randomUUID().slice(0, 10)}`,
    projectId: params.project.id,
    styleKey: params.styleKey,
    styleLabel: profile.styleLabel,
    isActive: params.isActive,
    projectGoal: String(raw.projectGoal ?? `${params.project.name}（${params.targetDuration}秒${profile.styleLabel}）`),
    style: String(raw.style ?? `${profile.styleLabel} — ${profile.styleDesc}`),
    targetDuration: params.targetDuration,
    actualDuration,
    durationBudget,
    materialSufficiency,
    hook: {
      shotId: hookShot?.shotId ?? '',
      clipName: hookShot?.clipName ?? '',
      description: String(rawHook.description ?? hookShot?.reason ?? '高辨识度开场'),
      durationSec: hookShot?.duration ?? 0,
    },
    selectedShots,
    rejectedShots,
    timeline,
    pacing: {
      avgShotDurationSec: avgDur,
      minShotDurationSec: minDur,
      maxShotDurationSec: maxDur,
      rhythmStyle: profile.rhythmStyle,
      notes: computedPacingNotes,
    },
    emotionalCurve,
    continuityNotes,
    directorReasoning: String(raw.directorReasoning ?? ''),
    directorModel: completion.model,
    tokenUsage: {
      promptTokens: completion.promptTokens,
      completionTokens: completion.completionTokens,
      totalTokens: completion.totalTokens,
    },
    createdAt: new Date().toISOString(),
  };
}

export async function generateDualEditPlans(params: {
  project: Project;
  shots: ProjectShotInput[];
  targetDuration: number;
}): Promise<EditPlan[]> {
  const [modernPlan, corporatePlan] = await Promise.all([
    generateSingleEditPlan({
      project: params.project,
      shots: params.shots,
      styleKey: 'modern_industrial',
      targetDuration: params.targetDuration,
      isActive: true,
    }),
    generateSingleEditPlan({
      project: params.project,
      shots: params.shots,
      styleKey: 'pro_corporate',
      targetDuration: params.targetDuration,
      isActive: false,
    }),
  ]);
  return [modernPlan, corporatePlan];
}
