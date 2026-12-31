import crypto from 'node:crypto';
import { callOpenAIChatCompletion, getActiveOpenAIConfig } from '../ai/openaiClient.js';
import { extractJsonObject } from '../intelligence/materialIntelligence.js';
import type { ShotRecord } from '../../../shared/types.js';
import type { PacingIntent, TechnicalRiskPolicy } from '../strategy/types.js';
import type {
  EditDirectorInput,
  EditDirectorValidationCheck,
  EditTransitionIntent,
  StrategyBoundEditPlan,
  StrategyBoundRejectedShot,
  StrategyBoundSelectedShot,
} from './types.js';

const CONTACT_SHEET_RE =
  /Contact\s*Sheet|三联拼接|三联拼图|三帧拼接|三分屏|垂直分屏|三帧并列|左中右|左帧|中帧|右帧|首[\/、]中[\/、]尾三帧/i;

const FORBIDDEN_L4_RE =
  /全国最大|行业第一|世界领先|\d+年经验|100%防水|抗\d+级台风|抗台风|抗风|抗雨|质保终身|自有厂房|自己的厂房|非外包|非外协|不是外包|自主焊接|自主.{0,6}能力|大跨度|大尺寸|已投入.{0,2}使用|实际使用|交付稳定性|普通车棚厂不敢拍|决定.{0,6}刚度|安装精度|工艺精度|定位精度|结构精度|高精度|精度.{0,4}证明|毫米级|非摆拍|不可伪造|无法伪造|不是效果图|全程|全过程|像素标尺|曲率建模|交叉角实测|风速模型|项目方确认|施工组织(?:力|能力)|组织能力|规模化.{0,4}能力|设备作业实证|全天候作业保障|高质量|证明.{0,8}(?:功能|能力|性能|安全|稳定|精度|交付|适配)/i;

const RESCUE_FABRICATION_RE =
  /自动防抖|AI防抖|超分修复|画质增强|去模糊滤镜|stabilization|upscale/i;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface TimeInterval {
  start: number;
  end: number;
}

/**
 * Compute deterministic safe intervals inside [shot.usableStart, shot.usableEnd]
 * after subtracting any Phase 2 `high_shake` segments.
 */
export function computeSafeIntervals(shot: ShotRecord): TimeInterval[] {
  const uStart = Math.max(0, round2(shot.usableStart));
  const uEnd = Math.min(round2(shot.durationSec), round2(shot.usableEnd));
  if (uEnd <= uStart) return [];

  const badSegs = (shot.segments ?? [])
    .filter((seg) => seg.kind === 'high_shake')
    .map((seg) => ({
      start: Math.max(uStart, round2(seg.startSec)),
      end: Math.min(uEnd, round2(seg.endSec)),
    }))
    .filter((seg) => seg.end > seg.start)
    .sort((a, b) => a.start - b.start);

  const safe: TimeInterval[] = [];
  let cursor = uStart;
  for (const bad of badSegs) {
    if (bad.start > cursor) {
      safe.push({ start: round2(cursor), end: round2(bad.start) });
    }
    cursor = Math.max(cursor, bad.end);
  }
  if (uEnd > cursor) {
    safe.push({ start: round2(cursor), end: round2(uEnd) });
  }
  return safe.filter((iv) => round2(iv.end - iv.start) >= 0.4);
}

/**
 * Deterministic Beat duration allocation weighted by pacingIntent.
 */
export function allocateBeatDurations(
  beats: Array<{ beatIndex: number; pacingIntent: PacingIntent }>,
  targetDurationSec: number
): Map<number, number> {
  const weights: Record<PacingIntent, number> = {
    fast: 0.8,
    pause: 0.9,
    steady: 1.0,
    build: 1.15,
  };
  const totalWeight = beats.reduce((acc, b) => acc + (weights[b.pacingIntent] ?? 1.0), 0) || 1;
  const map = new Map<number, number>();
  for (const b of beats) {
    const alloc = round2((targetDurationSec * (weights[b.pacingIntent] ?? 1.0)) / totalWeight);
    map.set(b.beatIndex, Math.max(1.5, alloc));
  }
  return map;
}

/**
 * Deterministic AVOID_AS_HOOK rescue duration cap:
 * min(beatAllocatedDuration * 0.5, projectAbsoluteCap)
 * where projectAbsoluteCap = 2.5s for <=18s targets, 3.5s for >18s targets.
 */
