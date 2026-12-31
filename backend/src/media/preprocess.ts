import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { probeMedia } from './ffprobe.js';
import type { LightingEvent, ShotMotionStats, ShotSegment } from '../../../shared/types.js';

const execFileAsync = promisify(execFile);

export interface DetectedShot {
  shotIndex: number;
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface ProxyResult {
  width: number | null;
  height: number | null;
  fps: number | null;
  durationSec: number | null;
}

export interface FrameSignal {
  timeSec: number;
  yAvg: number;
  yHigh: number;
  yMax: number;
  uAvg: number;
  vAvg: number;
  satAvg: number;
  mafd: number;
}

function avg(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function median(arr: number[]): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Generates a normalized 720p / 30fps / H.264 / SDR (Rec.709) proxy video
 * with unified timebase (30000). Preserves original aspect ratio & orientation.
 * Never modifies or overwrites the original media.
 */
export async function generateProxyVideo(
  inputPath: string,
  outputPath: string,
  options: { isHdr: boolean; hasAudio: boolean }
): Promise<ProxyResult> {
  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });

  const scaleFilter = "scale='trunc(oh*a/2)*2':'min(720,ih)'";
  const hdrFilter = `${scaleFilter},zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p`;
  const sdrFilter = `${scaleFilter},format=yuv420p`;

  const buildArgs = (vf: string): string[] => {
    const args = [
      '-y',
      '-i',
      inputPath,
      '-vf',
      vf,
      '-r',
      '30',
      '-video_track_timescale',
      '30000',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-pix_fmt',
      'yuv420p',
      '-colorspace',
      'bt709',
      '-color_primaries',
      'bt709',
      '-color_trc',
      'bt709',
      '-movflags',
      '+faststart',
    ];
    if (options.hasAudio) {
      args.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2');
    } else {
      args.push('-an');
    }
    args.push(outputPath);
    return args;
  };

  if (options.isHdr) {
    try {
      await execFileAsync('ffmpeg', buildArgs(hdrFilter), {
        timeout: 180_000,
        maxBuffer: 8 * 1024 * 1024,
      });
    } catch {
      await execFileAsync('ffmpeg', buildArgs(sdrFilter), {
        timeout: 180_000,
        maxBuffer: 8 * 1024 * 1024,
      });
    }
  } else {
    await execFileAsync('ffmpeg', buildArgs(sdrFilter), {
      timeout: 180_000,
      maxBuffer: 8 * 1024 * 1024,
    });
  }

  const meta = await probeMedia(outputPath);
  return {
    width: meta.width,
    height: meta.height,
    fps: meta.fps ?? 30,
    durationSec: meta.durationSec,
  };
}

/**
 * Single fast 4fps FFmpeg pass collecting per-frame brightness, highlight, chroma,
 * saturation, and inter-frame MAFD across the entire proxy video.
 */
export async function sampleVideoSignals(proxyPath: string, sampleFps = 4): Promise<FrameSignal[]> {
  try {
    const { stdout } = await execFileAsync(
      'ffmpeg',
      [
        '-i',
        proxyPath,
        '-vf',
        `fps=${sampleFps},scale=160:-2,signalstats,scdet=t=0,metadata=print:file=-`,
        '-f',
        'null',
        '-',
      ],
      { timeout: 120_000, maxBuffer: 16 * 1024 * 1024 }
    );

    const signals: FrameSignal[] = [];
    let current: FrameSignal | null = null;

    for (const line of stdout.split(/\r?\n/)) {
      const timeMatch = /pts_time:([0-9]+(?:\.[0-9]+)?)/.exec(line);
      if (timeMatch) {
        if (current) signals.push(current);
        current = {
          timeSec: Number(timeMatch[1]),
          yAvg: 120,
          yHigh: 200,
          yMax: 220,
          uAvg: 128,
          vAvg: 128,
          satAvg: 30,
          mafd: 0,
        };
        continue;
      }
      if (!current) continue;

      const yAvgM = /lavfi\.signalstats\.YAVG=([0-9]+(?:\.[0-9]+)?)/.exec(line);
      if (yAvgM) { current.yAvg = Number(yAvgM[1]); continue; }
      const yHighM = /lavfi\.signalstats\.YHIGH=([0-9]+(?:\.[0-9]+)?)/.exec(line);
      if (yHighM) { current.yHigh = Number(yHighM[1]); continue; }
      const yMaxM = /lavfi\.signalstats\.YMAX=([0-9]+(?:\.[0-9]+)?)/.exec(line);
      if (yMaxM) { current.yMax = Number(yMaxM[1]); continue; }
      const uAvgM = /lavfi\.signalstats\.UAVG=([0-9]+(?:\.[0-9]+)?)/.exec(line);
      if (uAvgM) { current.uAvg = Number(uAvgM[1]); continue; }
      const vAvgM = /lavfi\.signalstats\.VAVG=([0-9]+(?:\.[0-9]+)?)/.exec(line);
      if (vAvgM) { current.vAvg = Number(vAvgM[1]); continue; }
      const satM = /lavfi\.signalstats\.SATAVG=([0-9]+(?:\.[0-9]+)?)/.exec(line);
      if (satM) { current.satAvg = Number(satM[1]); continue; }
      const mafdM = /lavfi\.scd\.mafd=([0-9]+(?:\.[0-9]+)?)/.exec(line);
      if (mafdM) { current.mafd = Number(mafdM[1]); continue; }
    }
    if (current) signals.push(current);

    return signals;
  } catch {
    return [];
  }
}

