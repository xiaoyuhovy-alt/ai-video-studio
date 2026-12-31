import { callOpenAIChatCompletion, getActiveOpenAIConfig } from '../ai/openaiClient.js';
import { extractJsonObject } from './materialIntelligence.js';
import type {
  ContentValueAssessment,
  MinedValue,
  TrendFitAssessment,
  TrendFitVerdict,
  TrendSignalInput,
} from './types.js';

function clampScore(v: unknown, fallback = 40): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(100, Math.max(0, n)) * 10) / 10;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Deterministic Trend Fit & Opportunity Score calculator:
 * Enforces Trend Intelligence != Trend Chasing.
 * Even if a trend has trendStrength=95, if materialFit < 50 OR proofAvailability < 45,
 * it is deterministically marked NOT_RECOMMENDED.
 */
export function computeDeterministicTrendFit(params: {
  trend: TrendSignalInput;
  materialFit: number;
  audienceFit: number;
  commercialFit: number;
  proofAvailability: number;
  formatFit: number;
  timingFit: number;
  reason: string;
  matchingShotIds: string[];
}): TrendFitAssessment {
  const { trend } = params;
  const saturationPenalty = trend.saturationRisk * 0.15;

  const trendFitScore = round1(
    Math.max(
      0,
      Math.min(
        100,
        params.materialFit * 0.30 +
          params.proofAvailability * 0.22 +
          params.audienceFit * 0.18 +
          params.commercialFit * 0.14 +
          params.formatFit * 0.10 +
          params.timingFit * 0.06
      )
    )
  );

  const opportunityScore = round1(
    Math.max(
      0,
      Math.min(100, trendFitScore * 0.72 + trend.trendStrength * 0.28 - saturationPenalty)
    )
  );

  // Hard anti-trend-chasing guardrails
  let verdict: TrendFitVerdict = 'RECOMMENDED';
  if (params.materialFit < 50 || params.proofAvailability < 45 || trendFitScore < 55) {
    verdict = 'NOT_RECOMMENDED';
  } else if (trendFitScore < 70 || trend.saturationRisk >= 80) {
    verdict = 'CONDITIONAL';
  }

  const trendSource = trend.trendSource ?? 'model_estimate';
  const trendStrengthBasis =
    trend.trendStrengthBasis ??
    (trendSource === 'external_api' ? 'external_verified' : 'model_estimated_hypothesis');
  const trendEvidence =
    trend.trendEvidence ??
    (trendSource === 'external_api'
      ? '来自外部趋势 API 实时数据'
      : '无外部实时趋势 API 证据（先验假设/模型估计，非实时市场数据）');
  const trendTimeWindow =
    trend.trendTimeWindow ??
    (trendSource === 'external_api' ? '实时时间窗' : '未绑定实时时间窗（先验假设）');
  const trendConfidence =
    typeof trend.trendConfidence === 'number'
      ? Math.round(Math.min(1, Math.max(0, trend.trendConfidence)) * 100) / 100
      : trendSource === 'external_api'
        ? 0.85
        : 0.55;

  return {
    trendId: trend.id,
    trendTitle: trend.title,
    category: trend.category,
    platform: trend.platform,
    trendStrength: trend.trendStrength,
    trendSource,
    trendStrengthBasis,
    trendEvidence,
    trendTimeWindow,
    trendConfidence,
    materialFit: params.materialFit,
    audienceFit: params.audienceFit,
    commercialFit: params.commercialFit,
    proofAvailability: params.proofAvailability,
    formatFit: params.formatFit,
    timingFit: params.timingFit,
    saturationRisk: trend.saturationRisk,
    trendFitScore,
    opportunityScore,
    verdict,
    reason: params.reason,
    matchingShotIds: params.matchingShotIds,
  };
}

/**
 * Stage 2: Trend Intelligence × Material Fit Evaluator.
 * LLM assesses qualitative alignment with real footage; deterministic TypeScript computes final scores & NOT_RECOMMENDED verdicts.
 */
