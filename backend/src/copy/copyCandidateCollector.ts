import type { EditPlan } from '../../../shared/types.js';
import type { ContentIntelligenceReport } from '../intelligence/types.js';
import type { ContentStrategy } from '../strategy/types.js';
import type {
  CopyCandidate,
  CopyFactLevel,
  CopySourceRef,
  Stage1CollectionResult,
  Stage1SkipRecord,
  ViewerCopyRole,
} from './types.js';

const SHORT_SHOT_MIN_SEC = 1.2;

const CONTACT_SHEET_RE =
  /Contact\s*Sheet|三联拼接|三联拼图|三帧拼接|三分屏|垂直分屏|三帧并列|左中右|左帧|中帧|右帧/i;

/**
 * Detects whole-shot multi-stage temporal progressions (e.g. "蜷缩→坐姿→张嘴", "三阶段", "由...到...")
 * that CANNOT be safely claimed as occurring inside a narrow partial slice [sourceStart, sourceEnd]
 * without explicit sub-segment timestamps.
 */
const MULTI_STAGE_PROGRESSION_RE =
  /→|三阶段|三段式|两阶段|从.{1,10}到.{1,10}再到|由.{1,10}到.{1,10}|随后|最后/;

function parseTimeRangeSec(raw?: string | null): [number, number] | null {
  if (!raw) return null;
  const m = /(\d+(?:\.\d+)?)\s*[-–—~到至]\s*(\d+(?:\.\d+)?)/.exec(raw);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return null;
  return [a, b];
}

export interface CollectCopyCandidatesInput {
  editPlan: EditPlan;
  strategy?: ContentStrategy | null;
  intelligenceReport?: ContentIntelligenceReport | null;
  manifestContext?: {
    q1HookQuestion?: string | null;
    oneSentenceStoryQ6?: string | null;
    approvedCtaText?: string | null;
  };
}

function mapShotRoleToCopyRole(shotRole: string, index: number, total: number): ViewerCopyRole {
  const r = shotRole.toLowerCase();
  if (index === 0 || r === 'hook') return 'hook';
  if (index === total - 1 && r === 'payoff') return 'payoff';
  if (r === 'proof') return 'proof';
  return 'information';
}

/**
 * Stage 1 (v1.1): 100% Deterministic Candidate Collector with Segment-vs-Whole-Shot Grounding
 * and strict separation of `purpose` (non-evidence) vs `allowedFacts` (sole factual source).
 */
