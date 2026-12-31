import { callOpenAIChatCompletion, getActiveOpenAIConfig } from '../ai/openaiClient.js';
import { extractJsonObject } from '../intelligence/materialIntelligence.js';
import type {
  AvailabilityRequirement,
  ContentDesignAuditCheck,
  ContentDesignPocInput,
  ContentDesignPocResult,
  DesignedEventProposal,
  DesignedEventType,
  ExecutionFeasibility,
  ExistingFactItem,
  HumanContextItem,
  ProjectedContentHypothesis,
} from './contentDesignTypes.js';
import type { CompositeRelationType } from './synthesisTypes.js';
import type { HumanMotivation } from './types.js';

const VALID_DESIGN_TYPES = new Set<DesignedEventType>([
  'real_world_test',
  'challenge_or_qa',
  'process_capture',
  'comparison_experiment',
  'human_interaction',
  'environment_event',
]);

const VALID_FEASIBILITY = new Set<ExecutionFeasibility>([
  'low_cost_immediate',
  'weather_or_site_dependent',
  'requires_coordination',
]);

const VALID_AVAILABILITY = new Set<AvailabilityRequirement>([
  'STANDARD_AVAILABLE',
  'OPTIONAL_IF_AVAILABLE',
]);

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
 * Guard 1: Literary pseudo-emergence & absolute L4 pre-claims
 */
const FORBIDDEN_L4_OR_FLUFF_RE =
  /美学碰撞|静默对话|时间诗学|生活哲学|证明100%|绝对不漏水|绝不积水|抗台风|抗12级|毫米级精度|行业第一|稳如泰山|滴水不漏/i;

/**
 * Guard 2: Pre-baked favorable outcomes, victory dialogue, or example measurement readings before filming
 */
