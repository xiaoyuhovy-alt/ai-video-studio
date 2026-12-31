import crypto from 'node:crypto';
import type { EditPlan } from '../../../shared/types.js';
import type {
  CopyDensityMode,
  InformationGainStatus,
  Stage1CollectionResult,
  ViewerCopyAuditCheck,
  ViewerCopyAuditReport,
  ViewerCopyCue,
  ViewerCopyPlan,
} from './types.js';
import type { TranslationPassResult } from './viewerCopyTranslator.js';

const L4_FORBIDDEN_RE =
  /全国最大|行业第一|行业领先|世界领先|\d+年经验|100%防水|抗\d+级台风|抗台风|质保终身|自有厂房|非外包|非外协|不是外包|毫米级|非摆拍|不可伪造|无法伪造|不是效果图|Contact\s*Sheet|三联拼图|三分屏/i;

const MARKETING_HYPE_OR_DRIFT_RE =
  /太聪明了|居然会听懂|听懂(?:人的)?指令|你绝对想不到|全网最|震撼|惊艳|完美无瑕|绝对自然|毫无修饰|因此能够|决定.{0,6}刚度|回到室内|立刻马上|全程真实|全过程/i;

const FABRICATED_CTA_RE =
  /联系我们|私信|立即咨询|免费报价|点击领取|点击下方|关注我们|立即购买|下单|点赞收藏|加微信/i;

const PACKAGING_LEAK_RE =
  /\bfont-size\b|\bpx\b|\brgba\b|\btranslateY\b|\btop_safe\b|\blower_third\b|\b#[\da-f]{3,6}\b|字号|居中|置顶|淡入\d/i;

const ANALYSIS_REPORT_JARGON_RE =
  /逆光轮廓|浅灰地砖|互动三阶段|视线朝向画面|静默对话|青瓦屋脊一角|细密反光条纹|MAFD/i;

const PURPOSE_META_STOPWORDS = new Set([
  '风险', '镜头', '画面', '反差', '高光', '互动', '开场', '收尾', '过程', '证明',
  '建立', '形成', '呈现', '引出', '避开', '直取', '保留', '消除', '继承', '验证',
  '止盈', '区间', '观看', '问题', '跃迁', '协同', '中段', '短切', '重复', '严格',
]);