export function collectCopyCandidates(
  input: CollectCopyCandidatesInput
): Stage1CollectionResult {
  const { editPlan, strategy, intelligenceReport, manifestContext } = input;
  const shots = editPlan.selectedShots;

  const candidates: CopyCandidate[] = [];
  const skippedInStage1: Stage1SkipRecord[] = [];

  // Index frozen shot-bound InterestingMoments (Phase 5) including their timeRangeSec
  const momentByShotId = new Map<
    string,
    {
      idx: number;
      id: string;
      title: string;
      timeRangeSec: [number, number] | null;
      factLevel: CopyFactLevel;
      evidenceSources: string[];
    }
  >();
  if (intelligenceReport?.topInterestingMoments) {
    intelligenceReport.topInterestingMoments.forEach((m, idx) => {
      if (m.shotId && m.momentTitle && !CONTACT_SHEET_RE.test(m.momentTitle) && !momentByShotId.has(m.shotId)) {
        const fl: CopyFactLevel =
          m.evidenceLevel === 'L0' || m.evidenceLevel === 'L1' || m.evidenceLevel === 'L2' || m.evidenceLevel === 'L3'
            ? m.evidenceLevel
            : 'L1';
        momentByShotId.set(m.shotId, {
          idx,
          id: m.id,
          title: m.momentTitle.trim(),
          timeRangeSec: parseTimeRangeSec(m.timeRangeSec),
          factLevel: fl,
          evidenceSources: m.evidenceSources?.length ? m.evidenceSources : [`phase5.topInterestingMoments[${idx}]`],
        });
      }
    });
  }

  // Index frozen shot-bound ProofPoints (6A)
  const proofByShotId = new Map<
    string,
    { idx: number; id: string; observedFact: string; factLevel: CopyFactLevel; evidenceSources: string[] }
  >();
  if (strategy?.communicationArc?.proofPoints) {
    strategy.communicationArc.proofPoints.forEach((p, idx) => {
      if (p.shotId && p.observedFact && !CONTACT_SHEET_RE.test(p.observedFact) && !proofByShotId.has(p.shotId)) {
        proofByShotId.set(p.shotId, {
          idx,
          id: p.id,
          observedFact: p.observedFact.trim(),
          factLevel: p.factLevel === 'L0' ? 'L0' : 'L1',
          evidenceSources: p.evidenceSources?.length ? p.evidenceSources : [`phase6a.proofPoints[${idx}]`],
        });
      }
    });
  }

  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i];
    const sourceStart = Math.round(shot.sourceStart * 1000) / 1000;
    const sourceEnd = Math.round(shot.sourceEnd * 1000) / 1000;
    const durationSec = Math.round((sourceEnd - sourceStart) * 1000) / 1000;
    const role = mapShotRoleToCopyRole(shot.role, i, shots.length);

    // Short shots (< 1.2s): skip deterministically in Stage 1 (G4)
    if (durationSec < SHORT_SHOT_MIN_SEC) {
      skippedInStage1.push({
        shotIndex: i,
        shotId: shot.shotId,
        clipName: shot.clipName,
        role,
        skipReason: 'COPY_LAYOUT_UNSAFE',
        detail: `Shot duration ${durationSec}s < ${SHORT_SHOT_MIN_SEC}s (short shot preserved as pure visual rhythm)`,
      });
      continue;
    }

    let sourceRef: CopySourceRef | null = null;
    let factLevel: CopyFactLevel = 'L1';
    let evidenceSources: string[] = [];
    let proofPointId: string | null = null;
    let sourceMomentId: string | null = null;
    let strategyRef: string | null = null;
    const matchedMoment = momentByShotId.get(shot.shotId);
    const evidenceTimeRangeSec: [number, number] | null = matchedMoment?.timeRangeSec ?? null;

    if (i === 0) {
      if (manifestContext?.q1HookQuestion?.trim()) {
        const text = manifestContext.q1HookQuestion.trim();
        sourceRef = {
          sourceLayer: 'e2e_manifest',
          fieldPath: 'q1HookQuestion',
          sourceShotId: shot.shotId,
          strategyRef: strategy?.strategyId ?? null,
          bindingKind: 'manifest_q1_hook',
          verbatimSourceText: text,
        };
        factLevel = 'L1';
        evidenceSources = ['e2e_manifest.q1HookQuestion'];
        strategyRef = strategy?.strategyId ?? null;
      } else if (
        strategy?.communicationArc?.hook?.visualAnchorShotId === shot.shotId &&
        strategy.communicationArc.hook.viewerQuestionTriggered?.trim()
      ) {
        const text = strategy.communicationArc.hook.viewerQuestionTriggered.trim();
        sourceRef = {
          sourceLayer: 'phase6a_strategy',
          fieldPath: 'communicationArc.hook.viewerQuestionTriggered',
          sourceShotId: shot.shotId,
          strategyRef: strategy.strategyId,
          bindingKind: 'hook_shot_id',
          verbatimSourceText: text,
        };
        factLevel = 'L3';
        evidenceSources = ['phase6a.communicationArc.hook.viewerQuestionTriggered'];
        strategyRef = strategy.strategyId;
      } else if (manifestContext?.oneSentenceStoryQ6?.trim()) {
        const text = manifestContext.oneSentenceStoryQ6.trim();
        sourceRef = {
          sourceLayer: 'e2e_manifest',
          fieldPath: 'oneSentenceStory_Q6',
          sourceShotId: shot.shotId,
          strategyRef: strategy?.strategyId ?? null,
          bindingKind: 'manifest_q6_hook',
          verbatimSourceText: text,
        };
        factLevel = 'L1';
        evidenceSources = ['e2e_manifest.oneSentenceStory_Q6'];
        strategyRef = strategy?.strategyId ?? null;
      }
    } else {
      const matchedProof = proofByShotId.get(shot.shotId);
      if (matchedProof) {
        sourceRef = {
          sourceLayer: 'phase6a_strategy',
          fieldPath: `communicationArc.proofPoints[${matchedProof.idx}].observedFact`,
          sourceShotId: shot.shotId,
          proofPointId: matchedProof.id,
          strategyRef: strategy?.strategyId ?? null,
          bindingKind: 'proof_point_shot_id',
          verbatimSourceText: matchedProof.observedFact,
        };
        factLevel = matchedProof.factLevel;
        evidenceSources = matchedProof.evidenceSources;
        proofPointId = matchedProof.id;
        strategyRef = strategy?.strategyId ?? null;
      } else if (matchedMoment) {
        sourceRef = {
          sourceLayer: 'phase5_intelligence',
          fieldPath: `topInterestingMoments[${matchedMoment.idx}].momentTitle`,
          sourceShotId: shot.shotId,
          sourceMomentId: matchedMoment.id,
          bindingKind: 'moment_shot_id',
          verbatimSourceText: matchedMoment.title,
        };
        factLevel = matchedMoment.factLevel;
        evidenceSources = matchedMoment.evidenceSources;
        sourceMomentId = matchedMoment.id;
      }
    }

    if (!sourceRef) {
      skippedInStage1.push({
        shotIndex: i,
        shotId: shot.shotId,
        clipName: shot.clipName,
        role,
        skipReason: 'NO_VALID_SHOT_BINDING',
        detail: `No explicitly shot-bound source found for ${shot.clipName} (${shot.shotId})`,
      });
      continue;
    }

    // V1.1 HARD GATE: Segment-vs-Whole-Shot Grounding Check
    const evidenceSpanSec = evidenceTimeRangeSec
      ? Math.max(0.01, evidenceTimeRangeSec[1] - evidenceTimeRangeSec[0])
      : null;
    const segmentCoverageRatio =
      evidenceSpanSec !== null ? Math.round((durationSec / evidenceSpanSec) * 1000) / 1000 : null;
    const hasMultiStageProgression = MULTI_STAGE_PROGRESSION_RE.test(sourceRef.verbatimSourceText);

    // If a non-hook candidate describes a multi-stage whole-shot progression (e.g. "蜷缩→坐姿→张嘴")
    // while 6B only selected a narrow partial slice (< 60% of the evidence span), we CANNOT prove
    // all stages happened inside [sourceStart, sourceEnd] -> deterministically skip!
    if (
      role !== 'hook' &&
      hasMultiStageProgression &&
      segmentCoverageRatio !== null &&
      segmentCoverageRatio < 0.6
    ) {
      skippedInStage1.push({
        shotIndex: i,
        shotId: shot.shotId,
        clipName: shot.clipName,
        role,
        skipReason: 'SEGMENT_GROUNDING_UNCERTAIN',
        detail: `Selected slice [${sourceStart}-${sourceEnd}s] (${durationSec}s) covers only ${Math.round(segmentCoverageRatio * 100)}% of whole-shot evidence [${evidenceTimeRangeSec![0]}-${evidenceTimeRangeSec![1]}s], and source text "${sourceRef.verbatimSourceText}" describes a multi-stage progression whose sub-actions are unverified inside this slice`,
      });
      continue;
    }

    // Abstract, non-factual narrative role purpose (NEVER pass raw shot.reason facts as evidence!)
    const rolePurposeMap: Record<ViewerCopyRole, string> = {
      hook: '开场建立观看问题或注意力锚点',
      information: '呈现当前镜头的行为/场景信息增量',
      proof: '呈现当前镜头对应的可观察事实证明',
      payoff: '收束观看期待，自然承接结尾画面',
      cta: '呈现经批准的行动引导',
    };

    candidates.push({
      candidateId: `cand_${String(i + 1).padStart(2, '0')}`,
      role,
      targetShotId: shot.shotId,
      targetClipName: shot.clipName,
      beatIndex: i + 1,
      sourceStart,
      sourceEnd,
      shotDurationSec: durationSec,
      evidenceTimeRangeSec,
      segmentCoverageRatio,
      hasMultiStageProgression,
      allowedFacts: [sourceRef.verbatimSourceText],
      purpose: rolePurposeMap[role],
      sourceText: sourceRef.verbatimSourceText,
      sourceRef,
      evidenceSources,
      factLevel,
      proofPointId,
      sourceMomentId,
      strategyRef,
      beatPurpose: shot.reason || role,
    });
  }

  // CTA Decision (G3 unchanged)
  const ctaIntent = strategy?.communicationArc?.cta?.type ?? 'none';
  const approvedCtaText = manifestContext?.approvedCtaText?.trim() || null;
  const lastShot = shots[shots.length - 1];

  const ctaDecision: Stage1CollectionResult['ctaDecision'] =
    ctaIntent !== 'none' && approvedCtaText && lastShot
      ? {
          ctaIntent,
          ctaApprovedText: approvedCtaText,
          ctaCarrierShotId: lastShot.shotId,
          copyStatus: 'approved',
          skipReason: null,
        }
      : {
          ctaIntent,
          ctaApprovedText: null,
          ctaCarrierShotId: null,
          copyStatus: 'skipped',
          skipReason: 'CTA_NOT_APPROVED',
        };

  const inheritedUnsupportedClaims = [
    ...(strategy?.factualGovernance?.inheritedUnsupportedClaims ?? []).map((u) => u.claim),
    ...(strategy?.factualGovernance?.additionalUnsupportedClaims ?? []).map((u) => u.claim),
  ];

  return {
    editPlanId: editPlan.id,
    strategyId: strategy?.strategyId ?? null,
    totalShots: shots.length,
    candidates,
    skippedInStage1,
    ctaDecision,
    approvedStrategyContext: {
      corePromiseStatement: strategy?.communicationArc?.corePromise?.statement ?? null,
      toneAndVoice: strategy?.creativeConstraints?.toneAndVoice ?? null,
      targetAudience: strategy?.audiencePositioning?.primaryAudience ?? null,
    },
    inheritedForbiddenCopyPhrases: strategy?.factualGovernance?.forbiddenCopyPhrases ?? [],
    inheritedUnsupportedClaims,
  };
}
