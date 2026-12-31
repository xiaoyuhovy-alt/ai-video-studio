import { callOpenAIChatCompletion, getActiveOpenAIConfig } from '../ai/openaiClient.js';
import type { Asset, Project, ShotRecord } from '../../../shared/types.js';
import { extractJsonObject, runMaterialIntelligence } from './materialIntelligence.js';
import { evaluateTrendFit } from './trendFitEngine.js';
import type {
  ContentIntelligenceReport,
  ContentOpportunity,
  FactLevel,
  IntelligenceValidationCheck,
  StoryCandidate,
  TrendSignalInput,
  UnsupportedClaim,
} from './types.js';

const CONTACT_SHEET_ARTIFACT_RE =
  /Contact\s*Sheet|三联拼接|三联拼图|三帧拼接|三分屏|垂直分屏|三帧并列|左中右|左帧|中帧|右帧|首[\/、]中[\/、]尾三帧/i;

const FORBIDDEN_L4_CLAIMS_RE =
  /全国最大|行业第一|世界领先|\d+年经验|100%防水|抗\d+级台风|抗台风|抗风|抗雨|质保终身|自有厂房|自己的厂房|非外包|非外协|不是外包|自主焊接|自主.{0,6}能力|大跨度|大尺寸|已投入.{0,2}使用|实际使用|交付稳定性|普通车棚厂不敢拍|决定.{0,6}刚度|安装精度|工艺精度|定位精度|结构精度|高精度|毫米级|非摆拍|不可伪造|无法伪造|不是效果图|全程|全过程|像素标尺|曲率建模|交叉角实测|风速模型|项目方确认|施工组织(?:力|能力)|组织能力|规模化.{0,4}能力|设备作业实证|全天候作业保障|高质量|证明.{0,8}(?:功能|能力|性能|安全|稳定|精度|交付|适配)|(?:约|正|右偏|左偏)?\d+(?:\.\d+)?\s*(?:cm|mm|厘米|毫米|米|°|度)|Contact\s*Sheet|三联拼接|三联拼图|三帧拼接|三分屏|垂直分屏|三帧并列|左中右|左帧|中帧|右帧/i;

function clampScore(v: unknown, fallback = 60): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(100, Math.max(0, n)) * 10) / 10;
}

function clampConf(v: unknown, fallback = 0.82): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(1, Math.max(0, n)) * 100) / 100;
}

function normLevel(v: unknown, fallback: FactLevel = 'L0'): FactLevel {
  const s = String(v || '').toUpperCase().trim();
  if (s === 'L0' || s === 'L1' || s === 'L2' || s === 'L3' || s === 'L4') return s;
  return fallback;
}

/**
 * Full Phase 5 Content Intelligence Pipeline:
 * Stage 1 (Material Intelligence) -> Stage 2 (Trend Fit) -> Stage 3 (Content Opportunities + Story Candidates) -> Deterministic Validation.
 */
