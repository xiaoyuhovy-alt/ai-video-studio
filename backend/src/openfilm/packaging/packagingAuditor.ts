import fs from 'node:fs';
import type { EditPlan } from '../../../../shared/types.js';
import type { OpenFilmCompileResult } from '../openfilmCompiler.js';
import type {
  BoundingBoxPx,
  PackagingAuditCheck,
  PackagingAuditReport,
  PackagingComposeResult,
} from './types.js';

const UNIVERSAL_FORBIDDEN_L4_RE =
  /全国最大|行业第一|世界领先|\d+年经验|100%防水|抗\d+级台风|抗台风|质保终身|自有厂房|非外包|非外协|不是外包|毫米级|非摆拍|不可伪造|无法伪造|不是效果图|Contact\s*Sheet|三联拼图|三分屏/i;

const COMMERCIAL_SOLICITATION_RE =
  /立即咨询|免费报价|点击领取|私信下单|限时优惠|联系客服|留资|加微信/i;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function extractTags(html: string, tagName: 'video' | 'audio' | 'iframe'): string[] {
  const re = new RegExp(`<${tagName}\\b[^>]*><\\/${tagName}>`, 'gi');
  return html.match(re) ?? [];
}

function boxesOverlap(a: BoundingBoxPx, b: BoundingBoxPx): boolean {
  const aRight = a.left + a.width;
  const aBottom = a.top + a.height;
  const bRight = b.left + b.width;
  const bBottom = b.top + b.height;
  return a.left < bRight && aRight > b.left && a.top < bBottom && aBottom > b.top;
}

function normalizeForVerbatimCheck(s: string): string {
  return s.replace(/[\s\n\r，。？！；：、,.!?;:]+/g, '');
}

/**
 * Deterministic 11-item Packaging Audit (V1-A).
 * Guarantees:
 * - Director Fidelity = 100%
 * - Subtitle Traceability = 100%
 * - Unsupported Content = 0
 * - Packaging Scope Violation = 0
 */