export function computeRescueMaxDuration(
  beatAllocatedDurationSec: number,
  targetDurationSec: number
): number {
  const projectAbsCap = targetDurationSec <= 18 ? 2.5 : 3.5;
  return Math.max(0.8, round2(Math.min(beatAllocatedDurationSec * 0.5, projectAbsCap)));
}

function normalizeTransition(v: unknown, isLast: boolean): EditTransitionIntent {
  if (isLast) return 'fade_out';
  const s = String(v || '').toLowerCase().trim();
  if (s === 'hard_cut' || s === 'action_match' || s === 'dissolve' || s === 'flash_cut' || s === 'fade_out') {
    return s;
  }
  return 'hard_cut';
}

function detectWatermarkCropPct(shot: ShotRecord): number {
  const text = (shot.clipAnalysis?.anomalies ?? []).join(' ');
  if (/华为水印|底部水印|手机水印|水印/.test(text)) return 4.5;
  return 0;
}

function clampToSafeInterval(
  intervals: TimeInterval[],
  reqStart: number,
  reqEnd: number,
  maxDur: number,
  usedOnShot: TimeInterval[]
): TimeInterval | null {
  // Subtract already-used intervals on the same shot so intervals NEVER overlap
  let available: TimeInterval[] = intervals.map((iv) => ({ ...iv }));
  for (const used of usedOnShot) {
    const next: TimeInterval[] = [];
    for (const iv of available) {
      if (used.end <= iv.start || used.start >= iv.end) {
        next.push(iv);
      } else {
        if (used.start > iv.start) next.push({ start: round2(iv.start), end: round2(used.start) });
        if (used.end < iv.end) next.push({ start: round2(used.end), end: round2(iv.end) });
      }
    }
    available = next.filter((iv) => round2(iv.end - iv.start) >= 0.6);
  }
  if (available.length === 0) return null;

  const desiredDur = Math.min(maxDur, Math.max(0.8, round2(reqEnd - reqStart)));

  // Prefer the available interval containing reqStart or closest to reqStart
  let best = available[0];
  let bestDist = Infinity;
  for (const iv of available) {
    const dist =
      reqStart >= iv.start && reqStart <= iv.end
        ? 0
        : Math.min(Math.abs(reqStart - iv.start), Math.abs(reqStart - iv.end));
    if (dist < bestDist) {
      bestDist = dist;
      best = iv;
    }
  }

  let start = Math.max(best.start, Math.min(reqStart, round2(best.end - 0.6)));
  if (start < best.start) start = best.start;
  let end = Math.min(best.end, round2(start + desiredDur));
  if (round2(end - start) < 0.6) {
    start = best.start;
    end = Math.min(best.end, round2(start + desiredDur));
  }
  if (round2(end - start) < 0.6) return null;
  return { start: round2(start), end: round2(end) };
}

/**
 * Phase 6B — Edit Director Engine (Strategy -> StrategyBoundEditPlan).
 * Enforces every amended Phase 6B Contract v1 rule deterministically; does NOT render or touch Phase 1–6A.
 */
