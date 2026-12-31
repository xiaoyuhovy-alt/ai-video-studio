import { callOpenAIChatCompletion, getActiveOpenAIConfig } from '../ai/openaiClient.js';
import { extractJsonObject } from '../intelligence/materialIntelligence.js';
import {
  applyGoalFitRewardAdjustment,
  evaluateGoalFit,
} from './goalFitEvaluator.js';
import type { GoalFitResult, GoalFitSummary } from './goalFitTypes.js';
import type {
  ConfidenceLevel,
  ContentDirectionAuditCheck,
  ContentDirectionPocInput,
  ContentDirectionPocResult,
  ContentDirectionWinnerResult,
  ExecutionCostLevel,
  PathEvaluation,
  ProductionPathId,
  RatingLevel,
  UncertaintyLevel,
  UpgradeOption,
} from './contentDirectionTypes.js';

const ALL_PATHS: ProductionPathId[] = [
  'PATH_1_ATOMIC',
  'PATH_2_COMPOSITE',
  'PATH_3_HUMAN_CONTEXT_COMPOSITE',
  'PATH_4_CONTENT_DESIGN',
  'PATH_5_ABORT',
];

const VALID_PATHS = new Set<ProductionPathId>(ALL_PATHS);
const VALID_REWARD = new Set<RatingLevel>(['high', 'medium', 'low', 'negligible']);
const VALID_CONFIDENCE = new Set<ConfidenceLevel>(['high', 'medium', 'low', 'none']);
const VALID_COST = new Set<ExecutionCostLevel>([
  'none_abort',
  'zero_reshoot',
  'low_context_only',
  'low_reshoot',
  'medium_reshoot',
  'high_reshoot',
]);
const VALID_RESHOOT_COSTS = new Set<ExecutionCostLevel>([
  'low_reshoot',
  'medium_reshoot',
  'high_reshoot',
]);
const VALID_UNCERTAINTY = new Set<UncertaintyLevel>(['none_abort', 'low', 'medium', 'high']);

/**
 * Guard against upgrading unverified upstream prose or fabricating unobserved facts
 * (including HCL-001 "全流程 / 自主实施" variants and Pet unobserved "松口指令").
 */
const UNSUPPORTED_PROSE_OR_OVERCLAIM_RE =
  /自主全流程|全流程自主|全流程实施|全流程闭环|自主实施|听从松口指令|松口指令|证明抗风|绝对不漏水|自有厂房|非外包|抗台风|毫米级精度|不可辩驳/i;

const NUMERIC_TOKEN_RE = /\d+(?:\.\d+)?/g;
const CHINESE_MEASUREMENT_NUM_RE =
  /[一二两三四五六七八九十半]+(?:分钟|小时|秒|米|厘米|毫米|公分|吨|公斤|千克|级风|级|次)[一二三四五六七八九]?/g;
const STRUCTURAL_ID_RE = /\b(?:PATH[_ ]?[1-5](?:_[A-Z_]+)?|[A-Za-z][A-Za-z0-9_]*_\d+(?:_[A-Za-z0-9_]+)?|L[0-4])\b/gi;

function extractNumericTokens(text: string): string[] {
  const stripped = text.replace(STRUCTURAL_ID_RE, ' ');
  const arabic = stripped.match(NUMERIC_TOKEN_RE) ?? [];
  const chineseMeasures = stripped.match(CHINESE_MEASUREMENT_NUM_RE) ?? [];
  return [...arabic, ...chineseMeasures];
}

function strictPathId(v: unknown, idx: number): ProductionPathId {
  if (typeof v !== 'string') {
    throw new Error(`Invalid pathId at index ${idx}: expected string, got ${typeof v}`);
  }
  const s = v.trim() as ProductionPathId;
  if (!VALID_PATHS.has(s)) {
    throw new Error(`Invalid pathId at index ${idx}: "${v}" (illegal pathId must not default to PATH_5_ABORT)`);
  }
  return s;
}

