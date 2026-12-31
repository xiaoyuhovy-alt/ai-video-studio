import crypto from 'node:crypto';
import { callOpenAIChatCompletion, getActiveOpenAIConfig } from '../ai/openaiClient.js';
import { extractJsonObject } from '../intelligence/materialIntelligence.js';
import type { ContentIntelligenceReport, UnsupportedClaim } from '../intelligence/types.js';
import type {
  ContentStrategy,
  ContentStrategyInput,
  ConversionGoal,
  CtaType,
  NarrativeStage,
  PacingIntent,
  StrategyNarrativeBeat,
  StrategyProofPoint,
  StrategyTechnicalRiskRule,
  StrategyValidationCheck,
} from './types.js';

const CONTACT_SHEET_RE =
  /Contact\s*Sheet|三联拼接|三联拼图|三帧拼接|三分屏|垂直分屏|三帧并列|左中右|左帧|中帧|右帧|首[\/、]中[\/、]尾三帧/i;

const FORBIDDEN_L4_OR_NEW_FACT_RE =
  /全国最大|行业第一|世界领先|\d+年经验|100%防水|抗\d+级台风|抗台风|抗风|抗雨|质保终身|自有厂房|自己的厂房|非外包|非外协|不是外包|自主焊接|自主.{0,6}能力|大跨度|大尺寸|已投入.{0,2}使用|实际使用|交付稳定性|普通车棚厂不敢拍|决定.{0,6}刚度|安装精度|工艺精度|定位精度|结构精度|高精度|精度.{0,4}证明|毫米级|非摆拍|不可伪造|无法伪造|不是效果图|全程|全过程|像素标尺|曲率建模|交叉角实测|风速模型|项目方确认|施工组织(?:力|能力)|组织能力|规模化.{0,4}能力|设备作业实证|全天候作业保障|高质量|证明.{0,8}(?:功能|能力|性能|安全|稳定|精度|交付|适配)|(?:约|正|右偏|左偏)?\d+(?:\.\d+)?\s*(?:cm|mm|厘米|毫米|米|°|度)|(?:时间差)?[＜<]\s*\d+(?:\.\d+)?\s*秒|(?:在)?\d+\.\d+\s*秒(?:内|的|间)?/i;

const LOW_LEVEL_EDIT_LEAK_RE =
  /\bffmpeg\b|\bcrop\b|\bscale=|\bloudnorm\b|\bx264\b|\bH\.264\b|\bBPM\b|\d+\s*dB\b|\bLUFS\b|\bms\b|毫秒|淡入\d+秒|裁切底部|setsar/i;

/**
 * Deterministic target duration range rule (never left to LLM guesswork):
 * - <=12s: ±1.5s
 * - 13–22s: ±2.0s (e.g. 15s -> [13, 17])
 * - 23–40s: ±3.0s (e.g. 30s -> [27, 33])
 * - >40s: ±10% rounded to 0.5s
 */
export function computeTargetDurationRange(targetDurationSec: number): [number, number] {
  const t = Math.max(5, Math.round(targetDurationSec * 10) / 10);
  let tol: number;
  if (t <= 12) tol = 1.5;
  else if (t <= 22) tol = 2;
  else if (t <= 40) tol = 3;
  else tol = Math.round(t * 0.1 * 2) / 2;
  return [Math.max(3, Math.round((t - tol) * 10) / 10), Math.round((t + tol) * 10) / 10];
}

/**
 * Deterministic Technical Risk policy (Phase 6A contract):
 * - HIGH + rescueCandidate=true  -> AVOID_AS_HOOK (never primary hook, may appear as brief support)
 * - HIGH + rescueCandidate=false -> EXCLUDE
 * - MEDIUM                       -> ALLOW_BRIEF_SUPPORT
 */
export function buildDeterministicRiskHandling(
  report: ContentIntelligenceReport
): StrategyTechnicalRiskRule[] {
  const rules: StrategyTechnicalRiskRule[] = [];
  for (const cv of report.contentValueAssessments) {
    if (cv.technicalRisk === 'HIGH') {
      const policy = cv.rescueCandidate ? 'AVOID_AS_HOOK' : 'EXCLUDE';
      rules.push({
        shotId: cv.shotId,
        clipName: cv.clipName,
        technicalRisk: 'HIGH',
        rescueCandidate: cv.rescueCandidate,
        policy,
        reason: cv.rescueCandidate
          ? `高技术风险（${cv.lowResWarning ?? '高抖动/画质风险'}）但具高内容价值（${cv.overallContentValue}）：禁止作首帧主 Hook，允许在中段承担辅助证明`
          : `高技术风险且非抢救候选：排除出候选镜头池`,
      });
    } else if (cv.technicalRisk === 'MEDIUM') {
      rules.push({
        shotId: cv.shotId,
        clipName: cv.clipName,
        technicalRisk: 'MEDIUM',
        rescueCandidate: false,
        policy: 'ALLOW_BRIEF_SUPPORT',
        reason: `中度技术风险（${cv.lowResWarning ?? '轻度画质/水印注意项'}）：可正常使用，注意节奏与构图承接`,
      });
    }
  }
  return rules;
}