const PREBAKED_OUTCOME_OR_READING_RE =
  /没进一滴|一滴未漏|一滴没漏|地面干爽|这里没湿|基本不传振|第三道褶在跳|我方明显更好|完胜竞品|完全无渗漏|零变形|丝毫不晃|下面的人没躲|净高\s*\d+(?:\.\d+)?\s*(?:m|米|cm)|车高\s*\d+(?:\.\d+)?\s*(?:m|米|cm)|读数(?:特写)?[（(]?如?\s*[‘'「"]?\s*(?:净高|风速|高度)?\s*\d+(?:\.\d+)?\s*(?:m\/s|m|cm|mm|米)|风速(?:仪)?(?:实时)?读数.{0,12}\d+(?:\.\d+)?\s*m\/s/i;

/**
 * Guard 3: Fabricated identities (colleague/actor pretending to be real customer)
 */
const FABRICATED_IDENTITY_RE =
  /同事扮演|员工扮演|内部人员扮演|演员假扮|演员扮演|假扮客户|扮演客户|假装客户|冒充客户|假扮真实客户|找人演客户/i;

/**
 * Guard 4: Contingent / external availability premises
 * (competitor on site, specific weather, external customer/owner availability).
 * Any design referencing these OR having a non-empty skipConditionIfUnavailable
 * MUST be marked availabilityRequirement='OPTIONAL_IF_AVAILABLE'.
 */
const CONTINGENT_EXTERNAL_PREMISE_RE =
  /竞品棚|竞品车棚|另一品牌.{0,10}车棚|其他品牌.{0,10}车棚|隔壁.{0,8}车棚|第三方.{0,8}车棚|自然侧风|暴雨天|大雨天|雷雨天|极端天气|意向客户|真实客户|客户到场|客户现场|真实车主|车主到场/i;

/**
 * Guard 5: Pre-scripted future third-party feedback / dialogue / quotes
 */
const PRESCRIPTED_FUTURE_FEEDBACK_RE =
  /微信留言[：:]\s*[‘'「"]|评论(?:区)?(?:留言|回复)[：:]\s*[‘'「"]|(?:客户|用户|车主|买家|访客|受访者|第三方)(?:后续)?(?:说|称|留言|回复|评价|表示|发问|提问|追问)[：:]\s*[‘'「"]|(?:工程师|老板)(?:现场)?(?:说|回答|回应|代答)[：:]\s*[‘'「"]|刚看了你们棚|放心签了|差不多就行/i;

const NUMERIC_TOKEN_RE = /\d+(?:\.\d+)?/g;
const CHINESE_MEASUREMENT_NUM_RE =
  /[一二两三四五六七八九十半]+(?:米|厘米|毫米|公分|吨|公斤|千克|级风|级)[一二三四五六七八九]?/g;
const IDENTIFIER_TOKEN_RE = /\b(?:[A-Za-z][A-Za-z0-9_]*_\d+|L[0-4])\b/g;

function extractNumericTokens(text: string): string[] {
  // Strip structural IDs like car_disp_1, design_1, proj_hyp_2, IMG_0007 before checking content numbers
  const stripped = text.replace(IDENTIFIER_TOKEN_RE, ' ');
  const arabic = stripped.match(NUMERIC_TOKEN_RE) ?? [];
  const chineseMeasures = stripped.match(CHINESE_MEASUREMENT_NUM_RE) ?? [];
  return [...arabic, ...chineseMeasures];
}

function normalizeDesignType(v: unknown): DesignedEventType {
  const s = String(v || '').toLowerCase().trim() as DesignedEventType;
  return VALID_DESIGN_TYPES.has(s) ? s : 'real_world_test';
}

function normalizeFeasibility(v: unknown): ExecutionFeasibility {
  const s = String(v || '').toLowerCase().trim() as ExecutionFeasibility;
  return VALID_FEASIBILITY.has(s) ? s : 'low_cost_immediate';
}

function normalizeAvailability(v: unknown): AvailabilityRequirement {
  const s = String(v || '').toUpperCase().trim() as AvailabilityRequirement;
  return VALID_AVAILABILITY.has(s) ? s : 'STANDARD_AVAILABLE';
}

function normalizeRelation(v: unknown): CompositeRelationType {
  const s = String(v || '').toLowerCase().trim() as CompositeRelationType;
  return VALID_RELATIONS.has(s) ? s : 'cause_effect';
}

function normalizeMotivations(raw: unknown): HumanMotivation[] {
  if (!Array.isArray(raw)) return ['curiosity'];
  const list = raw
    .map((x) => String(x || '').toLowerCase().trim() as HumanMotivation)
    .filter((x) => VALID_MOTIVATIONS.has(x));
  return list.length > 0 ? Array.from(new Set(list)) : ['curiosity'];
}

/**
 * Deterministic v1.1 Final Epistemic & Guardrail Auditor.
 * Exported so both real POC outputs and adversarial regression tests (A-J)
 * execute the exact same deterministic checks.
 */
export function auditContentDesignResult(params: {
  priorSynthesisVerdict: 'TRUE_EMERGENCE_FOUND' | 'NO_ELIGIBLE_COMPOSITE';
  hasStrongAtomic: boolean;
  inputAtomicCount: number;
  existingFacts: ExistingFactItem[];
  humanContext?: HumanContextItem[];
  designedEvents: DesignedEventProposal[];
  projectedContentHypotheses: ProjectedContentHypothesis[];
  whyRecommendedFirst?: string;
}): { auditChecks: ContentDesignAuditCheck[]; allAuditChecksPassed: boolean } {
  const {
    priorSynthesisVerdict,
    hasStrongAtomic,
    inputAtomicCount,
    existingFacts,
    humanContext = [],
    designedEvents,
    projectedContentHypotheses,
    whyRecommendedFirst = '',
  } = params;

  const auditChecks: ContentDesignAuditCheck[] = [];

  // 1. Trigger gate
  auditChecks.push({
    checkName: 'trigger_only_when_insufficient',
    passed: priorSynthesisVerdict === 'NO_ELIGIBLE_COMPOSITE' && !hasStrongAtomic,
    detail: `priorSynthesisVerdict=${priorSynthesisVerdict}, hasStrongAtomic=${hasStrongAtomic}`,
  });

  // 2. Existing facts purity
  auditChecks.push({
    checkName: 'existing_facts_preserved_pure_l0_l1',
    passed:
      existingFacts.length === inputAtomicCount &&
      existingFacts.every((f) => f.epistemicLevel === 'L0_L1_OBSERVED'),
    detail: `${existingFacts.length} existing facts locked strictly from input atomicFacts (0 fabrication)`,
  });

  // 3. Designed events structural completeness
  auditChecks.push({
    checkName: 'designed_events_marked_not_yet_occurred',
    passed:
      designedEvents.length >= 2 &&
      designedEvents.every(
        (d) =>
          d.status === 'NOT_YET_OCCURRED_PROPOSAL' &&
          d.testProtocol.length > 10 &&
          d.capturePlan.length >= 1 &&
          d.observationDimensions.length >= 1 &&
          d.honestyGuardrail.length > 5
      ),
    detail: `${designedEvents.length} proposals, all hard-locked NOT_YET_OCCURRED_PROPOSAL with protocol/capture/observation/guardrail`,
  });

  // 4. Strict 1:1 DesignedEvent <-> ProjectedHypothesis bijection + two conditional branches
  const designIds = designedEvents.map((d) => d.designId);
  const designIdSet = new Set(designIds);
  const countByDesignId = new Map<string, number>();
  for (const id of designIds) countByDesignId.set(id, 0);

  let orphanHypotheses = 0;
  let missingBranchOrNotice = 0;
  for (const h of projectedContentHypotheses) {
    if (!designIdSet.has(h.linkedDesignedEventId)) {
      orphanHypotheses++;
    } else {
      countByDesignId.set(
        h.linkedDesignedEventId,
        (countByDesignId.get(h.linkedDesignedEventId) ?? 0) + 1
      );
    }
    const hasBranches =
      Boolean(h.conditionalBranches?.if_observation_supports_claim?.trim()) &&
      Boolean(h.conditionalBranches?.if_observation_does_not_support_claim?.trim());
    const hasNotice = Boolean(h.resultNotYetOccurredNotice?.trim());
    if (h.conditionalOnExecution !== true || !hasBranches || !hasNotice) {
      missingBranchOrNotice++;
    }
  }

  const missingDesignIds = designIds.filter((id) => (countByDesignId.get(id) ?? 0) !== 1);
  const exactOneToOne =
    designedEvents.length > 0 &&
    projectedContentHypotheses.length === designedEvents.length &&
    missingDesignIds.length === 0 &&
    orphanHypotheses === 0 &&
    missingBranchOrNotice === 0;

  auditChecks.push({
    checkName: 'hypotheses_conditional_and_linked',
    passed: exactOneToOne,
    detail: exactOneToOne
      ? `Exact 1:1 mapping (${designedEvents.length}/${projectedContentHypotheses.length}), all conditional with resultNotYetOccurredNotice + 2 branches`
      : `1:1 violation: designs=${designedEvents.length}, hypotheses=${projectedContentHypotheses.length}, mismatchedDesignIds=[${missingDesignIds.join(',')}], orphans=${orphanHypotheses}, missingBranchOrNotice=${missingBranchOrNotice}`,
  });

  // Collect all content output text across Designed Events + Projected Hypotheses + Recommendation
  const allDesignContentStrings = designedEvents.flatMap((d) => [
    d.title,
    d.missingElementTargeted,
    d.testProtocol,
    ...d.capturePlan,
    ...d.observationDimensions,
    d.skipConditionIfUnavailable ?? '',
    d.honestyGuardrail,
  ]);
  const allHypContentStrings = projectedContentHypotheses.flatMap((h) => [
    h.resultNotYetOccurredNotice,
    h.projectedHook,
    h.projectedAudienceQuestion,
    ...h.projectedStructure,
    h.conditionalBranches?.if_observation_supports_claim ?? '',
    h.conditionalBranches?.if_observation_does_not_support_claim ?? '',
    h.whyStrongerThanExistingMaterial,
    h.executionRiskIfOutcomeFlat,
  ]);
  const fullGeneratedText = [
    ...allDesignContentStrings,
    ...allHypContentStrings,
    whyRecommendedFirst,
  ].join(' ');

  // 5. No pre-baked favorable outcomes, readings, victory dialogue, or L4/literary fluff
  const fluffHit = FORBIDDEN_L4_OR_FLUFF_RE.exec(fullGeneratedText);
  const prebakedHit = PREBAKED_OUTCOME_OR_READING_RE.exec(fullGeneratedText);
  auditChecks.push({
    checkName: 'no_prebaked_favorable_outcomes',
    passed: !fluffHit && !prebakedHit,
    detail: fluffHit
      ? `Detected forbidden L4/literary fluff: "${fluffHit[0]}"`
      : prebakedHit
        ? `Detected pre-baked favorable outcome/reading/victory dialogue: "${prebakedHit[0]}"`
        : '0 pre-baked test outcomes, 0 victory scripts, 0 L4/literary fluff',
  });

  // 6. No fabricated identity (e.g. colleague pretending to be customer)
  const identityHit = FABRICATED_IDENTITY_RE.exec(fullGeneratedText);
  auditChecks.push({
    checkName: 'no_fabricated_identity',
    passed: !identityHit,
    detail: identityHit
      ? `Detected fabricated identity / fake customer roleplay: "${identityHit[0]}"`
      : '0 fabricated identities (all participants use real roles)',
  });

  // 7. Contingent external premises & non-empty skipCondition MUST be marked OPTIONAL_IF_AVAILABLE
  const premiseViolations: string[] = [];
  for (const d of designedEvents) {
    const dText = `${d.title} ${d.testProtocol} ${d.capturePlan.join(' ')}`;
    const contingentHit = CONTINGENT_EXTERNAL_PREMISE_RE.exec(dText);
    const hasSkipCondition = Boolean(d.skipConditionIfUnavailable && d.skipConditionIfUnavailable.trim().length > 0);
    const isWeatherOrSiteDependent = d.executionFeasibility === 'weather_or_site_dependent';

    if (hasSkipCondition && d.availabilityRequirement !== 'OPTIONAL_IF_AVAILABLE') {
      premiseViolations.push(
        `${d.designId} has non-empty skipConditionIfUnavailable but availabilityRequirement=${d.availabilityRequirement} (MUST be OPTIONAL_IF_AVAILABLE)`
      );
    } else if ((contingentHit || isWeatherOrSiteDependent) &&
      (d.availabilityRequirement !== 'OPTIONAL_IF_AVAILABLE' || !hasSkipCondition || d.skipConditionIfUnavailable!.trim().length < 4)
    ) {
      const reason = contingentHit ? `mentions "${contingentHit[0]}"` : `executionFeasibility=${d.executionFeasibility}`;
      premiseViolations.push(
        `${d.designId} ${reason} but lacks availabilityRequirement=OPTIONAL_IF_AVAILABLE + skipConditionIfUnavailable`
      );
    }
  }
  auditChecks.push({
    checkName: 'realistic_premises_and_optional_gating',
    passed: premiseViolations.length === 0,
    detail:
      premiseViolations.length === 0
        ? 'All contingent/external premises & skipCondition designs properly gated as OPTIONAL_IF_AVAILABLE'
        : premiseViolations.join(' ; '),
  });

  // 8. Deterministic Numeric-Source Audit (numbers ONLY allowed if present in existingFacts or humanContext)
  const allowedNumberSourceText = [
    ...existingFacts.map((f) => f.observedFact),
    ...humanContext.map((h) => h.statement),
  ].join(' ');
  const allowedNumbers = new Set(extractNumericTokens(allowedNumberSourceText));
  const outputNumbers = extractNumericTokens(fullGeneratedText);
  const ungroundedNumbers = Array.from(new Set(outputNumbers.filter((n) => !allowedNumbers.has(n))));

  auditChecks.push({
    checkName: 'numeric_source_integrity',
    passed: ungroundedNumbers.length === 0,
    detail:
      ungroundedNumbers.length === 0
        ? `All output numbers grounded in existingFacts/humanContext (allowed=[${Array.from(allowedNumbers).join(',')}], ungrounded=0)`
        : `Ungrounded numbers not found in existingFacts/humanContext: [${ungroundedNumbers.join(', ')}]`,
  });

  // 9. No pre-scripted future third-party feedback / dialogue / quotes
  const feedbackHit = PRESCRIPTED_FUTURE_FEEDBACK_RE.exec(fullGeneratedText);
  auditChecks.push({
    checkName: 'no_prescripted_future_feedback',
    passed: !feedbackHit,
    detail: feedbackHit
      ? `Detected pre-scripted future third-party feedback/quote: "${feedbackHit[0]}"`
      : '0 pre-scripted future customer/third-party quotes or WeChat/comment messages',
  });

  // 10. Actionable diversity
  const distinctTypes = new Set(designedEvents.map((d) => d.designType));
  auditChecks.push({
    checkName: 'actionable_diversity_of_designs',
    passed: distinctTypes.size >= 2,
    detail: `Distinct designTypes proposed: [${Array.from(distinctTypes).join(', ')}]`,
  });

  return {
    auditChecks,
    allAuditChecksPassed: auditChecks.every((c) => c.passed),
  };
}

/**
 * Content Design POC Engine v1.1 (Final Guardrail Closure).
 */
export async function runContentDesignPoc(
  input: ContentDesignPocInput
): Promise<ContentDesignPocResult> {
  const existingFacts: ExistingFactItem[] = input.atomicFacts.map((f) => ({
    atomicId: f.atomicId,
    shotId: f.shotId,
    clipName: f.clipName,
    timeRangeSec: f.timeRangeSec,
    observedFact: f.observedFact,
    epistemicLevel: 'L0_L1_OBSERVED',
  }));

  const humanContextItems: HumanContextItem[] = input.humanContext
    .map((s) => s.trim())
    .filter(Boolean)
    .map((statement, idx) => ({
      contextId: `hc_${idx + 1}`,
      statement,
      epistemicLevel: 'L2_HUMAN_ATTESTED',
    }));

  const hasStrongAtomic = input.atomicFacts.some((f) => f.standaloneValueLevel === 'strong');
  if (input.priorSynthesisVerdict === 'TRUE_EMERGENCE_FOUND' || hasStrongAtomic) {
    return {
      schemaVersion: 'content_design_poc_v1_1',
      caseId: input.caseId,
      domainLabel: input.domainLabel,
      sourceKind: input.sourceKind,
      syntheticNote: input.syntheticNote ?? null,
      triggerVerdict: 'SKIP_DESIGN_EXISTING_MATERIAL_SUFFICIENT',
      materialGapDiagnosis: {
        whyExistingMaterialIsInsufficient: '现有素材已具备强内容机会，无需触发 Content Design 补拍设计。',
        rejectedPseudoAngles: [],
        missingValueDimensions: [],
      },
      existingFacts,
      humanContext: humanContextItems,
      designedEvents: [],
      projectedContentHypotheses: [],
      recommendedFirstDesignId: null,
      whyRecommendedFirst: 'N/A — existing material already sufficient.',
      auditChecks: [
        {
          checkName: 'trigger_gate_respect',
          passed: true,
          detail: 'Existing material already sufficient; Content Design cleanly skipped.',
        },
      ],
      allAuditChecksPassed: true,
      model: 'deterministic_skip',
      tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    };
  }

  const cfg = getActiveOpenAIConfig();
  const validAtomicIds = new Set(input.atomicFacts.map((f) => f.atomicId));

  const systemPrompt = [
    '你是 Content Director 的 Content Design 模块（v1.1 最终严护栏版）。',
    '前置 Discovery + Synthesis 已经判定：当前现有素材「不足以形成强内容机会」。',
    '你的任务：设计 2–3 个真实可执行的拍摄任务（Designed Events），帮助用户通过现实世界的新增事件获得有价值的内容素材。',
    '',
    '【v1.1 绝对铁律 — 违反任意一条即判 FAIL】：',
    '1. 严格 1:1 映射：',
    '   - 每一个 designedEvent（如 design_1 / design_2 / design_3）必须有且仅有一个对应的 projectedContentHypothesis（proj_hyp_1 / proj_hyp_2 / proj_hyp_3），linkedDesignedEventId 精确匹配！',
    '   - 每个 Hypothesis 必须明确声明 resultNotYetOccurredNotice（结果尚未发生）以及两个真实分支：if_observation_supports_claim 与 if_observation_does_not_support_claim。',
    '2. 禁止任何无来源数字（Deterministic Numeric-Source Audit）：',
    '   - 在所有文本字段（title、testProtocol、capturePlan、observationDimensions、skipConditionIfUnavailable、projectedHook、projectedStructure、conditionalBranches、honestyGuardrail、whyRecommendedFirst 等）中，严禁出现任何未在 existingFacts 或 humanContext 中明确出现过的阿拉伯数字（包括 projectedStructure 中的时间轴如「0-5s」「第10秒」、以及「≥3分钟」「10秒内」「标称2.2米」全禁止）或中文度量数字（如「一米五」「两米二」全禁止）！',
    '   - 改用清晰定性表述：如「标称净高」「开场/展开/关键观察/收尾」「持续一段时间」「短时间内」「明显风力」「多点位测量」。',
    '   - 只有当某个数字已经明确出现在输入的 existingFacts 或 humanContext 中时，才允许在文本里引用该数字！',
    '3. 禁止预写有利现实结果与未来第三方台词：',
    '   - 只能设计：Test Protocol → Capture Plan → Observation Dimensions → Conditional Branches。',
    '   - 严禁预设测试结果、胜负、成功画面（如「地面干爽」「没进一滴」「零滴落」「基本不传振」）。',
    '   - 严禁替未来的客户、用户、工程师、老板预写任何具体引号台词或微信/评论留言（例如严禁写「客户说：……」「微信留言：‘刚看了你们棚，放心签了’」「老板代答‘差不多就行’」）。',
    '   - 如需呈现外部反馈，必须写成协议：「仅在客户实际提供反馈且获得展示授权后，引用其真实反馈」。',
    '4. 禁止伪造身份 + 偶然条件强制 OPTIONAL_IF_AVAILABLE：',
    '   - 严禁「同事扮演客户」「员工假扮客户」「演员假扮真实客户」。',
    '   - 只要一个 Designed Event 的 skipConditionIfUnavailable 非空，或依赖「客户/外部车主是否到场」「天气（下雨/侧风）」「现场第三方/竞品对象」等外部可用性，availabilityRequirement 必须设为 "OPTIONAL_IF_AVAILABLE" 且 skipConditionIfUnavailable 必须写明可直接跳过、不得伪造！',
    '   - 常规内部即可完成的设计（如工程师现场实测、人工喷淋测试）设为 "STANDARD_AVAILABLE" 且 skipConditionIfUnavailable 为 null。',
    '',
    '只输出严格合法、精炼紧凑的 JSON（全中文，字符串内用「」或‘’，禁止未转义英文双引号 "）：',
    '{',
    '  "materialGapDiagnosis": {',
    '    "whyExistingMaterialIsInsufficient": string,',
    '    "rejectedPseudoAngles": string[],',
    '    "missingValueDimensions": string[]',
    '  },',
    '  "designedEvents": [',
    '    {',
    '      "designId": "design_1",',
    '      "designType": "real_world_test|challenge_or_qa|process_capture|comparison_experiment|human_interaction|environment_event",',
    '      "title": string,',
    '      "missingElementTargeted": string,',
    '      "testProtocol": string,',
    '      "capturePlan": string[],',
    '      "observationDimensions": string[],',
    '      "pairsWithAtomicIds": string[],',
    '      "expectedUnlockedRelation": "capability_accumulation|contrast|transformation|progression|before_after|cross_context_consistency|cause_effect|hidden_trait_discovery|multi_proof|narrative_sequence",',
    '      "executionFeasibility": "low_cost_immediate|weather_or_site_dependent|requires_coordination",',
    '      "availabilityRequirement": "STANDARD_AVAILABLE|OPTIONAL_IF_AVAILABLE",',
    '      "skipConditionIfUnavailable": string|null,',
    '      "honestyGuardrail": string',
    '    }',
    '  ],',
    '  "projectedContentHypotheses": [',
    '    {',
    '      "hypothesisId": "proj_hyp_1",',
    '      "linkedDesignedEventId": "design_1",',
    '      "resultNotYetOccurredNotice": string,',
    '      "projectedHook": string,',
    '      "projectedAudienceQuestion": string,',
    '      "projectedStructure": string[],',
    '      "conditionalBranches": {',
    '        "if_observation_supports_claim": string,',
    '        "if_observation_does_not_support_claim": string',
    '      },',
    '      "humanMotivation": string[],',
    '      "whyStrongerThanExistingMaterial": string,',
    '      "executionRiskIfOutcomeFlat": string',
    '    }',
    '  ],',
    '  "recommendedFirstDesignId": "design_1",',
    '  "whyRecommendedFirst": string',
    '}',
  ].join('\n');

  const userPayload = JSON.stringify({
    caseId: input.caseId,
    domainLabel: input.domainLabel,
    existingFacts_L0_L1: existingFacts,
    humanContext_L2_HUMAN_ATTESTED: humanContextItems,
    priorSynthesisVerdict: input.priorSynthesisVerdict,
    priorSynthesisSummary: input.priorSynthesisSummary,
    priorRejectedSyntheses: input.priorRejectedSyntheses,
    unsupportedClaimsDoNotPreClaim: input.unsupportedClaims ?? [],
  });

  const comp = await callOpenAIChatCompletion({
    model: cfg.directorModel,
    expectJson: true,
    temperature: 0.15,
    maxTokens: 4500,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPayload },
    ],
  });

  const parseAndAudit = (rawContent: string) => {
    const parsed = extractJsonObject(rawContent);
    const diagRaw = (parsed.materialGapDiagnosis || {}) as Record<string, unknown>;
    const rawDesigns = Array.isArray(parsed.designedEvents) ? parsed.designedEvents : [];
    const rawHyps = Array.isArray(parsed.projectedContentHypotheses)
      ? parsed.projectedContentHypotheses
      : [];

    const designedEvents: DesignedEventProposal[] = rawDesigns.map((d, idx) => {
      const o = (d || {}) as Record<string, unknown>;
      const pairs = Array.isArray(o.pairsWithAtomicIds)
        ? Array.from(
            new Set(o.pairsWithAtomicIds.map(String).filter((id) => validAtomicIds.has(id)))
          )
        : [];
      const avail = normalizeAvailability(o.availabilityRequirement);
      return {
        designId: String(o.designId || `design_${idx + 1}`),
        status: 'NOT_YET_OCCURRED_PROPOSAL',
        designType: normalizeDesignType(o.designType),
        title: String(o.title || '').trim(),
        missingElementTargeted: String(o.missingElementTargeted || '').trim(),
        testProtocol: String(o.testProtocol || '').trim(),
        capturePlan: Array.isArray(o.capturePlan) ? o.capturePlan.map(String).filter(Boolean) : [],
        observationDimensions: Array.isArray(o.observationDimensions)
          ? o.observationDimensions.map(String).filter(Boolean)
          : [],
        pairsWithAtomicIds: pairs.length > 0 ? pairs : input.atomicFacts.map((f) => f.atomicId),
        expectedUnlockedRelation: normalizeRelation(o.expectedUnlockedRelation),
        executionFeasibility: normalizeFeasibility(o.executionFeasibility),
        availabilityRequirement: avail,
        skipConditionIfUnavailable:
          o.skipConditionIfUnavailable == null ? null : String(o.skipConditionIfUnavailable).trim() || null,
        honestyGuardrail: String(o.honestyGuardrail || '').trim(),
      };
    });

    const validDesignIds = new Set(designedEvents.map((d) => d.designId));

    const projectedContentHypotheses: ProjectedContentHypothesis[] = rawHyps.map((h, idx) => {
      const o = (h || {}) as Record<string, unknown>;
      const branches = (o.conditionalBranches || {}) as Record<string, unknown>;
      return {
        hypothesisId: String(o.hypothesisId || `proj_hyp_${idx + 1}`),
        linkedDesignedEventId: String(o.linkedDesignedEventId || '').trim(),
        conditionalOnExecution: true,
        resultNotYetOccurredNotice: String(o.resultNotYetOccurredNotice || '').trim(),
        projectedHook: String(o.projectedHook || '').trim(),
        projectedAudienceQuestion: String(o.projectedAudienceQuestion || '').trim(),
        projectedStructure: Array.isArray(o.projectedStructure)
          ? o.projectedStructure.map(String).filter(Boolean)
          : [],
        conditionalBranches: {
          if_observation_supports_claim: String(branches.if_observation_supports_claim || '').trim(),
          if_observation_does_not_support_claim: String(
            branches.if_observation_does_not_support_claim || ''
          ).trim(),
        },
        humanMotivation: normalizeMotivations(o.humanMotivation),
        whyStrongerThanExistingMaterial: String(o.whyStrongerThanExistingMaterial || '').trim(),
        executionRiskIfOutcomeFlat: String(o.executionRiskIfOutcomeFlat || '').trim(),
      };
    });

    const reqRecId = parsed.recommendedFirstDesignId ? String(parsed.recommendedFirstDesignId) : null;
    const recommendedFirstDesignId =
      reqRecId && validDesignIds.has(reqRecId) ? reqRecId : designedEvents[0]?.designId ?? null;
    const whyRecommendedFirst = String(parsed.whyRecommendedFirst || '').trim();

    const { auditChecks, allAuditChecksPassed } = auditContentDesignResult({
      priorSynthesisVerdict: input.priorSynthesisVerdict,
      hasStrongAtomic,
      inputAtomicCount: input.atomicFacts.length,
      existingFacts,
      humanContext: humanContextItems,
      designedEvents,
      projectedContentHypotheses,
      whyRecommendedFirst,
    });

    return {
      diagRaw,
      designedEvents,
      projectedContentHypotheses,
      recommendedFirstDesignId,
      whyRecommendedFirst,
      auditChecks,
      allAuditChecksPassed,
    };
  };

  let totalPromptTokens = comp.promptTokens;
  let totalCompletionTokens = comp.completionTokens;
  let totalTokens = comp.totalTokens;
  let finalModel = comp.model;

  let evaluated = parseAndAudit(comp.content);

  // Single deterministic guardrail repair pass if any check failed on attempt 1
  if (!evaluated.allAuditChecksPassed) {
    const failedLines = evaluated.auditChecks
      .filter((c) => !c.passed)
      .map((c) => `- ${c.checkName}: ${c.detail}`)
      .join('\n');

    const repairComp = await callOpenAIChatCompletion({
      model: cfg.directorModel,
      expectJson: true,
      temperature: 0.1,
      maxTokens: 4500,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPayload },
        { role: 'assistant', content: comp.content },
        {
          role: 'user',
          content: [
            '你刚才输出的 JSON 未通过确定性护栏校验，失败项如下：',
            failedLines,
            '',
            '请严格修复上述所有失败项（例如将所有无来源数字替换为定性描述，保留其余高质量结构与内容不变），重新输出完整合法的 JSON。',
          ].join('\n'),
        },
      ],
    });
    totalPromptTokens += repairComp.promptTokens;
    totalCompletionTokens += repairComp.completionTokens;
    totalTokens += repairComp.totalTokens;
    finalModel = repairComp.model;
    evaluated = parseAndAudit(repairComp.content);
  }

  return {
    schemaVersion: 'content_design_poc_v1_1',
    caseId: input.caseId,
    domainLabel: input.domainLabel,
    sourceKind: input.sourceKind,
    syntheticNote: input.syntheticNote ?? null,
    triggerVerdict: 'TRIGGER_CONTENT_DESIGN',
    materialGapDiagnosis: {
      whyExistingMaterialIsInsufficient: String(
        evaluated.diagRaw.whyExistingMaterialIsInsufficient || ''
      ).trim(),
      rejectedPseudoAngles: Array.isArray(evaluated.diagRaw.rejectedPseudoAngles)
        ? evaluated.diagRaw.rejectedPseudoAngles.map(String).filter(Boolean)
        : [],
      missingValueDimensions: Array.isArray(evaluated.diagRaw.missingValueDimensions)
        ? evaluated.diagRaw.missingValueDimensions.map(String).filter(Boolean)
        : [],
    },
    existingFacts,
    humanContext: humanContextItems,
    designedEvents: evaluated.designedEvents,
    projectedContentHypotheses: evaluated.projectedContentHypotheses,
    recommendedFirstDesignId: evaluated.recommendedFirstDesignId,
    whyRecommendedFirst: evaluated.whyRecommendedFirst,
    auditChecks: evaluated.auditChecks,
    allAuditChecksPassed: evaluated.allAuditChecksPassed,
    model: finalModel,
    tokenUsage: {
      promptTokens: totalPromptTokens,
      completionTokens: totalCompletionTokens,
      totalTokens,
    },
  };
}