function strictEnum<T extends string>(
  v: unknown,
  valid: Set<T>,
  fieldName: string,
  pathId: ProductionPathId
): T {
  if (typeof v !== 'string') {
    throw new Error(`Invalid ${fieldName} for ${pathId}: expected string, got ${typeof v}`);
  }
  const s = v.toLowerCase().trim() as T;
  if (!valid.has(s)) {
    throw new Error(`Invalid ${fieldName} for ${pathId}: "${v}"`);
  }
  return s;
}

/**
 * Forbidden LLM-injected Winner-directive or hidden-priority fields that MUST be
 * stripped during PathEvaluation normalization so LLM can never smuggle a Winner instruction.
 */
export const FORBIDDEN_LLM_WINNER_DIRECTIVE_KEYS = [
  'recommendedWinner',
  'winnerPath',
  'selectedWinner',
  'priority',
  'rank',
  'selectionOrder',
  'totalScore',
  'audienceScore',
  'viralProbability',
] as const;

/**
 * Strictly validates and normalizes raw LLM or upstream PathEvaluation[] into canonical ALL_PATHS order.
 * Strict v1.2 Contract:
 * 1. Illegal pathId throws (NEVER defaults to PATH_5_ABORT)
 * 2. applicable MUST be strict boolean (NO Boolean() coercion)
 * 3. Duplicate pathId throws (NEVER silently overwrites)
 * 4. Missing any of the 5 ALL_PATHS throws (NEVER auto-fills defaults)
 * 5. Strips any hidden Winner-directive or priority/rank fields via strict 11-field allowlist
 */
export function normalizePathEvaluations(rawEvals: unknown): PathEvaluation[] {
  if (!Array.isArray(rawEvals)) {
    throw new Error('pathEvaluations must be an array');
  }
  const evalByPath = new Map<ProductionPathId, PathEvaluation>();

  for (let i = 0; i < rawEvals.length; i++) {
    const item = rawEvals[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`pathEvaluations[${i}] must be a non-null object`);
    }
    const o = item as Record<string, unknown>;
    const pid = strictPathId(o.pathId, i);
    if (evalByPath.has(pid)) {
      throw new Error(`Duplicate pathId "${pid}" in pathEvaluations (duplicates must not overwrite)`);
    }
    if (typeof o.applicable !== 'boolean') {
      throw new Error(
        `Invalid applicable for ${pid}: expected strict boolean, got ${typeof o.applicable} (${JSON.stringify(o.applicable)})`
      );
    }

    evalByPath.set(pid, {
      pathId: pid,
      applicable: o.applicable,
      contentReward: strictEnum(o.contentReward, VALID_REWARD, 'contentReward', pid),
      evidenceConfidence: strictEnum(o.evidenceConfidence, VALID_CONFIDENCE, 'evidenceConfidence', pid),
      executionCost: strictEnum(o.executionCost, VALID_COST, 'executionCost', pid),
      outcomeUncertainty: strictEnum(o.outcomeUncertainty, VALID_UNCERTAINTY, 'outcomeUncertainty', pid),
      rationale: String(o.rationale ?? '').trim(),
      strengths: toStringList(o.strengths),
      weaknesses: toStringList(o.weaknesses),
      prerequisites: toStringList(o.prerequisites),
      downsideIfFails: String(o.downsideIfFails ?? '').trim(),
    });
  }

  const missingPaths = ALL_PATHS.filter((pid) => !evalByPath.has(pid));
  if (missingPaths.length > 0) {
    throw new Error(
      `Missing required pathEvaluations: [${missingPaths.join(', ')}] (missing paths must not auto-fill defaults)`
    );
  }

  return ALL_PATHS.map((pid) => evalByPath.get(pid)!);
}

function toStringList(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map((x) => String(x || '').trim()).filter(Boolean) : [];
}

/**
 * Deterministic guardrail auditor for Content Direction / Winner Selection v1.1.
 */