/**
 * Detects transient lighting / flash events (welding arcs, lightning, headlights,
 * light switches, strobes) so they are NOT misclassified as hard cuts or fast camera pans.
 */
export function detectLightingEvents(signals: FrameSignal[]): LightingEvent[] {
  if (signals.length < 3) return [];

  const baselineU = median(signals.map((s) => s.uAvg));
  const baselineY = median(signals.map((s) => s.yAvg));

  interface Flagged {
    timeSec: number;
    type: LightingEvent['type'];
    deltaY: number;
    yHigh: number;
  }

  const flagged: Flagged[] = [];
  for (let i = 1; i < signals.length; i++) {
    const prev = signals[i - 1];
    const curr = signals[i];
    const deltaY = Math.abs(curr.yAvg - prev.yAvg);
    const deltaU = Math.abs(curr.uAvg - prev.uAvg);
    const peakMax = Math.max(curr.yMax, prev.yMax);

    // Welding arc: intense point highlight (YMAX >= 230) + rapid luminance or blue-chroma surge
    const weldingArcJump = peakMax >= 230 && (deltaU >= 4.5 || (deltaY >= 14 && curr.uAvg - curr.vAvg >= 4));
    const weldingSustainedArc = curr.yMax >= 235 && curr.uAvg - baselineU >= 5.5 && curr.uAvg - curr.vAvg >= 12;

    // General transient brightness spike: lightning, headlights, light switches, strobes
    const brightnessSpike = deltaY >= 20 && peakMax >= 225;
    const highlightFlash = curr.yHigh >= 245 && Math.abs(curr.yAvg - baselineY) >= 14;

    if (weldingArcJump || weldingSustainedArc) {
      flagged.push({ timeSec: curr.timeSec, type: 'welding_flash', deltaY, yHigh: curr.yMax });
    } else if (brightnessSpike || highlightFlash) {
      flagged.push({ timeSec: curr.timeSec, type: 'brightness_spike', deltaY, yHigh: curr.yMax });
    }
  }

  if (flagged.length === 0) return [];

  // Merge contiguous / nearby flagged frames (within 0.75s) into LightingEvent intervals
  const events: LightingEvent[] = [];
  let grp: Flagged[] = [flagged[0]];

  const flushGroup = (items: Flagged[]) => {
    const hasWelding = items.some((x) => x.type === 'welding_flash');
    let peak = items[0];
    for (const it of items) {
      if (it.yHigh > peak.yHigh || (it.yHigh === peak.yHigh && it.deltaY > peak.deltaY)) {
        peak = it;
      }
    }
    const startSec = round2(Math.max(0, items[0].timeSec - 0.25));
    const endSec = round2(items[items.length - 1].timeSec + 0.25);
    const type: LightingEvent['type'] = hasWelding ? 'welding_flash' : 'brightness_spike';
    events.push({
      type,
      startSec,
      endSec,
      peakTimeSec: round2(peak.timeSec),
      deltaY: round2(Math.max(...items.map((x) => x.deltaY))),
      peakYHigh: round2(peak.yHigh),
      description:
        type === 'welding_flash'
          ? `检测到瞬时电焊/蓝白强弧光闪爆 (${startSec}s–${endSec}s，高光峰值 ${Math.round(peak.yHigh)})`
          : `检测到瞬时亮度突变/闪光事件 (${startSec}s–${endSec}s，亮度跳变 ΔY=${round2(Math.max(...items.map((x) => x.deltaY)))})`,
    });
  };

  for (let i = 1; i < flagged.length; i++) {
    if (flagged[i].timeSec - grp[grp.length - 1].timeSec <= 0.75) {
      grp.push(flagged[i]);
    } else {
      flushGroup(grp);
      grp = [flagged[i]];
    }
  }
  flushGroup(grp);

  return events;
}

