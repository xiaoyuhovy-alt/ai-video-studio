import type {
  BeatSnapDecision,
  BgmBeatAnalysis,
  EditPlan,
  SelectedShot,
  ShotRecord,
} from '../../../shared/types.js';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Computes clean usable intervals [start, end] for a shot by subtracting any high_shake segments.
 * Mirrors Phase 3A's hard guardrail so beat alignment NEVER re-introduces high_shake or out-of-range footage.
 */
function getCleanUsableIntervals(shot: ShotRecord): Array<[number, number]> {
  const uStart = Math.max(shot.startSec, shot.usableStart ?? shot.startSec);
  const uEnd = Math.min(shot.endSec, shot.usableEnd ?? shot.endSec);
  if (uEnd <= uStart) return [];

  const shakeSpans = (shot.segments ?? [])
    .filter((seg) => seg.kind === 'high_shake')
    .map((seg) => [seg.startSec, seg.endSec] as [number, number])
    .sort((a, b) => a[0] - b[0]);

  let intervals: Array<[number, number]> = [[uStart, uEnd]];
  for (const [sA, sB] of shakeSpans) {
    const next: Array<[number, number]> = [];
    for (const [iA, iB] of intervals) {
      if (sB <= iA || sA >= iB) {
        next.push([iA, iB]);
      } else {
        if (sA > iA + 0.2) next.push([iA, sA]);
        if (sB < iB - 0.2) next.push([sB, iB]);
      }
    }
    intervals = next;
  }
  return intervals;
}

function isRangeWithinCleanIntervals(
  start: number,
  end: number,
  intervals: Array<[number, number]>
): boolean {
  const eps = 0.02;
  return intervals.some(([a, b]) => start >= a - eps && end <= b + eps);
}

/**
 * Candidate Beat Alignment (Phase 4A v1):
 * - NOT forced: only snaps a cut if a legal beat exists within ±maxShiftSec,
 *   the snap gives clear rhythmic improvement (|delta| >= 0.04s), AND every Phase 3A
 *   hard guardrail (usableRange, no high_shake, single-shot bounds, DurationBudget) holds.
 * - Records every cut's decision (accepted or rejected + rejectReason) for full auditability.
 */