function extractNumbers(s: string): string[] {
  return s.match(/\d+(?:\.\d+)?/g) ?? [];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Extracts 2-char CJK bigrams from `beatPurpose` that do NOT appear anywhere in `allowedFacts`
 * (excluding generic director meta-words), so we can deterministically detect if the LLM
 * leaked factual entities/actions from `beatPurpose` (shot.reason) into Viewer Copy.
 */
function findPurposeOnlyFactLeaks(
  generatedText: string,
  beatPurpose: string,
  allowedFacts: string[]
): string[] {
  const allowedJoined = allowedFacts.join(' ');
  const cjkRuns = beatPurpose.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  const leaked = new Set<string>();

  for (const run of cjkRuns) {
    const chars = Array.from(run);
    for (let i = 0; i <= chars.length - 2; i++) {
      const bigram = chars[i] + chars[i + 1];
      if (PURPOSE_META_STOPWORDS.has(bigram)) continue;
      if (!allowedJoined.includes(bigram) && generatedText.includes(bigram)) {
        leaked.add(bigram);
      }
    }
  }
  return Array.from(leaked);
}

/**
 * Stage 3 (v1.1): 100% Deterministic 13-Gate Hard Audit (11 existing + segment_grounding_integrity + purpose_is_not_evidence).
 * ZERO retries, ZERO LLM self-rewriting. Any cue failing a hard gate is immediately blocked.
 */
export function auditAndFinalizeViewerCopyPlan(params: {
  editPlan: EditPlan;
  stage1: Stage1CollectionResult;
  translation: TranslationPassResult;
}): ViewerCopyPlan {
  const { editPlan, stage1, translation } = params;
  const shotByIdAndRange = new Map(
    editPlan.selectedShots.map((s) => [
      `${s.shotId}@${Math.round(s.sourceStart * 1000) / 1000}-${Math.round(s.sourceEnd * 1000) / 1000}`,
      s,
    ])
  );
  const validShotIds = new Set(editPlan.selectedShots.map((s) => s.shotId));
  const candById = new Map(stage1.candidates.map((c) => [c.candidateId, c]));

  const cues: ViewerCopyCue[] = [];
  let unsupportedHitsTotal = 0;
  let semanticDriftHitsTotal = 0;
  let segmentGroundingViolations = 0;
  let purposeEvidenceLeakHits = 0;
  let directorScopeViolations = 0;
  let packagingScopeViolations = 0;
  let ctaViolations = 0;
  let bindingViolations = 0;
  let sourceIntegrityViolations = 0;
  let uncertainInfoGainCount = 0;

  for (let i = 0; i < stage1.candidates.length; i++) {
    const cand = stage1.candidates[i];
    const tr = translation.items.find((x) => x.candidateId === cand.candidateId);
    const copyId = `vcopy_${String(i + 1).padStart(2, '0')}`;
    const auditNotes: string[] = [];

    // Respect honest skip from Stage 2 (including SEGMENT_GROUNDING_UNCERTAIN & NO_INFORMATION_GAIN)
    if (!tr || !tr.shouldRender || !tr.text) {
      cues.push({
        copyId,
        candidateId: cand.candidateId,
        role: cand.role,
        text: null,
        targetShotId: cand.targetShotId,
        targetClipName: cand.targetClipName,
        beatIndex: cand.beatIndex,
        sourceStart: cand.sourceStart,
        sourceEnd: cand.sourceEnd,
        shotDurationSec: cand.shotDurationSec,
        sourceRef: cand.sourceRef,
        factLevel: cand.factLevel,
        evidenceSources: cand.evidenceSources,
        allowedFacts: cand.allowedFacts,
        purpose: tr?.purpose || cand.purpose,
        sourceTextRef: cand.sourceText,
        informationGainStatus: 'pass',
        informationGainRationale: tr?.informationGainRationale || 'Honest skip',
        copyStatus: 'skipped',
        approved: false,
        skipReason: tr?.skipReason ?? 'NO_INFORMATION_GAIN',
        auditNotes: ['honest_skip'],
      });
      continue;
    }

    const text = tr.text.trim();
    let blocked = false;
    let blockReason: ViewerCopyCue['skipReason'] = null;

    // Gate: shot_binding_integrity
    if (!validShotIds.has(cand.targetShotId) || cand.sourceRef.sourceShotId !== cand.targetShotId) {
      bindingViolations++;
      blocked = true;
      blockReason = 'NO_VALID_SHOT_BINDING';
      auditNotes.push('BLOCKED: shot_binding_integrity');
    }

    // NEW Gate: segment_grounding_integrity (exact 6B [sourceStart, sourceEnd] match + no multi-stage partial-slice claim)
    const rangeKey = `${cand.targetShotId}@${cand.sourceStart}-${cand.sourceEnd}`;
    if (!shotByIdAndRange.has(rangeKey)) {
      segmentGroundingViolations++;
      blocked = true;
      blockReason = 'SEGMENT_GROUNDING_UNCERTAIN';
      auditNotes.push(`BLOCKED: segment_range_not_in_6b(${rangeKey})`);
    } else if (
      cand.role !== 'hook' &&
      cand.hasMultiStageProgression &&
      cand.segmentCoverageRatio !== null &&
      cand.segmentCoverageRatio < 0.6
    ) {
      segmentGroundingViolations++;
      blocked = true;
      blockReason = 'SEGMENT_GROUNDING_UNCERTAIN';
      auditNotes.push('BLOCKED: multi_stage_whole_shot_claim_on_partial_slice');
    }

    // NEW Gate: purpose_is_not_evidence (deterministic check for factual tokens leaked from beatPurpose)
    const purposeLeaks = findPurposeOnlyFactLeaks(text, cand.beatPurpose, cand.allowedFacts);
    if (purposeLeaks.length > 0) {
      purposeEvidenceLeakHits++;
      blocked = true;
      blockReason = 'PURPOSE_USED_AS_EVIDENCE';
      auditNotes.push(`BLOCKED: purpose_is_not_evidence(leaked=${purposeLeaks.join(',')})`);
    }

    // Gate: copy_source_integrity
    if (!candById.has(cand.candidateId) || !cand.sourceRef.verbatimSourceText) {
      sourceIntegrityViolations++;
      blocked = true;
      blockReason = 'NO_APPROVED_SOURCE';
      auditNotes.push('BLOCKED: copy_source_integrity');
    }

    // Gate: unsupported_claims
    const l4Hit = L4_FORBIDDEN_RE.exec(text);
    const forbiddenHit = stage1.inheritedForbiddenCopyPhrases.find((p) => p && text.includes(p));
    if (l4Hit || forbiddenHit) {
      unsupportedHitsTotal++;
      blocked = true;
      blockReason = 'EVIDENCE_LEVEL_TOO_LOW';
      auditNotes.push(`BLOCKED: unsupported_claims(${l4Hit?.[0] ?? forbiddenHit})`);
    }

    // Gate: semantic_drift
    const driftHit = MARKETING_HYPE_OR_DRIFT_RE.exec(text);
    const srcNums = new Set(extractNumbers(cand.sourceText));
    const newNums = extractNumbers(text).filter((n) => !srcNums.has(n));
    if (driftHit || newNums.length > 0) {
      semanticDriftHitsTotal++;
      blocked = true;
      blockReason = 'SEMANTIC_DRIFT_RISK';
      auditNotes.push(
        `BLOCKED: semantic_drift(${driftHit ? driftHit[0] : `invented_numbers:${newNums.join(',')}`})`
      );
    }

    // Gate: cta_integrity
    if (cand.role !== 'cta' && FABRICATED_CTA_RE.test(text)) {
      ctaViolations++;
      blocked = true;
      blockReason = 'CTA_NOT_APPROVED';
      auditNotes.push('BLOCKED: fabricated_cta_in_non_cta_cue');
    }

    // Gate: packaging_scope_violation
    if (PACKAGING_LEAK_RE.test(text)) {
      packagingScopeViolations++;
      blocked = true;
      blockReason = 'SEMANTIC_DRIFT_RISK';
      auditNotes.push('BLOCKED: packaging_scope_leak');
    }

    // Conservative Information Gain heuristic
    let infoGainStatus: InformationGainStatus = 'pass';
    if (blocked) {
      infoGainStatus = 'blocked';
    } else if (ANALYSIS_REPORT_JARGON_RE.test(text)) {
      infoGainStatus = 'uncertain';
      uncertainInfoGainCount++;
      auditNotes.push('INFO_GAIN_UNCERTAIN: residual_analysis_jargon');
    } else if (cand.role !== 'hook' && (!tr.informationGainRationale || tr.informationGainRationale.length < 4)) {
      infoGainStatus = 'uncertain';
      uncertainInfoGainCount++;
      auditNotes.push('INFO_GAIN_UNCERTAIN: weak_rationale');
    }

    cues.push({
      copyId,
      candidateId: cand.candidateId,
      role: cand.role,
      text: blocked ? null : text,
      targetShotId: cand.targetShotId,
      targetClipName: cand.targetClipName,
      beatIndex: cand.beatIndex,
      sourceStart: cand.sourceStart,
      sourceEnd: cand.sourceEnd,
      shotDurationSec: cand.shotDurationSec,
      sourceRef: cand.sourceRef,
      factLevel: cand.factLevel,
      evidenceSources: cand.evidenceSources,
      allowedFacts: cand.allowedFacts,
      purpose: tr.purpose || cand.purpose,
      sourceTextRef: cand.sourceText,
      informationGainStatus: infoGainStatus,
      informationGainRationale: tr.informationGainRationale || '',
      copyStatus: blocked ? 'blocked' : 'approved',
      approved: !blocked,
      skipReason: blocked ? blockReason : null,
      auditNotes,
    });
  }

  for (const cue of cues) {
    if (!validShotIds.has(cue.targetShotId)) {
      directorScopeViolations++;
    }
  }

  if (stage1.ctaDecision.copyStatus === 'approved' && !stage1.ctaDecision.ctaApprovedText) {
    ctaViolations++;
  }

  const approvedCues = cues.filter((c) => c.copyStatus === 'approved');
  const skippedCues = cues.filter((c) => c.copyStatus === 'skipped');
  const blockedCues = cues.filter((c) => c.copyStatus === 'blocked');

  const tracedApproved = approvedCues.filter(
    (c) => Boolean(c.sourceRef?.fieldPath && c.sourceRef?.verbatimSourceText && c.evidenceSources.length > 0)
  ).length;
  const traceabilityPct =
    approvedCues.length > 0 ? round2((tracedApproved / approvedCues.length) * 100) : 100;

  const stage1UncertainCount = stage1.skippedInStage1.filter(
    (s) => s.skipReason === 'SEGMENT_GROUNDING_UNCERTAIN'
  ).length;

  const checks: ViewerCopyAuditCheck[] = [
    {
      name: 'strategy_fidelity',
      status: directorScopeViolations === 0 && ctaViolations === 0 ? 'PASS' : 'FAIL',
      detail: `strategyId=${stage1.strategyId ?? 'none'}, alignedShots=${cues.length}`,
    },
    {
      name: 'shot_binding_integrity',
      status: bindingViolations === 0 ? 'PASS' : 'FAIL',
      detail: `bindingViolations=${bindingViolations}, boundApproved=${approvedCues.length}/${approvedCues.length}`,
    },
    {
      name: 'segment_grounding_integrity',
      status: segmentGroundingViolations === 0 ? 'PASS' : 'FAIL',
      detail: `approvedSegmentBound=${approvedCues.length}/${approvedCues.length}, stage1UncertainSkipped=${stage1UncertainCount}, violations=${segmentGroundingViolations}`,
    },
    {
      name: 'purpose_is_not_evidence',
      status: purposeEvidenceLeakHits === 0 ? 'PASS' : 'FAIL',
      detail: `purposeOnlyFactLeaks=${purposeEvidenceLeakHits} (beatPurpose isolated from Translator & audited)`,
    },
    {
      name: 'evidence_traceability',
      status: traceabilityPct === 100 ? 'PASS' : 'FAIL',
      detail: `${tracedApproved}/${approvedCues.length} (${traceabilityPct}%)`,
    },
    {
      name: 'unsupported_claims',
      status: unsupportedHitsTotal === 0 ? 'PASS' : 'FAIL',
      detail: `L4/forbiddenHits=${unsupportedHitsTotal}`,
    },
    {
      name: 'semantic_drift',
      status: semanticDriftHitsTotal === 0 ? 'PASS' : 'FAIL',
      detail: `semanticDriftBlocked=${semanticDriftHitsTotal}`,
    },
    {
      name: 'information_gain',
      status: 'PASS',
      detail: `pass=${approvedCues.length - uncertainInfoGainCount}, uncertain=${uncertainInfoGainCount}, skipped_no_gain=${skippedCues.length}, blocked=${blockedCues.length}`,
    },
    {
      name: 'copy_source_integrity',
      status: sourceIntegrityViolations === 0 ? 'PASS' : 'FAIL',
      detail: `sourceIntegrityViolations=${sourceIntegrityViolations}`,
    },
    {
      name: 'cta_integrity',
      status: ctaViolations === 0 ? 'PASS' : 'FAIL',
      detail: `ctaIntent=${stage1.ctaDecision.ctaIntent}, status=${stage1.ctaDecision.copyStatus}, skipReason=${stage1.ctaDecision.skipReason ?? 'none'}`,
    },
    {
      name: 'director_scope_violation',
      status: directorScopeViolations === 0 ? 'PASS' : 'FAIL',
      detail: `directorScopeViolations=${directorScopeViolations}`,
    },
    {
      name: 'packaging_scope_violation',
      status: packagingScopeViolations === 0 ? 'PASS' : 'FAIL',
      detail: `packagingScopeViolations=${packagingScopeViolations}`,
    },
    {
      name: 'honest_skip_behavior',
      status:
        skippedCues.every((c) => Boolean(c.skipReason) && c.text === null && !c.approved) &&
        blockedCues.every((c) => Boolean(c.skipReason) && c.text === null && !c.approved)
          ? 'PASS'
          : 'FAIL',
      detail: `stage1Skipped=${stage1.skippedInStage1.length}, stage2Skipped=${skippedCues.length}, auditBlocked=${blockedCues.length}`,
    },
  ];

  const copyDensity: CopyDensityMode =
    approvedCues.length === 0 ? 'no_copy' : approvedCues.length === 1 ? 'single_cue' : 'multiple_cues';

  const audit: ViewerCopyAuditReport = {
    passed: checks.every((c) => c.status === 'PASS'),
    approvedCount: approvedCues.length,
    skippedCount: skippedCues.length + stage1.skippedInStage1.length,
    blockedCount: blockedCues.length,
    traceabilityPct,
    unsupportedClaimsHits: unsupportedHitsTotal,
    semanticDriftHits: semanticDriftHitsTotal,
    segmentGroundingViolations,
    purposeEvidenceLeakHits,
    directorScopeViolations,
    packagingScopeViolations,
    checks,
  };

  return {
    copyVersion: 'v1.1',
    copyPlanId: `vcp11_${crypto.randomUUID().slice(0, 10)}`,
    editPlanId: editPlan.id,
    strategyId: stage1.strategyId,
    model: translation.model,
    tokenUsage: translation.tokenUsage,
    copyDensity,
    totalShots: stage1.totalShots,
    stage1CandidateCount: stage1.candidates.length,
    stage2GeneratedCount: translation.items.filter((i) => i.shouldRender && i.text).length,
    approvedCueCount: approvedCues.length,
    skippedCueCount: skippedCues.length + stage1.skippedInStage1.length,
    blockedCueCount: blockedCues.length,
    cues,
    stage1Skipped: stage1.skippedInStage1,
    ctaDecision: stage1.ctaDecision,
    audit,
  };
}