export function auditPackagedOpenFilmProject(params: {
  editPlan: EditPlan;
  compiledBase: OpenFilmCompileResult;
  composed: PackagingComposeResult;
}): PackagingAuditReport {
  const { editPlan, compiledBase, composed } = params;
  const { packagingPlan, overlayTraces } = composed;

  const frozenHtml = fs.readFileSync(compiledBase.filmHtmlPath, 'utf-8');
  const packagedHtml = fs.readFileSync(composed.filmHtmlPath, 'utf-8');

  const frozenVideos = extractTags(frozenHtml, 'video');
  const packagedVideos = extractTags(packagedHtml, 'video');
  const frozenAudios = extractTags(frozenHtml, 'audio');
  const packagedAudios = extractTags(packagedHtml, 'audio');
  const packagedIframes = extractTags(packagedHtml, 'iframe');

  const checks: PackagingAuditCheck[] = [];

  // 1. Director Fidelity (exact byte-level equality of every <video> tag)
  let exactVideoMatches = 0;
  for (let i = 0; i < frozenVideos.length; i++) {
    if (frozenVideos[i] === packagedVideos[i]) exactVideoMatches++;
  }
  const directorFidelityPct =
    frozenVideos.length > 0 && frozenVideos.length === packagedVideos.length
      ? round2((exactVideoMatches / frozenVideos.length) * 100)
      : 0;
  checks.push({
    name: 'director_fidelity',
    status: directorFidelityPct === 100 ? 'PASS' : 'FAIL',
    detail: `exactVideoTagMatch=${exactVideoMatches}/${frozenVideos.length} (${directorFidelityPct}%), audioTagsMatch=${frozenAudios.length === packagedAudios.length}`,
  });

  // 2. Shot Order Fidelity
  const shotOrderOk =
    packagedVideos.length === editPlan.selectedShots.length &&
    packagedVideos.every((tag, idx) => tag.includes(`id="shot_${String(idx + 1).padStart(2, '0')}"`));
  checks.push({
    name: 'shot_order_fidelity',
    status: shotOrderOk ? 'PASS' : 'FAIL',
    detail: `orderedShots=${packagedVideos.length}/${editPlan.selectedShots.length}`,
  });

  // 3. Source Range Fidelity (0 drift on #t=in,out and at=)
  let maxRangeDrift = 0;
  let rangeOk = packagedVideos.length === editPlan.selectedShots.length;
  for (let i = 0; i < editPlan.selectedShots.length; i++) {
    const ps = editPlan.selectedShots[i];
    const tag = packagedVideos[i] ?? '';
    const tMatch = /#t=([0-9.]+),([0-9.]+)/.exec(tag);
    const atMatch = /\bat="([0-9.]+)"/.exec(tag);
    if (!tMatch || !atMatch) {
      rangeOk = false;
      continue;
    }
    maxRangeDrift = Math.max(
      maxRangeDrift,
      Math.abs(Number(tMatch[1]) - round3(ps.sourceStart)),
      Math.abs(Number(tMatch[2]) - round3(ps.sourceEnd)),
      Math.abs(Number(atMatch[1]) - round3(ps.timelineStart))
    );
  }
  checks.push({
    name: 'source_range_fidelity',
    status: rangeOk && maxRangeDrift === 0 ? 'PASS' : 'FAIL',
    detail: `maxRangeAndAtDrift=${round3(maxRangeDrift)}s`,
  });

  // 4. Beat Fidelity (every overlay stays strictly within its shot window + total duration 0 drift)
  const shotById = new Map(compiledBase.shotsTrace.map((s) => [s.shotId, s]));
  const beatViolations: string[] = [];
  for (const ov of overlayTraces) {
    if (ov.shotId) {
      const sh = shotById.get(ov.shotId);
      if (!sh) {
        beatViolations.push(`${ov.id}:unknown_shot:${ov.shotId}`);
      } else {
        const ovEnd = round3(ov.compiledAt + ov.durationSec);
        if (ov.compiledAt < sh.plannedTimelineStart - 0.001 || ovEnd > sh.plannedTimelineEnd + 0.001) {
          beatViolations.push(`${ov.id}:[${ov.compiledAt},${ovEnd}] outside [${sh.plannedTimelineStart},${sh.plannedTimelineEnd}]`);
        }
      }
    }
  }
  const durationDrift = round3(Math.abs(packagingPlan.totalDurationSec - compiledBase.totalDurationSec));
  checks.push({
    name: 'beat_fidelity',
    status: beatViolations.length === 0 && durationDrift === 0 ? 'PASS' : 'FAIL',
    detail:
      beatViolations.length === 0 && durationDrift === 0
        ? `overlaysAligned=${overlayTraces.length}/${overlayTraces.length}, totalDurationDrift=0s`
        : `violations=${beatViolations.join('; ')}, durationDrift=${durationDrift}s`,
  });

  // 5. Content Fidelity (G2 + V1-A.1: 100% COMPLETE immutable text — ZERO truncation, ZERO rewriting, 0 LLM)
  const rewriteViolations: string[] = [];
  for (const ov of overlayTraces) {
    const normDisplayed = normalizeForVerbatimCheck(ov.text);
    const normSource = normalizeForVerbatimCheck(ov.sourceRef.verbatimSourceText);
    if (!normDisplayed || normDisplayed !== normSource) {
      rewriteViolations.push(`${ov.id}("${ov.text}") != complete source("${ov.sourceRef.verbatimSourceText}")`);
    }
  }
  checks.push({
    name: 'content_fidelity',
    status: rewriteViolations.length === 0 ? 'PASS' : 'FAIL',
    detail:
      rewriteViolations.length === 0
        ? `completeImmutableOverlays=${overlayTraces.length}/${overlayTraces.length} (0 truncation / 0 rewrite / 0 LLM)`
        : `immutableViolations=${rewriteViolations.join('; ')}`,
  });

  // 6. CTA Fidelity (G3: obey 6A CTA type, no fabricated commercial solicitation on soft_engagement/none)
  const cta = packagingPlan.ctaCarrier;
  let ctaOk = true;
  let ctaDetail = `strategyType=${cta.strategyCtaType}, rendered=${cta.carrierRendered}, carrierType=${cta.carrierType}`;
  if (cta.strategyCtaType === 'none' && cta.carrierRendered) {
    ctaOk = false;
    ctaDetail += ' | VIOLATION: rendered CTA when strategy=none';
  }
  if (cta.carrierRendered && !cta.sourceRef) {
    ctaOk = false;
    ctaDetail += ' | VIOLATION: rendered CTA without approved sourceRef';
  }
  if (cta.strategyCtaType === 'soft_engagement' && cta.text && COMMERCIAL_SOLICITATION_RE.test(cta.text)) {
    ctaOk = false;
    ctaDetail += ' | VIOLATION: commercial solicitation on soft_engagement';
  }
  checks.push({
    name: 'cta_fidelity',
    status: ctaOk ? 'PASS' : 'FAIL',
    detail: ctaDetail,
  });

  // 7. Subtitle & Overlay Traceability (100% mapped to sourceRef + emitted in film.html)
  let tracedOverlays = 0;
  for (const ov of overlayTraces) {
    const inHtml = packagedIframes.some((tag) => tag.includes(`id="${ov.id}"`) && tag.includes(`src="${ov.compiledSrc}"`));
    const hasRef = Boolean(ov.sourceRef?.fieldPath && ov.sourceRef?.verbatimSourceText);
    if (inHtml && hasRef) tracedOverlays++;
  }
  const subtitleTraceabilityPct =
    overlayTraces.length > 0 ? round2((tracedOverlays / overlayTraces.length) * 100) : 100;
  checks.push({
    name: 'subtitle_traceability',
    status: subtitleTraceabilityPct === 100 ? 'PASS' : 'FAIL',
    detail: `${tracedOverlays}/${overlayTraces.length} (${subtitleTraceabilityPct}%)`,
  });

  // 8. Safe Area
  const { width: stageW, height: stageH } = packagingPlan.target;
  const sa = packagingPlan.safeAreaPx;
  const safeViolations: string[] = [];
  for (const ov of overlayTraces) {
    const b = ov.boxPx;
    if (
      b.left < sa.left ||
      b.left + b.width > stageW - sa.right ||
      b.top < sa.top ||
      b.top + b.height > stageH - sa.bottom
    ) {
      safeViolations.push(`${ov.id}:box(${b.left},${b.top},${b.width}x${b.height})`);
    }
  }
  checks.push({
    name: 'safe_area',
    status: safeViolations.length === 0 ? 'PASS' : 'FAIL',
    detail:
      safeViolations.length === 0
        ? `all ${overlayTraces.length} overlays within safe area [L:${sa.left},R:${sa.right},T:${sa.top},B:${sa.bottom}]`
        : `outOfSafeArea=${safeViolations.join('; ')}`,
  });

  // 9. Visual Collision (0 overlapping boxes at same timestamp)
  const collisions: string[] = [];
  for (let i = 0; i < overlayTraces.length; i++) {
    for (let j = i + 1; j < overlayTraces.length; j++) {
      const a = overlayTraces[i];
      const b = overlayTraces[j];
      const aEnd = round3(a.compiledAt + a.durationSec);
      const bEnd = round3(b.compiledAt + b.durationSec);
      const timeOverlap = a.compiledAt < bEnd && b.compiledAt < aEnd;
      if (timeOverlap && boxesOverlap(a.boxPx, b.boxPx)) {
        collisions.push(`${a.id}<->${b.id}`);
      }
    }
  }
  checks.push({
    name: 'visual_collision',
    status: collisions.length === 0 ? 'PASS' : 'FAIL',
    detail: collisions.length === 0 ? '0 temporal-spatial collisions' : `collisions=${collisions.join(', ')}`,
  });

  // 10. Unsupported Content (0 forbidden L4 hits across all overlay texts)
  const unsupportedHits: string[] = [];
  for (const ov of overlayTraces) {
    const m = UNIVERSAL_FORBIDDEN_L4_RE.exec(ov.text);
    if (m) unsupportedHits.push(`${ov.id}:${m[0]}`);
    for (const phrase of packagingPlan.inheritedForbiddenCopyPhrases) {
      if (phrase && ov.text.includes(phrase)) {
        unsupportedHits.push(`${ov.id}:forbidden(${phrase})`);
      }
    }
  }
  checks.push({
    name: 'unsupported_content',
    status: unsupportedHits.length === 0 ? 'PASS' : 'FAIL',
    detail: unsupportedHits.length === 0 ? '0 unsupported/L4 hits' : `hits=${unsupportedHits.join(', ')}`,
  });

  // 11. Packaging Scope Violation (video/audio byte-identical, 0 SFX in V1-A, 0 drift, G4 short-shot obeyed)
  const scopeViolations: string[] = [];
  if (directorFidelityPct !== 100) scopeViolations.push('video_section_mutated');
  if (frozenAudios.length !== packagedAudios.length || frozenAudios.some((a, i) => a !== packagedAudios[i])) {
    scopeViolations.push('audio_section_mutated');
  }
  if (packagingPlan.sfxPlaceholders.length > 0) scopeViolations.push('sfx_present_in_v1a');
  if (durationDrift !== 0) scopeViolations.push(`total_duration_drift=${durationDrift}s`);
  for (const sub of packagingPlan.subtitles) {
    const sh = shotById.get(sub.shotId);
    if (sh && sh.plannedDuration < 1.2) {
      scopeViolations.push(`short_shot_subtitle_violation:${sub.id}(${sh.plannedDuration}s)`);
    }
  }
  checks.push({
    name: 'packaging_scope_violation',
    status: scopeViolations.length === 0 ? 'PASS' : 'FAIL',
    detail: scopeViolations.length === 0 ? '0 scope violations' : `violations=${scopeViolations.join(', ')}`,
  });

  // 12. Content-to-Carrier Binding (V1-A.1 HARD GATE: Content-to-Carrier Mismatch = 0)
  const bindingMismatches: string[] = [];
  const validBindingKinds = new Set([
    'proof_point_shot_id',
    'moment_shot_id',
    'hook_shot_id',
    'manifest_q1_hook',
    'manifest_q6_hook',
    'approved_cta_carrier',
  ]);
  for (const ov of overlayTraces) {
    if (!ov.shotId || !shotById.has(ov.shotId)) {
      bindingMismatches.push(`${ov.id}:invalid_carrier_shot(${ov.shotId})`);
    } else if (ov.sourceRef.sourceShotId !== ov.shotId) {
      bindingMismatches.push(`${ov.id}:sourceShot(${ov.sourceRef.sourceShotId})!=carrierShot(${ov.shotId})`);
    } else if (!validBindingKinds.has(ov.sourceRef.bindingKind)) {
      bindingMismatches.push(`${ov.id}:invalid_binding_kind(${ov.sourceRef.bindingKind})`);
    } else if (ov.sourceRef.fieldPath === 'communicationArc.payoff') {
      bindingMismatches.push(`${ov.id}:unbound_strategy_payoff_forbidden`);
    }
  }
  checks.push({
    name: 'content_to_carrier_binding',
    status: bindingMismatches.length === 0 ? 'PASS' : 'FAIL',
    detail:
      bindingMismatches.length === 0
        ? `all ${overlayTraces.length} overlays strictly shot-bound (Content-to-Carrier Mismatch = 0)`
        : `mismatches=${bindingMismatches.join('; ')}`,
  });

  return {
    passed: checks.every((c) => c.status === 'PASS'),
    directorFidelityPct,
    subtitleTraceabilityPct,
    unsupportedContentHits: unsupportedHits.length,
    packagingScopeViolations: scopeViolations.length,
    contentToCarrierMismatches: bindingMismatches.length,
    visualCollisionCount: collisions.length,
    safeAreaViolationCount: safeViolations.length,
    checks,
  };
}
