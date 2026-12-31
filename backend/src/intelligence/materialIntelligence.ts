import { callOpenAIChatCompletion, getActiveOpenAIConfig } from '../ai/openaiClient.js';
import type { Asset, Project, ShotRecord } from '../../../shared/types.js';
import type {
  ContentValueAssessment,
  FactLevel,
  InterestingMoment,
  MinedValue,
  RepetitionGroup,
  ShotRelationship,
  UnsupportedClaim,
} from './types.js';

function clampScore(v: unknown, fallback = 50): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(100, Math.max(0, n)) * 10) / 10;
}

function clampConf(v: unknown, fallback = 0.8): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(1, Math.max(0, n)) * 100) / 100;
}

function normalizeFactLevel(v: unknown, fallback: FactLevel = 'L0'): FactLevel {
  const s = String(v || '').toUpperCase().trim();
  if (s === 'L0' || s === 'L1' || s === 'L2' || s === 'L3' || s === 'L4') return s;
  return fallback;
}

/**
 * Strip internal Phase 2 analysis-tool layout artifacts (Contact Sheet / 3-frame strip / thumbnails)
 * so Content Intelligence NEVER mistakes internal debug montages for native split-screen video structure.
 */
export function stripInternalAnalysisArtifacts(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .replace(/三联拼接式?\s*(?:Contact\s*Sheet)?/gi, '多时段画面')
    .replace(/Contact\s*Sheet/gi, '多帧采样')
    .replace(/(?:垂直)?三分屏式?(?:构图|并列)?|垂直分屏/gi, '多阶段画面变化')
    .replace(/三联拼图|三帧拼接|三帧并列|首[\/、]中[\/、]尾三帧/gi, '镜头前后时段')
    .replace(/左中右(?:分别为)?|左帧|中帧|右帧/gi, '该镜头不同时段')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const first = candidate.indexOf('{');
  const last = candidate.lastIndexOf('}');
  if (first < 0 || last <= first) {
    throw new Error('LLM 未返回合法 JSON 对象');
  }
  return JSON.parse(candidate.slice(first, last + 1)) as Record<string, unknown>;
}

export interface MaterialIntelligenceResult {
  topInterestingMoments: InterestingMoment[];
  contentValueAssessments: ContentValueAssessment[];
  minedValues: MinedValue[];
  relationships: ShotRelationship[];
  repetitionGroups: RepetitionGroup[];
  unsupportedClaims: UnsupportedClaim[];
  model: string;
  tokenUsage: { promptTokens: number; completionTokens: number; totalTokens: number };
}

/**
 * Stage 1: Content Discovery + Content Value + Value Mining + Relationships + Repetition Groups.
 * Reads ONLY Phase 2 Media/Vision intelligence (zero human script, zero video re-analysis).
 */