/**
 * Splits a video into hard-cut Shots using FFmpeg scene change detection,
 * while suppressing false cuts caused by transient lighting / welding flash events.
 */
export async function detectShots(
  proxyPath: string,
  durationSec: number,
  lightingEvents: LightingEvent[] = [],
  sceneThreshold = 0.32,
  minShotSec = 0.8
): Promise<{ shots: DetectedShot[]; suppressedFlashCuts: number }> {
  const safeDuration = Math.max(0.1, durationSec);
  const cutPoints: number[] = [0];
  let suppressedFlashCuts = 0;

  try {
    const { stderr } = await execFileAsync(
      'ffmpeg',
      [
        '-i',
        proxyPath,
        '-vf',
        `select='gt(scene,${sceneThreshold})',showinfo`,
        '-f',
        'null',
        '-',
      ],
      { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 }
    );

    const regex = /pts_time:([0-9]+(?:\.[0-9]+)?)/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(stderr)) !== null) {
      const t = Number(match[1]);
      if (!Number.isFinite(t) || t <= 0 || t >= safeDuration) continue;

      // Suppress false cut if it coincides with a transient flash / welding arc event
      const inFlashWindow = lightingEvents.some(
        (ev) => t >= ev.startSec - 0.5 && t <= ev.endSec + 0.6
      );
      if (inFlashWindow) {
        suppressedFlashCuts++;
        continue;
      }

      const prev = cutPoints[cutPoints.length - 1];
      if (t - prev >= minShotSec && safeDuration - t >= minShotSec) {
        cutPoints.push(round2(t));
      }
    }
  } catch {
    // Fall back to single full-length shot
  }

  cutPoints.push(round2(safeDuration));

  const shots: DetectedShot[] = [];
  for (let i = 0; i < cutPoints.length - 1; i++) {
    const startSec = cutPoints[i];
    const endSec = cutPoints[i + 1];
    const dur = round2(endSec - startSec);
    if (dur > 0.05) {
      shots.push({
        shotIndex: shots.length,
        startSec,
        endSec,
        durationSec: dur,
      });
    }
  }

  if (shots.length === 0) {
    shots.push({
      shotIndex: 0,
      startSec: 0,
      endSec: round2(safeDuration),
      durationSec: round2(safeDuration),
    });
  }

  return { shots, suppressedFlashCuts };
}

function classifyWindowMotion(mafd: number, hasFlash: boolean): ShotSegment['kind'] {
  if (hasFlash) return 'flash_event';
  if (mafd < 1.5) return 'stable_hold';
  if (mafd < 4.5) return 'smooth_motion';
  if (mafd < 8.5) return 'active_motion';
  return 'high_shake';
}

function scoreSegmentStability(kind: ShotSegment['kind'], meanMafd: number, peakMafd: number): number {
  let score = 88;
  if (kind === 'stable_hold') score = 94;
  else if (kind === 'smooth_motion') score = 90 - Math.max(0, (meanMafd - 2.0) * 3);
  else if (kind === 'active_motion') score = 76 - Math.max(0, (meanMafd - 5.0) * 3);
  else if (kind === 'flash_event') score = 82; // Welding/flash action can still be valuable process footage!
  else if (kind === 'high_shake') score = 58 - Math.max(0, (peakMafd - 10) * 1.5);
  return Math.max(30, Math.min(98, Math.round(score)));
}

function segmentReason(kind: ShotSegment['kind'], meanMafd: number): string {
  switch (kind) {
    case 'stable_hold':
      return `画面稳定定格（MAFD=${meanMafd}），适合建立/定格`;
    case 'smooth_motion':
      return `平稳缓慢运镜（MAFD=${meanMafd}），适合流畅剪辑`;
    case 'active_motion':
      return `持续动态移动（MAFD=${meanMafd}），适合过程展示或中段节奏`;
    case 'flash_event':
      return `包含瞬时强光/电焊闪光事件（已降权防误判），属于强视觉工艺段`;
    case 'high_shake':
      return `运动幅度/晃动偏大（MAFD=${meanMafd}），建议慎选或仅作短切`;
  }
}