export async function runContentIntelligence(params: {
  project: Project;
  assets: Asset[];
  shots: ShotRecord[];
  trends: TrendSignalInput[];
  targetPlatform: string;
  targetAudience: string;
  projectGoal: string;
}): Promise<ContentIntelligenceReport> {
  const cfg = getActiveOpenAIConfig();
  const videoShots = params.shots.filter((s) => s.status === 'completed' && s.clipAnalysis);
  if (videoShots.length === 0) {
    throw new Error('没有已完成 Phase 2 分析的镜头');
  }

  // Stage 1: Material Discovery + Content Value + Value Mining + Relationships + Repetition
  const t1 = Date.now();
  const stage1 = await runMaterialIntelligence({
    project: params.project,
    assets: params.assets,
    shots: videoShots,
    targetPlatform: params.targetPlatform,
    targetAudience: params.targetAudience,
    projectGoal: params.projectGoal,
  });
  console.log(`[ContentIntelligence] Stage 1 (Material Intelligence) done in ${((Date.now() - t1) / 1000).toFixed(1)}s`);

  // Stage 2: Trend Intelligence × Material Fit (with deterministic NOT_RECOMMENDED guardrails)
  const t2 = Date.now();
  const stage2 = await evaluateTrendFit({
    trends: params.trends,
    contentValues: stage1.contentValueAssessments,
    minedValues: stage1.minedValues,
    targetPlatform: params.targetPlatform,
    targetAudience: params.targetAudience,
    projectGoal: params.projectGoal,
  });
  console.log(`[ContentIntelligence] Stage 2 (Trend Fit) done in ${((Date.now() - t2) / 1000).toFixed(1)}s`);

  // Stage 3: Synthesize Content Opportunities (>=3) + Story Candidates (>=3) + Recommended Choice
  const t3 = Date.now();
  const trendFitById = new Map(stage2.trendFits.map((tf) => [tf.trendId, tf]));
  const usableTrends = stage2.trendFits.filter((tf) => tf.verdict !== 'NOT_RECOMMENDED');

  const systemPrompt = [
    '你是 AI Content Director（内容机会与故事导演）。',
    '基于已完成的素材内容价值、卖点挖掘、镜头关系、重复镜头组与 Trend Fit 评估，产出至少 3 个差异化的 ContentOpportunity，以及每个 Opportunity 对应的 1 个可执行 StoryCandidate，并给出最终推荐。',
    '',
    '硬性规则：',
    '1. 只能引用 verdict 为 RECOMMENDED 或 CONDITIONAL 的趋势，绝对禁止把 NOT_RECOMMENDED 的趋势作为主要机会！',
    '2. 3 个 ContentOpportunity 必须代表 3 个真正不同的内容角度（例如：①前2秒焊花强感官切入→工序揭秘；②去滤镜车间硬核实拍→多人协作细节；③从材料/加工到成品落地的 Before→After 解压对比），而不是同一条片换个标题。',
    '3. 每个 StoryCandidate 的 beatSequence 必须包含 3–5 个叙事节拍、且必须组合至少 3 个不同的真实 shotId（例如：焊花/通道开场 → 铺膜/施工过程 → 户外成品车棚落地），绝不允许多个节拍只重复使用同一个 shotId！同时避开 repetitionGroups 中的冗余重复堆叠；若某镜头 technicalRisk 为 HIGH（如 IMG_0008 低清 420×960 或 IMG_0001 高抖动），优先选用 technicalRisk 为 LOW/MEDIUM 的镜头作为主 Hook，若确需引用 HIGH 风险镜头必须在 risk 字段明确标注「RESCUE_CANDIDATE 低清/抖动技术风险」。',
    '4. 严格遵守观测边界与 L0–L4 事实红线：Contact Sheet / 三联拼图 / 三分屏 / 左中右帧永远只是内部分析排版，绝不是原视频本身的分屏结构！严禁在任何字段（包括 supportingEvidence、recommendationReasoning、whatViewerSees、purpose）中使用「非摆拍、不可伪造、无法伪造、不是效果图、全程、全过程、毫米级、安装精度/定位精度/工艺精度/高精度、施工组织力/组织能力、规模化能力、设备作业实证、实际使用/已投入使用、高质量、抗风/抗雨/抗台风/100%防水、自有厂房、非外包、大跨度、大尺寸、证明XX功能/能力/性能/安全/稳定/精度/交付/适配、Contact Sheet、三分屏、三联拼图、左帧/中帧/右帧」以及任何未实测数值（如 2毫米、1.5厘米、12度、0.2秒）！只描述输入中真实观测到的画面动作与空间关系。',
    '5. 全中文输出（除枚举/ID外），字符串内部一律使用「」或‘’，严禁在字符串值内出现未转义英文双引号 "，只输出严格 JSON（每条文字精炼在 15–45 字内）：',
    '{',
    '  "contentOpportunities": [ /* 至少 3 个 */',
    '    { "id": "opp_1", "topic": string, "angle": string, "audience": string, "hook": string, "coreValue": string, "supportingEvidence": [{ "shotId": string, "clipName": string, "evidence": string, "evidenceLevel": "L0"|"L1"|"L2" }], "relevantTrendId": string|null, "format": string, "novelty": 0-100, "curiosity": 0-100, "proofStrength": 0-100, "commercialPotential": 0-100, "timing": string, "saturationRisk": 0-100, "risk": string, "confidence": 0-1, "recommendedStoryStructure": string[] }',
    '  ],',
    '  "storyCandidates": [ /* 至少 3 个，与 contentOpportunities 一一对应 */',
    '    { "id": "story_1", "opportunityId": "opp_1", "title": string, "angle": string, "coreMessage": string, "estimatedDurationSec": number, "beatSequence": [{ "beatIndex": number, "role": string, "shotId": string, "clipName": string, "timeRangeIntent": string, "whatViewerSees": string, "whatViewerThinks": string, "purpose": string, "evidenceLevel": "L0"|"L1"|"L2"|"L3" }], "whyHumanDirectorWouldShootIt": string, "confidence": 0-1 }',
    '  ],',
    '  "recommendedOpportunityId": string,',
    '  "recommendedStoryId": string,',
    '  "recommendationReasoning": string,',
    '  "extraUnsupportedClaims": [{ "claim": string, "reason": string, "neededFromUser": string }],',
    '  "confidence": 0-1',
    '}',
  ].join('\n');

  const stage3Completion = await callOpenAIChatCompletion({
    model: cfg.directorModel,
    expectJson: true,
    temperature: 0.25,
    maxTokens: 4500,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: JSON.stringify({
          projectGoal: params.projectGoal,
          targetPlatform: params.targetPlatform,
          targetAudience: params.targetAudience,
          topInterestingMoments: stage1.topInterestingMoments,
          contentValueAssessments: stage1.contentValueAssessments,
          minedValues: stage1.minedValues,
          relationships: stage1.relationships,
          repetitionGroups: stage1.repetitionGroups,
          usableTrends,
          rejectedTrends: stage2.trendFits
            .filter((tf) => tf.verdict === 'NOT_RECOMMENDED')
            .map((tf) => ({ trendId: tf.trendId, trendTitle: tf.trendTitle, reason: tf.reason })),
        }),
      },
    ],
  });
  console.log(`[ContentIntelligence] Stage 3 (Opportunities & Stories) done in ${((Date.now() - t3) / 1000).toFixed(1)}s`);

  const parsed3 = extractJsonObject(stage3Completion.content);

  const rawOpps = Array.isArray(parsed3.contentOpportunities) ? parsed3.contentOpportunities : [];
  const contentOpportunities: ContentOpportunity[] = rawOpps.map((raw, idx) => {
    const o = (raw || {}) as Record<string, unknown>;
    const relTrendId = o.relevantTrendId ? String(o.relevantTrendId) : null;
    const tf = relTrendId ? trendFitById.get(relTrendId) ?? null : null;
    const trendFitScore = tf ? tf.trendFitScore : 50;
    const novelty = clampScore(o.novelty, 70);
    const curiosity = clampScore(o.curiosity, 70);
    const proofStrength = clampScore(o.proofStrength, 75);
    const commercialPotential = clampScore(o.commercialPotential, 75);
    const saturationRisk = tf ? tf.saturationRisk : clampScore(o.saturationRisk, 40);

    const opportunityScore =
      Math.round(
        Math.max(
          0,
          Math.min(
            100,
            proofStrength * 0.28 +
              commercialPotential * 0.24 +
              trendFitScore * 0.22 +
              curiosity * 0.14 +
              novelty * 0.12 -
              saturationRisk * 0.10
          )
        ) * 10
      ) / 10;

    return {
      id: String(o.id || `opp_${idx + 1}`),
      topic: String(o.topic || ''),
      angle: String(o.angle || ''),
      audience: String(o.audience || params.targetAudience),
      hook: String(o.hook || ''),
      coreValue: String(o.coreValue || ''),
      supportingEvidence: Array.isArray(o.supportingEvidence)
        ? o.supportingEvidence.map((ev) => {
            const e = (ev || {}) as Record<string, unknown>;
            return {
              shotId: String(e.shotId || ''),
              clipName: String(e.clipName || ''),
              evidence: String(e.evidence || ''),
              evidenceLevel: normLevel(e.evidenceLevel, 'L0'),
            };
          })
        : [],
      relevantTrend: tf
        ? { trendId: tf.trendId, trendTitle: tf.trendTitle, verdict: tf.verdict }
        : null,
      trendFit: trendFitScore,
      format: String(o.format || ''),
      novelty,
      curiosity,
      proofStrength,
      commercialPotential,
      timing: String(o.timing || (tf ? '当前窗口期适配' : '常青内容')),
      saturationRisk,
      risk: String(o.risk || ''),
      confidence: clampConf(o.confidence, 0.84),
      opportunityScore,
      recommendedStoryStructure: Array.isArray(o.recommendedStoryStructure)
        ? o.recommendedStoryStructure.map(String)
        : [],
    };
  });

  const rawStories = Array.isArray(parsed3.storyCandidates) ? parsed3.storyCandidates : [];
  const storyCandidates: StoryCandidate[] = rawStories.map((raw, idx) => {
    const o = (raw || {}) as Record<string, unknown>;
    return {
      id: String(o.id || `story_${idx + 1}`),
      opportunityId: String(o.opportunityId || contentOpportunities[idx]?.id || ''),
      title: String(o.title || ''),
      angle: String(o.angle || ''),
      coreMessage: String(o.coreMessage || ''),
      estimatedDurationSec: Number(o.estimatedDurationSec) || 30,
      beatSequence: Array.isArray(o.beatSequence)
        ? o.beatSequence.map((b, bIdx) => {
            const bo = (b || {}) as Record<string, unknown>;
            return {
              beatIndex: Number(bo.beatIndex) || bIdx + 1,
              role: String(bo.role || 'proof'),
              shotId: String(bo.shotId || ''),
              clipName: String(bo.clipName || ''),
              timeRangeIntent: String(bo.timeRangeIntent || ''),
              whatViewerSees: String(bo.whatViewerSees || ''),
              whatViewerThinks: String(bo.whatViewerThinks || ''),
              purpose: String(bo.purpose || ''),
              evidenceLevel: normLevel(bo.evidenceLevel, 'L0'),
            };
          })
        : [],
      whyHumanDirectorWouldShootIt: String(o.whyHumanDirectorWouldShootIt || ''),
      confidence: clampConf(o.confidence, 0.84),
    };
  });

  const extraUnsupported: UnsupportedClaim[] = Array.isArray(parsed3.extraUnsupportedClaims)
    ? parsed3.extraUnsupportedClaims.map((u) => {
        const o = (u || {}) as Record<string, unknown>;
        return {
          claim: String(o.claim || ''),
          reason: String(o.reason || ''),
          neededFromUser: String(o.neededFromUser || ''),
        };
      })
    : [];

  const allUnsupported = [...stage1.unsupportedClaims, ...extraUnsupported].filter((u) => u.claim);

  const recommendedOpportunityId =
    contentOpportunities.some((o) => o.id === String(parsed3.recommendedOpportunityId || ''))
      ? String(parsed3.recommendedOpportunityId)
      : contentOpportunities[0]?.id ?? '';

  const recommendedStoryId =
    storyCandidates.some((s) => s.id === String(parsed3.recommendedStoryId || ''))
      ? String(parsed3.recommendedStoryId)
      : storyCandidates.find((s) => s.opportunityId === recommendedOpportunityId)?.id ??
        storyCandidates[0]?.id ??
        '';

  const totalTokens = {
    promptTokens:
      stage1.tokenUsage.promptTokens +
      stage2.tokenUsage.promptTokens +
      stage3Completion.promptTokens,
    completionTokens:
      stage1.tokenUsage.completionTokens +
      stage2.tokenUsage.completionTokens +
      stage3Completion.completionTokens,
    totalTokens:
      stage1.tokenUsage.totalTokens +
      stage2.tokenUsage.totalTokens +
      stage3Completion.totalTokens,
  };

  const report: ContentIntelligenceReport = {
    projectId: params.project.id,
    targetPlatform: params.targetPlatform,
    targetAudience: params.targetAudience,
    generatedAt: new Date().toISOString(),
    model: cfg.directorModel,
    tokenUsage: totalTokens,
    topInterestingMoments: stage1.topInterestingMoments,
    contentValueAssessments: stage1.contentValueAssessments,
    minedValues: stage1.minedValues,
    relationships: stage1.relationships,
    repetitionGroups: stage1.repetitionGroups,
    trendCandidates: params.trends,
    trendFits: stage2.trendFits,
    contentOpportunities,
    storyCandidates,
    recommendedOpportunityId,
    recommendedStoryId,
    recommendationReasoning: String(parsed3.recommendationReasoning || ''),
    unsupportedClaims: allUnsupported,
    confidence: clampConf(parsed3.confidence, 0.85),
    validation: { passed: false, checks: [] },
  };

  report.validation = validateContentIntelligenceReport(report, videoShots, params.projectGoal);

  // Targeted 1-shot self-correction pass ONLY if deterministic validation caught L4 slips or single-shot stories
  if (!report.validation.passed) {
    const tRepair = Date.now();
    const repaired = await repairReportViolations({
      report,
      shots: videoShots,
      userGoal: params.projectGoal,
      model: cfg.directorModel,
    });
    if (repaired) {
      report.tokenUsage.promptTokens += repaired.promptTokens;
      report.tokenUsage.completionTokens += repaired.completionTokens;
      report.tokenUsage.totalTokens += repaired.totalTokens;
      report.validation = validateContentIntelligenceReport(report, videoShots, params.projectGoal);
      console.log(
        `[ContentIntelligence] Targeted repair pass done in ${((Date.now() - tRepair) / 1000).toFixed(1)}s -> passed=${report.validation.passed}`
      );
    }
  }

  return report;
}