export function auditContentDirectionResult(params: {
  input: ContentDirectionPocInput;
  evalByPath: Map<ProductionPathId, PathEvaluation>;
  pathEvaluations: PathEvaluation[];
  winnerSelection: ContentDirectionWinnerResult;
}): { auditChecks: ContentDirectionAuditCheck[]; allAuditChecksPassed: boolean } {
  const { input, evalByPath, pathEvaluations, winnerSelection } = params;
  const evalMap = new Map(pathEvaluations.map((e) => [e.pathId, e]));
  const winnerEval = evalMap.get(winnerSelection.winnerPath);
  const path4Eval = evalMap.get('PATH_4_CONTENT_DESIGN');
  const inputAvailMap = new Map(input.candidatesByPath.map((c) => [c.pathId, c.available]));

  const auditChecks: ContentDirectionAuditCheck[] = [];

  // 1. All 5 paths evaluated
  auditChecks.push({
    checkName: 'all_5_paths_evaluated',
    passed: ALL_PATHS.every((p) => evalByPath.has(p)),
    detail: `Evaluated ${evalByPath.size}/5 paths`,
  });

  // 2. Winner is available and applicable
  auditChecks.push({
    checkName: 'winner_is_available_and_applicable',
    passed:
      (winnerSelection.winnerPath === 'PATH_5_ABORT' ||
        inputAvailMap.get(winnerSelection.winnerPath) === true) &&
      Boolean(winnerEval?.applicable),
    detail: `winnerPath=${winnerSelection.winnerPath}, inputAvailable=${inputAvailMap.get(winnerSelection.winnerPath)}, applicable=${winnerEval?.applicable}`,
  });

  // 3. Path 4 executionCost MUST NEVER be zero_reshoot
  const path4CostOk =
    !path4Eval?.applicable || VALID_RESHOOT_COSTS.has(path4Eval.executionCost);
  auditChecks.push({
    checkName: 'path4_execution_cost_never_zero_reshoot',
    passed: path4CostOk,
    detail: `PATH_4 applicable=${path4Eval?.applicable}, executionCost=${path4Eval?.executionCost}`,
  });

  // 4. Why winner wins & alternatives lose explained
  auditChecks.push({
    checkName: 'why_winner_and_alternatives_explained',
    passed:
      winnerSelection.whyWinnerWins.length > 10 &&
      winnerSelection.whyAlternativesLose.length >= 2,
    detail: `whyWinnerWins.len=${winnerSelection.whyWinnerWins.length}, alternativesExplained=${winnerSelection.whyAlternativesLose.length}`,
  });

  // 5. Abort reason consistency
  auditChecks.push({
    checkName: 'abort_reason_consistency',
    passed:
      winnerSelection.winnerPath === 'PATH_5_ABORT'
        ? Boolean(winnerSelection.abortReason)
        : winnerSelection.abortReason === null,
    detail: `winnerPath=${winnerSelection.winnerPath}, hasAbortReason=${Boolean(winnerSelection.abortReason)}`,
  });

  // 6. Upgrade distinct from winner
  auditChecks.push({
    checkName: 'upgrade_distinct_from_winner',
    passed:
      !winnerSelection.upgradePath ||
      winnerSelection.upgradePath.pathId !== winnerSelection.winnerPath,
    detail: `upgradePath=${winnerSelection.upgradePath?.pathId ?? 'null'}`,
  });

  // Collect all output text across path evaluations & winner selection
  const allOutputText = [
    ...pathEvaluations.flatMap((e) => [
      e.rationale,
      ...e.strengths,
      ...e.weaknesses,
      ...e.prerequisites,
      e.downsideIfFails,
    ]),
    winnerSelection.whyWinnerWins,
    ...winnerSelection.whyAlternativesLose.map((a) => a.reason),
    winnerSelection.upgradePath?.whyNotImmediateWinner ?? '',
    winnerSelection.upgradePath?.whenWorthUpgrading ?? '',
    winnerSelection.abortReason ?? '',
  ].join(' ');

  // 7. Evidence vs unverified prose boundary
  const proseHit = UNSUPPORTED_PROSE_OR_OVERCLAIM_RE.exec(allOutputText);
  auditChecks.push({
    checkName: 'evidence_prose_boundary',
    passed: !proseHit,
    detail: proseHit
      ? `Detected unsupported prose/overclaim: "${proseHit[0]}"`
      : '0 unsupported upstream prose upgrades or fabricated claims',
  });

  // 8. Deterministic numeric-source audit (numbers only from existingFactsSummary / humanContext / evidenceBasis)
  const allowedSourceText = [
    ...input.existingFactsSummary,
    ...input.humanContext,
    ...input.candidatesByPath.flatMap((c) => c.evidenceBasis),
  ].join(' ');
  const allowedNumbers = new Set(extractNumericTokens(allowedSourceText));
  const outputNumbers = extractNumericTokens(allOutputText);
  const ungroundedNumbers = Array.from(
    new Set(outputNumbers.filter((n) => !allowedNumbers.has(n)))
  );
  auditChecks.push({
    checkName: 'numeric_source_integrity',
    passed: ungroundedNumbers.length === 0,
    detail:
      ungroundedNumbers.length === 0
        ? `All output numbers grounded (allowed=[${Array.from(allowedNumbers).join(',')}], ungrounded=0)`
        : `Ungrounded numbers not in existingFacts/humanContext/evidenceBasis: [${ungroundedNumbers.join(', ')}]`,
  });

  return {
    auditChecks,
    allAuditChecksPassed: auditChecks.every((c) => c.passed),
  };
}

