import type { EditPlan } from '../../../shared/types.js';
import type { ContentIntelligenceReport } from '../intelligence/types.js';
import type { ContentStrategy } from '../strategy/types.js';
import type { OpenFilmCompileResult } from '../openfilm/openfilmCompiler.js';
import type { BuildPackagingPlanInput } from '../openfilm/packaging/packagingPlanner.js';
import type { ViewerCopyPlan } from './types.js';

/**
 * Pure read-only bridge adapting an audited ViewerCopyPlan into the FROZEN
 * OpenFilm Visual Packaging v1-A.1 input contract WITHOUT modifying a single line
 * of backend/src/openfilm/packaging/*.
 *
 * - Only approved ViewerCopyCues are exposed to Packaging v1-A.1.
 * - Skipped/blocked shots are omitted so Packaging v1-A.1 deterministically skips them
 *   (NO_VALID_SHOT_BINDING) with zero text rendered on those shots.
 * - Frozen Strategy factualGovernance and CTA intent are preserved verbatim.
 */
export function adaptViewerCopyToFrozenPackagingInput(params: {
  editPlan: EditPlan;
  compiledBase: OpenFilmCompileResult;
  viewerCopyPlan: ViewerCopyPlan;
  originalStrategy: ContentStrategy | null;
  originalIntelligenceReport: ContentIntelligenceReport | null;
}): BuildPackagingPlanInput {
  const { editPlan, compiledBase, viewerCopyPlan, originalStrategy, originalIntelligenceReport } = params;

  const approvedCues = viewerCopyPlan.cues.filter(
    (c) => c.approved && c.copyStatus === 'approved' && Boolean(c.text)
  );

  const firstShotId = editPlan.selectedShots[0]?.shotId ?? null;
  const hookCue = approvedCues.find((c) => c.role === 'hook' && c.targetShotId === firstShotId) ?? null;
  const nonHookCues = approvedCues.filter((c) => c !== hookCue);

  // Build read-only Strategy view: keep factualGovernance + CTA verbatim, clear raw proofPoints so
  // frozen Packaging V1-A.1 reads ONLY the approved ViewerCopyCues via shot-bound topInterestingMoments.
  const strategyView: ContentStrategy | null = originalStrategy
    ? {
        ...originalStrategy,
        communicationArc: {
          ...originalStrategy.communicationArc,
          hook: {
            ...originalStrategy.communicationArc.hook,
            viewerQuestionTriggered: hookCue?.text ?? '',
          },
          proofPoints: [],
        },
      }
    : null;

  const intelligenceView: ContentIntelligenceReport | null = originalIntelligenceReport
    ? {
        ...originalIntelligenceReport,
        topInterestingMoments: nonHookCues.map((c, idx) => ({
          id: c.copyId || `vc_${idx + 1}`,
          shotId: c.targetShotId,
          clipName: c.targetClipName,
          timeRangeSec: `${c.shotDurationSec}s`,
          momentTitle: c.text!,
          whyInteresting: c.purpose,
          nonObviousAngle: c.informationGainRationale,
          evidence: c.sourceTextRef,
          evidenceSources: c.evidenceSources,
          evidenceLevel: c.factLevel,
          confidence: 1,
        })),
      }
    : null;

  return {
    editPlan,
    compiledBase,
    strategy: strategyView,
    intelligenceReport: intelligenceView,
    manifestContext: {
      q1HookQuestion: hookCue?.text ?? null,
      oneSentenceStoryQ6: null,
      approvedCtaText:
        viewerCopyPlan.ctaDecision.copyStatus === 'approved'
          ? viewerCopyPlan.ctaDecision.ctaApprovedText
          : null,
    },
  };
}
