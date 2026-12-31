import { callOpenAIChatCompletion, getActiveOpenAIConfig } from '../ai/openaiClient.js';
import { extractJsonObject } from '../intelligence/materialIntelligence.js';
import type {
  AtomicFactRef,
  AtomicVsCompositeWinnerKind,
  CompositeOpportunity,
  CompositeRelationType,
  OpportunityRankingDecision,
} from './synthesisTypes.js';
import type { HumanMotivation, InputSourceKind } from './types.js';

const VALID_RELATIONS = new Set<CompositeRelationType>([
  'capability_accumulation',
  'contrast',
  'transformation',
  'progression',
  'before_after',
  'cross_context_consistency',
  'cause_effect',
  'hidden_trait_discovery',
  'multi_proof',
  'narrative_sequence',
]);

const VALID_MOTIVATIONS = new Set<HumanMotivation>([
  'curiosity',
  'surprise',
  'contrast',
  'emotion',
  'identification',
  'desire',
  'utility',
  'status_identity',
  'participation',
  'voyeurism',
  'comparison',
]);

/**
 * Deterministic guard against literary pseudo-emergence, fabricated timelines,
 * fabricated causality, and unverified superlatives/L4 claims.
 */
const PSEUDO_EMERGENCE_OR_LEAK_RE =
  /静默对话|三种静谧|城市孤独|存在张力|生活哲学|时间诗学|第一次|最聪明|胆子大|特别黏人|克服恐惧|抗台风|毫米级|自有厂房|没拆一片瓦|同一天.{0,6}(?:先|去|回)|因此能够|所以.{0,6}稳固/i;

export interface EmergencePocInput {
  caseId: string;
  domainLabel: string;
  sourceKind: InputSourceKind;
  syntheticNote?: string | null;
  /** Optional L2_HUMAN_ATTESTED real-world context known to the human but invisible in pixels */
  humanContext?: string[];
  atomicFacts: AtomicFactRef[];
  unsupportedClaims?: string[];
}

export interface EmergencePocResult {
  caseId: string;
  domainLabel: string;
  sourceKind: InputSourceKind;
  syntheticNote: string | null;
  model: string;
  tokenUsage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  eligibleComposites: CompositeOpportunity[];
  rejectedSyntheses: Array<{
    attemptedRelation: CompositeRelationType;
    atomicIds: string[];
    rejectionReason: string;
    rejectedBy: 'llm_synthesis_guard' | 'deterministic_anti_pseudo_guard';
  }>;
  rankingDecision: OpportunityRankingDecision;
  emergenceVerdict: 'TRUE_EMERGENCE_FOUND' | 'NO_ELIGIBLE_COMPOSITE';
}

function normalizeRelation(v: unknown): CompositeRelationType {
  const s = String(v || '').toLowerCase().trim() as CompositeRelationType;
  return VALID_RELATIONS.has(s) ? s : 'multi_proof';
}

function normalizeMotivations(raw: unknown): HumanMotivation[] {
  if (!Array.isArray(raw)) return ['curiosity'];
  const list = raw
    .map((x) => String(x || '').toLowerCase().trim() as HumanMotivation)
    .filter((x) => VALID_MOTIVATIONS.has(x));
  return list.length > 0 ? Array.from(new Set(list)) : ['curiosity'];
}

/**
 * Minimal Opportunity Synthesis POC:
 * Tests ONLY one question: Can the system reliably distinguish
 * TRUE EMERGENCE (Facts -> Verifiable Relation -> New Proposition -> Extra Reward)
 * from PSEUDO-COMBINATION (unrelated clips stitched with literary fluff, or redundant angles of one static object)?
 */
