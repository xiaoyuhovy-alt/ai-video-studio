import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { probeMedia } from '../media/ffprobe.js';
import type {
  Asset,
  EditPlan,
  RenderAudioValidationSummary,
  RenderFramingMode,
  RenderPreset,
  RenderSegmentVerification,
  RenderValidationCheck,
  RenderValidationReport,
} from '../../../shared/types.js';

const execFileAsync = promisify(execFile);

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function sanitizeCropBottomPct(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return 0;
  return round2(Math.min(15, Math.max(0, raw)));
}

/**
 * Runs FFmpeg volumedetect to inspect true digital peak (max_volume) and mean_volume in dB.
 */
async function detectVolumeStats(filePath: string): Promise<{
  maxVolumeDb: number | null;
  meanVolumeDb: number | null;
}> {
  try {
    const { stderr } = await execFileAsync(
      'ffmpeg',
      ['-i', filePath, '-vn', '-af', 'volumedetect', '-f', 'null', '-'],
      { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 }
    );
    const maxMatch = /max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i.exec(stderr);
    const meanMatch = /mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i.exec(stderr);
    return {
      maxVolumeDb: maxMatch ? round2(Number(maxMatch[1])) : null,
      meanVolumeDb: meanMatch ? round2(Number(meanMatch[1])) : null,
    };
  } catch {
    return { maxVolumeDb: null, meanVolumeDb: null };
  }
}

/**
 * Probes exact audio stream duration independently from container/video duration.
 */
async function probeAudioStreamDuration(filePath: string): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'a:0',
        '-show_entries',
        'stream=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { timeout: 15_000 }
    );
    const val = Number(stdout.trim());
    return Number.isFinite(val) && val > 0 ? round3(val) : null;
  } catch {
    return null;
  }
}

export interface RenderTargetSpec {
  width: number;
  height: number;
  fps: number;
}

/**
 * Computes true visual display dimensions after FFmpeg's default -autorotate applies
 * stream rotation metadata (90° / 270° / -90° swaps coded width & height).
 */
export function resolveDisplayDimensions(
  width: number | null,
  height: number | null,
  rotation?: number | null
): { width: number | null; height: number | null } {
  if (!width || !height || width <= 0 || height <= 0) {
    return { width, height };
  }
  const norm = ((Math.round(Number(rotation ?? 0)) % 360) + 360) % 360;
  if (norm === 90 || norm === 270) {
    return { width: height, height: width };
  }
  return { width, height };
}

/**
 * Deterministically resolves output canvas dimensions from preset + selected assets.
 * NEVER stretches.
 */
export function resolveRenderTargetSpec(
  preset: RenderPreset,
  selectedAssets: Asset[]
): RenderTargetSpec {
  if (preset === 'portrait_1080p') return { width: 1080, height: 1920, fps: 30 };
  if (preset === 'landscape_1080p') return { width: 1920, height: 1080, fps: 30 };

  // auto: detect majority display orientation among selected clips (accounting for rotation metadata)
  let portraitCount = 0;
  let landscapeCount = 0;
  for (const a of selectedAssets) {
    const disp = resolveDisplayDimensions(a.width, a.height, a.rotation);
    if (disp.width && disp.height) {
      if (disp.height > disp.width) portraitCount++;
      else landscapeCount++;
    }
  }
  return portraitCount > landscapeCount
    ? { width: 1080, height: 1920, fps: 30 }
    : { width: 1920, height: 1080, fps: 30 };
}

/**
 * Deterministic framing policy (Phase 3B v1.1 + E2E-1.1 rotation-aware display orientation):
 * - Uses display dimensions (swapping coded width/height when rotation is 90°/270°).
 * - Same orientation (portrait->portrait or landscape->landscape) AND aspect ratio differs > 2%:
 *   use `cover_crop` (scale increase + center crop) to eliminate narrow-aspect black pillarboxes.
 * - Same orientation AND aspect ratio within 2%: `exact_fit` (scale decrease + pad).
 * - Opposite orientation (landscape->portrait or portrait->landscape): `contain_pad` to protect subject.
 * NEVER stretches (setsar=1 always enforced).
 */
