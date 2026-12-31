import crypto from 'node:crypto';
import type { EditPlan } from '../../../../shared/types.js';
import type { ContentIntelligenceReport } from '../../intelligence/types.js';
import type { ContentStrategy } from '../../strategy/types.js';
import type { OpenFilmCompileResult } from '../openfilmCompiler.js';
import type {
  BoundingBoxPx,
  CtaCarrierSpec,
  DynamicTextSpec,
  HookReinforcementSpec,
  PackagingFactLevel,
  PackagingSourceRef,
  SafeAreaZone,
  SkippedOverlayDecision,
  SkippedShortShotNote,
  SubtitleCueSpec,
  TransitionSpec,
  VisualPackagingPlan,
} from './types.js';

const SHORT_SHOT_SUBTITLE_MIN_SEC = 1.2;

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Computes visual character width units (CJK/fullwidth = 1.0, ASCII/digits/narrow punct = 0.55).
 */
function measureVisualUnits(text: string): number {
  let units = 0;
  for (const ch of Array.from(text)) {
    units += /[\u0000-\u00ff]/.test(ch) ? 0.55 : 1.0;
  }
  return units;
}

/**
 * Splits a single long punctuation-free segment into balanced lines (never leaving a 1-char orphan).
 */
function splitBalancedUnits(segment: string, maxUnitsPerLine: number): string[] {
  const chars = Array.from(segment);
  const totalUnits = measureVisualUnits(segment);
  if (totalUnits <= maxUnitsPerLine) return [segment];

  const lineCount = Math.ceil(totalUnits / maxUnitsPerLine);
  const targetUnits = totalUnits / lineCount;
  const out: string[] = [];
  let cur = '';
  let curUnits = 0;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const chUnits = /[\u0000-\u00ff]/.test(ch) ? 0.55 : 1.0;
    const remainingChars = chars.length - i;

    if (
      out.length < lineCount - 1 &&
      cur.length > 0 &&
      (curUnits + chUnits > maxUnitsPerLine || (curUnits >= targetUnits && remainingChars >= 2))
    ) {
      out.push(cur);
      cur = ch;
      curUnits = chUnits;
    } else {
      cur += ch;
      curUnits += chUnits;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Wraps the COMPLETE immutable text by natural punctuation/delimiters first,
 * without ever dropping a single character. Returns null if it exceeds maxLines.
 */
function tryWrapCompleteText(
  raw: string,
  maxUnitsPerLine: number,
  maxLines: number
): string[] | null {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;

  // Split after natural Chinese/English punctuation & arrows while preserving EVERY character
  const tokens = cleaned
    .split(/(?<=[，。？！；：、→—/])/)
    .map((t) => t.trim())
    .filter(Boolean);

  const lines: string[] = [];
  let current = '';

  for (const token of tokens) {
    const tokenUnits = measureVisualUnits(token);
    if (current.length === 0) {
      if (tokenUnits <= maxUnitsPerLine) {
        current = token;
      } else {
        const balanced = splitBalancedUnits(token, maxUnitsPerLine);
        for (let b = 0; b < balanced.length - 1; b++) {
          lines.push(balanced[b]);
        }
        current = balanced[balanced.length - 1];
      }
    } else if (measureVisualUnits(current + token) <= maxUnitsPerLine) {
      current += token;
    } else {
      lines.push(current);
      if (tokenUnits <= maxUnitsPerLine) {
        current = token;
      } else {
        const balanced = splitBalancedUnits(token, maxUnitsPerLine);
        for (let b = 0; b < balanced.length - 1; b++) {
          lines.push(balanced[b]);
        }
        current = balanced[balanced.length - 1];
      }
    }
  }
  if (current) lines.push(current);

  if (lines.length > maxLines) return null;
  // Avoid ugly 1-char dangling orphan on the last line
  if (lines.length >= 2 && Array.from(lines[lines.length - 1]).length <= 1) {
    return null;
  }
  return lines;
}

/**
 * V1-A.1 Deterministic Immutable-Content Layout Engine ("Content immutable; Layout flexible").
 * Priority:
 * 1. Keep 100% complete approved source text (ZERO truncation, ZERO rewriting, 0 LLM)
 * 2. Break at natural punctuation/semantic delimiters into 2 lines at preferred font size
 * 3. If needed, step down font size for 2 lines
 * 4. If needed, allow 3 lines (stepping down font size as needed)
 * 5. If still unreadable inside safe area -> return null (rendered=false, NEVER truncate!)
 */
function layoutImmutableText(params: {
  rawText: string;
  usableWidthPx: number;
  kind: 'hook' | 'subtitle' | 'cta';
}): { lines: string[]; fontSizePx: number } | null {
  const { rawText, usableWidthPx, kind } = params;
  const padXTotal = kind === 'hook' ? 56 : 48;
  const innerWidthPx = Math.max(200, usableWidthPx - padXTotal);

  const candidates: Array<{ maxLines: number; fontSizePx: number }> =
    kind === 'hook'
      ? [
          { maxLines: 2, fontSizePx: 44 },
          { maxLines: 2, fontSizePx: 38 },
          { maxLines: 2, fontSizePx: 34 },
          { maxLines: 3, fontSizePx: 34 },
          { maxLines: 3, fontSizePx: 30 },
        ]
      : kind === 'cta'
        ? [
            { maxLines: 1, fontSizePx: 38 },
            { maxLines: 2, fontSizePx: 34 },
            { maxLines: 2, fontSizePx: 30 },
          ]
        : [
            { maxLines: 2, fontSizePx: 38 },
            { maxLines: 2, fontSizePx: 34 },
            { maxLines: 2, fontSizePx: 30 },
            { maxLines: 3, fontSizePx: 32 },
            { maxLines: 3, fontSizePx: 28 },
          ];

  for (const cand of candidates) {
    // Account for 1.05 letter-spacing safety factor
    const maxUnitsPerLine = Math.floor(innerWidthPx / (cand.fontSizePx * 1.06));
    if (maxUnitsPerLine < 6) continue;
    const wrapped = tryWrapCompleteText(rawText, maxUnitsPerLine, cand.maxLines);
    if (wrapped && wrapped.length <= cand.maxLines) {
      return { lines: wrapped, fontSizePx: cand.fontSizePx };
    }
  }
  return null;
}

/**
 * Computes deterministic 9:16 (or 16:9) Safe Area pixel margins.
 */
export function computeSafeAreaPx(width: number, height: number): {
  top: number;
  bottom: number;
  left: number;
  right: number;
} {
  const isPortrait = height > width;
  return {
    top: Math.round(height * (isPortrait ? 0.12 : 0.08)),
    bottom: Math.round(height * (isPortrait ? 0.18 : 0.12)),
    left: Math.round(width * 0.055),
    right: Math.round(width * 0.055),
  };
}

function computeZoneBoxPx(
  zone: SafeAreaZone,
  width: number,
  height: number,
  safeArea: { top: number; bottom: number; left: number; right: number },
  lineCount: number,
  fontSizePx: number
): BoundingBoxPx {
  const usableW = width - safeArea.left - safeArea.right;
  const lineH = Math.ceil(fontSizePx * 1.38);
  const padY = zone === 'top_safe' ? 36 : 28;
  const boxH = Math.min(Math.round(height * 0.16), lineCount * lineH + padY);

  if (zone === 'top_safe') {
    return {
      left: safeArea.left,
      top: safeArea.top + Math.round(height * 0.015),
      width: usableW,
      height: boxH,
    };
  }
  if (zone === 'upper_mid') {
    return {
      left: safeArea.left,
      top: Math.round(height * 0.24),
      width: usableW,
      height: boxH,
    };
  }
  if (zone === 'bottom_cta') {
    const bottomLimit = height - safeArea.bottom;
    return {
      left: safeArea.left,
      top: bottomLimit - boxH - Math.round(height * 0.01),
      width: usableW,
      height: boxH,
    };
  }
  // lower_third (default subtitle zone, strictly above bottom safe limit)
  const bottomLimit = height - safeArea.bottom;
  return {
    left: safeArea.left,
    top: bottomLimit - boxH - Math.round(height * 0.015),
    width: usableW,
    height: boxH,
  };
}

export interface BuildPackagingPlanInput {
  editPlan: EditPlan;
  compiledBase: OpenFilmCompileResult;
  strategy?: ContentStrategy | null;
  intelligenceReport?: ContentIntelligenceReport | null;
  manifestContext?: {
    q1HookQuestion?: string | null;
    oneSentenceStoryQ6?: string | null;
    approvedCtaText?: string | null;
  };
}

/**
 * 100% deterministic, ZERO-LLM Visual Packaging Planner (V1-A.1).
 * Obeys locked G1/G2/G3/G4 + V1-A.1 Shot-Scoped Content Binding + Immutable-Content Layout:
 * - Every Subtitle / Hook text MUST have explicit shotId carrier binding (NEVER default unattached Strategy.payoff!)
 * - Content immutable; Layout flexible (0 truncation, 0 rewriting, 2-3 lines + dynamic font size, or rendered=false)
 */
export function buildDeterministicPackagingPlan(
  input: BuildPackagingPlanInput
): VisualPackagingPlan {
  const { editPlan, compiledBase, strategy, intelligenceReport, manifestContext } = input;
  const { target, totalDurationSec, shotsTrace } = compiledBase;
  const safeAreaPx = computeSafeAreaPx(target.width, target.height);
  const usableWidthPx = target.width - safeAreaPx.left - safeAreaPx.right;

  const missingCopyNotes: string[] = [];
  const skippedShortShots: SkippedShortShotNote[] = [];
  const skippedOverlayDecisions: SkippedOverlayDecision[] = [];

  const forbiddenCopyPhrases = strategy?.factualGovernance?.forbiddenCopyPhrases ?? [];
  const unsupportedClaimsCount =
    (strategy?.factualGovernance?.inheritedUnsupportedClaims?.length ?? 0) +
    (strategy?.factualGovernance?.additionalUnsupportedClaims?.length ?? 0);

  // 1. Hook Reinforcement (strictly bound to editPlan.hookShotId / Shot #0)
  let hookReinforcement: HookReinforcementSpec | null = null;
  const firstShot = shotsTrace[0];

  if (firstShot && firstShot.plannedDuration >= SHORT_SHOT_SUBTITLE_MIN_SEC) {
    let hookSourceRef: PackagingSourceRef | null = null;

    if (manifestContext?.q1HookQuestion && manifestContext.q1HookQuestion.trim()) {
      hookSourceRef = {
        sourceLayer: 'e2e_manifest',
        fieldPath: 'q1HookQuestion',
        sourceShotId: firstShot.shotId,
        bindingKind: 'manifest_q1_hook',
        verbatimSourceText: manifestContext.q1HookQuestion.trim(),
        factLevel: 'L1',
      };
    } else if (
      strategy?.communicationArc?.hook?.visualAnchorShotId === firstShot.shotId &&
      strategy.communicationArc.hook.viewerQuestionTriggered?.trim()
    ) {
      hookSourceRef = {
        sourceLayer: 'phase6a_strategy',
        fieldPath: 'communicationArc.hook.viewerQuestionTriggered',
        sourceShotId: firstShot.shotId,
        bindingKind: 'hook_shot_id',
        verbatimSourceText: strategy.communicationArc.hook.viewerQuestionTriggered.trim(),
        factLevel: 'L3',
      };
    } else if (manifestContext?.oneSentenceStoryQ6 && manifestContext.oneSentenceStoryQ6.trim()) {
      hookSourceRef = {
        sourceLayer: 'e2e_manifest',
        fieldPath: 'oneSentenceStory_Q6',
        sourceShotId: firstShot.shotId,
        bindingKind: 'manifest_q6_hook',
        verbatimSourceText: manifestContext.oneSentenceStoryQ6.trim(),
        factLevel: 'L1',
      };
    }

    if (hookSourceRef) {
      const laid = layoutImmutableText({
        rawText: hookSourceRef.verbatimSourceText,
        usableWidthPx,
        kind: 'hook',
      });
      if (laid) {
        const startSec = round3(firstShot.plannedTimelineStart);
        const endSec = round3(
          Math.min(firstShot.plannedTimelineEnd, firstShot.plannedTimelineStart + firstShot.plannedDuration)
        );
        const zone: SafeAreaZone = 'top_safe';
        hookReinforcement = {
          enabled: true,
          targetShotId: firstShot.shotId,
          clipName: firstShot.clipName,
          startSec,
          endSec,
          visualTreatment: 'subtle_top_question',
          lines: laid.lines,
          text: laid.lines.join('\n'),
          fontSizePx: laid.fontSizePx,
          zone,
          boxPx: computeZoneBoxPx(zone, target.width, target.height, safeAreaPx, laid.lines.length, laid.fontSizePx),
          sourceRef: hookSourceRef,
        };
      } else {
        skippedOverlayDecisions.push({
          shotIndex: 0,
          shotId: firstShot.shotId,
          clipName: firstShot.clipName,
          rendered: false,
          reason: 'LAYOUT_EXCEEDS_SAFE_AREA',
          detail: `Hook text (${hookSourceRef.verbatimSourceText.length} chars) cannot fit readably inside safe area without truncation`,
        });
      }
    } else {
      skippedOverlayDecisions.push({
        shotIndex: 0,
        shotId: firstShot.shotId,
        clipName: firstShot.clipName,
        rendered: false,
        reason: 'NO_VALID_SHOT_BINDING',
        detail: 'Hook shot has no bound q1HookQuestion / viewerQuestionTriggered',
      });
    }
  }

  const dynamicTexts: DynamicTextSpec[] = [];

  // 2. Build strict shotId-bound maps ONLY (NEVER use unattached Strategy.payoff!)
  const proofByShotId = new Map<string, { idx: number; observedFact: string; factLevel: PackagingFactLevel }>();
  if (strategy?.communicationArc?.proofPoints) {
    strategy.communicationArc.proofPoints.forEach((p, idx) => {
      if (p.shotId && p.observedFact && !proofByShotId.has(p.shotId)) {
        proofByShotId.set(p.shotId, {
          idx,
          observedFact: p.observedFact.trim(),
          factLevel: p.factLevel === 'L0' ? 'L0' : 'L1',
        });
      }
    });
  }

  const momentByShotId = new Map<string, { idx: number; title: string; factLevel: PackagingFactLevel }>();
  if (intelligenceReport?.topInterestingMoments) {
    intelligenceReport.topInterestingMoments.forEach((m, idx) => {
      if (m.shotId && m.momentTitle && !momentByShotId.has(m.shotId)) {
        const fl: PackagingFactLevel =
          m.evidenceLevel === 'L0' || m.evidenceLevel === 'L1' || m.evidenceLevel === 'L2' || m.evidenceLevel === 'L3'
            ? m.evidenceLevel
            : 'L1';
        momentByShotId.set(m.shotId, { idx, title: m.momentTitle.trim(), factLevel: fl });
      }
    });
  }

  // 3. Subtitles — strict Shot-Scoped Content Binding + Immutable-Content Layout
  const subtitles: SubtitleCueSpec[] = [];

  for (let i = 0; i < shotsTrace.length; i++) {
    const shot = shotsTrace[i];

    // G4: Short shots (< 1.2s) do NOT carry ordinary subtitles
    if (shot.plannedDuration < SHORT_SHOT_SUBTITLE_MIN_SEC) {
      const reason = `Shot duration ${shot.plannedDuration}s < ${SHORT_SHOT_SUBTITLE_MIN_SEC}s (G4: preserve pure visual rhythm, no ordinary subtitle)`;
      skippedShortShots.push({
        shotIndex: i,
        shotId: shot.shotId,
        clipName: shot.clipName,
        durationSec: shot.plannedDuration,
        reason,
      });
      skippedOverlayDecisions.push({
        shotIndex: i,
        shotId: shot.shotId,
        clipName: shot.clipName,
        rendered: false,
        reason: 'SHORT_SHOT_UNDER_1_2S',
        detail: reason,
      });
      continue;
    }

    // Visual Hierarchy: Shot #0 already carries Hook Reinforcement in top_safe
    if (i === 0 && hookReinforcement?.enabled) {
      continue;
    }

    // V1-A.1 HARD RULE: ONLY accept text with EXPLICIT shotId === shot.shotId binding!
    // Unbound strategy.communicationArc.payoff is STRICTLY FORBIDDEN from auto-attaching to the final shot.
    let sourceRef: PackagingSourceRef | null = null;
    const matchedProof = proofByShotId.get(shot.shotId);
    const matchedMoment = momentByShotId.get(shot.shotId);

    if (matchedProof) {
      sourceRef = {
        sourceLayer: 'phase6a_strategy',
        fieldPath: `communicationArc.proofPoints[${matchedProof.idx}].observedFact`,
        sourceShotId: shot.shotId,
        bindingKind: 'proof_point_shot_id',
        verbatimSourceText: matchedProof.observedFact,
        factLevel: matchedProof.factLevel,
      };
    } else if (matchedMoment) {
      sourceRef = {
        sourceLayer: 'phase5_intelligence',
        fieldPath: `topInterestingMoments[${matchedMoment.idx}].momentTitle`,
        sourceShotId: shot.shotId,
        bindingKind: 'moment_shot_id',
        verbatimSourceText: matchedMoment.title,
        factLevel: matchedMoment.factLevel,
      };
    }

    if (!sourceRef) {
      const detail = `Shot #${i + 1} (${shot.clipName}, ${shot.shotId}) has NO_VALID_SHOT_BINDING (refusing to attach unbound Strategy.payoff or guess copy)`;
      missingCopyNotes.push(detail);
      skippedOverlayDecisions.push({
        shotIndex: i,
        shotId: shot.shotId,
        clipName: shot.clipName,
        rendered: false,
        reason: 'NO_VALID_SHOT_BINDING',
        detail,
      });
      continue;
    }

    const laid = layoutImmutableText({
      rawText: sourceRef.verbatimSourceText,
      usableWidthPx,
      kind: 'subtitle',
    });

    if (!laid) {
      const detail = `Shot #${i + 1} (${shot.clipName}) complete text (${sourceRef.verbatimSourceText.length} chars) cannot fit readably inside safe area without truncation -> rendered=false`;
      missingCopyNotes.push(detail);
      skippedOverlayDecisions.push({
        shotIndex: i,
        shotId: shot.shotId,
        clipName: shot.clipName,
        rendered: false,
        reason: 'LAYOUT_EXCEEDS_SAFE_AREA',
        detail,
      });
      continue;
    }

    const padIn = shot.plannedDuration >= 1.8 ? 0.12 : 0;
    const padOut = shot.plannedDuration >= 1.8 ? 0.12 : 0;
    const startSec = round3(shot.plannedTimelineStart + padIn);
    const endSec = round3(shot.plannedTimelineEnd - padOut);
    if (endSec - startSec < 0.8) continue;

    const zone: SafeAreaZone = 'lower_third';
    subtitles.push({
      id: `sub_${String(i + 1).padStart(2, '0')}`,
      shotIndex: i,
      shotId: shot.shotId,
      clipName: shot.clipName,
      lines: laid.lines,
      text: laid.lines.join('\n'),
      fontSizePx: laid.fontSizePx,
      startSec,
      endSec,
      zone,
      boxPx: computeZoneBoxPx(zone, target.width, target.height, safeAreaPx, laid.lines.length, laid.fontSizePx),
      sourceRef,
    });
  }

  // 4. CTA Carrier (G3 unchanged: ONLY render if approved CTA text exists; NEVER fabricate!)
  const strategyCtaType = strategy?.communicationArc?.cta?.type ?? 'none';
  const approvedCtaText = manifestContext?.approvedCtaText?.trim() || null;
  const lastShot = shotsTrace[shotsTrace.length - 1];

  let ctaCarrier: CtaCarrierSpec;
  if (strategyCtaType !== 'none' && approvedCtaText && lastShot) {
    const laid = layoutImmutableText({
      rawText: approvedCtaText,
      usableWidthPx,
      kind: 'cta',
    });
    if (laid) {
      const zone: SafeAreaZone = 'bottom_cta';
      ctaCarrier = {
        strategyCtaType,
        carrierRendered: true,
        carrierType: strategyCtaType === 'lead_inquiry' ? 'end_card_bar' : 'subtle_prompt',
        targetShotId: lastShot.shotId,
        startSec: round3(lastShot.plannedTimelineStart + 0.2),
        endSec: round3(lastShot.plannedTimelineEnd),
        text: laid.lines.join('\n'),
        fontSizePx: laid.fontSizePx,
        zone,
        boxPx: computeZoneBoxPx(zone, target.width, target.height, safeAreaPx, laid.lines.length, laid.fontSizePx),
        sourceRef: {
          sourceLayer: 'e2e_manifest',
          fieldPath: 'approvedCtaText',
          sourceShotId: lastShot.shotId,
          bindingKind: 'approved_cta_carrier',
          verbatimSourceText: approvedCtaText,
          factLevel: 'L3',
        },
        missingApprovedCopyReason: null,
      };
    } else {
      ctaCarrier = {
        strategyCtaType,
        carrierRendered: false,
        carrierType: 'none',
        targetShotId: null,
        startSec: null,
        endSec: null,
        text: null,
        fontSizePx: null,
        zone: 'bottom_cta',
        boxPx: null,
        sourceRef: null,
        missingApprovedCopyReason: 'LAYOUT_EXCEEDS_SAFE_AREA',
      };
    }
  } else {
    ctaCarrier = {
      strategyCtaType,
      carrierRendered: false,
      carrierType: 'none',
      targetShotId: null,
      startSec: null,
      endSec: null,
      text: null,
      fontSizePx: null,
      zone: 'bottom_cta',
      boxPx: null,
      sourceRef: null,
      missingApprovedCopyReason:
        strategyCtaType === 'none'
          ? 'Strategy cta.type is none'
          : `Strategy cta.type=${strategyCtaType} 仅包含内部 intent，无经批准的面向观众 CTA 文案（按 G3 禁止 Packaging 自行编造）`,
    };
    if (strategyCtaType !== 'none') {
      missingCopyNotes.push(ctaCarrier.missingApprovedCopyReason!);
    }
  }

  // 5. Transitions (G1 unchanged)
  const transitions: TransitionSpec[] = [];
  for (let i = 0; i < editPlan.selectedShots.length; i++) {
    const curr = editPlan.selectedShots[i];
    const next = editPlan.selectedShots[i + 1] ?? null;
    const isFinalFadeOut = next === null && curr.transitionIntent === 'fade_out';
    transitions.push({
      cutIndex: i,
      fromShotId: curr.shotId,
      toShotId: next?.shotId ?? null,
      type: isFinalFadeOut ? 'fade_out_end' : 'hard_cut',
      durationSec: isFinalFadeOut ? 0.35 : 0,
      preservesZeroDrift: true,
    });
  }

  return {
    packagingVersion: 'v1-a.1',
    planId: `pkg_${crypto.randomUUID().slice(0, 10)}`,
    editPlanId: editPlan.id,
    strategyId: strategy?.strategyId ?? null,
    target,
    totalDurationSec,
    safeAreaPx,
    hookReinforcement,
    subtitles,
    dynamicTexts,
    transitions,
    ctaCarrier,
    sfxPlaceholders: [],
    skippedShortShots,
    skippedOverlayDecisions,
    missingCopyNotes,
    inheritedForbiddenCopyPhrases: forbiddenCopyPhrases,
    inheritedUnsupportedClaimsCount: unsupportedClaimsCount,
  };
}