/**
 * Computes flash-compensated motion stats, content/motion-driven Sub-shot segments,
 * and recommended usable_start / usable_end for a Shot.
 */
export function analyzeShotDynamics(
  allSignals: FrameSignal[],
  startSec: number,
  endSec: number,
  allLightingEvents: LightingEvent[],
  sampleFps = 4
): {
  motionStats: ShotMotionStats;
  segments: ShotSegment[];
  usableStart: number;
  usableEnd: number;
  shotLightingEvents: LightingEvent[];
} {
  const shotLightingEvents = allLightingEvents.filter(
    (ev) => ev.endSec >= startSec && ev.startSec <= endSec
  );

  const shotSignals = allSignals.filter((s) => s.timeSec >= startSec && s.timeSec <= endSec);
  const valid = shotSignals.length > 1 ? shotSignals.slice(1) : shotSignals;

  if (valid.length === 0) {
    return {
      motionStats: {
        sampleFps,
        sampleCount: 0,
        meanMafd: 0,
        rawMeanMafd: 0,
        peakMafd: 0,
        peakTimeSec: round2(startSec),
        startThirdMafd: 0,
        middleThirdMafd: 0,
        endThirdMafd: 0,
        flashAffectedFrames: 0,
        lightingEvents: shotLightingEvents,
        motionProfile: 'unknown',
        summary: '样本帧不足，无法计算帧间运动特征',
      },
      segments: [
        {
          index: 0,
          startSec: round2(startSec),
          endSec: round2(endSec),
          durationSec: round2(endSec - startSec),
          kind: 'stable_hold',
          meanMafd: 0,
          peakMafd: 0,
          stabilityScore: 80,
          isUsableCandidate: true,
          reason: '单段素材',
        },
      ],
      usableStart: round2(startSec),
      usableEnd: round2(endSec),
      shotLightingEvents,
    };
  }

  const isFlashFrame = (t: number) =>
    shotLightingEvents.some((ev) => t >= ev.startSec - 0.15 && t <= ev.endSec + 0.15);

  let flashAffectedFrames = 0;
  const compensated = valid.map((s) => {
    const flash = isFlashFrame(s.timeSec);
    if (flash) flashAffectedFrames++;
    // Down-weight flash-induced MAFD spikes so welding arcs don't masquerade as fast camera pans
    return {
      ...s,
      isFlash: flash,
      effMafd: flash ? s.mafd * 0.15 : s.mafd,
    };
  });

  const rawMeanMafd = round2(avg(compensated.map((s) => s.mafd)));
  const nonFlash = compensated.filter((s) => !s.isFlash);
  const effectiveSeries = nonFlash.length >= 2 ? nonFlash.map((s) => s.mafd) : compensated.map((s) => s.effMafd);
  const meanMafd = round2(avg(effectiveSeries));

  let peakSample = compensated[0];
  for (const s of compensated) {
    if (s.effMafd > peakSample.effMafd) peakSample = s;
  }

  const third = Math.max(1, Math.floor(compensated.length / 3));
  const startThirdMafd = round2(avg(compensated.slice(0, third).map((s) => s.effMafd)));
  const middleThirdMafd = round2(
    avg(compensated.slice(third, Math.max(third + 1, compensated.length - third)).map((s) => s.effMafd))
  );
  const endThirdMafd = round2(avg(compensated.slice(Math.max(0, compensated.length - third)).map((s) => s.effMafd)));

  let motionProfile: ShotMotionStats['motionProfile'] = 'steady_low';
  if (meanMafd < 1.5 && peakSample.effMafd < 3.8) {
    motionProfile = 'static';
  } else if (middleThirdMafd > Math.max(startThirdMafd, endThirdMafd) * 1.8 && middleThirdMafd >= 3.5) {
    motionProfile = 'burst_middle';
  } else if (meanMafd >= 8.5 || peakSample.effMafd >= 18.0) {
    motionProfile = 'high_dynamic';
  } else if (meanMafd >= 3.5) {
    motionProfile = 'steady_moderate';
  } else {
    motionProfile = 'steady_low';
  }

  const profileLabelMap: Record<ShotMotionStats['motionProfile'], string> = {
    static: '固定机位或极微抖动',
    steady_low: '平稳缓慢运镜（慢推/慢摇/缓移）',
    steady_moderate: '持续中等速度运镜（平移/跟拍）',
    burst_middle: '前静→中段加速→尾段回稳（变速运镜）',
    high_dynamic: '高动态运镜或较强手持晃动',
    unknown: '未知运动特征',
  };

  const flashNote =
    shotLightingEvents.length > 0
      ? `（已过滤 ${flashAffectedFrames} 帧瞬时闪光干扰，原始均值 ${rawMeanMafd} → 补偿均值 ${meanMafd}）`
      : '';

  const summary = `${profileLabelMap[motionProfile]}${flashNote} | 前/中/尾 MAFD: ${startThirdMafd} / ${middleThirdMafd} / ${endThirdMafd}，均值 ${meanMafd}，峰值 ${round2(peakSample.effMafd)} (@ ${round2(peakSample.timeSec)}s)`;

  // --- Content/Motion-driven Sub-shot Segmentation (not crude fixed-time slicing) ---
  const duration = endSec - startSec;
  const segments: ShotSegment[] = [];

  if (duration <= 10.0) {
    // Short/medium single shot -> 1 cohesive segment (or split if a distinct flash/motion shift exists)
    const hasFlash = flashAffectedFrames >= Math.max(2, Math.floor(compensated.length * 0.25));
    const kind = classifyWindowMotion(meanMafd, hasFlash);
    const stabilityScore = scoreSegmentStability(kind, meanMafd, peakSample.effMafd);
    segments.push({
      index: 0,
      startSec: round2(startSec),
      endSec: round2(endSec),
      durationSec: round2(duration),
      kind,
      meanMafd,
      peakMafd: round2(peakSample.effMafd),
      stabilityScore,
      isUsableCandidate: stabilityScore >= 65,
      reason: segmentReason(kind, meanMafd),
    });
  } else {
    // Long shot (>10s): group into 1.5s analysis windows and split at motion-state or brightness shifts
    const winSec = 1.5;
    interface Win {
      start: number;
      end: number;
      meanMafd: number;
      peakMafd: number;
      meanY: number;
      hasFlash: boolean;
      kind: ShotSegment['kind'];
    }
    const windows: Win[] = [];
    for (let t = startSec; t < endSec - 0.4; t += winSec) {
      const wEnd = Math.min(endSec, t + winSec);
      const pts = compensated.filter((s) => s.timeSec >= t && s.timeSec < wEnd);
      if (pts.length === 0) continue;
      const wMeanMafd = avg(pts.map((p) => p.effMafd));
      const wPeakMafd = Math.max(...pts.map((p) => p.effMafd));
      const wMeanY = avg(pts.map((p) => p.yAvg));
      const wHasFlash = pts.some((p) => p.isFlash);
      windows.push({
        start: t,
        end: wEnd,
        meanMafd: wMeanMafd,
        peakMafd: wPeakMafd,
        meanY: wMeanY,
        hasFlash: wHasFlash,
        kind: classifyWindowMotion(wMeanMafd, wHasFlash),
      });
    }

    // Merge windows until a real motion-state shift, brightness shift (>=14), or soft max span (13s)
    const groups: Win[][] = [];
    for (const w of windows) {
      const curr = groups[groups.length - 1];
      if (!curr) {
        groups.push([w]);
        continue;
      }
      const grpStart = curr[0].start;
      const grpDur = w.end - grpStart;
      const grpMeanY = avg(curr.map((x) => x.meanY));
      const prevKind = curr[curr.length - 1].kind;

      const kindChanged = w.kind !== prevKind && grpDur >= 3.0;
      const brightnessShifted = Math.abs(w.meanY - grpMeanY) >= 14 && grpDur >= 3.0;
      const exceededSoftSpan = grpDur > 13.0;

      if (kindChanged || brightnessShifted || exceededSoftSpan) {
        groups.push([w]);
      } else {
        curr.push(w);
      }
    }

    // Merge tiny trailing group (<2.5s) into previous group
    if (groups.length > 1) {
      const last = groups[groups.length - 1];
      if (last[last.length - 1].end - last[0].start < 2.5) {
        groups[groups.length - 2].push(...last);
        groups.pop();
      }
    }

    for (let idx = 0; idx < groups.length; idx++) {
      const g = groups[idx];
      const segStart = round2(g[0].start);
      const segEnd = round2(idx === groups.length - 1 ? endSec : g[g.length - 1].end);
      const segMeanMafd = round2(avg(g.map((x) => x.meanMafd)));
      const segPeakMafd = round2(Math.max(...g.map((x) => x.peakMafd)));
      const segHasFlash = g.some((x) => x.hasFlash);
      const kind = classifyWindowMotion(segMeanMafd, segHasFlash);
      const stabilityScore = scoreSegmentStability(kind, segMeanMafd, segPeakMafd);
      segments.push({
        index: idx,
        startSec: segStart,
        endSec: segEnd,
        durationSec: round2(segEnd - segStart),
        kind,
        meanMafd: segMeanMafd,
        peakMafd: segPeakMafd,
        stabilityScore,
        isUsableCandidate: stabilityScore >= 68,
        reason: segmentReason(kind, segMeanMafd),
      });
    }
  }

  // Pick best usable_start ~ usable_end (prefer segments >= 3.0s on long clips)
  const substantialSegs = segments.filter((s) => s.durationSec >= 3.0);
  const candidatePool = substantialSegs.length > 0 ? substantialSegs : segments;
  let bestSeg = candidatePool[0];
  for (const seg of candidatePool) {
    if (seg.stabilityScore > bestSeg.stabilityScore) {
      bestSeg = seg;
    }
  }

  let usableStart = bestSeg.startSec;
  let usableEnd = bestSeg.endSec;
  if (usableEnd - usableStart > 8.0) {
    // Trim edges slightly to pick the cleanest 6s core inside a long segment
    const center = (usableStart + usableEnd) / 2;
    usableStart = round2(Math.max(bestSeg.startSec, center - 3.0));
    usableEnd = round2(Math.min(bestSeg.endSec, center + 3.0));
  } else if (duration > 3.0 && usableEnd - usableStart === duration) {
    // Trim 0.2s start/end handling jitter on normal clips
    usableStart = round2(startSec + 0.2);
    usableEnd = round2(endSec - 0.2);
  }

  return {
    motionStats: {
      sampleFps,
      sampleCount: valid.length,
      meanMafd,
      rawMeanMafd,
      peakMafd: round2(peakSample.effMafd),
      peakTimeSec: round2(peakSample.timeSec),
      startThirdMafd,
      middleThirdMafd,
      endThirdMafd,
      flashAffectedFrames,
      lightingEvents: shotLightingEvents,
      motionProfile,
      summary,
    },
    segments,
    usableStart,
    usableEnd,
    shotLightingEvents,
  };
}

