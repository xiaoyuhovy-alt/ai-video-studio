import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import {
  resolveDisplayDimensions,
  resolveFramingMode,
  type RenderTargetSpec,
} from '../render/renderCompiler.js';
import type {
  Asset,
  EditPlan,
  RenderFramingMode,
} from '../../../shared/types.js';

const execFileAsync = promisify(execFile);

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function sanitizeCropBottomPct(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return 0;
  return round2(Math.min(15, Math.max(0, raw)));
}

function dbToLinearGain(db: number): number {
  if (!Number.isFinite(db)) return 1;
  return round4(Math.pow(10, db / 20));
}

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function makeSafeAssetFilename(asset: Asset, fallbackExt: string): string {
  const base = path.basename(asset.originalName || asset.filename || asset.id);
  const ext = path.extname(base) || fallbackExt;
  const stem = path.basename(base, ext).replace(/[^a-zA-Z0-9._-]/g, '_');
  const shortId = asset.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(-8);
  return `${stem}_${shortId}${ext.toLowerCase()}`;
}

export interface OpenFilmCssBox {
  leftPx: number;
  topPx: number;
  widthPx: number;
  heightPx: number;
  objectFit: 'cover' | 'contain';
  objectPosition: string;
}

export interface OpenFilmShotTrace {
  index: number;
  elementId: string;
  shotId: string;
  assetId: string;
  clipName: string;
  role: string;
  assetRelativePath: string;
  plannedSourceStart: number;
  plannedSourceEnd: number;
  plannedDuration: number;
  plannedTimelineStart: number;
  plannedTimelineEnd: number;
  compiledSrc: string;
  compiledAt: number;
  displayWidth: number | null;
  displayHeight: number | null;
  rotation: number;
  framingMode: RenderFramingMode;
  plannedCropBottomPct: number;
  executedCropBottomPct: number;
  cssBox: OpenFilmCssBox;
  ambientVolumeLinear: number;
}

export interface OpenFilmAudioTrace {
  elementId: string;
  bgmAssetId: string;
  bgmClipName: string;
  bgmRelativePath: string;
  compiledSrc: string;
  compiledAt: number;
  bgmOffsetSec: number;
  bgmEndSec: number;
  bgmGainDb: number;
  bgmVolumeLinear: number;
  ambientGainDb: number;
  ambientVolumeLinear: number;
  bgmFadeInSec: number;
  bgmFadeOutSec: number;
  overridesJson: string;
}

export interface OpenFilmUnsupportedMapping {
  field: string;
  value: string;
  reason: string;
  gapType: 'openfilm_capability_gap' | 'adapter_gap';
}

export interface OpenFilmFidelityCheck {
  name: string;
  status: 'PASS' | 'FAIL';
  detail: string;
}

export interface OpenFilmTimelineFidelityReport {
  passed: boolean;
  traceabilityPct: number;
  plannedShotCount: number;
  compiledShotCount: number;
  plannedTotalDurationSec: number;
  compiledTotalDurationSec: number;
  totalDurationDriftSec: number;
  checks: OpenFilmFidelityCheck[];
}

export interface OpenFilmCompileResult {
  projectDir: string;
  filmHtmlPath: string;
  assetsDir: string;
  target: RenderTargetSpec;
  totalDurationSec: number;
  shotsTrace: OpenFilmShotTrace[];
  audioTrace: OpenFilmAudioTrace | null;
  unsupportedMappings: OpenFilmUnsupportedMapping[];
  timelineFidelity: OpenFilmTimelineFidelityReport;
}

/**
 * Computes deterministic CSS box geometry for an OpenFilm <video> element from frozen
 * framing mode and structured cropBottomPct. Never stretches; uses CSS viewport clipping
 * for bottom watermark removal instead of re-encoding media files.
 */