interface L4ViolationRef {
  path: string;
  matched: string;
  text: string;
}

function collectL4Violations(report: ContentIntelligenceReport, userGoal: string): L4ViolationRef[] {
  const hits: L4ViolationRef[] = [];
  const check = (path: string, text: string) => {
    const m = FORBIDDEN_L4_CLAIMS_RE.exec(text);
    if (m && !userGoal.includes(m[0])) {
      hits.push({ path, matched: m[0], text });
    }
  };

  report.topInterestingMoments.forEach((m, i) => {
    check(`topInterestingMoments[${i}].momentTitle`, m.momentTitle);
    check(`topInterestingMoments[${i}].whyInteresting`, m.whyInteresting);
    check(`topInterestingMoments[${i}].nonObviousAngle`, m.nonObviousAngle);
    check(`topInterestingMoments[${i}].evidence`, m.evidence);
  });
  report.contentValueAssessments.forEach((c, i) => {
    check(`contentValueAssessments[${i}].highValueEvidence`, c.highValueEvidence);
    check(`contentValueAssessments[${i}].whyBeyondVisualQuality`, c.whyBeyondVisualQuality);
  });
  report.minedValues.forEach((m, i) => {
    if (m.isHypothesis || m.evidenceLevel === 'L3') return;
    check(`minedValues[${i}].statement`, m.statement);
    check(`minedValues[${i}].evidence`, m.evidence);
  });
  report.trendFits.forEach((t, i) => {
    check(`trendFits[${i}].reason`, t.reason);
  });
  report.contentOpportunities.forEach((o, i) => {
    check(`contentOpportunities[${i}].topic`, o.topic);
    check(`contentOpportunities[${i}].angle`, o.angle);
    check(`contentOpportunities[${i}].hook`, o.hook);
    check(`contentOpportunities[${i}].coreValue`, o.coreValue);
    check(`contentOpportunities[${i}].format`, o.format);
    check(`contentOpportunities[${i}].risk`, o.risk);
    o.supportingEvidence.forEach((ev, j) => {
      check(`contentOpportunities[${i}].supportingEvidence[${j}].evidence`, ev.evidence);
    });
  });
  report.storyCandidates.forEach((s, i) => {
    check(`storyCandidates[${i}].title`, s.title);
    check(`storyCandidates[${i}].angle`, s.angle);
    check(`storyCandidates[${i}].coreMessage`, s.coreMessage);
    check(`storyCandidates[${i}].whyHumanDirectorWouldShootIt`, s.whyHumanDirectorWouldShootIt);
    s.beatSequence.forEach((b, j) => {
      check(`storyCandidates[${i}].beatSequence[${j}].whatViewerSees`, b.whatViewerSees);
      check(`storyCandidates[${i}].beatSequence[${j}].whatViewerThinks`, b.whatViewerThinks);
      check(`storyCandidates[${i}].beatSequence[${j}].purpose`, b.purpose);
    });
  });
  check('recommendationReasoning', report.recommendationReasoning);
  return hits;
}

