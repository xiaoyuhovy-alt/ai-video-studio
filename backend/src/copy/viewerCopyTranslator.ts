import { callOpenAIChatCompletion, getActiveOpenAIConfig } from '../ai/openaiClient.js';
import { extractJsonObject } from '../intelligence/materialIntelligence.js';
import type {
  CopySkipReason,
  Stage1CollectionResult,
} from './types.js';

export interface TranslatedCandidateOutput {
  candidateId: string;
  shouldRender: boolean;
  text: string | null;
  purpose: string;
  informationGainRationale: string;
  skipReason: CopySkipReason | null;
}

export interface TranslationPassResult {
  model: string;
  tokenUsage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  items: TranslatedCandidateOutput[];
}

/**
 * Stage 2 (v1.1): Controlled Single-Pass Viewer Translation (qwen-plus-2025-12-01).
 * STRICT SEPARATION:
 * - LLM ONLY receives `allowedFacts` (sole legal factual source) + abstract `purpose` (non-evidence)
 * - LLM NEVER receives `beatPurpose` (shot.reason) so it CANNOT leak unapproved facts from purpose into Copy!
 * - LLM also receives `[sourceStart, sourceEnd]` vs `evidenceTimeRangeSec` and MUST output
 *   `SEGMENT_GROUNDING_UNCERTAIN` if an instantaneous fact in `allowedFacts` cannot be verified inside the slice.
 */
export async function translateCandidatesToViewerCopy(
  stage1: Stage1CollectionResult
): Promise<TranslationPassResult> {
  const cfg = getActiveOpenAIConfig();
  if (stage1.candidates.length === 0) {
    return {
      model: cfg.directorModel,
      tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      items: [],
    };
  }

  const systemPrompt = [
    '你是 Viewer-Facing Copy Translator（面向观众的信息转译器，不是导演，也不是营销夸张写手）。',
    '任务：在严格保持事实等级（L0–L3）与 6B 实际切片区间 [sourceStart, sourceEnd] 事实边界的前提下，把每个候选的 allowedFacts 转译为自然、克制、简洁的中文观众短句；或在无法证明发生于该片段 / 画面已自足时诚实跳过。',
    '',
    '【绝对铁律 — Grounding & Fact Isolation】：',
    '1. 所有事实性表达【只能】来自 allowedFacts！purpose 仅用于理解该镜的叙事角色，绝不是事实来源，严禁从 purpose 或常识推导任何未出现在 allowedFacts 中的物件、动作或地点（例如 allowedFacts 没写“岸边的砖/上岸”，就绝对不能写“踏上岸边的砖”）！',
    '2. 片段边界核查：如果某条非 Hook 候选的实际切片 [sourceStart, sourceEnd] 远短于 evidenceTimeRangeSec，且 allowedFacts 描述的是一个无法确认是否落在该切片内的瞬间动作/多阶段过程，必须诚实跳过：shouldRender=false, text=null, skipReason="SEGMENT_GROUNDING_UNCERTAIN"！',
    '3. 若某镜头画面本身已完全说明一切（写字只是复述画面），输出 shouldRender=false, text=null, skipReason="NO_INFORMATION_GAIN"。',
    '4. 严禁添加新事实、新数字、新因果、新时间词（禁止「立刻」「马上」「回到」「随后」「全程」「一步步」）、营销夸张词（「太聪明了」「听懂指令」「行业领先」「震撼」「惊艳」）、自创 CTA（「联系我们」「私信」「点击」「关注」「购买」）或任何排版样式指令。',
    '5. 每个输入 candidateId 必须一一对应输出 1 条记录，只输出严格合法 JSON（禁止 markdown 解释与未转义英文双引号 "）。',
    '',
    '{',
    '  "items": [',
    '    {',
    '      "candidateId": string,',
    '      "shouldRender": boolean,',
    '      "text": string | null,',
    '      "purpose": string,',
    '      "informationGainRationale": string,',
    '      "skipReason": "NO_INFORMATION_GAIN" | "SEGMENT_GROUNDING_UNCERTAIN" | "DUPLICATE_INFORMATION" | "SEMANTIC_DRIFT_RISK" | null',
    '    }',
    '  ]',
    '}',
  ].join('\n');

  // Strictly isolated payload: allowedFacts ONLY (beatPurpose / shot.reason is NOT passed to LLM!)
  const userPayload = JSON.stringify({
    approvedStrategyContext: stage1.approvedStrategyContext,
    forbiddenCopyPhrases: stage1.inheritedForbiddenCopyPhrases,
    unsupportedClaimsDoNotImply: stage1.inheritedUnsupportedClaims,
    candidates: stage1.candidates.map((c) => ({
      candidateId: c.candidateId,
      role: c.role,
      targetShotId: c.targetShotId,
      beatIndex: c.beatIndex,
      selectedSegmentSec: [c.sourceStart, c.sourceEnd],
      shotDurationSec: c.shotDurationSec,
      evidenceTimeRangeSec: c.evidenceTimeRangeSec,
      segmentCoverageRatio: c.segmentCoverageRatio,
      allowedFacts: c.allowedFacts,
      purpose_NON_EVIDENCE: c.purpose,
      factLevel: c.factLevel,
    })),
  });

  const completion = await callOpenAIChatCompletion({
    model: cfg.directorModel,
    expectJson: true,
    temperature: 0.15,
    maxTokens: 1600,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPayload },
    ],
  });

  const parsed = extractJsonObject(completion.content);
  const rawItems = Array.isArray(parsed.items) ? parsed.items : [];

  const byId = new Map<string, TranslatedCandidateOutput>();
  for (const raw of rawItems) {
    const o = (raw || {}) as Record<string, unknown>;
    const cid = String(o.candidateId || '').trim();
    if (!cid) continue;
    const shouldRender = Boolean(o.shouldRender) && typeof o.text === 'string' && o.text.trim().length > 0;
    const skipRaw = o.skipReason ? String(o.skipReason).trim() : null;
    const validSkip: CopySkipReason | null =
      skipRaw === 'NO_INFORMATION_GAIN' ||
      skipRaw === 'SEGMENT_GROUNDING_UNCERTAIN' ||
      skipRaw === 'DUPLICATE_INFORMATION' ||
      skipRaw === 'SEMANTIC_DRIFT_RISK'
        ? skipRaw
        : shouldRender
          ? null
          : 'NO_INFORMATION_GAIN';
    byId.set(cid, {
      candidateId: cid,
      shouldRender,
      text: shouldRender ? String(o.text).trim() : null,
      purpose: String(o.purpose || '').trim(),
      informationGainRationale: String(o.informationGainRationale || '').trim(),
      skipReason: shouldRender ? null : validSkip,
    });
  }

  const items: TranslatedCandidateOutput[] = stage1.candidates.map((c) => {
    const found = byId.get(c.candidateId);
    if (found) return found;
    return {
      candidateId: c.candidateId,
      shouldRender: false,
      text: null,
      purpose: c.purpose,
      informationGainRationale: 'Translator omitted candidate; deterministically skipped.',
      skipReason: 'NO_APPROVED_SOURCE',
    };
  });

  return {
    model: completion.model,
    tokenUsage: {
      promptTokens: completion.promptTokens,
      completionTokens: completion.completionTokens,
      totalTokens: completion.totalTokens,
    },
    items,
  };
}