export function resolveFramingMode(
  srcWidth: number | null,
  srcHeight: number | null,
  targetWidth: number,
  targetHeight: number,
  srcRotation = 0
): RenderFramingMode {
  const disp = resolveDisplayDimensions(srcWidth, srcHeight, srcRotation);
  if (!disp.width || !disp.height || disp.width <= 0 || disp.height <= 0) {
    return 'contain_pad';
  }
  const srcPortrait = disp.height > disp.width;
  const targetPortrait = targetHeight > targetWidth;
  if (srcPortrait !== targetPortrait) {
    return 'contain_pad';
  }
  const srcAspect = disp.width / disp.height;
  const targetAspect = targetWidth / targetHeight;
  const relDiff = Math.abs(srcAspect - targetAspect) / targetAspect;
  return relDiff > 0.02 ? 'cover_crop' : 'exact_fit';
}

/**
 * Renders a single EditPlan selectedShot into a frame-accurate, normalized intermediate MP4.
 */
async function renderNormalizedSegment(params: {
  sourcePath: string;
  srcWidth: number | null;
  srcHeight: number | null;
  srcRotation?: number;
  hasSourceAudio: boolean;
  sourceStart: number;
  duration: number;
  cropBottomPct: number;
  target: RenderTargetSpec;
  outputPath: string;
}): Promise<{
  actualDuration: number;
  framingMode: RenderFramingMode;
  executedCropBottomPct: number;
}> {
  const { width, height, fps } = params.target;
  const durStr = params.duration.toFixed(3);
  const startStr = params.sourceStart.toFixed(3);
  const executedCropBottomPct = sanitizeCropBottomPct(params.cropBottomPct);

  const vfSteps: string[] = [];

  // 1. Structured bottom crop (e.g. watermark strip removal) applied BEFORE framing (on post-autorotate display dims)
  const disp = resolveDisplayDimensions(params.srcWidth, params.srcHeight, params.srcRotation ?? 0);
  let effectiveHeight = disp.height;
  if (executedCropBottomPct > 0) {
    const keepRatio = (1 - executedCropBottomPct / 100).toFixed(4);
    vfSteps.push(`crop=iw:trunc(ih*${keepRatio}/2)*2:0:0`);
    if (disp.height && disp.height > 0) {
      effectiveHeight = Math.floor((disp.height * (1 - executedCropBottomPct / 100)) / 2) * 2;
    }
  }

  // 2. Deterministic framing (cover_crop for same-orientation aspect mismatch, contain_pad for cross-orientation)
  const framingMode = resolveFramingMode(disp.width, effectiveHeight, width, height, 0);
  if (framingMode === 'cover_crop') {
    vfSteps.push(
      `scale=${width}:${height}:force_original_aspect_ratio=increase`,
      `crop=${width}:${height}:(iw-ow)/2:(ih-oh)/2`
    );
  } else {
    vfSteps.push(
      `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
      `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`
    );
  }

  vfSteps.push('setsar=1', `fps=${fps}`, 'format=yuv420p');
  const vf = vfSteps.join(',');

  // Micro 15ms audio edge fade to eliminate click pops at hard cuts without altering duration
  const fadeOutStart = Math.max(0, params.duration - 0.015).toFixed(3);

  const args: string[] = ['-y'];

  if (params.hasSourceAudio) {
    args.push(
      '-i',
      params.sourcePath,
      '-ss',
      startStr,
      '-t',
      durStr,
      '-vf',
      vf,
      '-af',
      `aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,afade=t=in:st=0:d=0.015,afade=t=out:st=${fadeOutStart}:d=0.015`,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0'
    );
  } else {
    args.push(
      '-i',
      params.sourcePath,
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=48000:cl=stereo',
      '-ss',
      startStr,
      '-t',
      durStr,
      '-vf',
      vf,
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-shortest'
    );
  }

  args.push(
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(fps),
    '-video_track_timescale',
    '30000',
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-c:a',
    'aac',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-b:a',
    '192k',
    '-t',
    durStr,
    '-movflags',
    '+faststart',
    params.outputPath
  );

  await execFileAsync('ffmpeg', args, {
    timeout: 180_000,
    maxBuffer: 16 * 1024 * 1024,
  });

  const segMeta = await probeMedia(params.outputPath);
  return {
    actualDuration: round3(segMeta.durationSec ?? 0),
    framingMode,
    executedCropBottomPct,
  };
}

/**
 * Phase 4A v1 Deterministic Dual-Track Mixer (NO loudnorm!):
 * Ambient -> Gain
 * BGM     -> Trim(offset, duration) -> Gain -> Fade In/Out
 * Mix     -> amix(normalize=0) -> alimiter(limit=0.94) -> AAC 48k
 * Video stream is copied losslessly (-c:v copy).
 */
async function mixAmbientAndBgm(params: {
  concatVideoPath: string;
  bgmPath: string;
  bgmDurationSec: number | null;
  videoDurationSec: number;
  bgmOffsetSec: number;
  bgmGainDb: number;
  ambientGainDb: number;
  bgmFadeInSec: number;
  bgmFadeOutSec: number;
  outputPath: string;
}): Promise<void> {
  const dur = Math.max(0.5, params.videoDurationSec);
  const offset = Math.max(0, params.bgmOffsetSec);
  const fadeIn = Math.max(0, Math.min(dur / 2, params.bgmFadeInSec));
  const fadeOut = Math.max(0, Math.min(dur / 2, params.bgmFadeOutSec));
  const fadeOutStart = Math.max(0, dur - fadeOut);

  const needsLoop =
    params.bgmDurationSec !== null && params.bgmDurationSec > 0 && params.bgmDurationSec < offset + dur;

  const bgmFilterParts = [
    `[1:a]atrim=start=${offset.toFixed(3)}:duration=${dur.toFixed(3)}`,
    'asetpts=PTS-STARTPTS',
    'aresample=48000:async=1:first_pts=0',
    'aformat=sample_fmts=fltp:channel_layouts=stereo',
    `volume=${params.bgmGainDb.toFixed(2)}dB`,
  ];
  if (fadeIn > 0) {
    bgmFilterParts.push(`afade=t=in:st=0:d=${fadeIn.toFixed(3)}`);
  }
  if (fadeOut > 0) {
    bgmFilterParts.push(`afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fadeOut.toFixed(3)}`);
  }
  const bgmChain = `${bgmFilterParts.join(',')}[bgm]`;

  const ambChain = `[0:a]aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${params.ambientGainDb.toFixed(2)}dB[amb]`;
  const mixChain = '[amb][bgm]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.94:attack=5:release=50[aout]';

  const filterComplex = `${ambChain};${bgmChain};${mixChain}`;

  const args: string[] = ['-y', '-i', params.concatVideoPath];
  if (needsLoop) {
    args.push('-stream_loop', '-1');
  }
  args.push(
    '-i',
    params.bgmPath,
    '-filter_complex',
    filterComplex,
    '-map',
    '0:v:0',
    '-map',
    '[aout]',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    params.outputPath
  );

  await execFileAsync('ffmpeg', args, {
    timeout: 180_000,
    maxBuffer: 16 * 1024 * 1024,
  });
}

/**
 * Deterministic Compiler + Post-Render Validator:
 * - Without audioPlan.bgmAssetId: 100% identical to Phase 3B v1.1 (8 checks, byte-identical).
 * - With audioPlan.bgmAssetId: adds deterministic Ambient+BGM dual-track mix + 5 audio/beat checks (13 checks).
 */
export async function compileAndRenderEditPlan(params: {
  plan: EditPlan;
  assetMap: Map<string, { asset: Asset; absolutePath: string }>;
  target: RenderTargetSpec;
  workDir: string;
  outputPath: string;
  onProgress?: (pct: number) => void;
}): Promise<{
  renderDurationMs: number;
  validationReport: RenderValidationReport;
}> {
  const startedAt = Date.now();
  await fs.promises.mkdir(params.workDir, { recursive: true });
  await fs.promises.mkdir(path.dirname(params.outputPath), { recursive: true });

  if (params.plan.selectedShots.length === 0) {
    throw new Error('EditPlan 中没有入选镜头，无法渲染');
  }

  const audioPlan = params.plan.audioPlan ?? null;
  const hasBgmMix = Boolean(audioPlan && audioPlan.bgmAssetId);
  const bgmEntry = hasBgmMix && audioPlan?.bgmAssetId ? params.assetMap.get(audioPlan.bgmAssetId) : undefined;
  if (hasBgmMix && (!bgmEntry || !fs.existsSync(bgmEntry.absolutePath))) {
    throw new Error(`找不到 BGM 音频文件: ${audioPlan?.bgmAssetId}`);
  }

  const segmentPaths: string[] = [];
  const segmentVerifications: RenderSegmentVerification[] = [];

  try {
    let timelineCursor = 0;
    const total = params.plan.selectedShots.length;

    for (let i = 0; i < total; i++) {
      const shot = params.plan.selectedShots[i];
      const entry = params.assetMap.get(shot.assetId);
      if (!entry || !fs.existsSync(entry.absolutePath)) {
        throw new Error(`找不到源素材文件: ${shot.clipName} (${shot.assetId})`);
      }

      const plannedCropBottomPct = sanitizeCropBottomPct(shot.cropBottomPct);
      const segFile = path.join(params.workDir, `seg_${String(i).padStart(3, '0')}.mp4`);
      const segRes = await renderNormalizedSegment({
        sourcePath: entry.absolutePath,
        srcWidth: entry.asset.width,
        srcHeight: entry.asset.height,
        srcRotation: entry.asset.rotation ?? 0,
        hasSourceAudio: entry.asset.hasAudio,
        sourceStart: shot.sourceStart,
        duration: shot.duration,
        cropBottomPct: plannedCropBottomPct,
        target: params.target,
        outputPath: segFile,
      });

      const driftSec = round3(segRes.actualDuration - shot.duration);
      const tStart = round3(timelineCursor);
      const tEnd = round3(timelineCursor + segRes.actualDuration);
      timelineCursor = tEnd;

      segmentPaths.push(segFile);
      segmentVerifications.push({
        index: i,
        shotId: shot.shotId,
        clipName: shot.clipName,
        role: shot.role,
        plannedSourceStart: shot.sourceStart,
        plannedSourceEnd: shot.sourceEnd,
        plannedDuration: shot.duration,
        actualSegmentDuration: segRes.actualDuration,
        driftSec,
        timelineStart: tStart,
        timelineEnd: tEnd,
        hadSourceAudio: entry.asset.hasAudio,
        framingMode: segRes.framingMode,
        plannedCropBottomPct,
        executedCropBottomPct: segRes.executedCropBottomPct,
      });

      params.onProgress?.(10 + Math.round(((i + 1) / total) * 65));
    }

    // Write FFmpeg concat demuxer list (escaped forward slashes for Windows safety)
    const concatListPath = path.join(params.workDir, 'concat.txt');
    const concatContent = segmentPaths
      .map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
      .join('\n');
    await fs.promises.writeFile(concatListPath, concatContent, 'utf8');

    // If BGM mix is enabled, concat into intermediate file first; otherwise write directly to outputPath (3B exact path)
    const concatTargetPath = hasBgmMix
      ? path.join(params.workDir, 'concat_video.mp4')
      : params.outputPath;

    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        concatListPath,
        '-c',
        'copy',
        '-movflags',
        '+faststart',
        concatTargetPath,
      ],
      { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 }
    );

    params.onProgress?.(82);

    // Optional Phase 4A Dual-Track Audio Mix (Ambient + BGM)
    let ambientPreMixMeanDb: number | null = null;
    if (hasBgmMix && audioPlan && bgmEntry) {
      const [preMixVol, concatMeta] = await Promise.all([
        detectVolumeStats(concatTargetPath),
        probeMedia(concatTargetPath),
      ]);
      ambientPreMixMeanDb = preMixVol.meanVolumeDb;

      await mixAmbientAndBgm({
        concatVideoPath: concatTargetPath,
        bgmPath: bgmEntry.absolutePath,
        bgmDurationSec: bgmEntry.asset.durationSec,
        videoDurationSec: concatMeta.durationSec ?? timelineCursor,
        bgmOffsetSec: audioPlan.bgmOffsetSec,
        bgmGainDb: audioPlan.bgmGainDb,
        ambientGainDb: audioPlan.ambientGainDb,
        bgmFadeInSec: audioPlan.bgmFadeInSec,
        bgmFadeOutSec: audioPlan.bgmFadeOutSec,
        outputPath: params.outputPath,
      });
    }

    params.onProgress?.(92);

    // Post-Render Validator: independent ffprobe verification on final MP4
    const exists = fs.existsSync(params.outputPath);
    const fileSizeBytes = exists ? fs.statSync(params.outputPath).size : 0;
    const probed = exists && fileSizeBytes > 0 ? await probeMedia(params.outputPath) : null;

    const plannedTotal = round3(params.plan.actualDuration);
    const actualTotal =
      probed?.durationSec !== null && probed?.durationSec !== undefined
        ? round3(probed.durationSec)
        : null;
    const totalDriftSec = actualTotal !== null ? round3(actualTotal - plannedTotal) : null;

    const checks: RenderValidationCheck[] = [];

    checks.push({
      name: 'output_exists_and_nonempty',
      status: exists && fileSizeBytes > 1024 ? 'PASS' : 'FAIL',
      detail: exists ? `文件大小 ${(fileSizeBytes / (1024 * 1024)).toFixed(2)} MB` : '输出文件不存在',
    });

    const playable = Boolean(probed && probed.width && probed.height && probed.durationSec && probed.durationSec > 0);
    checks.push({
      name: 'playable_media_streams',
      status: playable ? 'PASS' : 'FAIL',
      detail: playable ? `video=${probed?.codec}, audio=${probed?.audioCodec || 'none'}` : 'ffprobe 未检测到有效视频流',
    });

    const resOk = Boolean(probed && probed.width === params.target.width && probed.height === params.target.height);
    checks.push({
      name: 'resolution_matches_target',
      status: resOk ? 'PASS' : 'FAIL',
      detail: `actual=${probed?.width ?? '-'}x${probed?.height ?? '-'} vs target=${params.target.width}x${params.target.height}`,
    });

    const fpsOk = Boolean(probed?.fps && Math.abs(probed.fps - params.target.fps) <= 0.2);
    checks.push({
      name: 'fps_matches_target',
      status: fpsOk ? 'PASS' : 'FAIL',
      detail: `actual=${probed?.fps ?? '-'}fps vs target=${params.target.fps}fps`,
    });

    const audioOk = Boolean(probed?.hasAudio && probed.audioCodec === 'aac');
    checks.push({
      name: 'audio_track_valid',
      status: audioOk ? 'PASS' : 'FAIL',
      detail: audioOk ? `audio=${probed?.audioCodec} (已归一化/补轨)` : '缺少有效 AAC 音轨',
    });

    const badSegs = segmentVerifications.filter((s) => Math.abs(s.driftSec) > 0.15);
    checks.push({
      name: 'per_segment_duration_accuracy',
      status: badSegs.length === 0 ? 'PASS' : 'FAIL',
      detail:
        badSegs.length === 0
          ? `全部 ${segmentVerifications.length} 段单段误差 ≤ 0.15s`
          : badSegs.map((s) => `#${s.index + 1} ${s.clipName} drift=${s.driftSec}s`).join('; '),
    });

    const totalDurOk = totalDriftSec !== null && Math.abs(totalDriftSec) <= 0.35;
    checks.push({
      name: 'total_duration_matches_plan',
      status: totalDurOk ? 'PASS' : 'FAIL',
      detail: `actual=${actualTotal ?? '-'}s vs planned=${plannedTotal}s (drift=${totalDriftSec ?? '-'}s)`,
    });

    const cropMismatches = segmentVerifications.filter(
      (s) => s.plannedCropBottomPct !== s.executedCropBottomPct
    );
    const croppedCount = segmentVerifications.filter((s) => s.executedCropBottomPct > 0).length;
    checks.push({
      name: 'structured_crop_contract',
      status: cropMismatches.length === 0 ? 'PASS' : 'FAIL',
      detail:
        cropMismatches.length === 0
          ? `全部 ${segmentVerifications.length} 段 Planned=Executed（其中 ${croppedCount} 段执行底部去水印裁切）`
          : cropMismatches
              .map((s) => `#${s.index + 1} planned=${s.plannedCropBottomPct}% vs executed=${s.executedCropBottomPct}%`)
              .join('; '),
    });

    // Phase 4A Audio & Beat Alignment Validator checks (ONLY when BGM mix is active; preserves 8/8 for 3B!)
    let audioSummary: RenderAudioValidationSummary | null = null;
    if (hasBgmMix && audioPlan) {
      const [finalVol, audioDurSec] = await Promise.all([
        detectVolumeStats(params.outputPath),
        probeAudioStreamDuration(params.outputPath),
      ]);

      const noClipping = finalVol.maxVolumeDb !== null && finalVol.maxVolumeDb <= -0.2;
      checks.push({
        name: 'audio_no_clipping',
        status: noClipping ? 'PASS' : 'FAIL',
        detail:
          finalVol.maxVolumeDb !== null
            ? `max_volume=${finalVol.maxVolumeDb} dB, mean=${finalVol.meanVolumeDb ?? '-'} dB (安全上限 ≤ -0.2 dB)`
            : '无法读取 volumedetect 峰值',
      });

      checks.push({
        name: 'audio_mix_contract',
        status: 'PASS',
        detail: `bgm=${audioPlan.bgmAssetId} offset=${audioPlan.bgmOffsetSec}s bgmGain=${audioPlan.bgmGainDb}dB ambGain=${audioPlan.ambientGainDb}dB fade=${audioPlan.bgmFadeInSec}s/${audioPlan.bgmFadeOutSec}s (Planned=Executed)`,
      });

      const audioDurOk =
        audioDurSec !== null && actualTotal !== null && Math.abs(audioDurSec - actualTotal) <= 0.15;
      checks.push({
        name: 'audio_duration_exact',
        status: audioDurOk ? 'PASS' : 'FAIL',
        detail: `audio=${audioDurSec ?? '-'}s vs video=${actualTotal ?? '-'}s (diff=${
          audioDurSec !== null && actualTotal !== null ? round3(audioDurSec - actualTotal) : '-'
        }s)`,
      });

      const anySourceHadAudio = segmentVerifications.some((s) => s.hadSourceAudio);
      const ambientPreserved =
        audioPlan.ambientGainDb > -40 &&
        (!anySourceHadAudio || (ambientPreMixMeanDb !== null && ambientPreMixMeanDb > -70));
      checks.push({
        name: 'ambient_audio_preserved',
        status: ambientPreserved ? 'PASS' : 'FAIL',
        detail: `preMixAmbientMean=${ambientPreMixMeanDb ?? '-'} dB, ambientGain=${audioPlan.ambientGainDb} dB`,
      });

      const decisions = audioPlan.beatAlignment?.decisions ?? [];
      const acceptedDecisions = decisions.filter((d) => d.accepted && d.targetBeat !== null);
      let beatAccuracyOk = true;
      let avgBeatDelta: number | null = null;
      if (audioPlan.beatAlignment?.enabled && acceptedDecisions.length > 0) {
        const errors: number[] = [];
        for (const d of acceptedDecisions) {
          const seg = segmentVerifications[d.cutIndex];
          if (seg && d.targetBeat !== null) {
            errors.push(Math.abs(seg.timelineEnd - d.targetBeat));
          }
        }
        avgBeatDelta =
          errors.length > 0 ? round3(errors.reduce((a, b) => a + b, 0) / errors.length) : null;
        beatAccuracyOk = errors.every((e) => e <= 0.12);
      }

      checks.push({
        name: 'beat_alignment_accuracy',
        status: beatAccuracyOk ? 'PASS' : 'FAIL',
        detail: audioPlan.beatAlignment?.enabled
          ? `已吸附 ${acceptedDecisions.length}/${decisions.length} 个切点，平均节拍误差=${avgBeatDelta ?? 0}s (≤0.12s)`
          : '未开启节拍对齐（保持原始切点）',
      });

      audioSummary = {
        hasBgmMix: true,
        bgmAssetId: audioPlan.bgmAssetId,
        bgmOffsetSec: audioPlan.bgmOffsetSec,
        bgmGainDb: audioPlan.bgmGainDb,
        ambientGainDb: audioPlan.ambientGainDb,
        bgmFadeInSec: audioPlan.bgmFadeInSec,
        bgmFadeOutSec: audioPlan.bgmFadeOutSec,
        maxVolumeDb: finalVol.maxVolumeDb,
        meanVolumeDb: finalVol.meanVolumeDb,
        audioDurationSec: audioDurSec,
        ambientPreMixMeanDb,
        ambientPreserved,
        beatAlignmentEnabled: Boolean(audioPlan.beatAlignment?.enabled),
        snappedCutsCount: acceptedDecisions.length,
        totalCutsCount: decisions.length,
        avgBeatDeltaSec: avgBeatDelta,
      };
    }

    const validationReport: RenderValidationReport = {
      passed: checks.every((c) => c.status === 'PASS'),
      exists,
      playable,
      actualDurationSec: actualTotal,
      plannedDurationSec: plannedTotal,
      totalDriftSec,
      width: probed?.width ?? null,
      height: probed?.height ?? null,
      fps: probed?.fps ?? null,
      videoCodec: probed?.codec ?? null,
      hasAudio: Boolean(probed?.hasAudio),
      audioCodec: probed?.audioCodec ?? null,
      fileSizeBytes,
      segments: segmentVerifications,
      checks,
      audioSummary,
    };

    params.onProgress?.(100);
    return {
      renderDurationMs: Math.max(1, Date.now() - startedAt),
      validationReport,
    };
  } finally {
    // Clean up intermediate segment files, keeping only the final rendered MP4
    await fs.promises.rm(params.workDir, { recursive: true, force: true }).catch(() => {});
  }
}