/**
 * Extracts Start / Middle / End keyframes AND composes a ZERO-BLACK-BAR Contact Sheet
 * preserving original aspect ratio (portrait -> height=480, landscape -> width=480).
 */
export async function generateKeyframesAndContactSheet(
  proxyPath: string,
  startSec: number,
  endSec: number,
  dims: { width: number | null; height: number | null },
  outputs: { startPath: string; midPath: string; endPath: string; sheetPath: string }
): Promise<boolean> {
  await fs.promises.mkdir(path.dirname(outputs.sheetPath), { recursive: true });
  const dur = Math.max(0.1, endSec - startSec);
  const margin = Math.min(0.15, dur * 0.1);
  const t0 = Math.max(0, startSec + margin);
  const t1 = Math.max(t0, startSec + dur * 0.5);
  const t2 = Math.max(t1, endSec - margin);

  const isVertical = Boolean(dims.height && dims.width && dims.height > dims.width);
  // Zero black padding, zero stretching, preserve exact aspect ratio with even dimensions
  const scaleFilter = isVertical ? 'scale=-2:480' : 'scale=480:-2';

  const extractSingle = async (timeSec: number, dest: string) => {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-ss',
        timeSec.toFixed(2),
        '-i',
        proxyPath,
        '-frames:v',
        '1',
        '-vf',
        scaleFilter,
        '-q:v',
        '4',
        dest,
      ],
      { timeout: 25_000, maxBuffer: 4 * 1024 * 1024 }
    );
  };

  try {
    await Promise.all([
      extractSingle(t0, outputs.startPath),
      extractSingle(t1, outputs.midPath),
      extractSingle(t2, outputs.endPath),
    ]);

    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        outputs.startPath,
        '-i',
        outputs.midPath,
        '-i',
        outputs.endPath,
        '-filter_complex',
        '[0:v][1:v][2:v]hstack=inputs=3',
        '-frames:v',
        '1',
        '-q:v',
        '4',
        outputs.sheetPath,
      ],
      { timeout: 20_000, maxBuffer: 4 * 1024 * 1024 }
    );

    return (
      fs.existsSync(outputs.sheetPath) &&
      fs.existsSync(outputs.startPath) &&
      fs.existsSync(outputs.midPath) &&
      fs.existsSync(outputs.endPath)
    );
  } catch {
    return false;
  }
}