function normalizeStage(v: unknown, idx: number): NarrativeStage {
  const s = String(v || '').toLowerCase().trim();
  if (s === 'hook' || s === 'tension' || s === 'proof' || s === 'turn' || s === 'payoff' || s === 'cta') {
    return s;
  }
  return idx === 0 ? 'hook' : 'proof';
}

function normalizePacing(v: unknown): PacingIntent {
  const s = String(v || '').toLowerCase().trim();
  if (s === 'fast' || s === 'steady' || s === 'pause' || s === 'build') return s;
  return 'steady';
}

function normalizeCtaType(v: unknown, goal: ConversionGoal): CtaType {
  const s = String(v || '').toLowerCase().trim();
  if (goal !== 'lead_gen') {
    // Hard contract: NEVER default to lead_inquiry unless user explicitly requested lead_gen
    return s === 'none' ? 'none' : 'soft_engagement';
  }
  if (s === 'lead_inquiry' || s === 'soft_engagement' || s === 'none') return s;
  return 'lead_inquiry';
}

function inferDefaultConversionGoal(report: ContentIntelligenceReport, override?: ConversionGoal): ConversionGoal {
  if (override) return override;
  const aud = report.targetAudience || '';
  if (/采购|企业|决策者|B端|客户/.test(aud)) return 'trust';
  return 'engagement';
}

/**
 * Phase 6A — Content Strategy Generator (consumes frozen Phase 5 ContentIntelligenceReport ONLY).
 * Zero calls to Vision, zero edits to Phase 5, zero rendering, zero Edit Director coupling.
 */