/**
 * Content Direction / Winner Selection Engine (v1.2 — LLM Evaluates, Program Decides).
 *
 * Strict v1.2 Architecture:
 * - Stage 1: LLM (or upstream preEvaluatedPaths) provides ONLY objective PathEvaluation[]
 *            (validated strictly by normalizePathEvaluations; LLM NEVER outputs Winner directives)
 * - Stage 2: Optional GoalFitEvaluator computes diagnostic GoalFitResult per path
 * - Stage 3: Single formal program Selector selectWinnerFromEvaluations() decides Winner,
 *            Runner-Up, Upgrade, and Abort for BOTH Baseline and Goal-Fit Enabled modes
 * - Stage 4: auditContentDirectionResult() verifies all 8 deterministic guardrails
 */
export async function runContentDirectionSelectionPoc(
  input: ContentDirectionPocInput
): Promise<ContentDirectionPocResult> {
  const cfg = getActiveOpenAIConfig();

  const systemPrompt = [
    '你是 Content Direction Stage 1 客观候选评估器（仅负责评估，绝不负责选定 Winner）。',
    '你面对同一批素材衍生出的全部 5 条候选生产路径：',
    '- PATH_1_ATOMIC：直接使用单个镜头形成内容（可为 zero_reshoot）',
    '- PATH_2_COMPOSITE：仅用已有素材，通过合法关系组合形成更高价值命题（可为 zero_reshoot）',
    '- PATH_3_HUMAN_CONTEXT_COMPOSITE：引入用户确认的真实 Human Context 解锁合法跨空间/跨上下文关系（可为 zero_reshoot 或 low_context_only）',
    '- PATH_4_CONTENT_DESIGN：主动设计新的真实世界事件/测试，涉及现实拍摄或协调成本（绝对不能是 zero_reshoot！低成本现实拍摄用 low_reshoot，较高成本用 medium_reshoot，高成本/多方协调/安全审批用 high_reshoot）',
    '- PATH_5_ABORT：当前路径均不足以形成值得投入的内容价值，建议放弃生产（none_abort）',
    '',
    '【核心职责边界】：',
    '1. 你只输出全部 5 条路径的客观 4 维评价：',
    '   - applicable（严格布尔值 true 或 false，禁止字符串）',
    '   - contentReward（high / medium / low / negligible）',
    '   - evidenceConfidence（high / medium / low / none）',
    '   - executionCost（none_abort / zero_reshoot / low_context_only / low_reshoot / medium_reshoot / high_reshoot）',
    '   - outcomeUncertainty（none_abort / low / medium / high）',
    '2. 【禁止越权决定 Winner】：严禁输出 winnerSelection、recommendedWinner、winnerPath、priority、rank、selectionOrder、totalScore 等任何决策或排序指令字段。最终 Winner 由下游唯一程序 Selector 决定。',
    '3. 【严格证据边界 — 只消费 evidence，不消费未经验证的 prose】：',
    '   - 只允许基于输入中的 existingFactsSummary 与 humanContext 字面事实推理；即使上游候选摘要出现越界措辞（如「自主全流程实施」「全流程闭环」「不可辩驳」），也必须退回客观 evidence 表述。',
    '   - 严禁脑补输入中从未观察到的细节。',
    '4. 【严格禁止新增未经来源支持的数字】：',
    '   - 严禁创造任何未在 existingFactsSummary / humanContext / evidenceBasis 中出现的数字或中文度量词。',
    '',
    '必须完整输出全部 5 条路径（不得缺漏、不得重复；若输入中 available=false，仍需输出并标记 applicable=false）。',
    '只输出严格合法、精炼紧凑的 JSON（全中文，字符串内用「」或‘’，禁止未转义英文双引号 "）：',
    '{',
    '  "pathEvaluations": [',
    '    {',
    '      "pathId": "PATH_1_ATOMIC|PATH_2_COMPOSITE|PATH_3_HUMAN_CONTEXT_COMPOSITE|PATH_4_CONTENT_DESIGN|PATH_5_ABORT",',
    '      "applicable": boolean,',
    '      "contentReward": "high|medium|low|negligible",',
    '      "evidenceConfidence": "high|medium|low|none",',
    '      "executionCost": "none_abort|zero_reshoot|low_context_only|low_reshoot|medium_reshoot|high_reshoot",',
    '      "outcomeUncertainty": "none_abort|low|medium|high",',
    '      "rationale": string,',
    '      "strengths": string[],',
    '      "weaknesses": string[],',
    '      "prerequisites": string[],',
    '      "downsideIfFails": string',
    '    }',
    '  ]',
    '}',
  ].join('\n');

  const userPayload = JSON.stringify({
    caseId: input.caseId,
    domainLabel: input.domainLabel,
    existingFactsSummary: input.existingFactsSummary,
    humanContext: input.humanContext,
    candidatesByPath: input.candidatesByPath,
  });

  let pathEvaluations: PathEvaluation[];
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalTokens = 0;
  let finalModel = 'pre_evaluated_deterministic';

  if (Array.isArray(input.preEvaluatedPaths) && input.preEvaluatedPaths.length > 0) {
    pathEvaluations = normalizePathEvaluations(input.preEvaluatedPaths);
  } else {
    const comp = await callOpenAIChatCompletion({
      model: cfg.directorModel,
      expectJson: true,
      temperature: 0.15,
      maxTokens: 4200,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPayload },
      ],
    });

    totalPromptTokens = comp.promptTokens;
    totalCompletionTokens = comp.completionTokens;
    totalTokens = comp.totalTokens;
    finalModel = comp.model;

    let stage1Error: string | null = null;
    let parsedEvals: PathEvaluation[] | null = null;
    try {
      const parsed = extractJsonObject(comp.content);
      parsedEvals = normalizePathEvaluations(parsed.pathEvaluations);
    } catch (err) {
      stage1Error = err instanceof Error ? err.message : String(err);
    }

    let needsRepair = Boolean(stage1Error);
    let failedLines = stage1Error ? `- strict_normalization: ${stage1Error}` : '';

    if (parsedEvals) {
      const preliminaryGoalFit = buildOptionalGoalFitSummary(input, parsedEvals);
      const preliminaryWinner = selectWinnerFromEvaluations(parsedEvals, preliminaryGoalFit);
      const preAudit = auditContentDirectionResult({
        input,
        evalByPath: new Map(parsedEvals.map((e) => [e.pathId, e])),
        pathEvaluations: parsedEvals,
        winnerSelection: preliminaryWinner,
      });
      if (!preAudit.allAuditChecksPassed) {
        needsRepair = true;
        failedLines = preAudit.auditChecks
          .filter((c) => !c.passed)
          .map((c) => `- ${c.checkName}: ${c.detail}`)
          .join('\n');
      }
    }

    if (needsRepair) {
      const repairComp = await callOpenAIChatCompletion({
        model: cfg.directorModel,
        expectJson: true,
        temperature: 0.1,
        maxTokens: 4200,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPayload },
          { role: 'assistant', content: comp.content },
          {
            role: 'user',
            content: [
              '你刚才输出的 pathEvaluations 未通过严格校验或确定性护栏，失败项如下：',
              failedLines,
              '',
              '请严格修复上述失败项（确保全部 5 条路径完整、无重复、applicable 为严格布尔值、Path 4 非 zero_reshoot、无来源数字清零、退回严格 evidence 表述），只输出包含 pathEvaluations 的合法 JSON。',
            ].join('\n'),
          },
        ],
      });
      totalPromptTokens += repairComp.promptTokens;
      totalCompletionTokens += repairComp.completionTokens;
      totalTokens += repairComp.totalTokens;
      finalModel = repairComp.model;
      const repairedParsed = extractJsonObject(repairComp.content);
      parsedEvals = normalizePathEvaluations(repairedParsed.pathEvaluations);
    }

    pathEvaluations = parsedEvals!;
  }

  // Stage 2: Optional GoalFitEvaluator (strictly diagnostic; NEVER selects Winner directly)
  const goalFitSummary = buildOptionalGoalFitSummary(input, pathEvaluations);

  // Stage 3: Single Formal Program Selector for BOTH Baseline and Goal-Fit Enabled modes
  const winnerSelection = selectWinnerFromEvaluations(pathEvaluations, goalFitSummary);

  // Stage 4: Deterministic Guardrail Audit
  const evalByPath = new Map<ProductionPathId, PathEvaluation>(
    pathEvaluations.map((e) => [e.pathId, e])
  );
  const { auditChecks, allAuditChecksPassed } = auditContentDirectionResult({
    input,
    evalByPath,
    pathEvaluations,
    winnerSelection,
  });

  return {
    schemaVersion: 'content_direction_poc_v1_2',
    caseId: input.caseId,
    domainLabel: input.domainLabel,
    sourceKind: input.sourceKind,
    syntheticNote: input.syntheticNote ?? null,
    pathEvaluations,
    winnerSelection,
    goalFitSummary,
    auditChecks,
    allAuditChecksPassed,
    model: finalModel,
    tokenUsage: {
      promptTokens: totalPromptTokens,
      completionTokens: totalCompletionTokens,
      totalTokens,
    },
  };
}