export function alignPlanCutsToBeats(params: {
  plan: EditPlan;
  shots: ShotRecord[];
  bgmAnalysis: BgmBeatAnalysis;
  bgmOffsetSec: number;
  maxShiftSec?: number;
}): {
  selectedShots: SelectedShot[];
  decisions: BeatSnapDecision[];
} {
  const maxShiftSec = Math.min(0.5, Math.max(0.1, params.maxShiftSec ?? 0.35));
  const minBenefitSec = 0.04;
  const minShotDur = 1.0;
  const maxSingleShotDur = params.plan.durationBudget?.maxSingleShotDuration ?? 8.5;
  const maxTotalDur = params.plan.durationBudget?.maxTotalDuration ?? params.plan.targetDuration + 0.5;

  const shotById = new Map<string, ShotRecord>(params.shots.map((s) => [s.id, s]));

  // Translate BGM beats into timeline seconds relative to bgmOffsetSec
  const downbeatSet = new Set(params.bgmAnalysis.downbeats.map((b) => round3(b)));
  const timelineBeats = params.bgmAnalysis.beats
    .map((b) => ({
      time: round3(b - params.bgmOffsetSec),
      kind: downbeatSet.has(round3(b)) ? ('downbeat' as const) : ('beat' as const),
    }))
    .filter((b) => b.time > 0.2);

  // Clone selectedShots so we never mutate caller input in place
  const updated: SelectedShot[] = params.plan.selectedShots.map((s) => ({ ...s }));
  const decisions: BeatSnapDecision[] = [];

  let runningTotal = updated.reduce((acc, s) => acc + (s.sourceEnd - s.sourceStart), 0);
  let timelineCursor = 0;

  for (let i = 0; i < updated.length; i++) {
    const shot = updated[i];
    const shotDur = round2(shot.sourceEnd - shot.sourceStart);
    const originalCutTime = round3(timelineCursor + shotDur);

    // Last shot ends at video end (not an internal cut boundary)
    if (i === updated.length - 1) {
      shot.duration = shotDur;
      shot.timelineStart = round2(timelineCursor);
      shot.timelineEnd = round2(timelineCursor + shotDur);
      timelineCursor = shot.timelineEnd;
      continue;
    }

    // Find candidate beats inside [originalCutTime - maxShiftSec, originalCutTime + maxShiftSec]
    const candidates = timelineBeats
      .filter((b) => Math.abs(b.time - originalCutTime) <= maxShiftSec + 1e-6)
      .sort((a, b) => Math.abs(a.time - originalCutTime) - Math.abs(b.time - originalCutTime));

    if (candidates.length === 0) {
      decisions.push({
        cutIndex: i,
        leftShotId: shot.shotId,
        leftClipName: shot.clipName,
        originalTime: originalCutTime,
        snappedTime: originalCutTime,
        targetBeat: null,
        beatKind: null,
        deltaSec: 0,
        accepted: false,
        rejectReason: 'no_beat_within_window',
      });
      shot.duration = shotDur;
      shot.timelineStart = round2(timelineCursor);
      shot.timelineEnd = round2(timelineCursor + shotDur);
      timelineCursor = shot.timelineEnd;
      continue;
    }

    // Prefer a downbeat if it is within 0.08s of the closest regular beat
    let chosen = candidates[0];
    const nearestDownbeat = candidates.find((c) => c.kind === 'downbeat');
    if (
      nearestDownbeat &&
      Math.abs(nearestDownbeat.time - originalCutTime) <=
        Math.abs(chosen.time - originalCutTime) + 0.08
    ) {
      chosen = nearestDownbeat;
    }

    const delta = round3(chosen.time - originalCutTime);

    if (Math.abs(delta) < minBenefitSec) {
      decisions.push({
        cutIndex: i,
        leftShotId: shot.shotId,
        leftClipName: shot.clipName,
        originalTime: originalCutTime,
        snappedTime: originalCutTime,
        targetBeat: chosen.time,
        beatKind: chosen.kind,
        deltaSec: 0,
        accepted: false,
        rejectReason: 'already_aligned_within_40ms',
      });
      shot.duration = shotDur;
      shot.timelineStart = round2(timelineCursor);
      shot.timelineEnd = round2(timelineCursor + shotDur);
      timelineCursor = shot.timelineEnd;
      continue;
    }

    // Verify ALL Phase 3A hard guardrails before accepting snap
    const newSourceEnd = round2(shot.sourceEnd + delta);
    const newDur = round2(newSourceEnd - shot.sourceStart);
    const newTotal = round2(runningTotal + (newDur - shotDur));
    const shotRec = shotById.get(shot.shotId);
    const cleanIntervals = shotRec ? getCleanUsableIntervals(shotRec) : [[shot.sourceStart, shot.sourceEnd] as [number, number]];

    let rejectReason: string | undefined;
    if (newDur < minShotDur || newDur > maxSingleShotDur) {
      rejectReason = `violates_shot_duration_bounds (${newDur}s not in [${minShotDur}, ${maxSingleShotDur}])`;
    } else if (newTotal > maxTotalDur + 0.01) {
      rejectReason = `exceeds_duration_budget (${newTotal}s > ${maxTotalDur}s)`;
    } else if (!isRangeWithinCleanIntervals(shot.sourceStart, newSourceEnd, cleanIntervals)) {
      rejectReason = `exceeds_usable_or_high_shake ([${shot.sourceStart}, ${newSourceEnd}])`;
    }

    if (rejectReason) {
      decisions.push({
        cutIndex: i,
        leftShotId: shot.shotId,
        leftClipName: shot.clipName,
        originalTime: originalCutTime,
        snappedTime: originalCutTime,
        targetBeat: chosen.time,
        beatKind: chosen.kind,
        deltaSec: 0,
        accepted: false,
        rejectReason,
      });
      shot.duration = shotDur;
      shot.timelineStart = round2(timelineCursor);
      shot.timelineEnd = round2(timelineCursor + shotDur);
      timelineCursor = shot.timelineEnd;
    } else {
      shot.sourceEnd = newSourceEnd;
      shot.duration = newDur;
      shot.timelineStart = round2(timelineCursor);
      shot.timelineEnd = round2(timelineCursor + newDur);
      runningTotal = newTotal;
      decisions.push({
        cutIndex: i,
        leftShotId: shot.shotId,
        leftClipName: shot.clipName,
        originalTime: originalCutTime,
        snappedTime: shot.timelineEnd,
        targetBeat: chosen.time,
        beatKind: chosen.kind,
        deltaSec: round3(shot.timelineEnd - originalCutTime),
        accepted: true,
      });
      timelineCursor = shot.timelineEnd;
    }
  }

  return { selectedShots: updated, decisions };
}