export async function generateContentStrategyV2(input: ContentStrategyInput): Promise<ContentStrategy> {
  const cfg = getActiveOpenAIConfig();
  const report = input.intelligenceReport;

  const oppId = input.selectedOpportunityId || report.recommendedOpportunityId;
  const storyId = input.selectedStoryId || report.recommendedStoryId;
  const selectedOpp = report.contentOpportunities.find((o) => o.id === oppId);
  const selectedStory = report.storyCandidates.find((s) => s.id === storyId);
  if (!selectedOpp) throw new Error(`所选 ContentOpportunity 不存在: ${oppId}`);
  if (!selectedStory) throw new Error(`所选 StoryCandidate 不存在: ${storyId}`);

  const targetDurationSec = input.userOverrides?.targetDurationSec ?? selectedStory.estimatedDurationSec ?? 15;
  const targetDurationRangeSec = computeTargetDurationRange(targetDurationSec);
  const targetPlatform = input.userOverrides?.targetPlatform || report.targetPlatform;
  const targetAudience = input.userOverrides?.targetAudience || selectedOpp.audience || report.targetAudience;
  const conversionGoal = inferDefaultConversionGoal(report, input.userOverrides?.conversionGoal);
  const brandConstraints = input.userOverrides?.brandConstraints ?? [];

  // Deterministic Technical Risk Handling & Excluded Shots
  const technicalRiskHandling = buildDeterministicRiskHandling(report);
  const riskByShotId = new Map(technicalRiskHandling.map((r) => [r.shotId, r]));
  const excludedShotIds = new Set<string>();
  for (const r of technicalRiskHandling) {
    if (r.policy === 'EXCLUDE') excludedShotIds.add(r.shotId);
  }
  for (const grp of report.repetitionGroups) {
    for (const sid of grp.shotIds) {
      if (sid !== grp.keepShotId) excludedShotIds.add(sid);
    }
  }

  // Deterministic Trend Context
  const relTrendFit = selectedOpp.relevantTrend
    ? report.trendFits.find((t) => t.trendId === selectedOpp.relevantTrend!.trendId) ?? null
    : null;
  const trendContext = {
    trendId: relTrendFit?.trendId ?? null,
    trendTitle: relTrendFit?.trendTitle ?? null,
    trendStrengthBasis: (relTrendFit?.trendStrengthBasis ?? 'none') as ContentStrategy['editDirectorHandoff']['trendContext']['trendStrengthBasis'],
  };

  // Safe shots allowed as Hook (not AVOID_AS_HOOK / EXCLUDE)
  const hookEligibleShots = report.contentValueAssessments.filter((c) => {
    const rule = riskByShotId.get(c.shotId);
    return !rule || (rule.policy !== 'AVOID_AS_HOOK' && rule.policy !== 'EXCLUDE');
  });

  // Grounding index from Phase 5 moments & contentValues
  const momentSourcesByShot = new Map<string, string[]>();
  for (const m of report.topInterestingMoments) {
    const prev = momentSourcesByShot.get(m.shotId) ?? [];
    for (const src of m.evidenceSources ?? []) {
      if (!prev.includes(src)) prev.push(src);
    }
    momentSourcesByShot.set(m.shotId, prev);
  }
  const shotClipNameById = new Map(report.contentValueAssessments.map((c) => [c.shotId, c.clipName]));

  const systemPrompt = [
    '你是 AI Content Strategy Director（Phase 6A 导演意图层）。',
    '你的唯一职责是：基于冻结版 Phase 5 Content Intelligence 的真实发现与所选 Opportunity/Story，输出一份结构化的 Content Strategy（回答对谁讲、为什么看、核心承诺是什么、每段承担什么传播任务、事实与风险边界在哪），供后续 Edit Director 执行。',
    '',
    '【绝对不可违反的 6 条硬契约】：',
    '1. 不得创造 Phase 5 与 userOverrides 之外的新事实！严禁编造新的受众心理事实、未观测画面细节、工程性能、产品功效或未实测数值。所有无法由 Phase 5 L0/L1 或 userOverrides(L2) 支撑的主张必须放入 additionalUnsupportedClaims。',
    '2. proofPoints 必须严格拆开：observedFact 只能写 Phase 5 已观测到的 L0/L1 画面客观事实（factLevel 为 "L0" 或 "L1"）；marketingFraming 固定为 "L3"，只写“从什么传播角度讲”，绝不冒充已证实事实！',
    '3. corePromise 必须可被 proofPoints 支撑：corePromise.supportingProofIds 必须引用至少 1 个本方案中的 proofPoints[].id，且不得超出这些 proofPoints 的证据边界。',
    `4. CTA 契约：当前 conversionGoal = "${conversionGoal}"。${conversionGoal === 'lead_gen' ? '允许使用 lead_inquiry 或 soft_engagement。' : '严禁使用 lead_inquiry！cta.type 只能是 "soft_engagement" 或 "none"，绝不强行硬广。'}`,
    '5. 技术风险与去重边界：hook.visualAnchorShotId 必须从 hookEligibleShots 中选择（严禁选用 AVOID_AS_HOOK 或 EXCLUDE 的镜头）；excludedShotIds 中的冗余镜头严禁放入 narrativeBeats.candidateShotIds（必须改用对应 repetitionGroup 的 keepShotId 或其它非重复镜头），绝不允许把同一 repetitionGroup 的两个不同 shotId 放在相邻 Beat 中；严禁输出任何底层剪辑/渲染参数（如 ffmpeg / crop / dB / BPM / LUFS / ms / 毫秒 / 裁切底部 / x264）。',
    '6. 全中文输出（除枚举与ID外），字符串内部一律使用「」或‘’，严禁出现未转义英文双引号 "，严禁编造任何未实测精确小数秒（如「0.3秒内」「0.5秒」「0.8秒」）或「精度证明」类工程结论，严禁出现 Contact Sheet / 三联拼接 / 三帧拼接 / 三分屏 / 垂直分屏 / 左中右 / 非摆拍 / 不可伪造 / 无法伪造 / 全程 / 实际使用 / 毫米级 / 精度 / 抗风 / 抗雨 / 100%防水 / 自有厂房 / 非外包 等越界词！',
    '',
    '只输出严格 JSON（每条描述精炼在 15–45 字内）：',
    '{',
    '  "audiencePositioning": { "primaryAudience": string, "audienceNeedOrTension": string, "whyWatchNow": string },',
    '  "communicationArc": {',
    '    "hook": { "viewerQuestionTriggered": string, "visualAnchorShotId": string, "hookIntent": string },',
    '    "corePromise": { "statement": string, "supportingProofIds": ["p1", ...], "groundingSummary": string },',
    '    "proofPoints": [ /* 2-4 条，绑定真实 shotId */',
    '      { "id": "p1", "shotId": string, "evidenceSources": string[], "observedFact": string, "factLevel": "L0"|"L1", "marketingFraming": string, "framingLevel": "L3" }',
    '    ],',
    '    "payoff": string,',
    '    "cta": { "type": "none"|"soft_engagement"|"lead_inquiry", "intent": string }',
    '  },',
    '  "narrativeBeats": [ /* 3-5 个叙事段，每段 informationDelta 必须互不重复，candidateShotIds 均为真实 shotId */',
    '    { "beatIndex": 1, "stage": "hook"|"tension"|"proof"|"turn"|"payoff"|"cta", "narrativeJob": string, "informationDelta": string, "candidateShotIds": string[], "pacingIntent": "fast"|"steady"|"pause"|"build", "mustAvoid": string }',
    '  ],',
    '  "creativeConstraints": {',
    '    "toneAndVoice": string,',
    '    "audioDirection": { "originalSoundPriority": "high"|"medium"|"low", "bgmMoodIntent": string, "needsVoiceover": boolean, "needsOnScreenText": boolean }',
    '  },',
    '  "additionalUnsupportedClaims": [{ "claim": string, "reason": string, "neededFromUser": string }],',
    '  "forbiddenCopyPhrases": string[]',
    '}',
  ].join('\n');

  const userPayload = JSON.stringify({
    targetPlatform,
    targetAudience,
    targetDurationSec,
    conversionGoal,
    brandConstraints,
    selectedOpportunity: selectedOpp,
    selectedStory,
    trendContext,
    hookEligibleShots: hookEligibleShots.map((c) => ({
      shotId: c.shotId,
      clipName: c.clipName,
      overallContentValue: c.overallContentValue,
      technicalRisk: c.technicalRisk,
      highValueEvidence: c.highValueEvidence,
    })),
    allShotsEvidence: report.contentValueAssessments.map((c) => ({
      shotId: c.shotId,
      clipName: c.clipName,
      overallContentValue: c.overallContentValue,
      technicalRisk: c.technicalRisk,
      rescueCandidate: c.rescueCandidate,
      policy: riskByShotId.get(c.shotId)?.policy ?? 'READY',
      highValueEvidence: c.highValueEvidence,
      evidenceSources: momentSourcesByShot.get(c.shotId) ?? ['phase2.visualFocus', 'phase2.scene'],
    })),
    interestingMoments: report.topInterestingMoments,
    minedValues: report.minedValues,
    relationships: report.relationships,
    repetitionGroups: report.repetitionGroups,
    excludedShotIds: Array.from(excludedShotIds),
    inheritedUnsupportedClaimsSummary: report.unsupportedClaims.map((u) => u.claim),
  });

  const t0 = Date.now();
  const completion = await callOpenAIChatCompletion({
    model: cfg.directorModel,
    expectJson: true,
    temperature: 0.2,
    maxTokens: 3200,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPayload },
    ],
  });
  console.log(`[ContentStrategy] Stage 6A LLM synthesis done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  const parsed = extractJsonObject(completion.content);
  const ap = (parsed.audiencePositioning || {}) as Record<string, unknown>;
  const arc = (parsed.communicationArc || {}) as Record<string, unknown>;
  const rawHook = (arc.hook || {}) as Record<string, unknown>;
  const rawPromise = (arc.corePromise || {}) as Record<string, unknown>;
  const rawCta = (arc.cta || {}) as Record<string, unknown>;
  const rawProofs = Array.isArray(arc.proofPoints) ? arc.proofPoints : [];
  const rawBeats = Array.isArray(parsed.narrativeBeats) ? parsed.narrativeBeats : [];
  const rawCC = (parsed.creativeConstraints || {}) as Record<string, unknown>;
  const rawAudio = (rawCC.audioDirection || {}) as Record<string, unknown>;

  const proofPoints: StrategyProofPoint[] = rawProofs.map((item, idx) => {
    const o = (item || {}) as Record<string, unknown>;
    const sid = String(o.shotId || '');
    const srcs = Array.isArray(o.evidenceSources)
      ? o.evidenceSources.map(String).filter(Boolean)
      : momentSourcesByShot.get(sid) ?? ['phase2.visualFocus', 'phase2.scene'];
    const fl = String(o.factLevel || 'L1').toUpperCase();
    return {
      id: String(o.id || `p${idx + 1}`),
      shotId: sid,
      clipName: shotClipNameById.get(sid) ?? sid,
      evidenceSources: srcs.length > 0 ? srcs : ['phase2.visualFocus'],
      observedFact: String(o.observedFact || ''),
      factLevel: fl === 'L0' ? 'L0' : 'L1',
      marketingFraming: String(o.marketingFraming || ''),
      framingLevel: 'L3', // Hard contract: marketingFraming is ALWAYS L3
    };
  });

  // Deterministic Hook fallback safety if LLM picks an AVOID_AS_HOOK shot
  let hookShotId = String(rawHook.visualAnchorShotId || '');
  const hookRule = riskByShotId.get(hookShotId);
  if (!shotClipNameById.has(hookShotId) || hookRule?.policy === 'AVOID_AS_HOOK' || hookRule?.policy === 'EXCLUDE') {
    hookShotId = hookEligibleShots[0]?.shotId ?? report.contentValueAssessments[0]?.shotId ?? '';
  }

  // Precedence: Proof / Hook / Distinct Narrative Role > repetitionGroup dedupe
  const protectedSemanticShotIds = new Set<string>([
    hookShotId,
    ...proofPoints.map((p) => p.shotId).filter(Boolean),
  ]);

  // Remove protected semantic shots from excludedShotIds (unless technical risk policy is EXCLUDE)
  for (const sid of protectedSemanticShotIds) {
    if (riskByShotId.get(sid)?.policy !== 'EXCLUDE') {
      excludedShotIds.delete(sid);
    }
  }

  // Only map non-protected redundant repetitionGroup shots to their keepShotId
  const redundantToKeepShot = new Map<string, string>();
  for (const grp of report.repetitionGroups) {
    for (const sid of grp.shotIds) {
      if (sid !== grp.keepShotId && grp.keepShotId && !protectedSemanticShotIds.has(sid)) {
        redundantToKeepShot.set(sid, grp.keepShotId);
      }
    }
  }

  const narrativeBeats: StrategyNarrativeBeat[] = rawBeats.map((b, idx) => {
    const o = (b || {}) as Record<string, unknown>;
    const rawSids = Array.isArray(o.candidateShotIds) ? o.candidateShotIds.map(String).filter(Boolean) : [];
    const normalizedSids = Array.from(
      new Set(rawSids.map((sid) => redundantToKeepShot.get(sid) ?? sid))
    );
    return {
      beatIndex: Number(o.beatIndex) || idx + 1,
      stage: normalizeStage(o.stage, idx),
      narrativeJob: String(o.narrativeJob || ''),
      informationDelta: String(o.informationDelta || ''),
      candidateShotIds: normalizedSids,
      pacingIntent: normalizePacing(o.pacingIntent),
      mustAvoid: String(o.mustAvoid || ''),
    };
  });

  const additionalUnsupportedClaims: UnsupportedClaim[] = Array.isArray(parsed.additionalUnsupportedClaims)
    ? parsed.additionalUnsupportedClaims.map((u) => {
        const o = (u || {}) as Record<string, unknown>;
        return {
          claim: String(o.claim || ''),
          reason: String(o.reason || ''),
          neededFromUser: String(o.neededFromUser || ''),
        };
      })
    : [];

  // Verbatim deep clone of Phase 5 unsupportedClaims (NEVER reduce/soften/rewrite)
  const inheritedUnsupportedClaims: UnsupportedClaim[] = JSON.parse(
    JSON.stringify(report.unsupportedClaims)
  ) as UnsupportedClaim[];

  const forbiddenCopyPhrases = Array.from(
    new Set([
      ...(Array.isArray(parsed.forbiddenCopyPhrases) ? parsed.forbiddenCopyPhrases.map(String).filter(Boolean) : []),
      ...brandConstraints,
    ])
  );

  const requiredProofShotIds = Array.from(new Set(proofPoints.map((p) => p.shotId).filter(Boolean)));
  const audioPrio = String(rawAudio.originalSoundPriority || 'high').toLowerCase();

  const strategy: ContentStrategy = {
    strategyId: `strat_${crypto.randomUUID().slice(0, 10)}`,
    projectId: input.projectId,
    generatedAt: new Date().toISOString(),
    model: completion.model,
    tokenUsage: {
      promptTokens: completion.promptTokens,
      completionTokens: completion.completionTokens,
      totalTokens: completion.totalTokens,
    },
    sourceOpportunityId: selectedOpp.id,
    sourceStoryId: selectedStory.id,
    targetPlatform,
    targetDurationSec,
    audiencePositioning: {
      primaryAudience: String(ap.primaryAudience || targetAudience),
      audienceNeedOrTension: String(ap.audienceNeedOrTension || ''),
      whyWatchNow: String(ap.whyWatchNow || ''),
      conversionGoal,
    },
    communicationArc: {
      hook: {
        viewerQuestionTriggered: String(rawHook.viewerQuestionTriggered || ''),
        visualAnchorShotId: hookShotId,
        visualAnchorClipName: shotClipNameById.get(hookShotId) ?? hookShotId,
        hookIntent: String(rawHook.hookIntent || ''),
      },
      corePromise: {
        statement: String(rawPromise.statement || ''),
        supportingProofIds: Array.isArray(rawPromise.supportingProofIds)
          ? rawPromise.supportingProofIds.map(String).filter(Boolean)
          : proofPoints.map((p) => p.id),
        groundingSummary: String(rawPromise.groundingSummary || ''),
      },
      proofPoints,
      payoff: String(arc.payoff || ''),
      cta: {
        type: normalizeCtaType(rawCta.type, conversionGoal),
        intent: String(rawCta.intent || ''),
      },
    },
    narrativeBeats,
    creativeConstraints: {
      toneAndVoice: String(rawCC.toneAndVoice || ''),
      audioDirection: {
        originalSoundPriority:
          audioPrio === 'high' || audioPrio === 'medium' || audioPrio === 'low' ? audioPrio : 'high',
        bgmMoodIntent: String(rawAudio.bgmMoodIntent || ''),
        needsVoiceover: Boolean(rawAudio.needsVoiceover),
        needsOnScreenText: Boolean(rawAudio.needsOnScreenText),
      },
      technicalRiskHandling,
    },
    factualGovernance: {
      inheritedUnsupportedClaims,
      additionalUnsupportedClaims,
      forbiddenCopyPhrases,
    },
    editDirectorHandoff: {
      requiredProofShotIds,
      excludedShotIds: Array.from(excludedShotIds),
      targetDurationRangeSec,
      trendContext,
    },
    validation: { passed: false, checks: [] },
  };

  strategy.validation = validateContentStrategyV2(strategy, report, brandConstraints);

  // 1-shot targeted repair pass ONLY if deterministic validation caught a text/boundary violation
  if (!strategy.validation.passed) {
    const tRepair = Date.now();
    const repairedTokens = await repairStrategyViolations(strategy, brandConstraints, cfg.directorModel);
    if (repairedTokens) {
      strategy.tokenUsage.promptTokens += repairedTokens.promptTokens;
      strategy.tokenUsage.completionTokens += repairedTokens.completionTokens;
      strategy.tokenUsage.totalTokens += repairedTokens.totalTokens;
      strategy.validation = validateContentStrategyV2(strategy, report, brandConstraints);
      console.log(
        `[ContentStrategy] Targeted repair pass done in ${((Date.now() - tRepair) / 1000).toFixed(1)}s -> passed=${strategy.validation.passed}`
      );
    }
  }

  return strategy;
}

interface StrategyViolationRef {
  path: string;
  matched: string;
  text: string;
}

function collectStrategyViolations(strategy: ContentStrategy, brandConstraints: string[]): StrategyViolationRef[] {
  const hits: StrategyViolationRef[] = [];
  const allowedText = brandConstraints.join(' ');
  const check = (path: string, text: string) => {
    for (const re of [CONTACT_SHEET_RE, FORBIDDEN_L4_OR_NEW_FACT_RE, LOW_LEVEL_EDIT_LEAK_RE]) {
      const m = re.exec(text);
      if (m && !allowedText.includes(m[0])) {
        hits.push({ path, matched: m[0], text });
        return;
      }
    }
  };

  check('audiencePositioning.audienceNeedOrTension', strategy.audiencePositioning.audienceNeedOrTension);
  check('audiencePositioning.whyWatchNow', strategy.audiencePositioning.whyWatchNow);
  check('communicationArc.hook.viewerQuestionTriggered', strategy.communicationArc.hook.viewerQuestionTriggered);
  check('communicationArc.hook.hookIntent', strategy.communicationArc.hook.hookIntent);
  check('communicationArc.corePromise.statement', strategy.communicationArc.corePromise.statement);
  check('communicationArc.corePromise.groundingSummary', strategy.communicationArc.corePromise.groundingSummary);
  strategy.communicationArc.proofPoints.forEach((p, i) => {
    check(`communicationArc.proofPoints[${i}].observedFact`, p.observedFact);
    check(`communicationArc.proofPoints[${i}].marketingFraming`, p.marketingFraming);
  });
  check('communicationArc.payoff', strategy.communicationArc.payoff);
  check('communicationArc.cta.intent', strategy.communicationArc.cta.intent);
  strategy.narrativeBeats.forEach((b, i) => {
    check(`narrativeBeats[${i}].narrativeJob`, b.narrativeJob);
    check(`narrativeBeats[${i}].informationDelta`, b.informationDelta);
    check(`narrativeBeats[${i}].mustAvoid`, b.mustAvoid);
  });
  check('creativeConstraints.toneAndVoice', strategy.creativeConstraints.toneAndVoice);
  check('creativeConstraints.audioDirection.bgmMoodIntent', strategy.creativeConstraints.audioDirection.bgmMoodIntent);
  return hits;
}

function setByPath(root: Record<string, unknown>, path: string, value: string): void {
  const tokens = path.replace(/\[(\d+)\]/g, '.$1').split('.');
  let cur: unknown = root;
  for (let i = 0; i < tokens.length - 1; i++) {
    if (cur == null || typeof cur !== 'object') return;
    cur = (cur as Record<string, unknown>)[tokens[i]];
  }
  if (cur != null && typeof cur === 'object') {
    (cur as Record<string, unknown>)[tokens[tokens.length - 1]] = value;
  }
}

async function repairStrategyViolations(
  strategy: ContentStrategy,
  brandConstraints: string[],
  model: string
): Promise<{ promptTokens: number; completionTokens: number; totalTokens: number } | null> {
  const hits = collectStrategyViolations(strategy, brandConstraints);
  if (hits.length === 0) return null;

  const prompt = [
    '你是 Phase 6A Content Strategy 事实边界修订器。',
    '只针对下面列出的违规条目做精准改写：彻底移除越界词、Contact Sheet 内部排版词、未实测数值以及底层剪辑参数（ffmpeg/crop/dB/BPM/ms/毫秒），改写为克制准确的中文表达。',
    '字符串内部一律用「」或‘’，禁止出现未转义英文双引号 "。只输出严格 JSON：',
    '{ "rewrites": [{ "path": string, "rewritten": string }] }',
  ].join('\n');

  const comp = await callOpenAIChatCompletion({
    model,
    expectJson: true,
    temperature: 0.1,
    maxTokens: 1600,
    messages: [
      { role: 'system', content: prompt },
      { role: 'user', content: JSON.stringify({ violations: hits }) },
    ],
  });

  const parsed = extractJsonObject(comp.content);
  const rewrites = Array.isArray(parsed.rewrites) ? parsed.rewrites : [];
  for (const item of rewrites) {
    const o = (item || {}) as Record<string, unknown>;
    if (typeof o.path === 'string' && typeof o.rewritten === 'string' && o.rewritten.trim()) {
      setByPath(strategy as unknown as Record<string, unknown>, o.path, o.rewritten.trim());
    }
  }
  return {
    promptTokens: comp.promptTokens,
    completionTokens: comp.completionTokens,
    totalTokens: comp.totalTokens,
  };
}

/**
 * Deterministic Gate Validator grouped by the exact 5 Gate categories A–E:
 * A. Source Integrity | B. Evidence Integrity | C. Strategy Integrity | D. Narrative Integrity | E. Technical Boundary
 */
export function validateContentStrategyV2(
  strategy: ContentStrategy,
  report: ContentIntelligenceReport,
  brandConstraints: string[] = []
): { passed: boolean; checks: StrategyValidationCheck[] } {
  const checks: StrategyValidationCheck[] = [];
  const validShotIds = new Set(report.contentValueAssessments.map((c) => c.shotId));

  // A. Source Integrity
  const opp = report.contentOpportunities.find((o) => o.id === strategy.sourceOpportunityId);
  const story = report.storyCandidates.find((s) => s.id === strategy.sourceStoryId);
  const trendNotRejected = !opp?.relevantTrend || opp.relevantTrend.verdict !== 'NOT_RECOMMENDED';
  const invalidShots: string[] = [];
  if (!validShotIds.has(strategy.communicationArc.hook.visualAnchorShotId)) {
    invalidShots.push(`hook:${strategy.communicationArc.hook.visualAnchorShotId}`);
  }
  for (const p of strategy.communicationArc.proofPoints) {
    if (!validShotIds.has(p.shotId)) invalidShots.push(`proof:${p.id}:${p.shotId}`);
    if (!Array.isArray(p.evidenceSources) || p.evidenceSources.length === 0) {
      invalidShots.push(`proof_no_source:${p.id}`);
    }
  }
  for (const b of strategy.narrativeBeats) {
    for (const sid of b.candidateShotIds) {
      if (!validShotIds.has(sid)) invalidShots.push(`beat${b.beatIndex}:${sid}`);
    }
  }
  checks.push({
    group: 'A_Source_Integrity',
    name: 'source_opportunity_story_trend_and_shots_valid',
    status: Boolean(opp && story && trendNotRejected && invalidShots.length === 0) ? 'PASS' : 'FAIL',
    detail:
      opp && story && trendNotRejected && invalidShots.length === 0
        ? `绑定 ${opp.id}/${story.id}，趋势合法，全部 shotId 与 evidenceSources 有效`
        : `源校验失败: opp=${Boolean(opp)}, story=${Boolean(story)}, trendOk=${trendNotRejected}, invalid=${invalidShots.join(',')}`,
  });

  // B. Evidence Integrity
  const proofIds = new Set(strategy.communicationArc.proofPoints.map((p) => p.id));
  const promiseSupported =
    strategy.communicationArc.corePromise.statement.trim().length > 0 &&
    strategy.communicationArc.corePromise.supportingProofIds.length >= 1 &&
    strategy.communicationArc.corePromise.supportingProofIds.every((id) => proofIds.has(id));
  const framingAllL3 =
    strategy.communicationArc.proofPoints.length >= 2 &&
    strategy.communicationArc.proofPoints.every(
      (p) => (p.factLevel === 'L0' || p.factLevel === 'L1') && p.framingLevel === 'L3'
    );
  const unsupportedVerbatim =
    JSON.stringify(strategy.factualGovernance.inheritedUnsupportedClaims) ===
    JSON.stringify(report.unsupportedClaims);
  const violations = collectStrategyViolations(strategy, brandConstraints);
  const l4OrCsHits = violations.filter((v) => !LOW_LEVEL_EDIT_LEAK_RE.test(v.matched));

  checks.push({
    group: 'B_Evidence_Integrity',
    name: 'proof_fact_framing_promise_and_verbatim_unsupported',
    status: promiseSupported && framingAllL3 && unsupportedVerbatim ? 'PASS' : 'FAIL',
    detail: `promiseSupported=${promiseSupported}, framingFixedL3=${framingAllL3}, unsupportedVerbatim=${unsupportedVerbatim} (${strategy.factualGovernance.inheritedUnsupportedClaims.length}条)`,
  });

  checks.push({
    group: 'B_Evidence_Integrity',
    name: 'zero_new_fact_l4_and_contact_sheet',
    status: l4OrCsHits.length === 0 ? 'PASS' : 'FAIL',
    detail:
      l4OrCsHits.length === 0
        ? 'Contact Sheet 污染=0，L4/未证实新事实=0'
        : `检出越界: ${l4OrCsHits.map((h) => `${h.path}("${h.matched}")`).join('; ')}`,
  });

  // C. Strategy Integrity
  const arcComplete = Boolean(
    strategy.audiencePositioning.primaryAudience.trim() &&
      strategy.audiencePositioning.audienceNeedOrTension.trim() &&
      strategy.communicationArc.hook.viewerQuestionTriggered.trim() &&
      strategy.communicationArc.corePromise.statement.trim() &&
      strategy.communicationArc.proofPoints.length >= 2 &&
      strategy.communicationArc.payoff.trim() &&
      (strategy.communicationArc.cta.type === 'none' || strategy.communicationArc.cta.intent.trim())
  );
  const ctaRespectsGoal =
    strategy.audiencePositioning.conversionGoal === 'lead_gen' ||
    strategy.communicationArc.cta.type !== 'lead_inquiry';
  checks.push({
    group: 'C_Strategy_Integrity',
    name: 'communication_arc_and_cta_governance',
    status: arcComplete && ctaRespectsGoal ? 'PASS' : 'FAIL',
    detail: `arcComplete=${arcComplete}, goal=${strategy.audiencePositioning.conversionGoal}, ctaType=${strategy.communicationArc.cta.type}`,
  });

  // D. Narrative Integrity
  const deltas = strategy.narrativeBeats.map((b) => b.informationDelta.trim()).filter(Boolean);
  const uniqueDeltas = new Set(deltas);
  const protectedSemanticIds = new Set<string>([
    strategy.communicationArc.hook.visualAnchorShotId,
    ...strategy.communicationArc.proofPoints.map((p) => p.shotId),
  ]);
  const repGroupMap = new Map<string, number>();
  report.repetitionGroups.forEach((g, idx) => g.shotIds.forEach((sid) => repGroupMap.set(sid, idx)));
  let consecutiveRepetition = false;
  for (let i = 1; i < strategy.narrativeBeats.length; i++) {
    const prevPrimary = strategy.narrativeBeats[i - 1].candidateShotIds[0];
    const currPrimary = strategy.narrativeBeats[i].candidateShotIds[0];
    if (prevPrimary && currPrimary && prevPrimary !== currPrimary) {
      const g1 = repGroupMap.get(prevPrimary);
      const g2 = repGroupMap.get(currPrimary);
      const bothProtectedDistinctProofs =
        protectedSemanticIds.has(prevPrimary) && protectedSemanticIds.has(currPrimary);
      if (g1 !== undefined && g1 === g2 && !bothProtectedDistinctProofs) {
        consecutiveRepetition = true;
      }
    }
  }
  const beatsValid =
    strategy.narrativeBeats.length >= 3 &&
    deltas.length === strategy.narrativeBeats.length &&
    uniqueDeltas.size === deltas.length &&
    strategy.narrativeBeats.every((b) => b.candidateShotIds.length >= 1) &&
    !consecutiveRepetition;
  checks.push({
    group: 'D_Narrative_Integrity',
    name: 'beats_information_delta_and_anti_repetition',
    status: beatsValid ? 'PASS' : 'FAIL',
    detail: `beats=${strategy.narrativeBeats.length}, uniqueDeltas=${uniqueDeltas.size}, consecutiveRepetition=${consecutiveRepetition}`,
  });

  // E. Technical Boundary
  const riskByShot = new Map(strategy.creativeConstraints.technicalRiskHandling.map((r) => [r.shotId, r]));
  const highRiskShots = report.contentValueAssessments.filter((c) => c.technicalRisk === 'HIGH');
  const allHighHandled = highRiskShots.every((c) => {
    const rule = riskByShot.get(c.shotId);
    if (!rule) return false;
    return c.rescueCandidate ? rule.policy === 'AVOID_AS_HOOK' : rule.policy === 'EXCLUDE';
  });
  const hookRule = riskByShot.get(strategy.communicationArc.hook.visualAnchorShotId);
  const hookNotHighRisk = !hookRule || (hookRule.policy !== 'AVOID_AS_HOOK' && hookRule.policy !== 'EXCLUDE');
  const expectedRange = computeTargetDurationRange(strategy.targetDurationSec);
  const rangeDeterministic =
    strategy.editDirectorHandoff.targetDurationRangeSec[0] === expectedRange[0] &&
    strategy.editDirectorHandoff.targetDurationRangeSec[1] === expectedRange[1];
  const lowLevelLeaks = violations.filter((v) => LOW_LEVEL_EDIT_LEAK_RE.test(v.matched));

  checks.push({
    group: 'E_Technical_Boundary',
    name: 'high_risk_policy_deterministic_duration_and_no_edit_leak',
    status: allHighHandled && hookNotHighRisk && rangeDeterministic && lowLevelLeaks.length === 0 ? 'PASS' : 'FAIL',
    detail: `allHighHandled=${allHighHandled}, hookNotHighRisk=${hookNotHighRisk}, range=[${strategy.editDirectorHandoff.targetDurationRangeSec.join(',')}], lowLevelLeaks=${lowLevelLeaks.length}`,
  });

  return {
    passed: checks.every((c) => c.status === 'PASS'),
    checks,
  };
}