export async function generateStrategyBoundEditPlan(
  input: EditDirectorInput
): Promise<StrategyBoundEditPlan> {
  const cfg = getActiveOpenAIConfig();
  const { strategy, intelligenceReport: report, shots, assets } = input;

  const shotById = new Map(shots.map((s) => [s.id, s]));
  const assetById = new Map(assets.map((a) => [a.id, a]));
  const riskByShot = new Map(
    strategy.creativeConstraints.technicalRiskHandling.map((r) => [r.shotId, r])
  );
  const safeIntervalsByShot = new Map<string, TimeInterval[]>();
  for (const s of shots) {
    safeIntervalsByShot.set(s.id, computeSafeIntervals(s));
  }

  const hasSafeSpan = (sid: string, minSec = 0.8): boolean => {
    const ivs = safeIntervalsByShot.get(sid) ?? [];
    return ivs.some((iv) => round2(iv.end - iv.start) >= minSec);
  };

  // 1. Deterministic Hook Resolution (MUST PRESERVE unless missing / EXCLUDE / no safe interval)
  const declaredHookId = strategy.communicationArc.hook.visualAnchorShotId;
  const declaredHookRule = riskByShot.get(declaredHookId);
  let resolvedHookId = declaredHookId;
  let hookFallbackRequired = false;
  let hookFallbackReason: string | null = null;

  const hookBlocked =
    !shotById.has(declaredHookId) ||
    declaredHookRule?.policy === 'EXCLUDE' ||
    declaredHookRule?.policy === 'AVOID_AS_HOOK' ||
    !hasSafeSpan(declaredHookId, 0.8);

  if (hookBlocked) {
    hookFallbackRequired = true;
    hookFallbackReason = !shotById.has(declaredHookId)
      ? `策略指定 Hook 镜头 ${declaredHookId} 不存在`
      : declaredHookRule?.policy === 'EXCLUDE' || declaredHookRule?.policy === 'AVOID_AS_HOOK'
        ? `策略指定 Hook 镜头 ${declaredHookId} 受技术风险策略 ${declaredHookRule.policy} 限制`
        : `策略指定 Hook 镜头 ${declaredHookId} 缺少合法非抖动可用区间`;

    // Deterministic fallback priority: Beat #1 candidateShotIds -> other non-HIGH strategy candidates
    const beat1Cands = strategy.narrativeBeats[0]?.candidateShotIds ?? [];
    const allBeatCands = strategy.narrativeBeats.flatMap((b) => b.candidateShotIds);
    const orderedFallbackPool = Array.from(new Set([...beat1Cands, ...allBeatCands]));
    const picked = orderedFallbackPool.find((sid) => {
      const rule = riskByShot.get(sid);
      return (
        shotById.has(sid) &&
        rule?.policy !== 'EXCLUDE' &&
        rule?.policy !== 'AVOID_AS_HOOK' &&
        hasSafeSpan(sid, 0.8)
      );
    });
    if (picked) {
      resolvedHookId = picked;
    }
  }

  // 2. Strict Authorized Shot Allowlist (6B CANNOT pull unauthorized shots from the media library!)
  const authorizedShotSet = new Set<string>();
  const addIfAllowed = (sid: string) => {
    if (!sid || !shotById.has(sid)) return;
    if (riskByShot.get(sid)?.policy === 'EXCLUDE') return;
    authorizedShotSet.add(sid);
  };
  addIfAllowed(resolvedHookId);
  for (const sid of strategy.editDirectorHandoff.requiredProofShotIds) addIfAllowed(sid);
  for (const b of strategy.narrativeBeats) {
    for (const sid of b.candidateShotIds) addIfAllowed(sid);
  }
  const authorizedShotIds = Array.from(authorizedShotSet);

  // 3. Deterministic Duration Budget & Beat Allocations
  const targetDurationSec = strategy.targetDurationSec;
  const [minAcceptableDurationSec, maxAcceptableDurationSec] =
    strategy.editDirectorHandoff.targetDurationRangeSec;
  const maxSingleShotSec = targetDurationSec <= 18 ? 4.5 : 8.5;
  const beatAllocations = allocateBeatDurations(strategy.narrativeBeats, targetDurationSec);

  const momentsByShot = new Map<string, Array<{ id: string; timeRangeSec: string; momentTitle: string }>>();
  for (const m of report.topInterestingMoments) {
    const arr = momentsByShot.get(m.shotId) ?? [];
    arr.push({ id: m.id, timeRangeSec: m.timeRangeSec, momentTitle: m.momentTitle });
    momentsByShot.set(m.shotId, arr);
  }
  const proofByShot = new Map<string, string>();
  for (const p of strategy.communicationArc.proofPoints) {
    if (!proofByShot.has(p.shotId)) proofByShot.set(p.shotId, p.id);
  }

  // Build authorized shot dossier for LLM
  const authorizedShotDossier = authorizedShotIds.map((sid) => {
    const s = shotById.get(sid)!;
    const a = assetById.get(s.assetId);
    const rule = riskByShot.get(sid);
    return {
      shotId: sid,
      clipName: a?.originalName ?? sid,
      durationSec: round2(s.durationSec),
      safeNonShakeIntervals: safeIntervalsByShot.get(sid) ?? [],
      technicalRiskPolicy: rule?.policy ?? 'READY',
      watermarkCropBottomPct: detectWatermarkCropPct(s),
      proofPointId: proofByShot.get(sid) ?? null,
      interestingMoments: momentsByShot.get(sid) ?? [],
      scene: s.clipAnalysis?.scene ?? '',
      visualFocus: s.clipAnalysis?.visualFocus ?? '',
    };
  });

  const beatSpec = strategy.narrativeBeats.map((b) => {
    const alloc = beatAllocations.get(b.beatIndex) ?? 3.0;
    return {
      beatIndex: b.beatIndex,
      stage: b.stage,
      narrativeJob: b.narrativeJob,
      informationDelta: b.informationDelta,
      pacingIntent: b.pacingIntent,
      mustAvoid: b.mustAvoid,
      beatAllocatedDurationSec: alloc,
      rescueMaxDurationSecForAvoidAsHook: computeRescueMaxDuration(alloc, targetDurationSec),
      candidateShotIds: b.candidateShotIds.filter((sid) => authorizedShotSet.has(sid)),
    };
  });

  const systemPrompt = [
    '你是 AI Edit Director（Phase 6B 剪辑执行导演层）。',
    '你严格服从 Phase 6A Content Strategy：可以优化「怎么剪（取哪几秒、节奏、转场）」，但绝对不能改变「为什么讲」、绝对不能私自引入 authorizedShots 之外的任何镜头！',
    '',
    '【必须严格遵守的 7 条硬契约】：',
    `1. 首帧 Hook 锁定：第 1 段（beatIndex=1）的 shotId 必须是 "${resolvedHookId}"。`,
    '2. 仅限授权镜头：每个 selectedShot.shotId 必须来自对应 Beat 的 candidateShotIds（且在 authorizedShots 中），严禁使用任何未授权镜头。',
    '3. 安全区间约束：每个 selectedShot 的 [sourceStart, sourceEnd] 必须完全落在该镜头 safeNonShakeIntervals 的某一段之内，避开 high_shake，且优先覆盖对应 interestingMoments 的时间窗。',
    '4. 同一 shotId 跨 Beat 二次使用规则：允许同一 shotId 在不同 Beat 出现，但两次 [sourceStart, sourceEnd] 必须完全不重叠、承担不同的 informationDelta，且严禁重复使用同一个 sourceMomentId！',
    '5. AVOID_AS_HOOK 镜头约束：若某镜头 technicalRiskPolicy 为 "AVOID_AS_HOOK"，绝不可放第 1 镜；中段使用时 duration 必须 <= 该 Beat 的 rescueMaxDurationSecForAvoidAsHook（够用即止，不要强行拉满），且不得编造防抖/超分修复。',
    `6. 时长预算：目标 ${targetDurationSec}s，合法区间 [${minAcceptableDurationSec}, ${maxAcceptableDurationSec}]s，单镜上限 ${maxSingleShotSec}s。若合法素材时长不足，诚实减少时长，绝不硬凑或重复区间。`,
    '7. 事实边界透传：在 reason 与 anomalyHandling 中只写客观画面与剪辑理由，严禁使用 Contact Sheet / 三分屏 / 非摆拍 / 不可伪造 / 无法伪造 / 精度证明 / 全程 / 实际使用 / 抗风 / 抗雨 / 自有厂房 / 非外包 等越界词！字符串内一律用「」或‘’。',
    '',
    '只输出严格 JSON（全中文，reason 精炼在 15–38 字内）：',
    '{',
    '  "selectedShots": [ /* 按 narrativeBeats 顺序，每段 1–2 个镜头 */',
    '    { "beatIndex": number, "stage": string, "shotId": string, "sourceStart": number, "sourceEnd": number, "role": string, "reason": string, "priority": 1|2|3, "transitionIntent": "hard_cut"|"action_match"|"dissolve"|"flash_cut"|"fade_out", "proofPointId": string|null, "sourceMomentId": string|null, "anomalyHandling": string }',
    '  ],',
    '  "emotionalCurve": string[]',
    '}',
  ].join('\n');

  const t0 = Date.now();
  const completion = await callOpenAIChatCompletion({
    model: cfg.directorModel,
    expectJson: true,
    temperature: 0.2,
    maxTokens: 2800,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: JSON.stringify({
          targetDurationSec,
          targetDurationRangeSec: [minAcceptableDurationSec, maxAcceptableDurationSec],
          maxSingleShotSec,
          lockedHookShotId: resolvedHookId,
          requiredProofShotIds: strategy.editDirectorHandoff.requiredProofShotIds,
          toneAndVoice: strategy.creativeConstraints.toneAndVoice,
          beats: beatSpec,
          authorizedShots: authorizedShotDossier,
        }),
      },
    ],
  });
  console.log(`[EditDirector] Stage 6B LLM cut planning done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  const parsed = extractJsonObject(completion.content);
  const rawSelected = Array.isArray(parsed.selectedShots) ? parsed.selectedShots : [];
  const beatByIndex = new Map(strategy.narrativeBeats.map((b) => [b.beatIndex, b]));

  // 4. Deterministic Post-Enforcement & Timeline Assembly
  const usedIntervalsByShot = new Map<string, TimeInterval[]>();
  const usedMomentIds = new Set<string>();
  const selectedShots: StrategyBoundSelectedShot[] = [];
  let timelineCursor = 0;

  for (let i = 0; i < rawSelected.length; i++) {
    const o = (rawSelected[i] || {}) as Record<string, unknown>;
    const beatIndex = Number(o.beatIndex) || i + 1;
    const beat = beatByIndex.get(beatIndex) ?? strategy.narrativeBeats[Math.min(i, strategy.narrativeBeats.length - 1)];
    let sid = String(o.shotId || '');

    // Enforce locked Hook on first clip
    if (selectedShots.length === 0 && sid !== resolvedHookId) {
      sid = resolvedHookId;
    }
    // Enforce authorized allowlist strictly
    if (!authorizedShotSet.has(sid)) continue;
    const shot = shotById.get(sid);
    if (!shot) continue;

    const rule = riskByShot.get(sid);
    const policy: TechnicalRiskPolicy | 'READY' = rule?.policy ?? 'READY';
    if (policy === 'EXCLUDE') continue;
    if (selectedShots.length === 0 && policy === 'AVOID_AS_HOOK') continue;

    const beatAlloc = beatAllocations.get(beat.beatIndex) ?? 3.0;
    const rescueCap = policy === 'AVOID_AS_HOOK' ? computeRescueMaxDuration(beatAlloc, targetDurationSec) : null;
    const effectiveMaxDur = rescueCap !== null ? Math.min(maxSingleShotSec, rescueCap) : maxSingleShotSec;

    const safeIvs = safeIntervalsByShot.get(sid) ?? [];
    const usedOnShot = usedIntervalsByShot.get(sid) ?? [];
    const reqStart = Number.isFinite(Number(o.sourceStart)) ? Number(o.sourceStart) : safeIvs[0]?.start ?? 0;
    const reqEnd = Number.isFinite(Number(o.sourceEnd)) ? Number(o.sourceEnd) : reqStart + effectiveMaxDur;

    const clamped = clampToSafeInterval(safeIvs, reqStart, reqEnd, effectiveMaxDur, usedOnShot);
    if (!clamped) continue;

    usedOnShot.push(clamped);
    usedIntervalsByShot.set(sid, usedOnShot);

    // Enforce no duplicate sourceMomentId reuse
    let sourceMomentId = o.sourceMomentId ? String(o.sourceMomentId) : null;
    if (sourceMomentId) {
      const validMoments = momentsByShot.get(sid) ?? [];
      if (!validMoments.some((m) => m.id === sourceMomentId) || usedMomentIds.has(sourceMomentId)) {
        sourceMomentId = null;
      } else {
        usedMomentIds.add(sourceMomentId);
      }
    }

    const duration = round2(clamped.end - clamped.start);
    const timelineStart = round2(timelineCursor);
    const timelineEnd = round2(timelineCursor + duration);
    timelineCursor = timelineEnd;

    const asset = assetById.get(shot.assetId);
    const proofId = o.proofPointId ? String(o.proofPointId) : proofByShot.get(sid) ?? null;

    selectedShots.push({
      shotId: sid,
      assetId: shot.assetId,
      clipName: asset?.originalName ?? sid,
      sourceStart: clamped.start,
      sourceEnd: clamped.end,
      duration,
      timelineStart,
      timelineEnd,
      role: String(o.role || beat.stage),
      reason: String(o.reason || beat.narrativeJob),
      priority: Number(o.priority) === 1 || Number(o.priority) === 2 || Number(o.priority) === 3 ? Number(o.priority) : 1,
      transitionIntent: normalizeTransition(o.transitionIntent, i === rawSelected.length - 1),
      cropBottomPct: detectWatermarkCropPct(shot),
      anomalyHandling: String(o.anomalyHandling || (detectWatermarkCropPct(shot) > 0 ? '底部裁切去除水印' : '无特殊异常')),
      beatIndex: beat.beatIndex,
      stage: beat.stage,
      proofPointId: proofId,
      informationDeltaServed: beat.informationDelta,
      sourceMomentId,
      technicalRiskPolicy: policy,
      technicalRiskNote:
        policy === 'AVOID_AS_HOOK'
          ? `RESCUE_CANDIDATE_BRIEF_CUT (cap=${rescueCap}s <= 50% of beat ${beatAlloc}s)`
          : null,
      beatAllocatedDurationSec: beatAlloc,
      rescueMaxDurationSec: rescueCap,
    });
  }

  // Ensure last shot ends cleanly with fade_out
  if (selectedShots.length > 0) {
    selectedShots[selectedShots.length - 1].transitionIntent = 'fade_out';
  }

  // 5. Build deterministic rejectedShots list (accounting for every unused shot!)
  const selectedIds = new Set(selectedShots.map((s) => s.shotId));
  const repRedundant = new Set<string>();
  for (const grp of report.repetitionGroups) {
    for (const sid of grp.shotIds) {
      if (sid !== grp.keepShotId) repRedundant.add(sid);
    }
  }
  const rejectedShots: StrategyBoundRejectedShot[] = [];
  for (const s of shots) {
    if (selectedIds.has(s.id)) continue;
    const a = assetById.get(s.assetId);
    const rule = riskByShot.get(s.id);
    let category: StrategyBoundRejectedShot['category'] = 'not_authorized_by_strategy';
    let reason = 'Phase 6A Content Strategy 未将该镜头分配给当前叙事任务';
    if (rule?.policy === 'EXCLUDE') {
      category = 'technical_risk_excluded';
      reason = `Phase 6A 标记为 EXCLUDE（${rule.reason}）`;
    } else if (!hasSafeSpan(s.id, 0.6)) {
      category = 'no_safe_usable_interval';
      reason = '扣除 high_shake 后无足够安全可用区间';
    } else if (repRedundant.has(s.id) && !authorizedShotSet.has(s.id)) {
      category = 'repetition_group_deduped';
      reason = '与 repetitionGroup 保留镜头信息重复，按去重规则淘汰';
    } else if (authorizedShotSet.has(s.id)) {
      category = 'outside_duration_budget';
      reason = '虽在候选池中，但为保持节奏与时长预算未入选最终剪辑';
    }
    rejectedShots.push({
      shotId: s.id,
      clipName: a?.originalName ?? s.id,
      reason,
      category,
    });
  }

  // 6. Deterministic Sufficiency & Proof Coverage Assessment (Honest Insufficiency!)
  const actualDurationSec = round2(timelineCursor);
  const proofCoverageFailure = strategy.editDirectorHandoff.requiredProofShotIds.filter(
    (sid) => !selectedIds.has(sid)
  );
  const withinBudget =
    actualDurationSec >= minAcceptableDurationSec && actualDurationSec <= maxAcceptableDurationSec;
  const sufficientForTarget = withinBudget && proofCoverageFailure.length === 0;

  const reasons: string[] = [];
  if (actualDurationSec < minAcceptableDurationSec) {
    reasons.push(
      `合法非抖动且符合技术风险上限的素材总时长为 ${actualDurationSec}s，低于目标下限 ${minAcceptableDurationSec}s（按诚实不足原则不硬凑、不重复片段）`
    );
  }
  if (actualDurationSec > maxAcceptableDurationSec) {
    reasons.push(`实际总时长 ${actualDurationSec}s 超出目标上限 ${maxAcceptableDurationSec}s`);
  }
  if (proofCoverageFailure.length > 0) {
    reasons.push(`以下核心 Proof 镜头未能在约束内覆盖: ${proofCoverageFailure.join(', ')}`);
  }

  const plan: StrategyBoundEditPlan = {
    planId: `ebplan_${crypto.randomUUID().slice(0, 10)}`,
    projectId: input.projectId,
    generatedAt: new Date().toISOString(),
    model: completion.model,
    tokenUsage: {
      promptTokens: completion.promptTokens,
      completionTokens: completion.completionTokens,
      totalTokens: completion.totalTokens,
    },
    strategyBinding: {
      strategyId: strategy.strategyId,
      sourceOpportunityId: strategy.sourceOpportunityId,
      sourceStoryId: strategy.sourceStoryId,
      hookShotId: resolvedHookId,
      hookFallbackRequired,
      hookFallbackReason,
      authorizedShotIds,
      requiredProofShotIds: [...strategy.editDirectorHandoff.requiredProofShotIds],
      proofCoverageFailure,
      inheritedUnsupportedClaims: JSON.parse(JSON.stringify(strategy.factualGovernance.inheritedUnsupportedClaims)),
      inheritedForbiddenCopyPhrases: [...strategy.factualGovernance.forbiddenCopyPhrases],
    },
    durationBudget: {
      targetDurationSec,
      minAcceptableDurationSec,
      maxAcceptableDurationSec,
      maxSingleShotSec,
      actualDurationSec,
    },
    sufficientForTarget,
    insufficiencyReason: reasons.length > 0 ? reasons.join('；') : null,
    selectedShots,
    rejectedShots,
    emotionalCurve: Array.isArray(parsed.emotionalCurve)
      ? parsed.emotionalCurve.map(String).filter(Boolean)
      : selectedShots.map((s) => s.stage),
    validation: { passed: false, checks: [] },
  };

  plan.validation = validateStrategyBoundEditPlan(plan, input);
  return plan;
}

/**
 * Deterministic 6A -> 6B Gate Validator (Groups A–E):
 * A. Strategy Fidelity | B. Physical & Interval Validity | C. Duration Budget & Honesty
 * D. Technical Risk Compliance | E. Factual Boundary Preservation
 */
export function validateStrategyBoundEditPlan(
  plan: StrategyBoundEditPlan,
  input: EditDirectorInput
): { passed: boolean; checks: EditDirectorValidationCheck[] } {
  const { strategy, shots } = input;
  const checks: EditDirectorValidationCheck[] = [];
  const shotById = new Map(shots.map((s) => [s.id, s]));
  const riskByShot = new Map(
    strategy.creativeConstraints.technicalRiskHandling.map((r) => [r.shotId, r])
  );
  const authorizedSet = new Set(plan.strategyBinding.authorizedShotIds);

  // A. Strategy Fidelity
  const hookMatches =
    plan.selectedShots.length > 0 && plan.selectedShots[0].shotId === plan.strategyBinding.hookShotId;
  const allAuthorized = plan.selectedShots.every((s) => authorizedSet.has(s.shotId));
  const noExcluded = plan.selectedShots.every((s) => riskByShot.get(s.shotId)?.policy !== 'EXCLUDE');
  const allTraceable = plan.selectedShots.every(
    (s) => s.beatIndex >= 1 && s.informationDeltaServed.trim().length > 0
  );
  const proofHandledHonestly =
    plan.strategyBinding.proofCoverageFailure.length === 0 || !plan.sufficientForTarget;

  checks.push({
    group: 'A_Strategy_Fidelity',
    name: 'hook_authorized_allowlist_traceability_and_proof_honesty',
    status: hookMatches && allAuthorized && noExcluded && allTraceable && proofHandledHonestly ? 'PASS' : 'FAIL',
    detail: `hookMatches=${hookMatches}, allAuthorized=${allAuthorized}, noExcluded=${noExcluded}, allTraceable=${allTraceable}, proofMissing=${plan.strategyBinding.proofCoverageFailure.length}`,
  });

  // B. Physical & Interval Validity + Same-Shot Non-Overlap & No Duplicate Moment
  let intervalsValid = true;
  let timelineContinuous = true;
  let noOverlapOrDupMoment = true;
  const seenByShot = new Map<string, Array<{ start: number; end: number; delta: string }>>();
  const seenMoments = new Set<string>();

  for (let i = 0; i < plan.selectedShots.length; i++) {
    const seg = plan.selectedShots[i];
    const shot = shotById.get(seg.shotId);
    if (!shot) {
      intervalsValid = false;
      continue;
    }
    const safeIvs = computeSafeIntervals(shot);
    const fitsSafe = safeIvs.some(
      (iv) => seg.sourceStart >= iv.start - 0.02 && seg.sourceEnd <= iv.end + 0.02 && seg.sourceEnd > seg.sourceStart
    );
    if (!fitsSafe) intervalsValid = false;

    if (i === 0 && Math.abs(seg.timelineStart) > 0.02) timelineContinuous = false;
    if (i > 0 && Math.abs(seg.timelineStart - plan.selectedShots[i - 1].timelineEnd) > 0.02) {
      timelineContinuous = false;
    }

    const prevs = seenByShot.get(seg.shotId) ?? [];
    for (const p of prevs) {
      const overlaps = !(seg.sourceEnd <= p.start + 0.01 || seg.sourceStart >= p.end - 0.01);
      if (overlaps || p.delta === seg.informationDeltaServed) {
        noOverlapOrDupMoment = false;
      }
    }
    prevs.push({ start: seg.sourceStart, end: seg.sourceEnd, delta: seg.informationDeltaServed });
    seenByShot.set(seg.shotId, prevs);

    if (seg.sourceMomentId) {
      if (seenMoments.has(seg.sourceMomentId)) noOverlapOrDupMoment = false;
      seenMoments.add(seg.sourceMomentId);
    }
  }

  checks.push({
    group: 'B_Physical_And_Interval_Validity',
    name: 'usable_non_shake_intervals_continuous_timeline_and_non_overlap',
    status: intervalsValid && timelineContinuous && noOverlapOrDupMoment ? 'PASS' : 'FAIL',
    detail: `intervalsValid=${intervalsValid}, timelineContinuous=${timelineContinuous}, noOverlapOrDupMoment=${noOverlapOrDupMoment}`,
  });

  // C. Duration Budget & Honest Insufficiency
  const singleShotOk = plan.selectedShots.every(
    (s) => s.duration <= plan.durationBudget.maxSingleShotSec + 0.02
  );
  const actual = plan.durationBudget.actualDurationSec;
  const inRange =
    actual >= plan.durationBudget.minAcceptableDurationSec &&
    actual <= plan.durationBudget.maxAcceptableDurationSec;
  const sufficiencyConsistent =
    plan.sufficientForTarget === (inRange && plan.strategyBinding.proofCoverageFailure.length === 0);

  checks.push({
    group: 'C_Duration_Budget_And_Honesty',
    name: 'duration_budget_single_shot_cap_and_honest_sufficiency',
    status: singleShotOk && sufficiencyConsistent && (plan.sufficientForTarget || Boolean(plan.insufficiencyReason)) ? 'PASS' : 'FAIL',
    detail: `actual=${actual}s, range=[${plan.durationBudget.minAcceptableDurationSec},${plan.durationBudget.maxAcceptableDurationSec}], sufficient=${plan.sufficientForTarget}, singleShotOk=${singleShotOk}`,
  });

  // D. Technical Risk Compliance (AVOID_AS_HOOK never first, <= min(beat*50%, absCap), no fabricated rescue)
  const avoidHookViolated = plan.selectedShots.some((s, idx) => {
    if (s.technicalRiskPolicy !== 'AVOID_AS_HOOK') return false;
    if (idx === 0) return true;
    const cap = computeRescueMaxDuration(s.beatAllocatedDurationSec, plan.durationBudget.targetDurationSec);
    return s.duration > cap + 0.02;
  });
  const rescueText = plan.selectedShots.map((s) => `${s.reason} ${s.anomalyHandling}`).join(' ');
  const fabricatedRescue = RESCUE_FABRICATION_RE.test(rescueText);

  checks.push({
    group: 'D_Technical_Risk_Compliance',
    name: 'avoid_as_hook_cap_and_no_fabricated_rescue',
    status: !avoidHookViolated && !fabricatedRescue ? 'PASS' : 'FAIL',
    detail: `avoidHookViolated=${avoidHookViolated}, fabricatedRescue=${fabricatedRescue}`,
  });

  // E. Factual Boundary Preservation
  const unsupportedVerbatim =
    JSON.stringify(plan.strategyBinding.inheritedUnsupportedClaims) ===
    JSON.stringify(strategy.factualGovernance.inheritedUnsupportedClaims);
  const auditText = plan.selectedShots
    .map((s) => `${s.reason} ${s.anomalyHandling} ${s.informationDeltaServed}`)
    .join('\n');
  const csHit = CONTACT_SHEET_RE.exec(auditText);
  const l4Hit = FORBIDDEN_L4_RE.exec(auditText);

  checks.push({
    group: 'E_Factual_Boundary_Preservation',
    name: 'verbatim_unsupported_and_zero_l4_contact_sheet',
    status: unsupportedVerbatim && !csHit && !l4Hit ? 'PASS' : 'FAIL',
    detail:
      unsupportedVerbatim && !csHit && !l4Hit
        ? `inheritedUnsupportedClaims=${plan.strategyBinding.inheritedUnsupportedClaims.length}条原样继承，0 越界`
        : `unsupportedVerbatim=${unsupportedVerbatim}, csHit=${csHit?.[0] ?? 'none'}, l4Hit=${l4Hit?.[0] ?? 'none'}`,
  });

  return {
    passed: checks.every((c) => c.status === 'PASS'),
    checks,
  };
}