export async function runOpportunitySynthesisPoc(
  input: EmergencePocInput
): Promise<EmergencePocResult> {
  const cfg = getActiveOpenAIConfig();
  const factById = new Map(input.atomicFacts.map((f) => [f.atomicId, f]));

  const systemPrompt = [
    '你是 Opportunity Synthesis Verifier（真涌现 vs 伪组合判别器）。',
    '你只做一件事：判断输入的多个 Atomic Facts 之间，是否存在真正可验证的关系，从而涌现出「单镜无法表达的新命题 + 额外观众回报」；如果不存在，必须诚实拒绝组合（输出 eligibleComposites: []）！',
    '',
    '【铁律 — 真涌现 vs 伪组合判准】：',
    '1. 「镜头 A + 镜头 B + 镜头 C」绝不等于 Composite Opportunity！',
    '2. 只有同时满足以下 5 条，才允许进入 eligibleComposites：',
    '   (a) 组合 ≥2 个真实且互不冗余的 Atomic Facts；',
    '   (b) 形成 10 类合法关系之一（capability_accumulation / contrast / transformation / progression / before_after / cross_context_consistency / cause_effect / hidden_trait_discovery / multi_proof / narrative_sequence），且满足该关系的严格证据前提；',
    '   (c) 产生单镜无法表达的明确新命题（newProposition）；',
    '   (d) 观众因此多获得具体的新认知、反差、信任或情绪回报（extraAudienceReward）；',
    '   (e) 零脑补：严禁编造「同一天时间线」「第一次」「胆子大」「聪明」「同一物理对象 Before/After」「伪因果」，严禁用抽象文学修辞（如「现代城市的三种静谧」「静默对话」「生活哲学」）把无关镜头硬凑成意义！',
    '3. 关于 humanContext（人类现实世界上下文，L2_HUMAN_ATTESTED）：',
    '   - 若输入提供了 humanContext，它代表用户声明的画面外真实背景（例如「属于同一家公司的车间实拍与户外完工案例」），可以作为合法的 L2 桥梁连接原本孤立的镜头（如构成 multi_proof）。',
    '   - 但严禁超范围外推！例如用户仅声明「是我们公司的车间加工与户外完工案例」，依然绝不能推导出「是同一座物理车棚从生产到安装的完整过程」「因此抗风能力强」「因此施工质量很好」——这些超出 humanContext 字面范围的主张必须继续放入 rejectedSyntheses！',
    '4. 以下情况必须坚决放入 rejectedSyntheses，且 eligibleComposites 为空 []：',
    '   - 多个镜头主体互不相关（如路人 + 停放的汽车 + 桌上水瓶）→ 严禁编造氛围/哲学主题强行组合！',
    '   - 多个镜头只是同一静止物体的不同角度/景别重复（如一个杯子正面/侧面/拉近）→ 零新信息维度，不是 transformation 也不是 progression！',
    '   - 无法证明同一物理对象的 before_after、无时间连续证据的 narrative_sequence、无检测数据的 cause_effect → 全部拒绝！',
    '4. Atomic vs Composite 平等竞争：不要假设 Composite 永远胜出；允许 strong_composite_beats_ordinary_atomics / strong_atomic_beats_weak_composite / independent_atomics_no_merge / no_strong_content_opportunity。',
    '',
    '只输出严格合法、精炼紧凑的 JSON（全中文，字符串内用「」或‘’，禁止未转义英文双引号 "）：',
    '{',
    '  "eligibleComposites": [',
    '    {',
    '      "compositeId": "comp_1",',
    '      "relationType": string,',
    '      "secondaryRelations": string[],',
    '      "combinedAtomicIds": string[],',
    '      "newProposition": string,',
    '      "whySingleFactCannotExpressIt": string,',
    '      "trigger": string,',
    '      "audienceQuestion": string,',
    '      "expectedPayoff": string,',
    '      "extraAudienceReward": string,',
    '      "humanMotivation": string[],',
    '      "evidenceRisks": string[]',
    '    }',
    '  ],',
    '  "rejectedSyntheses": [',
    '    { "attemptedRelation": string, "atomicIds": string[], "rejectionReason": string }',
    '  ],',
    '  "rankingDecision": {',
    '    "winnerKind": "strong_composite_beats_ordinary_atomics|strong_atomic_beats_weak_composite|independent_atomics_no_merge|no_strong_content_opportunity",',
    '    "winnerId": string|null,',
    '    "winnerTier": "atomic|composite|null",',
    '    "whyWinnerWins": string,',
    '    "whyOthersLose": [{ "candidateId": string, "tier": "atomic|composite", "reason": string }]',
    '  }',
    '}',
  ].join('\n');

  const userPayload = JSON.stringify({
    caseId: input.caseId,
    domainLabel: input.domainLabel,
    sourceKind: input.sourceKind,
    humanContext_L2_HUMAN_ATTESTED: input.humanContext ?? [],
    atomicFacts: input.atomicFacts,
    unsupportedClaimsDoNotFabricate: input.unsupportedClaims ?? [],
  });

  const comp = await callOpenAIChatCompletion({
    model: cfg.directorModel,
    expectJson: true,
    temperature: 0.1,
    maxTokens: 3200,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPayload },
    ],
  });

  const parsed = extractJsonObject(comp.content);
  const rawComps = Array.isArray(parsed.eligibleComposites) ? parsed.eligibleComposites : [];
  const rawRejs = Array.isArray(parsed.rejectedSyntheses) ? parsed.rejectedSyntheses : [];

  const rejectedSyntheses: EmergencePocResult['rejectedSyntheses'] = rawRejs.map((r) => {
    const o = (r || {}) as Record<string, unknown>;
    return {
      attemptedRelation: normalizeRelation(o.attemptedRelation),
      atomicIds: Array.isArray(o.atomicIds) ? o.atomicIds.map(String) : [],
      rejectionReason: String(o.rejectionReason || '未通过真涌现校验').trim(),
      rejectedBy: 'llm_synthesis_guard',
    };
  });

  const eligibleComposites: CompositeOpportunity[] = [];

  for (let i = 0; i < rawComps.length; i++) {
    const o = (rawComps[i] || {}) as Record<string, unknown>;
    const rel = normalizeRelation(o.relationType);
    const atomicIds = Array.from(
      new Set((Array.isArray(o.combinedAtomicIds) ? o.combinedAtomicIds.map(String) : []).filter((id) => factById.has(id)))
    );
    const newProp = String(o.newProposition || '').trim();
    const whyNotSingle = String(o.whySingleFactCannotExpressIt || '').trim();
    const extraReward = String(o.extraAudienceReward || '').trim();
    const combinedText = `${newProp} ${whyNotSingle} ${extraReward} ${String(o.audienceQuestion || '')} ${String(o.expectedPayoff || '')}`;

    // Deterministic anti-pseudo-emergence checks
    if (atomicIds.length < 2) {
      rejectedSyntheses.push({
        attemptedRelation: rel,
        atomicIds,
        rejectionReason: 'Deterministic guard: Composite must combine >= 2 distinct valid atomic facts',
        rejectedBy: 'deterministic_anti_pseudo_guard',
      });
      continue;
    }

    const leakHit = PSEUDO_EMERGENCE_OR_LEAK_RE.exec(combinedText);
    if (leakHit) {
      rejectedSyntheses.push({
        attemptedRelation: rel,
        atomicIds,
        rejectionReason: `Deterministic guard: detected pseudo-emergence fluff or unverified claim ("${leakHit[0]}")`,
        rejectedBy: 'deterministic_anti_pseudo_guard',
      });
      continue;
    }

    if (!newProp || !whyNotSingle || !extraReward) {
      rejectedSyntheses.push({
        attemptedRelation: rel,
        atomicIds,
        rejectionReason: 'Deterministic guard: missing newProposition / whySingleFactCannotExpressIt / extraAudienceReward',
        rejectedBy: 'deterministic_anti_pseudo_guard',
      });
      continue;
    }

    const sourceAtomicFacts = atomicIds.map((id) => factById.get(id)!);
    const evidenceTimeRanges = sourceAtomicFacts.map((f) => ({
      shotId: f.shotId,
      clipName: f.clipName,
      startSec: f.timeRangeSec[0],
      endSec: f.timeRangeSec[1],
      observedFactInRange: f.observedFact,
    }));

    eligibleComposites.push({
      compositeId: String(o.compositeId || `comp_${i + 1}`),
      tier: 'composite',
      relationType: rel,
      secondaryRelations: Array.isArray(o.secondaryRelations)
        ? o.secondaryRelations.map(normalizeRelation).filter((x) => x !== rel)
        : [],
      sourceAtomicFacts,
      evidenceTimeRanges,
      newProposition: newProp,
      trigger: String(o.trigger || '').trim(),
      audienceQuestion: String(o.audienceQuestion || '').trim(),
      expectedPayoff: String(o.expectedPayoff || '').trim(),
      extraAudienceReward: extraReward,
      humanMotivation: normalizeMotivations(o.humanMotivation),
      eligibilityCheck: {
        combinedAtomicIds: atomicIds,
        relationFormed: rel,
        newProposition: newProp,
        whySingleFactCannotExpressIt: whyNotSingle,
        extraAudienceReward: extraReward,
        hasCompleteRealEvidence: true,
        temporalCausalSemanticLeakFree: true,
        ordinaryWhenSplit: sourceAtomicFacts.every((f) => f.standaloneValueLevel !== 'strong'),
        verdict: 'ELIGIBLE_COMPOSITE',
        rejectionReason: null,
      },
      evidenceRisks: Array.isArray(o.evidenceRisks) ? o.evidenceRisks.map(String).filter(Boolean) : [],
    });
  }

  const rdRaw = (parsed.rankingDecision || {}) as Record<string, unknown>;
  const validCompIds = new Set(eligibleComposites.map((c) => c.compositeId));

  let winnerKind: AtomicVsCompositeWinnerKind = 'no_strong_content_opportunity';
  let winnerId: string | null = null;
  let winnerTier: 'atomic' | 'composite' | null = null;

  if (eligibleComposites.length > 0) {
    const reqId = rdRaw.winnerId ? String(rdRaw.winnerId) : null;
    if (reqId && validCompIds.has(reqId)) {
      winnerKind = 'strong_composite_beats_ordinary_atomics';
      winnerId = reqId;
      winnerTier = 'composite';
    } else if (rdRaw.winnerTier === 'atomic' && reqId && factById.has(reqId)) {
      winnerKind = 'strong_atomic_beats_weak_composite';
      winnerId = reqId;
      winnerTier = 'atomic';
    } else {
      winnerKind = 'strong_composite_beats_ordinary_atomics';
      winnerId = eligibleComposites[0].compositeId;
      winnerTier = 'composite';
    }
  } else {
    const rawKind = String(rdRaw.winnerKind || '');
    winnerKind =
      rawKind === 'independent_atomics_no_merge'
        ? 'independent_atomics_no_merge'
        : 'no_strong_content_opportunity';
    winnerId = null;
    winnerTier = null;
  }

  return {
    caseId: input.caseId,
    domainLabel: input.domainLabel,
    sourceKind: input.sourceKind,
    syntheticNote: input.syntheticNote ?? null,
    model: comp.model,
    tokenUsage: {
      promptTokens: comp.promptTokens,
      completionTokens: comp.completionTokens,
      totalTokens: comp.totalTokens,
    },
    eligibleComposites,
    rejectedSyntheses,
    rankingDecision: {
      winnerKind,
      winnerId,
      winnerTier,
      whyWinnerWins: String(rdRaw.whyWinnerWins || '').trim(),
      whyOthersLose: Array.isArray(rdRaw.whyOthersLose)
        ? rdRaw.whyOthersLose.map((x) => {
            const xo = (x || {}) as Record<string, unknown>;
            return {
              candidateId: String(xo.candidateId || ''),
              tier: String(xo.tier) === 'composite' ? 'composite' : 'atomic',
              reason: String(xo.reason || '').trim(),
            };
          })
        : [],
      rejectedSyntheses: rejectedSyntheses.map((r) => ({
        attemptedRelation: r.attemptedRelation,
        atomicIds: r.atomicIds,
        rejectionReason: r.rejectionReason,
      })),
    },
    emergenceVerdict: eligibleComposites.length > 0 ? 'TRUE_EMERGENCE_FOUND' : 'NO_ELIGIBLE_COMPOSITE',
  };
}