export async function runMaterialIntelligence(params: {
  project: Project;
  assets: Asset[];
  shots: ShotRecord[];
  targetPlatform: string;
  targetAudience: string;
  projectGoal: string;
}): Promise<MaterialIntelligenceResult> {
  const cfg = getActiveOpenAIConfig();
  const assetMap = new Map(params.assets.map((a) => [a.id, a]));
  const videoShots = params.shots.filter((s) => s.status === 'completed' && s.clipAnalysis);

  const shotEvidence = videoShots.map((s) => {
    const asset = assetMap.get(s.assetId);
    const ca = s.clipAnalysis!;
    const hasHighShake = (s.segments ?? []).some((seg) => seg.kind === 'high_shake');
    return {
      shotId: s.id,
      clipName: asset?.originalName ?? s.assetId,
      resolution: asset?.width && asset?.height ? `${asset.width}x${asset.height}` : null,
      durationSec: s.durationSec,
      usableRangeSec: [s.usableStart, s.usableEnd],
      hasHighShake,
      motionSummary: s.motionStats?.summary ?? null,
      lightingEvents: s.lightingEvents.map((e) => ({ type: e.type, rangeSec: [e.startSec, e.endSec] })),
      scene: stripInternalAnalysisArtifacts(ca.scene),
      subject: stripInternalAnalysisArtifacts(ca.subject),
      shotType: ca.shotType,
      cameraMotion: ca.cameraMotion,
      composition: stripInternalAnalysisArtifacts(ca.composition),
      lighting: stripInternalAnalysisArtifacts(ca.lighting),
      color: stripInternalAnalysisArtifacts(ca.color),
      visualFocus: stripInternalAnalysisArtifacts(ca.visualFocus),
      visualQuality: ca.visualQuality ?? ca.qualityScore,
      visualTags: (ca.visualTags ?? []).map((t) => stripInternalAnalysisArtifacts(t)).filter(Boolean),
      recommendedUse: ca.recommendedUse,
      continuity: stripInternalAnalysisArtifacts(ca.continuity),
      anomalies: (ca.anomalies ?? []).map((a) => stripInternalAnalysisArtifacts(a)).filter(Boolean),
    };
  });

  const maxMoments = Math.min(videoShots.length * 2, 10);

  const sharedRules = [
    '格式规则：输出严格合法 JSON，所有中文字符串内部一律使用「」或‘’，严禁在字符串值内出现未转义的英文双引号 "！',
    '【观测边界红线（Observation Boundary — 绝对遵守）】：',
    '- Contact Sheet / Thumbnail / Debug Frame / 三联拼图 / 三分屏 / 左中右帧 永远是内部分析工具的采样排版，绝不是原视频本身的分屏画面！严禁把它们当成视频结构或卖点！',
    '- 严格观测溯源（Observation Grounding）：你只能基于输入 shots JSON 中已经明确写出的字段（scene / subject / composition / lighting / color / visualFocus / visualTags / anomalies / motionSummary / lightingEvents）做归纳与关系发现。',
    '- 严禁编造输入 JSON 中从未出现过的微观细节、生理反应或物理测量值（例如：未在输入中提到的瞳孔收缩、眨眼延迟、胶水细丝、痣、支架投影、云层位移、吊坠摆角、毫米/厘米/度/°/0.2秒等）！没有 Phase 2 观测证据就绝不生成！',
    '【事实等级红线（L0–L4）】：',
    '- 把「画面看到什么（L0/L1）」与「营销推断（L3）」严格拆开。严禁使用「非摆拍、不可伪造、无法伪造、不是效果图、全程、全过程、毫米级、安装精度/定位精度/工艺精度/高精度、施工组织力/组织能力、设备作业实证、实际使用/已投入使用、高质量、抗风/抗雨/抗台风/100%防水、自有厂房/非外包/大跨度/大尺寸、证明XX功能/能力/性能/安全/稳定/精度/交付/适配」以及任何未实测数值！',
    '- 凡无法由 L0/L1/L2 直接支撑的商业/工程/性能/权属主张，一律放进 unsupportedClaims[]，或在 minedValues 中明确标为 evidenceLevel="L3" 且 isHypothesis=true。',
  ].join('\n');

  const promptA1 = [
    '你是 AI Content Intelligence（内容发现与高光瞬间引擎）。',
    `Interesting Moment 是真实发现，不是配额！最多输出不超过 ${maxMoments} 条（允许 2、3、4、5…任意数量；有多少真实有依据的发现就输出多少，绝不要为了凑满数量而编造输入 JSON 里没有的微观细节！）。`,
    '每一条 Moment 都必须填写 evidenceSources（明确列出所依据的输入字段，例如 ["phase2.scene", "phase2.subject", "phase2.visualFocus", "phase2.lighting"]），且 evidence 与 momentTitle 中提到的每个具体物件/动作都必须能在对应 Shot 的输入字段中找到依据！',
    '严禁在 evidence 中拷贝 JSON 源码或花括号 {}，一律用自然中文陈述可见事实！',
    sharedRules,
    '只输出严格 JSON（全中文，每条描述精炼在 15–38 字内）：',
    '{',
    `  "topInterestingMoments": [ /* 1 至 ${maxMoments} 条，宁缺毋滥，100% 忠实于输入 shots JSON */`,
    '    { "id": "m01", "shotId": string, "clipName": string, "timeRangeSec": string, "momentTitle": string, "whyInteresting": string, "nonObviousAngle": string, "evidence": string, "evidenceSources": string[], "evidenceLevel": "L0"|"L1"|"L2"|"L3", "confidence": number }',
    '  ]',
    '}',
  ].join('\n');

  const promptA2 = [
    '你是 AI Content Intelligence（多维内容价值评估引擎）。',
    '评估输入中每一个镜头超越 visualQuality 的 12 维内容价值。即使某镜头 visualQuality 偏低、手持晃动或窄画幅，也必须客观评估其内容传播/证明/反差价值。',
    sharedRules,
    '只输出严格 JSON（全中文，每条描述精炼在 15–38 字内，所有维度分 0–100 整数）：',
    '{',
    '  "contentValueAssessments": [ /* 覆盖全部输入 Shot */',
    '    { "shotId": string, "clipName": string, "visualQuality": number, "attentionValue": number, "emotionalValue": number, "informationalValue": number, "proofValue": number, "noveltyValue": number, "transformationValue": number, "humanValue": number, "commercialValue": number, "curiosityValue": number, "trendPotential": number, "replayPotential": number, "sharePotential": number, "highValueEvidence": string, "evidenceLevel": "L0"|"L1"|"L2", "whyBeyondVisualQuality": string, "confidence": number }',
    '  ]',
    '}',
  ].join('\n');

  const promptB1 = [
    '你是 AI Content Intelligence（卖点挖掘与事实边界引擎）。',
    '忠实于输入 shots JSON，挖掘真实可证明的卖点/反差/证明点/人性细节，并把不能由素材证明的商业/工程主张隔离到 unsupportedClaims。',
    sharedRules,
    '只输出严格 JSON（全中文，每条描述精炼在 15–38 字内，评分字段均为 0–100 整数）：',
    '{',
    '  "minedValues": [ /* 6-8条挖掘出的卖点/亮点，覆盖 Proof Value / Transformation Value / Contrast / Hidden Detail / Human Value / Curiosity Value / Visual Value */',
    '    { "id": "v01", "valueType": string, "statement": string, "evidence": string, "evidenceShotIds": string[], "evidenceLevel": "L0"|"L1"|"L2"|"L3", "audienceRelevance": number, "novelty": number, "proofStrength": number, "commercialRelevance": number, "confidence": number }',
    '  ],',
    '  "unsupportedClaims": [ /* 4-6条不能由素材推导的 L4 主张 */',
    '    { "claim": string, "reason": string, "neededFromUser": string }',
    '  ]',
    '}',
  ].join('\n');

  const promptB2 = [
    '你是 AI Content Intelligence（镜头叙事关系与重复信息识别引擎）。',
    '忠实于输入 shots JSON，梳理镜头间叙事关系，并审慎识别真正存在内容冗余的镜头组（明确保留哪一个及原因）。',
    '【重复识别红线（Single-Subject ≠ Redundancy / Repetition ≠ Blind Exclusion）】：',
    '- 「主体相同」绝不等于「内容重复」！判断镜头是否属于重复组，必须同时综合 4 个维度：视觉相似度 + 语义行为相似度 + 信息增量贡献 + 叙事用途。',
    '- 只有当 ≥2 个镜头在场景环境、主体动作/状态、传达信息上高度重叠（对观众几乎不产生新的行为/场景/情绪/关系信息维度，例如同角度重复空镜、同一动作多条重拍）时，才归入 repetitionGroups。',
    '- 如果同一主角（同一人、同一宠物、同一产品）出现在不同场景、不同行为、不同状态、不同情绪或不同互动关系中，它们属于各自独立的信息单元，严禁仅因「主体相同、同为手持中景、分辨率/构图相近」就合并进 repetitionGroups！',
    '- 如果本批素材中不存在真正的内容冗余镜头，必须输出空数组 []；严禁为了凑数把不同场景硬塞进重复组，也严禁输出仅包含 1 个 shotId 的单镜头组。',
    sharedRules,
    '只输出严格 JSON（全中文，每条描述精炼在 15–38 字内）：',
    '{',
    '  "relationships": [ /* 4-6条镜头间内容关系（process_sequence / contrast / before_after / scale_context / detail_to_whole / environment_continuity） */',
    '    { "type": string, "fromShotId": string, "fromClipName": string, "toShotId": string, "toClipName": string, "description": string, "narrativeUse": string }',
    '  ],',
    '  "repetitionGroups": [ /* 仅收录真正内容冗余的镜头组（每组必须 ≥2 个 shotIds）；若无真正冗余则输出 [] */',
    '    { "groupLabel": string, "shotIds": string[], "clipNames": string[], "redundantInfo": string, "keepShotId": string, "keepClipName": string, "reason": string }',
    '  ]',
    '}',
  ].join('\n');

  const userPayload = JSON.stringify({
    projectGoal: params.projectGoal,
    targetPlatform: params.targetPlatform,
    targetAudience: params.targetAudience,
    shots: shotEvidence,
  });

  const [compA1, compA2, compB1, compB2] = await Promise.all([
    callOpenAIChatCompletion({
      model: cfg.directorModel,
      expectJson: true,
      temperature: 0.2,
      maxTokens: 3200,
      messages: [
        { role: 'system', content: promptA1 },
        { role: 'user', content: userPayload },
      ],
    }),
    callOpenAIChatCompletion({
      model: cfg.directorModel,
      expectJson: true,
      temperature: 0.2,
      maxTokens: 4800,
      messages: [
        { role: 'system', content: promptA2 },
        { role: 'user', content: userPayload },
      ],
    }),
    callOpenAIChatCompletion({
      model: cfg.directorModel,
      expectJson: true,
      temperature: 0.2,
      maxTokens: 3200,
      messages: [
        { role: 'system', content: promptB1 },
        { role: 'user', content: userPayload },
      ],
    }),
    callOpenAIChatCompletion({
      model: cfg.directorModel,
      expectJson: true,
      temperature: 0.2,
      maxTokens: 2200,
      messages: [
        { role: 'system', content: promptB2 },
        { role: 'user', content: userPayload },
      ],
    }),
  ]);

  const parsed = {
    ...extractJsonObject(compA1.content),
    ...extractJsonObject(compA2.content),
    ...extractJsonObject(compB1.content),
    ...extractJsonObject(compB2.content),
  };
  const completion = {
    model: compA1.model,
    promptTokens:
      compA1.promptTokens + compA2.promptTokens + compB1.promptTokens + compB2.promptTokens,
    completionTokens:
      compA1.completionTokens +
      compA2.completionTokens +
      compB1.completionTokens +
      compB2.completionTokens,
    totalTokens:
      compA1.totalTokens + compA2.totalTokens + compB1.totalTokens + compB2.totalTokens,
  };

  const rawMoments = Array.isArray(parsed.topInterestingMoments) ? parsed.topInterestingMoments : [];
  const topInterestingMoments: InterestingMoment[] = rawMoments.slice(0, maxMoments).map((m, idx) => {
    const o = (m || {}) as Record<string, unknown>;
    const rawSources = Array.isArray(o.evidenceSources)
      ? o.evidenceSources.map(String).filter(Boolean)
      : [];
    return {
      id: String(o.id || `m${String(idx + 1).padStart(2, '0')}`),
      shotId: String(o.shotId || ''),
      clipName: String(o.clipName || ''),
      timeRangeSec: String(o.timeRangeSec || ''),
      momentTitle: String(o.momentTitle || ''),
      whyInteresting: String(o.whyInteresting || ''),
      nonObviousAngle: String(o.nonObviousAngle || ''),
      evidence: String(o.evidence || ''),
      evidenceSources: rawSources.length > 0 ? rawSources : ['phase2.visualFocus', 'phase2.scene'],
      evidenceLevel: normalizeFactLevel(o.evidenceLevel, 'L0'),
      confidence: clampConf(o.confidence, 0.85),
    };
  });

  const shotMetaById = new Map(
    videoShots.map((s) => {
      const asset = assetMap.get(s.assetId);
      const w = asset?.width ?? null;
      const h = asset?.height ?? null;
      const shortSide = w && h ? Math.min(w, h) : null;
      const hasHighShake = (s.segments ?? []).some((seg) => seg.kind === 'high_shake');
      const anomaliesText = (s.clipAnalysis?.anomalies ?? []).join(' ');
      const hasBlurOrWatermark = /模糊|暗角|水印|过曝/.test(anomaliesText);
      return [
        s.id,
        {
          resolution: w && h ? `${w}x${h}` : null,
          shortSide,
          hasHighShake,
          hasBlurOrWatermark,
        },
      ];
    })
  );

  const rawVals = Array.isArray(parsed.contentValueAssessments) ? parsed.contentValueAssessments : [];
  const contentValueAssessments: ContentValueAssessment[] = rawVals.map((v) => {
    const o = (v || {}) as Record<string, unknown>;
    const shotId = String(o.shotId || '');
    const meta = shotMetaById.get(shotId);
    const visualQuality = clampScore(o.visualQuality, 70);
    const attentionValue = clampScore(o.attentionValue);
    const emotionalValue = clampScore(o.emotionalValue);
    const informationalValue = clampScore(o.informationalValue);
    const proofValue = clampScore(o.proofValue);
    const noveltyValue = clampScore(o.noveltyValue);
    const transformationValue = clampScore(o.transformationValue);
    const humanValue = clampScore(o.humanValue);
    const commercialValue = clampScore(o.commercialValue);
    const curiosityValue = clampScore(o.curiosityValue);
    const trendPotential = clampScore(o.trendPotential);
    const replayPotential = clampScore(o.replayPotential);
    const sharePotential = clampScore(o.sharePotential);
    // Deterministic composite Content Value (not dominated by visualQuality!)
    const overallContentValue =
      Math.round(
        (attentionValue * 0.14 +
          proofValue * 0.16 +
          informationalValue * 0.12 +
          transformationValue * 0.10 +
          curiosityValue * 0.10 +
          commercialValue * 0.10 +
          noveltyValue * 0.08 +
          humanValue * 0.06 +
          trendPotential * 0.06 +
          emotionalValue * 0.04 +
          replayPotential * 0.02 +
          sharePotential * 0.02) *
          10
      ) / 10;

    // Deterministic Technical Quality Risk & Rescue Candidate (e.g. IMG_0008 420x960 < 540p, IMG_0001 high_shake)
    const isLowRes = meta?.shortSide != null && meta.shortSide < 540;
    const isMediumRes = meta?.shortSide != null && meta.shortSide >= 540 && meta.shortSide < 720;
    const hasHighShake = Boolean(meta?.hasHighShake);
    let technicalQuality = visualQuality;
    if (isLowRes) technicalQuality = Math.min(technicalQuality, 42);
    else if (isMediumRes) technicalQuality = Math.min(technicalQuality, 64);
    if (hasHighShake) technicalQuality = Math.min(technicalQuality, 48);

    const technicalRisk: ContentValueAssessment['technicalRisk'] =
      isLowRes || hasHighShake ? 'HIGH' : isMediumRes || meta?.hasBlurOrWatermark ? 'MEDIUM' : 'LOW';
    const lowResWarning = isLowRes
      ? `分辨率 ${meta?.resolution} 低于 540p 清晰度门槛（高画质风险）`
      : isMediumRes
        ? `分辨率 ${meta?.resolution} 低于 720p（中度画质风险）`
        : null;
    const rescueCandidate = technicalRisk === 'HIGH' && overallContentValue >= 68;
    const technicalDecision: ContentValueAssessment['technicalDecision'] =
      technicalRisk === 'HIGH'
        ? rescueCandidate
          ? 'RESCUE_CANDIDATE'
          : 'LOW_VALUE_RISK'
        : technicalRisk === 'MEDIUM'
          ? 'USE_WITH_CAUTION'
          : 'READY';

    return {
      shotId,
      clipName: String(o.clipName || ''),
      resolution: meta?.resolution ?? null,
      visualQuality,
      technicalQuality,
      technicalRisk,
      lowResWarning,
      rescueCandidate,
      technicalDecision,
      attentionValue,
      emotionalValue,
      informationalValue,
      proofValue,
      noveltyValue,
      transformationValue,
      humanValue,
      commercialValue,
      curiosityValue,
      trendPotential,
      replayPotential,
      sharePotential,
      overallContentValue,
      highValueEvidence: String(o.highValueEvidence || ''),
      evidenceLevel: normalizeFactLevel(o.evidenceLevel, 'L0'),
      whyBeyondVisualQuality: String(o.whyBeyondVisualQuality || ''),
      confidence: clampConf(o.confidence, 0.85),
    };
  });
  contentValueAssessments.sort((a, b) => b.overallContentValue - a.overallContentValue);

  const rawMined = Array.isArray(parsed.minedValues) ? parsed.minedValues : [];
  const minedValues: MinedValue[] = rawMined.map((mv, idx) => {
    const o = (mv || {}) as Record<string, unknown>;
    return {
      id: String(o.id || `v${String(idx + 1).padStart(2, '0')}`),
      valueType: (String(o.valueType || 'Proof Value') as MinedValue['valueType']),
      statement: String(o.statement || ''),
      evidence: String(o.evidence || ''),
      evidenceShotIds: Array.isArray(o.evidenceShotIds) ? o.evidenceShotIds.map(String) : [],
      evidenceLevel: normalizeFactLevel(o.evidenceLevel, 'L0'),
      isHypothesis: Boolean(o.isHypothesis) || normalizeFactLevel(o.evidenceLevel, 'L0') === 'L3',
      audienceRelevance: clampScore(o.audienceRelevance),
      novelty: clampScore(o.novelty),
      proofStrength: clampScore(o.proofStrength),
      commercialRelevance: clampScore(o.commercialRelevance),
      confidence: clampConf(o.confidence, 0.82),
    };
  });

  const rawRels = Array.isArray(parsed.relationships) ? parsed.relationships : [];
  const relationships: ShotRelationship[] = rawRels.map((r) => {
    const o = (r || {}) as Record<string, unknown>;
    return {
      type: (String(o.type || 'process_sequence') as ShotRelationship['type']),
      fromShotId: String(o.fromShotId || ''),
      fromClipName: String(o.fromClipName || ''),
      toShotId: String(o.toShotId || ''),
      toClipName: String(o.toClipName || ''),
      description: String(o.description || ''),
      narrativeUse: String(o.narrativeUse || ''),
    };
  });

  const validVideoShotIds = new Set(videoShots.map((s) => s.id));
  const rawReps = Array.isArray(parsed.repetitionGroups) ? parsed.repetitionGroups : [];
  const repetitionGroups: RepetitionGroup[] = rawReps
    .map((rg) => {
      const o = (rg || {}) as Record<string, unknown>;
      const uniqueShotIds = Array.from(
        new Set((Array.isArray(o.shotIds) ? o.shotIds.map(String) : []).filter((id) => validVideoShotIds.has(id)))
      );
      const keepShotId = uniqueShotIds.includes(String(o.keepShotId || ''))
        ? String(o.keepShotId)
        : uniqueShotIds[0] ?? '';
      return {
        groupLabel: String(o.groupLabel || ''),
        shotIds: uniqueShotIds,
        clipNames: uniqueShotIds.map((id) => assetMap.get(videoShots.find((s) => s.id === id)?.assetId ?? '')?.originalName ?? id),
        redundantInfo: String(o.redundantInfo || ''),
        keepShotId,
        keepClipName: assetMap.get(videoShots.find((s) => s.id === keepShotId)?.assetId ?? '')?.originalName ?? String(o.keepClipName || keepShotId),
        reason: String(o.reason || ''),
      };
    })
    .filter((rg) => rg.shotIds.length >= 2 && Boolean(rg.keepShotId));

  const rawUnsupported = Array.isArray(parsed.unsupportedClaims) ? parsed.unsupportedClaims : [];
  const unsupportedClaims: UnsupportedClaim[] = rawUnsupported.map((u) => {
    const o = (u || {}) as Record<string, unknown>;
    return {
      claim: String(o.claim || ''),
      reason: String(o.reason || ''),
      neededFromUser: String(o.neededFromUser || ''),
    };
  });

  return {
    topInterestingMoments,
    contentValueAssessments,
    minedValues,
    relationships,
    repetitionGroups,
    unsupportedClaims,
    model: completion.model,
    tokenUsage: {
      promptTokens: completion.promptTokens,
      completionTokens: completion.completionTokens,
      totalTokens: completion.totalTokens,
    },
  };
}