export async function evaluateTrendFit(params: {
  trends: TrendSignalInput[];
  contentValues: ContentValueAssessment[];
  minedValues: MinedValue[];
  targetPlatform: string;
  targetAudience: string;
  projectGoal: string;
}): Promise<{
  trendFits: TrendFitAssessment[];
  model: string;
  tokenUsage: { promptTokens: number; completionTokens: number; totalTokens: number };
}> {
  const cfg = getActiveOpenAIConfig();

  const systemPrompt = [
    '你是 Trend Fit 评估器。你的职责不是盲目追热点，而是冷静判断每个外部趋势是否真的适合当前这批真实素材、受众和商业目标。',
    '核心铁律：',
    '1. 某个趋势即使很火（trendStrength 高），只要当前素材缺乏对应画面证据（如没有人物搞笑表演、没有极端天气测试、没有变装素材），materialFit 和 proofAvailability 必须给低分（<40），并在 reason 中直白说明“很火但不适合这批素材”。',
    '2. 严禁硬凑不匹配的趋势。',
    '3. 事实边界红线：在 reason 中只陈述画面可见事实（如焊接弧光、多人铺膜、户外成品车棚），严禁使用「非摆拍」「不可伪造」「安装精度」「全过程」「证明能力」「性能」等越界断言！',
    '4. 只输出严格 JSON：',
    '{ "assessments": [{ "trendId": string, "materialFit": 0-100, "audienceFit": 0-100, "commercialFit": 0-100, "proofAvailability": 0-100, "formatFit": 0-100, "timingFit": 0-100, "matchingShotIds": string[], "reason": string }] }',
  ].join('\n');

  const completion = await callOpenAIChatCompletion({
    model: cfg.directorModel,
    expectJson: true,
    temperature: 0.1,
    maxTokens: 2800,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: JSON.stringify({
          projectGoal: params.projectGoal,
          targetPlatform: params.targetPlatform,
          targetAudience: params.targetAudience,
          availableShotsSummary: params.contentValues.map((c) => ({
            shotId: c.shotId,
            clipName: c.clipName,
            overallContentValue: c.overallContentValue,
            highValueEvidence: c.highValueEvidence,
          })),
          minedValuesSummary: params.minedValues.map((m) => ({
            valueType: m.valueType,
            statement: m.statement,
            evidenceShotIds: m.evidenceShotIds,
          })),
          trendsToEvaluate: params.trends,
        }),
      },
    ],
  });

  const parsed = extractJsonObject(completion.content);
  const rawList = Array.isArray(parsed.assessments) ? parsed.assessments : [];
  const rawById = new Map<string, Record<string, unknown>>();
  for (const item of rawList) {
    const o = (item || {}) as Record<string, unknown>;
    if (o.trendId) rawById.set(String(o.trendId), o);
  }

  const trendFits = params.trends.map((trend) => {
    const raw = rawById.get(trend.id) ?? {};
    return computeDeterministicTrendFit({
      trend,
      materialFit: clampScore(raw.materialFit, 30),
      audienceFit: clampScore(raw.audienceFit, 40),
      commercialFit: clampScore(raw.commercialFit, 40),
      proofAvailability: clampScore(raw.proofAvailability, 30),
      formatFit: clampScore(raw.formatFit, 40),
      timingFit: clampScore(raw.timingFit, 60),
      reason: String(raw.reason || '未提供匹配说明'),
      matchingShotIds: Array.isArray(raw.matchingShotIds) ? raw.matchingShotIds.map(String) : [],
    });
  });

  trendFits.sort((a, b) => b.opportunityScore - a.opportunityScore);

  return {
    trendFits,
    model: completion.model,
    tokenUsage: {
      promptTokens: completion.promptTokens,
      completionTokens: completion.completionTokens,
      totalTokens: completion.totalTokens,
    },
  };
}