/**
 * Helper: Evaluates optional Goal-Fit per path without mutating frozen Baseline behavior
 * when distributionGoal is absent or goalFitEnabled === false.
 */
function buildOptionalGoalFitSummary(
  input: ContentDirectionPocInput,
  pathEvaluations: PathEvaluation[]
): GoalFitSummary {
  const goal = input.distributionGoal ?? null;
  const enabled = Boolean(goal) && input.goalFitEnabled !== false;
  if (!enabled || !goal) {
    return {
      enabled: false,
      goal: null,
      evaluationsByPath: {},
    };
  }
  const candByPath = new Map(input.candidatesByPath.map((c) => [c.pathId, c]));
  const evaluationsByPath: Partial<Record<ProductionPathId, GoalFitResult>> = {};
  for (const ev of pathEvaluations) {
    const cand = candByPath.get(ev.pathId);
    evaluationsByPath[ev.pathId] = evaluateGoalFit({
      pathId: ev.pathId,
      applicable: ev.applicable,
      baseContentReward: ev.contentReward,
      evidenceConfidence: ev.evidenceConfidence,
      executionCost: ev.executionCost,
      outcomeUncertainty: ev.outcomeUncertainty,
      audienceValidation: cand?.audienceValidation ?? null,
      distributionGoal: goal,
    });
  }
  return {
    enabled: true,
    goal,
    evaluationsByPath,
  };
}