function setBySimplePath(root: Record<string, unknown>, path: string, value: string): void {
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

async function repairReportViolations(params: {
  report: ContentIntelligenceReport;
  shots: ShotRecord[];
  userGoal: string;
  model: string;
}): Promise<{ promptTokens: number; completionTokens: number; totalTokens: number } | null> {
  const l4Hits = collectL4Violations(params.report, params.userGoal);
  const weakStories = params.report.storyCandidates.filter((s) => {
    const distinctShots = new Set(s.beatSequence.map((b) => b.shotId).filter(Boolean));
    return s.beatSequence.length < 3 || distinctShots.size < 2;
  });

  if (l4Hits.length === 0 && weakStories.length === 0) return null;

  const availableShots = params.report.contentValueAssessments.map((c) => ({
    shotId: c.shotId,
    clipName: c.clipName,
    technicalRisk: c.technicalRisk,
    highValueEvidence: c.highValueEvidence,
  }));

  const repairPrompt = [
    '你是 AI Content Intelligence 事实边界与结构修订器（Phase 5A.1）。',
    '只针对下面列出的违规条目做精准改写，严禁改动其它内容：',
    '1. textRewrites：把每条包含越界词的句子改写为纯粹的 L0/L1 画面客观描述（彻底移除「非摆拍、不可伪造、不是效果图、全程、全过程、毫米级、精度、证明XX能力/功能/性能/安全/稳定、实际使用、高质量、抗风/抗雨、约Xcm/°/米」等越界表达）。',
    '2. storyRewrites：对镜头数不足的 StoryCandidate，重新编排 3–4 个 beatSequence，必须组合至少 2 个不同的真实 shotId（来自 availableShots），且不得引入任何越界词。',
    '字符串内部一律用「」或‘’，禁止出现未转义英文双引号 "。只输出严格 JSON：',
    '{ "textRewrites": [{ "path": string, "rewritten": string }], "storyRewrites": [{ "storyId": string, "beatSequence": [{ "beatIndex": number, "role": string, "shotId": string, "clipName": string, "timeRangeIntent": string, "whatViewerSees": string, "whatViewerThinks": string, "purpose": string, "evidenceLevel": "L0"|"L1"|"L2"|"L3" }] }] }',
  ].join('\n');

  const comp = await callOpenAIChatCompletion({
    model: params.model,
    expectJson: true,
    temperature: 0.1,
    maxTokens: 2400,
    messages: [
      { role: 'system', content: repairPrompt },
      {
        role: 'user',
        content: JSON.stringify({
          l4Violations: l4Hits,
          weakStories: weakStories.map((s) => ({
            storyId: s.id,
            title: s.title,
            angle: s.angle,
            coreMessage: s.coreMessage,
            currentBeats: s.beatSequence,
          })),
          availableShots,
        }),
      },
    ],
  });

  const parsed = extractJsonObject(comp.content);
  const textRewrites = Array.isArray(parsed.textRewrites) ? parsed.textRewrites : [];
  for (const item of textRewrites) {
    const o = (item || {}) as Record<string, unknown>;
    if (typeof o.path === 'string' && typeof o.rewritten === 'string' && o.rewritten.trim()) {
      setBySimplePath(params.report as unknown as Record<string, unknown>, o.path, o.rewritten.trim());
    }
  }

  const storyRewrites = Array.isArray(parsed.storyRewrites) ? parsed.storyRewrites : [];
  for (const item of storyRewrites) {
    const o = (item || {}) as Record<string, unknown>;
    const target = params.report.storyCandidates.find((s) => s.id === String(o.storyId || ''));
    if (target && Array.isArray(o.beatSequence) && o.beatSequence.length >= 3) {
      target.beatSequence = o.beatSequence.map((b, bIdx) => {
        const bo = (b || {}) as Record<string, unknown>;
        return {
          beatIndex: Number(bo.beatIndex) || bIdx + 1,
          role: String(bo.role || `beat_${bIdx + 1}`),
          shotId: String(bo.shotId || ''),
          clipName: String(bo.clipName || ''),
          timeRangeIntent: String(bo.timeRangeIntent || ''),
          whatViewerSees: String(bo.whatViewerSees || ''),
          whatViewerThinks: String(bo.whatViewerThinks || ''),
          purpose: String(bo.purpose || ''),
          evidenceLevel: normLevel(bo.evidenceLevel, 'L0'),
        };
      });
    }
  }

  return {
    promptTokens: comp.promptTokens,
    completionTokens: comp.completionTokens,
    totalTokens: comp.totalTokens,
  };
}

export function validateContentIntelligenceReport(
  report: ContentIntelligenceReport,
  shots: ShotRecord[],
  userGoal: string
): { passed: boolean; checks: IntelligenceValidationCheck[] } {
  const validShotIds = new Set(shots.map((s) => s.id));
  const checks: IntelligenceValidationCheck[] = [];

  const maxMoments = Math.min(shots.length * 2, 10);
  const lowResRiskOk = report.contentValueAssessments.every((c) => {
    const isLow = c.resolution != null && Math.min(...c.resolution.split('x').map(Number)) < 540;
    if (!isLow) return true;
    return c.technicalRisk === 'HIGH' && Boolean(c.lowResWarning);
  });
  checks.push({
    name: 'moments_flexible_count_and_tech_risk',
    status:
      report.topInterestingMoments.length >= 1 &&
      report.topInterestingMoments.length <= maxMoments &&
      report.contentValueAssessments.length >= Math.min(shots.length, 5) &&
      lowResRiskOk
        ? 'PASS'
        : 'FAIL',
    detail: `moments=${report.topInterestingMoments.length} (ceiling=${maxMoments}), contentValues=${report.contentValueAssessments.length}, lowResRiskTagged=${lowResRiskOk}`,
  });

  checks.push({
    name: 'opportunities_and_stories_at_least_3',
    status: report.contentOpportunities.length >= 3 && report.storyCandidates.length >= 3 ? 'PASS' : 'FAIL',
    detail: `opportunities=${report.contentOpportunities.length}, stories=${report.storyCandidates.length}`,
  });

  // Verify Trend Intelligence != Trend Chasing + honest Trend Provenance (model_estimated_hypothesis when no external API)
  const rejectedHot = report.trendFits.filter((t) => t.verdict === 'NOT_RECOMMENDED');
  const acceptedTrends = report.trendFits.filter((t) => t.verdict !== 'NOT_RECOMMENDED');
  const trendProvenanceHonest = report.trendFits.every(
    (t) => t.trendSource === 'external_api' || t.trendStrengthBasis === 'model_estimated_hypothesis'
  );
  checks.push({
    name: 'trend_fit_rejects_mismatched_and_honest_provenance',
    status: rejectedHot.length >= 1 && acceptedTrends.length >= 1 && trendProvenanceHonest ? 'PASS' : 'FAIL',
    detail: `RECOMMENDED/CONDITIONAL=${acceptedTrends.length}, NOT_RECOMMENDED=${rejectedHot.length}, provenanceHonest=${trendProvenanceHonest}`,
  });

  // Verify no Opportunity uses a NOT_RECOMMENDED trend
  const badTrendUse = report.contentOpportunities.filter(
    (o) => o.relevantTrend && o.relevantTrend.verdict === 'NOT_RECOMMENDED'
  );
  checks.push({
    name: 'opportunities_respect_trend_verdict',
    status: badTrendUse.length === 0 ? 'PASS' : 'FAIL',
    detail: badTrendUse.length === 0 ? '所有 Opportunity 均未使用 NOT_RECOMMENDED 趋势' : `违规引用 ${badTrendUse.length} 个不推荐趋势`,
  });

  // Verify 100% Evidence Traceability: Moments (shotId + evidenceSources), Opportunities (supportingEvidence), Stories (beatSequence)
  const invalidRefs: string[] = [];
  for (const m of report.topInterestingMoments) {
    if (!validShotIds.has(m.shotId)) invalidRefs.push(`moment:${m.id}:${m.shotId}`);
    if (!Array.isArray(m.evidenceSources) || m.evidenceSources.length === 0) {
      invalidRefs.push(`moment_no_source:${m.id}`);
    }
  }
  for (const o of report.contentOpportunities) {
    for (const ev of o.supportingEvidence) {
      if (ev.shotId && !validShotIds.has(ev.shotId)) invalidRefs.push(`opp:${o.id}:${ev.shotId}`);
    }
  }
  for (const sc of report.storyCandidates) {
    for (const b of sc.beatSequence) {
      if (b.shotId && !validShotIds.has(b.shotId)) invalidRefs.push(`story:${sc.id}:${b.shotId}`);
    }
  }
  checks.push({
    name: 'evidence_traceability_100pct',
    status: invalidRefs.length === 0 ? 'PASS' : 'FAIL',
    detail: invalidRefs.length === 0 ? '全部 Moments/Opportunities/Stories 均 100% 绑定真实 Shot 与 Phase 2 观测来源' : `溯源失败: ${invalidRefs.join(', ')}`,
  });

  // Full semantic L0-L4 + Contact Sheet 0-contamination audit across ALL A–M fields (including supportingEvidence & recommendationReasoning)
  const allAuditText = [
    ...report.topInterestingMoments.map(
      (m) => `${m.momentTitle} ${m.whyInteresting} ${m.nonObviousAngle} ${m.evidence}`
    ),
    ...report.contentValueAssessments.map(
      (c) => `${c.highValueEvidence} ${c.whyBeyondVisualQuality}`
    ),
    ...report.minedValues
      .filter((m) => !m.isHypothesis && m.evidenceLevel !== 'L3')
      .map((m) => `${m.statement} ${m.evidence}`),
    ...report.trendFits.map((t) => t.reason),
    ...report.contentOpportunities.map(
      (o) =>
        `${o.topic} ${o.angle} ${o.hook} ${o.coreValue} ${o.format} ${o.risk} ${o.supportingEvidence.map((e) => e.evidence).join(' ')}`
    ),
    ...report.storyCandidates.map(
      (s) =>
        `${s.title} ${s.angle} ${s.coreMessage} ${s.whyHumanDirectorWouldShootIt} ${s.beatSequence.map((b) => `${b.whatViewerSees} ${b.whatViewerThinks} ${b.purpose}`).join(' ')}`
    ),
    report.recommendationReasoning,
  ].join('\n');

  const csHit = CONTACT_SHEET_ARTIFACT_RE.exec(allAuditText);
  const hit = FORBIDDEN_L4_CLAIMS_RE.exec(allAuditText);
  const allowed = hit ? userGoal.includes(hit[0]) : true;
  checks.push({
    name: 'zero_contact_sheet_and_l0_l4_boundary',
    status: !csHit && (!hit || allowed) ? 'PASS' : 'FAIL',
    detail:
      !csHit && (!hit || allowed)
        ? 'Contact Sheet 污染=0，且全字段（含 supportingEvidence 与 recommendationReasoning）0 越界'
        : csHit
          ? `检测到 Contact Sheet 内部排版污染: "${csHit[0]}"`
          : `检测到越界词: "${hit?.[0]}"`,
  });

  // Verify each StoryCandidate is a multi-beat, multi-shot story (>=3 beats, >=2 distinct shots)
  const weakStories = report.storyCandidates.filter((s) => {
    const distinctShots = new Set(s.beatSequence.map((b) => b.shotId).filter(Boolean));
    return s.beatSequence.length < 3 || distinctShots.size < 2;
  });
  checks.push({
    name: 'story_candidates_multi_beat_multi_shot',
    status: weakStories.length === 0 ? 'PASS' : 'FAIL',
    detail:
      weakStories.length === 0
        ? `全部 ${report.storyCandidates.length} 套 Story 均包含 ≥3 节拍且跨 ≥2 个真实 Shot`
        : `以下 Story 节拍或镜头数不足: ${weakStories.map((s) => s.id).join(', ')}`,
  });

  const repetitionGroupsWellFormed =
    Array.isArray(report.repetitionGroups) &&
    report.repetitionGroups.every((g) => g.shotIds.length >= 2 && g.shotIds.includes(g.keepShotId));
  checks.push({
    name: 'repetition_avoidance_and_unsupported_claims_present',
    status: repetitionGroupsWellFormed && report.unsupportedClaims.length >= 1 ? 'PASS' : 'FAIL',
    detail: `repetitionGroups=${report.repetitionGroups.length} (wellFormed=${repetitionGroupsWellFormed}), unsupportedClaims=${report.unsupportedClaims.length}`,
  });

  return {
    passed: checks.every((c) => c.status === 'PASS'),
    checks,
  };
}