function computeOpenFilmVideoBox(params: {
  framingMode: RenderFramingMode;
  cropBottomPct: number;
  target: RenderTargetSpec;
}): { cssBox: OpenFilmCssBox; executedCropBottomPct: number } {
  const { framingMode, cropBottomPct, target } = params;

  if (cropBottomPct > 0 && framingMode !== 'contain_pad') {
    // Expand box height downward so bottom `cropBottomPct` sits strictly outside the stage viewport (y > target.height).
    // With object-fit: cover and object-position: center top, the video scales uniformly without stretching or black bars.
    const boxHeight = Math.ceil(target.height / (1 - cropBottomPct / 100));
    return {
      cssBox: {
        leftPx: 0,
        topPx: 0,
        widthPx: target.width,
        heightPx: boxHeight,
        objectFit: 'cover',
        objectPosition: 'center top',
      },
      executedCropBottomPct: cropBottomPct,
    };
  }

  return {
    cssBox: {
      leftPx: 0,
      topPx: 0,
      widthPx: target.width,
      heightPx: target.height,
      objectFit: framingMode === 'contain_pad' ? 'contain' : 'cover',
      objectPosition: 'center center',
    },
    executedCropBottomPct: 0,
  };
}

/**
 * Pure deterministic verification that parses the emitted film.html and validates 1:1
 * fidelity against the source EditPlan (zero drift, 100% traceability).
 */
export function verifyOpenFilmTimelineFidelity(
  plan: EditPlan,
  filmHtml: string,
  shotsTrace: OpenFilmShotTrace[]
): OpenFilmTimelineFidelityReport {
  const videoTagRegex = /<video\b([^>]*)>/gi;
  const parsedVideos: Array<{ id: string; src: string; at: number; inSec: number; outSec: number }> = [];

  let match: RegExpExecArray | null;
  while ((match = videoTagRegex.exec(filmHtml)) !== null) {
    const attrs = match[1];
    const id = /\bid="([^"]+)"/.exec(attrs)?.[1] ?? '';
    const src = /\bsrc="([^"]+)"/.exec(attrs)?.[1] ?? '';
    const atRaw = /\bat="([^"]+)"/.exec(attrs)?.[1] ?? '0';
    const tMatch = /#t=([0-9.]+),([0-9.]+)/.exec(src);
    parsedVideos.push({
      id,
      src,
      at: Number(atRaw),
      inSec: tMatch ? Number(tMatch[1]) : NaN,
      outSec: tMatch ? Number(tMatch[2]) : NaN,
    });
  }

  const plannedTotal = round3(
    plan.selectedShots.reduce((acc, s) => acc + (s.sourceEnd - s.sourceStart), 0)
  );
  const compiledTotal = round3(
    parsedVideos.reduce((acc, v) => acc + (Number.isFinite(v.outSec - v.inSec) ? v.outSec - v.inSec : 0), 0)
  );
  const totalDrift = round3(Math.abs(compiledTotal - plannedTotal));

  const checks: OpenFilmFidelityCheck[] = [];

  // 1. Shot count
  checks.push({
    name: 'shot_count_exact',
    status: parsedVideos.length === plan.selectedShots.length ? 'PASS' : 'FAIL',
    detail: `compiled=${parsedVideos.length} vs planned=${plan.selectedShots.length}`,
  });

  // 2. Shot order & 1:1 sourceStart/sourceEnd & timelineStart
  let orderAndTrimOk = parsedVideos.length === plan.selectedShots.length;
  let maxTrimDrift = 0;
  let maxAtDrift = 0;
  let tracedCount = 0;

  for (let i = 0; i < plan.selectedShots.length; i++) {
    const ps = plan.selectedShots[i];
    const pv = parsedVideos[i];
    const tr = shotsTrace[i];
    if (!pv || !tr) {
      orderAndTrimOk = false;
      continue;
    }
    const inDrift = Math.abs(pv.inSec - round3(ps.sourceStart));
    const outDrift = Math.abs(pv.outSec - round3(ps.sourceEnd));
    const atDrift = Math.abs(pv.at - round3(ps.timelineStart));
    maxTrimDrift = Math.max(maxTrimDrift, inDrift, outDrift);
    maxAtDrift = Math.max(maxAtDrift, atDrift);

    const exactMatch =
      pv.id === tr.elementId &&
      pv.src === tr.compiledSrc &&
      inDrift === 0 &&
      outDrift === 0 &&
      atDrift === 0;
    if (exactMatch) tracedCount++;
    else orderAndTrimOk = false;
  }

  checks.push({
    name: 'shot_order_and_source_trim_exact',
    status: orderAndTrimOk && maxTrimDrift === 0 ? 'PASS' : 'FAIL',
    detail: `maxTrimDrift=${round3(maxTrimDrift)}s, exactOrder=${orderAndTrimOk}`,
  });

  checks.push({
    name: 'timeline_placement_at_exact',
    status: orderAndTrimOk && maxAtDrift === 0 ? 'PASS' : 'FAIL',
    detail: `maxAtDrift=${round3(maxAtDrift)}s`,
  });

  checks.push({
    name: 'total_duration_zero_drift',
    status: totalDrift === 0 ? 'PASS' : 'FAIL',
    detail: `compiled=${compiledTotal}s vs planned=${plannedTotal}s (drift=${totalDrift}s)`,
  });

  const traceabilityPct =
    plan.selectedShots.length > 0 ? round2((tracedCount / plan.selectedShots.length) * 100) : 100;
  checks.push({
    name: 'director_traceability_100pct',
    status: traceabilityPct === 100 ? 'PASS' : 'FAIL',
    detail: `${tracedCount}/${plan.selectedShots.length} (${traceabilityPct}%)`,
  });

  return {
    passed: checks.every((c) => c.status === 'PASS'),
    traceabilityPct,
    plannedShotCount: plan.selectedShots.length,
    compiledShotCount: parsedVideos.length,
    plannedTotalDurationSec: plannedTotal,
    compiledTotalDurationSec: compiledTotal,
    totalDurationDriftSec: totalDrift,
    checks,
  };
}