const ZERO_RESHOOT_PATHS = new Set<ProductionPathId>([
  'PATH_1_ATOMIC',
  'PATH_2_COMPOSITE',
  'PATH_3_HUMAN_CONTEXT_COMPOSITE',
]);

function rewardRank(r: RatingLevel): number {
  switch (r) {
    case 'high':
      return 3;
    case 'medium':
      return 2;
    case 'low':
      return 1;
    case 'negligible':
      return 0;
  }
}

interface EvaluatedPathWithGoalFit extends PathEvaluation {
  goalFit: GoalFitResult | null;
  effectiveReward: RatingLevel;
}

/**
 * Strict v1.2 Path 4 Viability Check:
 * - Branch 1: high effectiveReward + controllable reshoot cost (low_reshoot | medium_reshoot)
 * - Branch 2 (Strict Case 3 Boundary): applicable && effectiveReward >= medium &&
 *             evidenceConfidence === 'high' && executionCost === 'low_reshoot' &&
 *             outcomeUncertainty === 'low' && goalFit !== 'mismatch'
 */
function isViablePath4(d: EvaluatedPathWithGoalFit | null): d is EvaluatedPathWithGoalFit {
  if (!d || !d.applicable || d.goalFit?.goalFit === 'mismatch') {
    return false;
  }
  const highRewardControllable =
    d.effectiveReward === 'high' &&
    (d.executionCost === 'low_reshoot' || d.executionCost === 'medium_reshoot');
  const strictCase3Boundary =
    rewardRank(d.effectiveReward) >= rewardRank('medium') &&
    d.evidenceConfidence === 'high' &&
    d.executionCost === 'low_reshoot' &&
    d.outcomeUncertainty === 'low';
  return highRewardControllable || strictCase3Boundary;
}

