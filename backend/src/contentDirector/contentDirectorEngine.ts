import { callOpenAIChatCompletion, getActiveOpenAIConfig } from '../ai/openaiClient.js';
import { extractJsonObject } from '../intelligence/materialIntelligence.js';
import type {
  ContentDirectorInput,
  ContentDirectorIntelligenceReport,
  ContentHypothesis,
  ContentOpportunity,
  ContentValueEvaluation,
  HumanMotivation,
  HumanMotivationAnalysis,
  OpportunityType,
  RejectedOpportunityRecord,
  ShotTimeRangeRef,
  WinnerDecisionStatus,
  WinnerSelectionResult,
} from './types.js';

const VALID_OPP_TYPES = new Set<OpportunityType>([
  'curiosity',
  'contrast',
  'transformation',
  'capability',
  'emotion',
  'conflict_tension',
  'discovery',
  'relationship',
  'visual_spectacle',
  'utility',
  'social_participation',
  'story_narrative',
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

function normalizeOppType(v: unknown): OpportunityType {
  const s = String(v || '').toLowerCase().trim() as OpportunityType;
  return VALID_OPP_TYPES.has(s) ? s : 'curiosity';
}

function normalizeMotivations(raw: unknown): HumanMotivation[] {
  if (!Array.isArray(raw)) return ['curiosity'];
  const list = raw
    .map((x) => String(x || '').toLowerCase().trim() as HumanMotivation)
    .filter((x) => VALID_MOTIVATIONS.has(x));
  return list.length > 0 ? Array.from(new Set(list)) : ['curiosity'];
}

function parseTimeRanges(
  raw: unknown,
  validShots: Map<string, { clipName: string; usableRangeSec: [number, number] }>
): ShotTimeRangeRef[] {
  if (!Array.isArray(raw)) return [];
  const out: ShotTimeRangeRef[] = [];
  for (const item of raw) {
    const o = (item || {}) as Record<string, unknown>;
    const shotId = String(o.shotId || '').trim();
    const meta = validShots.get(shotId);
    if (!meta) continue;
    const startSec = Number.isFinite(Number(o.startSec)) ? Number(o.startSec) : meta.usableRangeSec[0];
    const endSec = Number.isFinite(Number(o.endSec)) ? Number(o.endSec) : meta.usableRangeSec[1];
    out.push({
      shotId,
      clipName: meta.clipName,
      startSec: Math.round(startSec * 100) / 100,
      endSec: Math.round(endSec * 100) / 100,
      observedFactInRange: String(o.observedFactInRange || '').trim(),
    });
  }
  return out;
}

/**
 * Content Director Intelligence v1 POC Engine.
 * - Consumes ONLY frozen Phase 2 / Phase 5 perception summaries (never re-analyzes raw pixels).
 * - Applies locked 4 Core Hard Gates (Evidence + Attention + Reward + Closure)
 *   and 3 non-veto Competition Factors (Propagation + Operational Fit + Trend Fit=NOT_IMPLEMENTED).
 * - Deterministically enforces NO_STRONG_CONTENT_OPPORTUNITY when no opportunity passes the hard gates.
 */
export async function runContentDirectorIntelligenceV1(
  input: ContentDirectorInput
): Promise<ContentDirectorIntelligenceReport> {
  const cfg = getActiveOpenAIConfig();
  const validShots = new Map(
    input.shots.map((s) => [s.shotId, { clipName: s.clipName, usableRangeSec: s.usableRangeSec }])
  );

  const systemPrompt = [
    '你是 Content Director Intelligence v1（上游内容决策层，不是剪辑师，不是文案写手，也不是流量机器）。',
    '你只消费已有 Phase 2 / Phase 5 的客观感知事实，绝不重新想象画面，绝不编造素材不存在的事实。',
    '你的唯一任务是回答：① 这批素材里有哪些真实 Content Opportunities？② 它们分别触发了什么人性动机，是否通过 4 道内容成立硬门槛？③ 如果值得做，最值得做成什么内容（Winner）？如果素材本身平庸空洞、没有真实看点与闭环，必须诚实拒绝生产（NO_STRONG_CONTENT_OPPORTUNITY）！',
    '',
    '【已锁定的架构规则 — 必须严格遵守】：',
    '1. Evidence 硬门槛：任何 Opportunity 必须严格基于输入 shots/moments 中真实发生的事实，禁止编造“第一次”“胆子大”“很聪明”“抗台风”“自有厂房”等无证据故事或动物/人物心理推测！',
    '2. 4 道内容成立核心硬门槛（非单一黑盒总分）：',
    '   - evidence: PASS | FAIL（素材能否证明？）',
    '   - attention: PASS | WEAK | FAIL（有无真实注意力触发因素？若全是模糊空走廊/静止地板/无主体动作 → FAIL）',
    '   - reward: PASS | WEAK | FAIL（观众继续看能否获得新认知/情绪回报/具体结果/实用/娱乐价值？若无 → FAIL）',
    '   - closure: PASS | WEAK | FAIL（能否形成 Promise → Expectation → Evidence → Payoff 闭环？若不能 → FAIL/WEAK）',
    '3. 3 项 Winner 竞争因素（非一票否决，只用于择优与区分高/中价值）：',
    '   - propagation (strong|moderate|weak): 治愈/安静型好内容即使传播性为 moderate/weak，只要 4 道核心硬门槛成立，仍然合法！',
    '   - operationalFit (strong|moderate|weak|unknown_no_account_context): 无账号上下文时必须填 unknown_no_account_context！',
    '   - trendFit: 强制固定 status="NOT_IMPLEMENTED"，严禁假装系统已有真实网感或热点数据！',
    '4. 等级判定（overallTier）：',
    '   - high_value：4 道硬门槛全 PASS，且有明确强注意力/强反差或强结果回报；',
    '   - medium_conditional：evidence=PASS 且至少构成轻度可看闭环（例如日常冲咖啡/轻治愈画面），但注意力/冲突/差异化偏温和（attention/reward 有 WEAK，无 FAIL）；',
    '   - low_value：attention=FAIL 或 reward=FAIL 或 closure=FAIL（例如空走廊、模糊地板、纯抖动废片）；',
    '   - rejected_evidence：evidence=FAIL。',
    '5. Content Hypotheses：',
    '   - 对每个 high_value Opportunity 生成至少 2 个不同角度的 ContentHypothesis；',
    '   - 对 medium_conditional Opportunity 生成 1–2 个诚实标注局限性的 Hypothesis；',
    '   - 对 low_value / rejected_evidence 不强行造 Hypothesis！',
    '6. Winner Selection：',
    '   - 若存在 high_value Winner → decisionStatus="WINNER_SELECTED"；',
    '   - 若最高只有 medium_conditional（无 high_value）→ decisionStatus="CONDITIONAL_MEDIUM_WINNER"，并在 whyWinnerWins 中诚实说明它属于中等价值/有条件可做，切勿吹嘘为爆款！',
    '   - 若所有 Opportunity 都是 low_value 或 rejected_evidence → 必须输出 decisionStatus="NO_STRONG_CONTENT_OPPORTUNITY"，winner=null，并说明 noProductionReason！',
    '',
    '只输出严格合法、精炼紧凑的 JSON（每条描述字段控制在 15–40 字内，opportunities 最多 4 条；全中文，字符串内部一律用「」或‘’，禁止未转义英文双引号 "）：',
    '{',
    '  "opportunities": [',
    '    {',
    '      "opportunityId": "opp_1",',
    '      "type": "curiosity|contrast|transformation|capability|emotion|conflict_tension|discovery|relationship|visual_spectacle|utility|social_participation|story_narrative",',
    '      "factualBasis": string,',
    '      "evidenceShotIds": string[],',
    '      "evidenceTimeRanges": [{ "shotId": string, "startSec": number, "endSec": number, "observedFactInRange": string }],',
    '      "trigger": string,',
    '      "audienceQuestion": string,',
    '      "expectedPayoff": string,',
    '      "humanMotivation": string[],',
    '      "evidenceStrength": "strong|moderate|weak|insufficient",',
    '      "evidenceGate": { "verdict": "PASS|REJECT", "canFootageProveIt": boolean, "rejectionReason": string|null },',
    '      "risks": string[]',
    '    }',
    '  ],',
    '  "motivationAnalyses": [',
    '    { "opportunityId": string, "primaryMotivation": string, "secondaryMotivations": string[], "psychologicalMechanism": string, "mindReadingRiskCheck": "clean|risk_flagged" }',
    '  ],',
    '  "valueEvaluations": [',
    '    {',
    '      "opportunityId": string,',
    '      "coreHardGates": {',
    '        "evidence": { "outcome": "PASS|FAIL", "rationale": string },',
    '        "attention": { "outcome": "PASS|WEAK|FAIL", "rationale": string },',
    '        "reward": { "outcome": "PASS|WEAK|FAIL", "rationale": string },',
    '        "closure": { "outcome": "PASS|WEAK|FAIL", "rationale": string }',
    '      },',
    '      "competitionFactors": {',
    '        "propagation": { "level": "strong|moderate|weak", "paths": string[], "rationale": string },',
    '        "operationalFit": { "level": "strong|moderate|weak|unknown_no_account_context", "rationale": string }',
    '      },',
    '      "overallTier": "high_value|medium_conditional|low_value|rejected_evidence"',
    '    }',
    '  ],',
    '  "hypotheses": [',
    '    {',
    '      "hypothesisId": "hyp_1",',
    '      "opportunityId": string,',
    '      "hook": string,',
    '      "corePromise": string,',
    '      "storyStructure": string[],',
    '      "keyEvidence": [{ "shotId": string, "startSec": number, "endSec": number, "observedFactInRange": string }],',
    '      "payoff": string,',
    '      "audience": string,',
    '      "humanMotivation": string[],',
    '      "propagationMechanism": string,',
    '      "evidenceRisk": string,',
    '      "operationalReason": string',
    '    }',
    '  ],',
    '  "winnerSelection": {',
    '    "decisionStatus": "WINNER_SELECTED|CONDITIONAL_MEDIUM_WINNER|NO_STRONG_CONTENT_OPPORTUNITY",',
    '    "winnerHypothesisId": string|null,',
    '    "runnerUpHypothesisIds": string[],',
    '    "rejectedOpportunities": [{ "opportunityId": string, "reason": string, "failedGate": string }],',
    '    "whyWinnerWins": string,',
    '    "whyAlternativesLose": [{ "hypothesisId": string, "reason": string }],',
    '    "noProductionReason": string|null',
    '  },',
    '  "openUncertainties": string[]',
    '}',
  ].join('\n');

  const userPayload = JSON.stringify({
    caseId: input.caseId,
    domainLabel: input.domainLabel,
    sourceKind: input.sourceKind,
    accountContext: input.accountContext ?? null,
    shots: input.shots,
    moments: input.moments,
    relationships: input.relationships,
    unsupportedClaimsDoNotFabricate: input.unsupportedClaims,
  });

  const comp = await callOpenAIChatCompletion({
    model: cfg.directorModel,
    expectJson: true,
    temperature: 0.15,
    maxTokens: 6000,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPayload },
    ],
  });

  const parsed = extractJsonObject(comp.content);

  // 1. Parse & deterministically sanitize Opportunities
  const rawOpps = Array.isArray(parsed.opportunities) ? parsed.opportunities : [];
  const opportunities: ContentOpportunity[] = rawOpps.map((item, idx) => {
    const o = (item || {}) as Record<string, unknown>;
    const validShotIds = Array.from(
      new Set((Array.isArray(o.evidenceShotIds) ? o.evidenceShotIds.map(String) : []).filter((id) => validShots.has(id)))
    );
    const ranges = parseTimeRanges(o.evidenceTimeRanges, validShots);
    const eg = (o.evidenceGate || {}) as Record<string, unknown>;
    const canProve = Boolean(eg.canFootageProveIt) && validShotIds.length > 0;
    const verdict: 'PASS' | 'REJECT' = canProve && String(eg.verdict).toUpperCase() === 'PASS' ? 'PASS' : 'REJECT';

    return {
      opportunityId: String(o.opportunityId || `opp_${idx + 1}`),
      type: normalizeOppType(o.type),
      factualBasis: String(o.factualBasis || '').trim(),
      evidenceShotIds: validShotIds,
      evidenceTimeRanges: ranges,
      trigger: String(o.trigger || '').trim(),
      audienceQuestion: String(o.audienceQuestion || '').trim(),
      expectedPayoff: String(o.expectedPayoff || '').trim(),
      humanMotivation: normalizeMotivations(o.humanMotivation),
      evidenceStrength:
        validShotIds.length === 0
          ? 'insufficient'
          : (['strong', 'moderate', 'weak', 'insufficient'].includes(String(o.evidenceStrength))
              ? (String(o.evidenceStrength) as ContentOpportunity['evidenceStrength'])
              : 'moderate'),
      evidenceGate: {
        verdict,
        canFootageProveIt: canProve,
        rejectionReason: verdict === 'REJECT' ? String(eg.rejectionReason || '素材证据不足，无法支撑该机会') : null,
      },
      risks: Array.isArray(o.risks) ? o.risks.map(String).filter(Boolean) : [],
    };
  });

  const oppById = new Map(opportunities.map((o) => [o.opportunityId, o]));

  // 2. Parse Motivations
  const rawMots = Array.isArray(parsed.motivationAnalyses) ? parsed.motivationAnalyses : [];
  const motivationAnalyses: HumanMotivationAnalysis[] = rawMots.map((m) => {
    const o = (m || {}) as Record<string, unknown>;
    const prim = normalizeMotivations([o.primaryMotivation])[0];
    return {
      opportunityId: String(o.opportunityId || ''),
      primaryMotivation: prim,
      secondaryMotivations: normalizeMotivations(o.secondaryMotivations).filter((x) => x !== prim),
      psychologicalMechanism: String(o.psychologicalMechanism || '').trim(),
      mindReadingRiskCheck: String(o.mindReadingRiskCheck) === 'risk_flagged' ? 'risk_flagged' : 'clean',
    };
  });

  // 3. Parse Value Evaluations + deterministic hard-gate tier enforcement
  const rawVals = Array.isArray(parsed.valueEvaluations) ? parsed.valueEvaluations : [];
  const valueEvaluations: ContentValueEvaluation[] = rawVals.map((v) => {
    const o = (v || {}) as Record<string, unknown>;
    const oid = String(o.opportunityId || '');
    const opp = oppById.get(oid);
    const cg = (o.coreHardGates || {}) as Record<string, Record<string, unknown>>;
    const cf = (o.competitionFactors || {}) as Record<string, Record<string, unknown>>;

    const evOut: 'PASS' | 'FAIL' =
      opp?.evidenceGate.verdict === 'PASS' && String(cg.evidence?.outcome).toUpperCase() === 'PASS' ? 'PASS' : 'FAIL';
    const normCore = (x: unknown): 'PASS' | 'WEAK' | 'FAIL' => {
      const s = String(x || '').toUpperCase();
      return s === 'PASS' || s === 'WEAK' || s === 'FAIL' ? s : 'WEAK';
    };
    const attOut = normCore(cg.attention?.outcome);
    const rewOut = normCore(cg.reward?.outcome);
    const cloOut = normCore(cg.closure?.outcome);

    let overallTier: ContentValueEvaluation['overallTier'];
    if (evOut === 'FAIL') {
      overallTier = 'rejected_evidence';
    } else if (attOut === 'FAIL' || rewOut === 'FAIL' || cloOut === 'FAIL') {
      overallTier = 'low_value';
    } else if (attOut === 'PASS' && rewOut === 'PASS' && cloOut === 'PASS') {
      overallTier = 'high_value';
    } else {
      overallTier = 'medium_conditional';
    }

    const opLevelRaw = String(cf.operationalFit?.level || 'unknown_no_account_context');
    const opLevel: ContentValueEvaluation['competitionFactors']['operationalFit']['level'] = !input.accountContext
      ? 'unknown_no_account_context'
      : (['strong', 'moderate', 'weak', 'unknown_no_account_context'].includes(opLevelRaw)
          ? (opLevelRaw as ContentValueEvaluation['competitionFactors']['operationalFit']['level'])
          : 'moderate');

    const propLevelRaw = String(cf.propagation?.level || 'weak');
    const propLevel: 'strong' | 'moderate' | 'weak' =
      propLevelRaw === 'strong' || propLevelRaw === 'moderate' ? propLevelRaw : 'weak';

    const validPaths = new Set(['share', 'comment', 'save', 'follow', 'imitate', 'continue_watching']);
    const propPaths = Array.isArray(cf.propagation?.paths)
      ? (cf.propagation.paths.map(String).filter((p) => validPaths.has(p)) as ContentValueEvaluation['competitionFactors']['propagation']['paths'])
      : [];

    return {
      opportunityId: oid,
      coreHardGates: {
        evidence: { outcome: evOut, rationale: String(cg.evidence?.rationale || '') },
        attention: { outcome: attOut, rationale: String(cg.attention?.rationale || '') },
        reward: { outcome: rewOut, rationale: String(cg.reward?.rationale || '') },
        closure: { outcome: cloOut, rationale: String(cg.closure?.rationale || '') },
      },
      competitionFactors: {
        propagation: {
          level: propLevel,
          paths: propPaths,
          rationale: String(cf.propagation?.rationale || ''),
        },
        operationalFit: {
          level: opLevel,
          rationale: String(cf.operationalFit?.rationale || (input.accountContext ? '' : '无目标账号画像输入')),
        },
        trendFit: {
          status: 'NOT_IMPLEMENTED',
          rationale: 'Culture / Trend Intelligence 尚未实现，v1 不假装具备真实网感数据',
        },
      },
      overallTier,
    };
  });

  const valByOppId = new Map(valueEvaluations.map((v) => [v.opportunityId, v]));

  // 4. Parse Hypotheses (ONLY keep hypotheses whose parent opportunity passed Evidence + is not low_value)
  const rawHyps = Array.isArray(parsed.hypotheses) ? parsed.hypotheses : [];
  const hypotheses: ContentHypothesis[] = rawHyps
    .map((h, idx) => {
      const o = (h || {}) as Record<string, unknown>;
      const oid = String(o.opportunityId || '');
      const ranges = parseTimeRanges(o.keyEvidence, validShots);
      return {
        hypothesisId: String(o.hypothesisId || `hyp_${idx + 1}`),
        opportunityId: oid,
        hook: String(o.hook || '').trim(),
        corePromise: String(o.corePromise || '').trim(),
        storyStructure: Array.isArray(o.storyStructure) ? o.storyStructure.map(String).filter(Boolean) : [],
        keyEvidence: ranges,
        payoff: String(o.payoff || '').trim(),
        audience: String(o.audience || '').trim(),
        humanMotivation: normalizeMotivations(o.humanMotivation),
        trendAngle: 'NOT_IMPLEMENTED' as const,
        propagationMechanism: String(o.propagationMechanism || '').trim(),
        evidenceRisk: String(o.evidenceRisk || '').trim(),
        operationalReason: String(o.operationalReason || '').trim(),
      };
    })
    .filter((h) => {
      const val = valByOppId.get(h.opportunityId);
      return val && (val.overallTier === 'high_value' || val.overallTier === 'medium_conditional');
    });

  const hypById = new Map(hypotheses.map((h) => [h.hypothesisId, h]));

  // 5. Deterministic Winner Selection enforcement (guarantees NO_STRONG_CONTENT_OPPORTUNITY when no viable opp passes)
  const wsRaw = (parsed.winnerSelection || {}) as Record<string, unknown>;
  const rejectedOpportunities: RejectedOpportunityRecord[] = [];
  for (const opp of opportunities) {
    const val = valByOppId.get(opp.opportunityId);
    if (!val || val.overallTier === 'low_value' || val.overallTier === 'rejected_evidence') {
      const failedGate =
        opp.evidenceGate.verdict === 'REJECT'
          ? 'Evidence Hard Gate'
          : val?.coreHardGates.attention.outcome === 'FAIL'
            ? 'Gate 1: Attention'
            : val?.coreHardGates.reward.outcome === 'FAIL'
              ? 'Gate 2: Reward'
              : 'Gate 3: Closure';
      rejectedOpportunities.push({
        opportunityId: opp.opportunityId,
        reason:
          opp.evidenceGate.rejectionReason ||
          val?.coreHardGates.attention.rationale ||
          val?.coreHardGates.reward.rationale ||
          '未通过内容成立核心硬门槛',
        failedGate,
      });
    }
  }

  const highValueHyps = hypotheses.filter((h) => valByOppId.get(h.opportunityId)?.overallTier === 'high_value');
  const medValueHyps = hypotheses.filter((h) => valByOppId.get(h.opportunityId)?.overallTier === 'medium_conditional');

  let decisionStatus: WinnerDecisionStatus;
  let winner: ContentHypothesis | null = null;
  let runnerUps: ContentHypothesis[] = [];
  let noProductionReason: string | null = null;

  const requestedWinner = hypById.get(String(wsRaw.winnerHypothesisId || '')) ?? null;

  if (highValueHyps.length > 0) {
    decisionStatus = 'WINNER_SELECTED';
    winner =
      requestedWinner && valByOppId.get(requestedWinner.opportunityId)?.overallTier === 'high_value'
        ? requestedWinner
        : highValueHyps[0];
    runnerUps = hypotheses.filter((h) => h.hypothesisId !== winner!.hypothesisId);
  } else if (medValueHyps.length > 0) {
    decisionStatus = 'CONDITIONAL_MEDIUM_WINNER';
    winner =
      requestedWinner && valByOppId.get(requestedWinner.opportunityId)?.overallTier === 'medium_conditional'
        ? requestedWinner
        : medValueHyps[0];
    runnerUps = medValueHyps.filter((h) => h.hypothesisId !== winner!.hypothesisId);
  } else {
    decisionStatus = 'NO_STRONG_CONTENT_OPPORTUNITY';
    winner = null;
    runnerUps = [];
    noProductionReason =
      String(wsRaw.noProductionReason || '').trim() ||
      '所有候选机会均未通过 Evidence / Attention / Reward / Closure 核心硬门槛，不建议投入生产。';
  }

  const winnerVal = winner ? valByOppId.get(winner.opportunityId) : null;
  const winnerOpp = winner ? oppById.get(winner.opportunityId) : null;

  const winnerSelection: WinnerSelectionResult = {
    decisionStatus,
    winner,
    runnerUps,
    rejectedOpportunities,
    whyWinnerWins: winner ? String(wsRaw.whyWinnerWins || '').trim() : '',
    whyAlternativesLose: Array.isArray(wsRaw.whyAlternativesLose)
      ? wsRaw.whyAlternativesLose.map((item) => {
          const o = (item || {}) as Record<string, unknown>;
          return {
            hypothesisId: String(o.hypothesisId || ''),
            reason: String(o.reason || '').trim(),
          };
        })
      : [],
    noProductionReason,
    traceChain:
      winner && winnerVal && winnerOpp
        ? {
            winnerHypothesisId: winner.hypothesisId,
            opportunityId: winner.opportunityId,
            humanMotivations: winner.humanMotivation,
            coreHardGatesSummary: `Evidence=${winnerVal.coreHardGates.evidence.outcome}, Attention=${winnerVal.coreHardGates.attention.outcome}, Reward=${winnerVal.coreHardGates.reward.outcome}, Closure=${winnerVal.coreHardGates.closure.outcome}`,
            competitionFactorsSummary: `Propagation=${winnerVal.competitionFactors.propagation.level}, OperationalFit=${winnerVal.competitionFactors.operationalFit.level}, TrendFit=NOT_IMPLEMENTED`,
            evidenceSummary: winnerOpp.factualBasis,
            sourceShotsAndRanges: winner.keyEvidence.length > 0 ? winner.keyEvidence : winnerOpp.evidenceTimeRanges,
          }
        : null,
  };

  return {
    schemaVersion: 'content_director_intelligence_v1',
    caseId: input.caseId,
    projectId: input.projectId,
    domainLabel: input.domainLabel,
    sourceKind: input.sourceKind,
    syntheticNote: input.syntheticNote ?? null,
    trendCultureStatus: 'NOT_IMPLEMENTED',
    model: comp.model,
    tokenUsage: {
      promptTokens: comp.promptTokens,
      completionTokens: comp.completionTokens,
      totalTokens: comp.totalTokens,
    },
    opportunities,
    motivationAnalyses,
    valueEvaluations,
    hypotheses,
    winnerSelection,
    openUncertainties: Array.isArray(parsed.openUncertainties)
      ? parsed.openUncertainties.map(String).filter(Boolean)
      : ['Culture / Trend Intelligence = NOT_IMPLEMENTED'],
  };
}