/**
 * Deterministic 1:1 compiler from frozen EditPlan -> OpenFilm project directory (assets/ + film.html).
 * Zero LLM calls, zero re-directing, zero source media mutation.
 */
export function compileEditPlanToOpenFilm(params: {
  plan: EditPlan;
  assetMap: Map<string, { asset: Asset; absolutePath: string }>;
  target: RenderTargetSpec;
  projectDir: string;
}): OpenFilmCompileResult {
  const { plan, assetMap, target, projectDir } = params;
  if (!plan.selectedShots || plan.selectedShots.length === 0) {
    throw new Error('EditPlan has no selectedShots to compile into OpenFilm');
  }

  const assetsDir = path.join(projectDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  const copiedByAssetId = new Map<string, string>();
  const ensureAssetCopied = (assetId: string, fallbackExt: string): { asset: Asset; relPath: string } => {
    const entry = assetMap.get(assetId);
    if (!entry || !fs.existsSync(entry.absolutePath)) {
      throw new Error(`Missing source asset for OpenFilm compile: ${assetId}`);
    }
    const existing = copiedByAssetId.get(assetId);
    if (existing) {
      return { asset: entry.asset, relPath: existing };
    }
    const filename = makeSafeAssetFilename(entry.asset, fallbackExt);
    const destAbs = path.join(assetsDir, filename);
    if (!fs.existsSync(destAbs)) {
      fs.copyFileSync(entry.absolutePath, destAbs);
    }
    const relPath = `assets/${filename}`;
    copiedByAssetId.set(assetId, relPath);
    return { asset: entry.asset, relPath };
  };

  const unsupportedMappings: OpenFilmUnsupportedMapping[] = [];
  const audioPlan = plan.audioPlan;
  const ambientVolumeLinear = audioPlan ? dbToLinearGain(audioPlan.ambientGainDb) : 1;

  const shotsTrace: OpenFilmShotTrace[] = [];
  const videoElementsHtml: string[] = [];

  for (let i = 0; i < plan.selectedShots.length; i++) {
    const shot = plan.selectedShots[i];
    const { asset, relPath } = ensureAssetCopied(shot.assetId, '.mp4');

    const sourceStart = round3(shot.sourceStart);
    const sourceEnd = round3(shot.sourceEnd);
    const duration = round3(sourceEnd - sourceStart);
    const timelineStart = round3(shot.timelineStart);
    const timelineEnd = round3(timelineStart + duration);
    const rotation = Number(asset.rotation ?? 0);
    const disp = resolveDisplayDimensions(asset.width, asset.height, rotation);
    const framingMode = resolveFramingMode(
      asset.width,
      asset.height,
      target.width,
      target.height,
      rotation
    );
    const plannedCropBottomPct = sanitizeCropBottomPct(shot.cropBottomPct);

    if (plannedCropBottomPct > 0 && framingMode === 'contain_pad') {
      unsupportedMappings.push({
        field: `selectedShots[${i}].cropBottomPct`,
        value: `${plannedCropBottomPct}% (with contain_pad)`,
        reason: 'v1 CSS viewport bottom-clip requires same-orientation cover framing; opposite-orientation contain_pad bottom crop not implemented in v1 adapter',
        gapType: 'adapter_gap',
      });
    }

    const { cssBox, executedCropBottomPct } = computeOpenFilmVideoBox({
      framingMode,
      cropBottomPct: plannedCropBottomPct,
      target,
    });

    const elementId = `shot_${String(i + 1).padStart(2, '0')}`;
    const compiledSrc = `${relPath}#t=${sourceStart},${sourceEnd}`;
    const styleStr = `left: ${cssBox.leftPx}px; top: ${cssBox.topPx}px; width: ${cssBox.widthPx}px; height: ${cssBox.heightPx}px; object-fit: ${cssBox.objectFit}; object-position: ${cssBox.objectPosition}`;

    const attrs = [
      `id="${elementId}"`,
      `src="${escapeHtmlAttr(compiledSrc)}"`,
      `at="${timelineStart}"`,
      `volume="${ambientVolumeLinear}"`,
      `style="${escapeHtmlAttr(styleStr)}"`,
    ];
    videoElementsHtml.push(`    <video ${attrs.join(' ')}></video>`);

    shotsTrace.push({
      index: i,
      elementId,
      shotId: shot.shotId,
      assetId: shot.assetId,
      clipName: shot.clipName,
      role: shot.role,
      assetRelativePath: relPath,
      plannedSourceStart: sourceStart,
      plannedSourceEnd: sourceEnd,
      plannedDuration: duration,
      plannedTimelineStart: timelineStart,
      plannedTimelineEnd: timelineEnd,
      compiledSrc,
      compiledAt: timelineStart,
      displayWidth: disp.width,
      displayHeight: disp.height,
      rotation,
      framingMode,
      plannedCropBottomPct,
      executedCropBottomPct,
      cssBox,
      ambientVolumeLinear,
    });
  }

  const totalDurationSec = round3(
    shotsTrace.reduce((acc, s) => acc + s.plannedDuration, 0)
  );

  // Audio track mapping (strictly deterministic from frozen audioPlan, zero re-selection)
  let audioTrace: OpenFilmAudioTrace | null = null;
  let audioSectionHtml = '';

  if (audioPlan && audioPlan.bgmAssetId) {
    const { asset: bgmAsset, relPath: bgmRelPath } = ensureAssetCopied(audioPlan.bgmAssetId, '.mp3');
    const bgmOffsetSec = round3(Math.max(0, audioPlan.bgmOffsetSec ?? 0));
    const bgmEndSec = round3(bgmOffsetSec + totalDurationSec);
    const bgmVolumeLinear = dbToLinearGain(audioPlan.bgmGainDb);
    const fadeInSec = round3(Math.max(0, audioPlan.bgmFadeInSec ?? 0));
    const fadeOutSec = round3(Math.max(0, audioPlan.bgmFadeOutSec ?? 0));
    const compiledSrc = `${bgmRelPath}#t=${bgmOffsetSec},${bgmEndSec}`;
    const overridesJson = JSON.stringify([{ fade: [fadeInSec, fadeOutSec] }]);

    audioTrace = {
      elementId: 'bgm_01',
      bgmAssetId: audioPlan.bgmAssetId,
      bgmClipName: bgmAsset.originalName,
      bgmRelativePath: bgmRelPath,
      compiledSrc,
      compiledAt: 0,
      bgmOffsetSec,
      bgmEndSec,
      bgmGainDb: audioPlan.bgmGainDb,
      bgmVolumeLinear,
      ambientGainDb: audioPlan.ambientGainDb,
      ambientVolumeLinear,
      bgmFadeInSec: fadeInSec,
      bgmFadeOutSec: fadeOutSec,
      overridesJson,
    };

    audioSectionHtml = [
      '  <section>',
      `    <audio id="bgm_01" src="${escapeHtmlAttr(compiledSrc)}" at="0" volume="${bgmVolumeLinear}" overrides='${overridesJson}'></audio>`,
      '  </section>',
    ].join('\n');
  }

  const filmHtml = [
    '<!doctype html>',
    '<html>',
    '<head>',
    '  <meta charset="utf-8">',
    `  <meta name="viewport" content="width=${target.width}, height=${target.height}">`,
    '</head>',
    '<body>',
    '  <section>',
    ...videoElementsHtml,
    '  </section>',
    ...(audioSectionHtml ? [audioSectionHtml] : []),
    '</body>',
    '</html>',
    '',
  ].join('\n');

  const filmHtmlPath = path.join(projectDir, 'film.html');
  fs.writeFileSync(filmHtmlPath, filmHtml, 'utf-8');

  const timelineFidelity = verifyOpenFilmTimelineFidelity(plan, filmHtml, shotsTrace);

  return {
    projectDir,
    filmHtmlPath,
    assetsDir,
    target,
    totalDurationSec,
    shotsTrace,
    audioTrace,
    unsupportedMappings,
    timelineFidelity,
  };
}

function getNpxExecutable(): string {
  return process.platform === 'win32' ? 'npx.cmd' : 'npx';
}

/**
 * Executes `npx -y openfilm@latest film render` inside an OpenFilm project directory.
 */
export async function renderOpenFilmProject(params: {
  projectDir: string;
  fps?: number;
  outputPath?: string;
  timeoutMs?: number;
}): Promise<{
  outputPath: string;
  durationMs: number;
  stdout: string;
  stderr: string;
}> {
  const { projectDir, fps = 30, outputPath, timeoutMs = 300_000 } = params;
  const args = ['-y', 'openfilm@latest', 'film', 'render', '--fps', String(fps)];
  if (outputPath) {
    args.push('--out', outputPath);
  }
  const t0 = Date.now();
  const { stdout, stderr } = await execFileAsync(getNpxExecutable(), args, {
    cwd: projectDir,
    shell: process.platform === 'win32',
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
  });
  const defaultOut = path.join(projectDir, `${path.basename(projectDir)}.mp4`);
  return {
    outputPath: outputPath ?? defaultOut,
    durationMs: Date.now() - t0,
    stdout,
    stderr,
  };
}

/**
 * Executes `npx -y openfilm@latest film look` (sheet or --full frame audit) in an OpenFilm project directory.
 */
export async function inspectOpenFilmProject(params: {
  projectDir: string;
  args?: string[];
  timeoutMs?: number;
}): Promise<{ stdout: string; stderr: string }> {
  const { projectDir, args = [], timeoutMs = 180_000 } = params;
  const { stdout, stderr } = await execFileAsync(
    getNpxExecutable(),
    ['-y', 'openfilm@latest', 'film', 'look', ...args],
    {
      cwd: projectDir,
      shell: process.platform === 'win32',
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
    }
  );
  return { stdout, stderr };
}