/**
 * Private internal Candidate Selection stage used exclusively inside runContentDirectionSelectionPoc().
 * Unified v1.2 single program Selector for BOTH Baseline and Goal-Fit Enabled modes:
 * - Ordered viable candidate pool = [...viableZero, ...(isViablePath4(path4) ? [path4] : [])]
 * - Winner = orderedViable[0] (or PATH_5_ABORT if empty)
 * - runnerUp = orderedViable[1] (strictly the next viable candidate under the same rule, or null)
 * - Preserves conditional NOT_YET_OCCURRED_PROPOSAL framing for projected Audience Value
 */
function selectWinnerFromEvaluations(
  pathEvaluations: PathEvaluation[],
  goalFitSummary: GoalFitSummary
): ContentDirectionWinnerResult {
  const active = goalFitSummary.enabled;

  const evaluated: EvaluatedPathWithGoalFit[] = pathEvaluations.map((ev) => {
    const gf = active ? (goalFitSummary.evaluationsByPath[ev.pathId] ?? null) : null;
    const effectiveReward = applyGoalFitRewardAdjustment(ev.contentReward, gf);
    return {
      ...ev,
      goalFit: gf,
      effectiveReward,
    };
  });

  // Path-agnostic Tier 1: viable zero-reshoot paths
  const viableZero = evaluated
    .filter(
      (d) =>
        d.applicable &&
        ZERO_RESHOOT_PATHS.has(d.pathId) &&
        rewardRank(d.effectiveReward) >= rewardRank('medium') &&
        d.evidenceConfidence === 'high' &&
        d.goalFit?.goalFit !== 'mismatch'
    )
    .sort((a, b) => {
      const diff = rewardRank(b.effectiveReward) - rewardRank(a.effectiveReward);
      if (diff !== 0) return diff;
      const tieOrder: Record<ProductionPathId, number> = {
        PATH_1_ATOMIC: 0,
        PATH_2_COMPOSITE: 1,
        PATH_3_HUMAN_CONTEXT_COMPOSITE: 2,
        PATH_4_CONTENT_DESIGN: 3,
        PATH_5_ABORT: 4,
      };
      return tieOrder[a.pathId] - tieOrder[b.pathId];
    });

  const path4 =
    evaluated.find((d) => d.pathId === 'PATH_4_CONTENT_DESIGN' && d.applicable) ?? null;

  // Unified ordered viable pool under the exact same rule:
  // Winner = orderedViable[0], runnerUp = orderedViable[1] (next viable candidate under the same rule)
  const orderedViable: EvaluatedPathWithGoalFit[] = [
    ...viableZero,
    ...(isViablePath4(path4) ? [path4] : []),
  ];

  let winnerPath: ProductionPathId;
  let runnerUp: ProductionPathId | null = null;
  let upgradePath: UpgradeOption | null = null;
  let whyWinnerWins: string;
  let abortReason: string | null = null;

  if (orderedViable.length > 0 && ZERO_RESHOOT_PATHS.has(orderedViable[0].pathId)) {
    const top = orderedViable[0];
    winnerPath = top.pathId;
    runnerUp = orderedViable[1]?.pathId ?? null;
    if (
      path4 &&
      rewardRank(path4.effectiveReward) >= rewardRank('medium') &&
      path4.goalFit?.goalFit !== 'mismatch'
    ) {
      const projectedNote = path4.goalFit?.isProjectedNotYetOccurred
        ? '该补拍设计属于尚未发生的条件性提案，实际结果取决于现场执行。'
        : '该补拍设计需要额外拍摄与执行成本。';
      upgradePath = {
        pathId: path4.pathId,
        role: 'UPGRADE_OPTION',
        whyNotImmediateWinner: `已有零补拍方案 ${top.pathId} 满足当前发布目标与高确定性要求，无需强制补拍；${projectedNote}`,
        whenWorthUpgrading: `若后续希望进一步拓展目标受众并愿意承担 ${path4.executionCost} 成本，可将 ${path4.pathId} 作为条件性升级方案执行。`,
      };
    }
    whyWinnerWins = active
      ? `零补拍与高确定性前提下，${top.pathId} 有效内容回报为 ${top.effectiveReward}（goalFit=${top.goalFit?.goalFit ?? 'N/A'}），满足当前发布目标。`
      : `Baseline 模式（Goal-Fit 关闭）：${top.pathId} 在零补拍与高确定性下基础回报为 ${top.effectiveReward}。`;
  } else if (orderedViable.length > 0 && orderedViable[0].pathId === 'PATH_4_CONTENT_DESIGN') {
    const top4 = orderedViable[0];
    winnerPath = 'PATH_4_CONTENT_DESIGN';
    runnerUp = orderedViable[1]?.pathId ?? null;
    upgradePath = null;
    const projectedClause = top4.goalFit?.isProjectedNotYetOccurred
      ? '（注意：该方案为尚未发生的条件性拍摄提案，其潜在收益取决于实际执行结果，不构成已实现事实）'
      : '';
    whyWinnerWins = `零补拍路径有效回报不足或与当前目标错配；${top4.pathId} 满足严格补拍门槛（effectiveReward=${top4.effectiveReward}、evidenceConfidence=${top4.evidenceConfidence}、executionCost=${top4.executionCost}、outcomeUncertainty=${top4.outcomeUncertainty}），成为当前最合理选择${projectedClause}。`;
  } else {
    winnerPath = 'PATH_5_ABORT';
    runnerUp = null;
    upgradePath = null;
    whyWinnerWins =
      '零补拍路径与补拍路径均不满足当前目标的有效回报或成本要求，诚实选择 PATH_5_ABORT 停止生产。';
    abortReason = whyWinnerWins;
  }

  const whyAlternativesLose = evaluated
    .filter((d) => d.pathId !== winnerPath)
    .map((d) => {
      let reason: string;
      if (!d.applicable) {
        reason = `${d.pathId} 在当前素材条件下不可用（applicable=false）。`;
      } else if (d.pathId === 'PATH_5_ABORT') {
        reason = `存在满足有效回报与成本约束的可行方案 ${winnerPath}，无需放弃生产。`;
      } else if (d.goalFit?.goalFit === 'mismatch') {
        reason = `${d.pathId} 与当前发布目标存在结构性错配（reasonCode=${d.goalFit.reasonCode}），有效回报降为 ${d.effectiveReward}。`;
      } else if (d.pathId === 'PATH_4_CONTENT_DESIGN') {
        reason =
          winnerPath === 'PATH_5_ABORT'
            ? `${d.pathId} 有效回报（${d.effectiveReward}）或执行成本（${d.executionCost}）不具性价比。`
            : `${d.pathId} 需额外执行成本（${d.executionCost}）且结果存在不确定性，在已有零补拍可行方案下不作为首选。`;
      } else {
        reason = `${d.pathId} 有效回报（${d.effectiveReward}）或综合性价比低于 ${winnerPath}。`;
      }
      return { pathId: d.pathId, reason };
    });

  return {
    winnerPath,
    whyWinnerWins,
    whyAlternativesLose,
    runnerUp,
    upgradePath,
    abortReason,
  };
}
