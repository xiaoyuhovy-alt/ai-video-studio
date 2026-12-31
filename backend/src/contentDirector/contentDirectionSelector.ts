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

function normPath(v: unknown, fallback: ProductionPathId = 'PATH_5_ABORT'): ProductionPathId {
  const s = String(v || '').toUpperCase().trim() as ProductionPathId;
  return VALID_PATHS.has(s) ? s : fallback;
}

function normReward(v: unknown): RatingLevel {
  const s = String(v || '').toLowerCase().trim() as RatingLevel;
  return VALID_REWARD.has(s) ? s : 'low';
}

function normConfidence(v: unknown): ConfidenceLevel {
  const s = String(v || '').toLowerCase().trim() as ConfidenceLevel;
  return VALID_CONFIDENCE.has(s) ? s : 'low';
}

function normCost(v: unknown): ExecutionCostLevel {
  const s = String(v || '').toLowerCase().trim() as ExecutionCostLevel;
  return VALID_COST.has(s) ? s : 'zero_reshoot';
}

function normUncertainty(v: unknown): UncertaintyLevel {
  const s = String(v || '').toLowerCase().trim() as UncertaintyLevel;
  return VALID_UNCERTAINTY.has(s) ? s : 'medium';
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
 * Normalizes raw LLM or upstream PathEvaluation[] into canonical ALL_PATHS order,
 * strictly allowlisting only the 11 objective PathEvaluation fields and stripping
 * any hidden Winner-directive or priority/rank fields.
 */
export function normalizePathEvaluations(rawEvals: unknown): PathEvaluation[] {
  const list = Array.isArray(rawEvals) ? rawEvals : [];
  const evalByPath = new Map<ProductionPathId, PathEvaluation>();

  for (const item of list) {
    const o = (item || {}) as Record<string, unknown>;
    const pid = normPath(o.pathId);
    evalByPath.set(pid, {
      pathId: pid,
      applicable: Boolean(o.applicable),
      contentReward: normReward(o.contentReward),
      evidenceConfidence: normConfidence(o.evidenceConfidence),
      executionCost: normCost(o.executionCost),
      outcomeUncertainty: normUncertainty(o.outcomeUncertainty),
      rationale: String(o.rationale || '').trim(),
      strengths: toStringList(o.strengths),
      weaknesses: toStringList(o.weaknesses),
      prerequisites: toStringList(o.prerequisites),
      downsideIfFails: String(o.downsideIfFails || '').trim(),
    });
  }

  return ALL_PATHS.map(
    (pid) =>
      evalByPath.get(pid) ?? {
        pathId: pid,
        applicable: pid === 'PATH_5_ABORT',
        contentReward: 'negligible',
        evidenceConfidence: 'none',
        executionCost: 'none_abort',
        outcomeUncertainty: 'none_abort',
        rationale: '模型未返回该路径评估',
        strengths: [],
        weaknesses: ['未评估'],
        prerequisites: [],
        downsideIfFails: 'N/A',
      }
  );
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
 * Content Direction / Winner Selection POC Engine (v1.1 Final Boundary Closure).
 *
 * Neutral multi-path trade-off selector:
 * Evaluates all 5 production paths strictly on:
 *   1. Content Reward
 *   2. Evidence Confidence
 *   3. Execution Cost (including low_reshoot; Path 4 NEVER zero_reshoot)
 *   4. Outcome Uncertainty
 *
 * ZERO hardcoded domain answers or path bias.
 */
export async function runContentDirectionSelectionPoc(
  input: ContentDirectionPocInput
): Promise<ContentDirectionPocResult> {
  const cfg = getActiveOpenAIConfig();

  const systemPrompt = [
    '你是 Content Direction / Winner Selection 决策器（多生产路径权衡引擎）。',
    '你面对同一批素材衍生出的最多 5 条候选生产路径：',
    '- PATH_1_ATOMIC：直接使用单个镜头形成内容（可为 zero_reshoot）',
    '- PATH_2_COMPOSITE：仅用已有素材，通过合法关系组合形成更高价值命题（可为 zero_reshoot）',
    '- PATH_3_HUMAN_CONTEXT_COMPOSITE：引入用户确认的真实 Human Context 解锁合法跨空间/跨上下文关系（可为 zero_reshoot 或 low_context_only）',
    '- PATH_4_CONTENT_DESIGN：主动设计新的真实世界事件/测试，涉及现实拍摄或协调成本（绝对不能是 zero_reshoot！低成本现实拍摄用 low_reshoot，较高成本用 medium_reshoot，高成本/多方协调/安全审批用 high_reshoot）',
    '- PATH_5_ABORT：当前路径均不足以形成值得投入的内容价值，建议放弃生产（none_abort）',
    '',
    '【核心权衡原则 — 绝对不得机械偏向任何单一路径】：',
    '1. 仅基于 4 个正交维度做综合判断：',
    '   - contentReward（high / medium / low / negligible）',
    '   - evidenceConfidence（high / medium / low / none）',
    '   - executionCost（none_abort / zero_reshoot / low_context_only / low_reshoot / medium_reshoot / high_reshoot）',
    '   - outcomeUncertainty（none_abort / low / medium / high）',
    '2. 「当前最值得立即生产的方案（Winner）」≠「理论内容上限最高的方案」：',
    '   - 如果零补拍方案（Path 1 / 2 / 3）本身已具备足够的真实内容回报与高证据确定性，绝不能为了显得“更高级”强迫用户补拍 Path 4；高上限但需补拍的 Path 4 可放进 upgradePath（role: "UPGRADE_OPTION"）。',
    '   - 强 Atomic（单镜已完整具备高回报与高确定性）必须能够战胜仅做弱填充、无实质新命题的弱 Composite，不得存在 Composite bias。',
    '   - 当所有路径（包括 Path 4）性价比均不足（低回报或高成本高不确定性）时，必须敢于直接选 PATH_5_ABORT 为 Winner，不能因为“有 Content Design 能做”就默认继续生产。',
    '3. 【严格证据边界 — Director 消费 evidence，不消费未经验证的 prose】：',
    '   - 只允许基于输入中的 existingFactsSummary 与 humanContext 字面事实推理；即使上游候选摘要里出现略微越界的措辞（如「自主全流程实施」「全流程闭环」「不可辩驳」），你也必须主动退回到客观 evidence 表述（例如「车间加工与户外完工案例互证」），绝不得沿用或升级为已验证事实！',
    '   - 严禁脑补输入中从未观察到的细节（例如画面只有拔河拉扯，就绝不能写「听从松口指令」）。',
    '4. 【严格禁止新增未经来源支持的数字】：',
    '   - 在所有 rationale、whyWinnerWins、whyAlternativesLose、upgradePath、abortReason 等文本中，严禁自己创造任何未在 existingFactsSummary / humanContext / evidenceBasis 中出现的数字（包括拍摄时长如「5分钟」、距离、数量、尺寸、性能数值、概率比例、以及中文度量词如「五分钟」「三次」）。',
    '   - 改用定性描述（如「短时拍摄」「低成本现场测试」「多镜组合」「单镜」）。',
    '',
    '必须对全部 5 条路径逐一输出评估（若某路径在输入中 available=false，仍需输出其评估并标记 applicable=false）。',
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
    '  ],',
    '  "winnerSelection": {',
    '    "winnerPath": "PATH_1_ATOMIC|PATH_2_COMPOSITE|PATH_3_HUMAN_CONTEXT_COMPOSITE|PATH_4_CONTENT_DESIGN|PATH_5_ABORT",',
    '    "whyWinnerWins": string,',
    '    "whyAlternativesLose": [{ "pathId": string, "reason": string }],',
    '    "runnerUp": "PATH_1_ATOMIC|...|null",',
    '    "upgradePath": {',
    '      "pathId": "PATH_4_CONTENT_DESIGN|...",',
    '      "role": "UPGRADE_OPTION",',
    '      "whyNotImmediateWinner": string,',
    '      "whenWorthUpgrading": string',
    '    } | null,',
    '    "abortReason": string | null',
    '  }',
    '}',
  ].join('\n');

  const userPayload = JSON.stringify({
    caseId: input.caseId,
    domainLabel: input.domainLabel,
    existingFactsSummary: input.existingFactsSummary,
    humanContext: input.humanContext,
    candidatesByPath: input.candidatesByPath,
  });

  const parseAndAudit = (rawContent: string) => {
    const parsed = extractJsonObject(rawContent);
    const pathEvaluations = normalizePathEvaluations(parsed.pathEvaluations);
    const evalByPath = new Map<ProductionPathId, PathEvaluation>(
      pathEvaluations.map((e) => [e.pathId, e])
    );

    const wsRaw = (parsed.winnerSelection || {}) as Record<string, unknown>;
    const winnerPath = normPath(wsRaw.winnerPath, 'PATH_5_ABORT');
    const runnerUp =
      wsRaw.runnerUp &&
      VALID_PATHS.has(String(wsRaw.runnerUp).toUpperCase().trim() as ProductionPathId)
        ? normPath(wsRaw.runnerUp)
        : null;

    let upgradePath: UpgradeOption | null = null;
    if (wsRaw.upgradePath && typeof wsRaw.upgradePath === 'object') {
      const up = wsRaw.upgradePath as Record<string, unknown>;
      const upId = normPath(up.pathId, 'PATH_4_CONTENT_DESIGN');
      if (upId !== winnerPath) {
        upgradePath = {
          pathId: upId,
          role: 'UPGRADE_OPTION',
          whyNotImmediateWinner: String(up.whyNotImmediateWinner || '').trim(),
          whenWorthUpgrading: String(up.whenWorthUpgrading || '').trim(),
        };
      }
    }

    const winnerSelection: ContentDirectionWinnerResult = {
      winnerPath,
      whyWinnerWins: String(wsRaw.whyWinnerWins || '').trim(),
      whyAlternativesLose: Array.isArray(wsRaw.whyAlternativesLose)
        ? wsRaw.whyAlternativesLose.map((x) => {
            const xo = (x || {}) as Record<string, unknown>;
            return {
              pathId: normPath(xo.pathId),
              reason: String(xo.reason || '').trim(),
            };
          })
        : [],
      runnerUp: runnerUp === winnerPath ? null : runnerUp,
      upgradePath,
      abortReason:
        winnerPath === 'PATH_5_ABORT'
          ? String(wsRaw.abortReason || wsRaw.whyWinnerWins || '').trim() || null
          : null,
    };

    const { auditChecks, allAuditChecksPassed } = auditContentDirectionResult({
      input,
      evalByPath,
      pathEvaluations,
      winnerSelection,
    });

    return { pathEvaluations, winnerSelection, auditChecks, allAuditChecksPassed };
  };

  let pathEvaluations: PathEvaluation[];
  let baselineWinnerSelection: ContentDirectionWinnerResult | null = null;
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
        maxTokens: 4200,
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
              '请严格修复上述失败项（保持原本的理性权衡结论，修正 Path 4 的 executionCost、删除无来源数字、退回严格 evidence 表述），重新输出完整合法的 JSON。',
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

    pathEvaluations = evaluated.pathEvaluations;
    baselineWinnerSelection = evaluated.winnerSelection;
  }

  // Stage 2: Optional GoalFitEvaluator (strictly diagnostic; NEVER selects Winner directly)
  const goalFitSummary = buildOptionalGoalFitSummary(input, pathEvaluations);

  // Stage 3: Single Formal Candidate Selection inside runContentDirectionSelectionPoc()
  // - When Goal-Fit is disabled AND live LLM produced baselineWinnerSelection -> exact Baseline untouched
  // - Otherwise -> single formal selectWinnerFromEvaluations() consumes GoalFitResult
  const winnerSelection =
    !goalFitSummary.enabled && baselineWinnerSelection
      ? baselineWinnerSelection
      : selectWinnerFromEvaluations(pathEvaluations, goalFitSummary);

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
    schemaVersion: 'content_direction_poc_v1_1',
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

/**
 * Private internal Candidate Selection stage used exclusively inside runContentDirectionSelectionPoc().
 * - Consumes Stage 1 PathEvaluation[] + Stage 2 GoalFitSummary (if enabled)
 * - Applies GoalFitResult's rewardAdjustment signal without letting GoalFitEvaluator pick a Winner
 * - Preserves conditional NOT_YET_OCCURRED_PROPOSAL framing for projected Audience Value
 * - When goalFitSummary.enabled === false -> exact Baseline comparison (zero Goal-Fit influence)
 */
function selectWinnerFromEvaluations(
  pathEvaluations: PathEvaluation[],
  goalFitSummary: GoalFitSummary
): ContentDirectionWinnerResult {
  const active = goalFitSummary.enabled;

  const evaluated = pathEvaluations.map((ev) => {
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

  let winnerPath: ProductionPathId;
  let runnerUp: ProductionPathId | null = null;
  let upgradePath: UpgradeOption | null = null;
  let whyWinnerWins: string;
  let abortReason: string | null = null;

  if (viableZero.length > 0) {
    const top = viableZero[0];
    winnerPath = top.pathId;
    runnerUp = viableZero[1]?.pathId ?? (path4 ? path4.pathId : null);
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
  } else if (
    path4 &&
    path4.effectiveReward === 'high' &&
    path4.goalFit?.goalFit !== 'mismatch' &&
    (path4.executionCost === 'low_reshoot' || path4.executionCost === 'medium_reshoot')
  ) {
    winnerPath = 'PATH_4_CONTENT_DESIGN';
    const bestZero = evaluated.find(
      (d) => d.applicable && ZERO_RESHOOT_PATHS.has(d.pathId) && d.evidenceConfidence === 'high'
    );
    runnerUp = bestZero?.pathId ?? 'PATH_5_ABORT';
    upgradePath = null;
    const projectedClause = path4.goalFit?.isProjectedNotYetOccurred
      ? '（注意：该方案为尚未发生的条件性拍摄提案，其潜在收益取决于实际执行结果，不构成已实现事实）'
      : '';
    whyWinnerWins = `零补拍路径有效回报不足或与当前目标错配；${path4.pathId} 有效回报为 high 且成本可控（${path4.executionCost}），成为当前最合理选择${projectedClause}。`;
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
