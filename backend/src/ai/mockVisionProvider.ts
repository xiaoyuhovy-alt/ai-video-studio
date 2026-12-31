import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { CameraMotionType, ClipAnalysis } from '../../../shared/types.js';
import type { VisionAnalyzeInput, VisionAnalyzeOutput, VisionProvider } from './visionProvider.js';

const execFileAsync = promisify(execFile);

interface VisualSignalStats {
  yAvg: number;
  yLow: number;
  yHigh: number;
  uAvg: number;
  vAvg: number;
  satAvg: number;
}

async function extractVisualSignalStats(imagePath: string): Promise<VisualSignalStats> {
  try {
    const { stdout } = await execFileAsync(
      'ffmpeg',
      ['-i', imagePath, '-vf', 'signalstats,metadata=print:file=-', '-f', 'null', '-'],
      { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 }
    );
    const readMetric = (name: string, fallback: number): number => {
      const m = new RegExp(`lavfi\\.signalstats\\.${name}=([0-9]+(?:\\.[0-9]+)?)`).exec(stdout);
      return m ? Number(m[1]) : fallback;
    };
    return {
      yAvg: readMetric('YAVG', 120),
      yLow: readMetric('YLOW', 20),
      yHigh: readMetric('YHIGH', 220),
      uAvg: readMetric('UAVG', 128),
      vAvg: readMetric('VAVG', 128),
      satAvg: readMetric('SATAVG', 35),
    };
  } catch {
    return { yAvg: 120, yLow: 20, yHigh: 220, uAvg: 128, vAvg: 128, satAvg: 35 };
  }
}

function formatAspectLabel(w: number | null, h: number | null): string {
  if (!w || !h) return '未知比例';
  const r = w / h;
  if (Math.abs(r - 9 / 16) < 0.08) return '竖屏 9:16';
  if (Math.abs(r - 16 / 9) < 0.08) return '横屏 16:9';
  if (Math.abs(r - 1) < 0.08) return '方屏 1:1';
  return r < 1 ? `竖屏 (${r.toFixed(2)})` : `横屏 (${r.toFixed(2)})`;
}

function inferCameraMotion(input: VisionAnalyzeInput): CameraMotionType {
  const ms = input.motionStats;
  if (!ms || ms.sampleCount === 0) return 'unknown';

  // If welding/brightness flashes were detected and compensated motion is low/moderate, treat as static/handheld
  if (ms.lightingEvents.length > 0 && ms.meanMafd < 3.5) {
    return ms.meanMafd < 1.8 ? 'static' : 'handheld';
  }

  switch (ms.motionProfile) {
    case 'static':
      return 'static';
    case 'steady_low':
      return input.durationSec >= 3.5 ? 'slow_pan' : 'dolly';
    case 'steady_moderate':
      return 'tracking';
    case 'burst_middle':
      return 'mixed';
    case 'high_dynamic':
      return ms.peakMafd > 16 ? 'handheld' : 'fast_pan';
    default:
      return 'unknown';
  }
}

function inferLighting(stats: VisualSignalStats, hasFlash: boolean, hasWelding: boolean): string {
  const dr = stats.yHigh - stats.yLow;
  let base: string;
  if (stats.yAvg >= 175) base = '高亮度曝光（强自然光/偏亮）';
  else if (stats.yAvg >= 120) base = dr > 140 ? '明亮自然光（明暗层次清晰）' : '明亮柔和光';
  else if (stats.yAvg >= 75) base = dr > 120 ? '中等均衡照明' : '柔和中低照度';
  else base = '偏暗低照度环境';

  if (hasWelding) return `${base}（含电焊强弧光事件）`;
  if (hasFlash) return `${base}（含瞬时亮度闪变）`;
  return base;
}

function inferColor(stats: VisualSignalStats): string {
  const warmth = stats.vAvg - stats.uAvg;
  const satLabel = stats.satAvg >= 45 ? '色彩饱满' : stats.satAvg <= 18 ? '低饱和灰调' : '自然克制';
  if (warmth >= 6) return `偏暖色调（${satLabel}）`;
  if (warmth <= -6) return `偏冷色调（${satLabel}）`;
  return `中性色调（${satLabel}）`;
}

function computeTechnicalQuality(input: VisionAnalyzeInput, stats: VisualSignalStats): number {
  let score = 78;
  const minDim = Math.min(input.asset.width ?? 0, input.asset.height ?? 0);
  if (minDim >= 1080) score += 10;
  else if (minDim >= 720) score += 6;
  else if (minDim >= 540) score += 0;
  else if (minDim > 0) score -= 12; // e.g., 420x960 low-res penalty

  const dr = stats.yHigh - stats.yLow;
  if (stats.yAvg >= 85 && stats.yAvg <= 165) score += 5;
  else if (stats.yAvg < 45 || stats.yAvg > 215) score -= 10;
  if (dr >= 120) score += 4;
  else if (dr < 60) score -= 6;

  const profile = input.motionStats?.motionProfile;
  if (profile === 'steady_low' || profile === 'static') score += 4;
  else if (profile === 'high_dynamic') score -= 8;

  if (input.durationSec < 1.0) score -= 6;
  return Math.max(40, Math.min(97, Math.round(score)));
}

/**
 * MockVisionProvider is strictly a technical media-layer analyzer
 * (brightness, color, technical quality, flash-compensated motion, metadata, pipeline/cache testing).
 * Semantic fields (scene, subject, shotType, editorial recommendedUse) are explicitly marked
 * as requiring a Real Vision provider rather than guessing from filenames or hardcoded placeholders.
 */
export class MockVisionProvider implements VisionProvider {
  readonly providerType = 'mock' as const;

  getModelId(): string {
    return 'mock-media-tech-v2';
  }

  async analyzeShot(input: VisionAnalyzeInput): Promise<VisionAnalyzeOutput> {
    const startedAt = Date.now();
    const stats = await extractVisualSignalStats(input.contactSheetPath);
    const lightingEvents = input.motionStats?.lightingEvents ?? [];
    const hasWelding = lightingEvents.some((e) => e.type === 'welding_flash');
    const hasFlash = lightingEvents.length > 0;

    const cameraMotion = inferCameraMotion(input);
    const lighting = inferLighting(stats, hasFlash, hasWelding);
    const color = inferColor(stats);
    const qualityScore = computeTechnicalQuality(input, stats);
    const aspectLabel = formatAspectLabel(input.asset.width, input.asset.height);

    const visualTags: string[] = [aspectLabel];
    if (stats.yAvg >= 120) visualTags.push('明亮画面');
    else if (stats.yAvg < 75) visualTags.push('低照度');
    if (hasWelding) visualTags.push('含电焊闪光');
    else if (hasFlash) visualTags.push('含亮度闪变');
    if (cameraMotion === 'static' || cameraMotion === 'slow_pan') visualTags.push('运镜稳定');
    if (input.durationSec >= 12) visualTags.push('超长镜头(含分段)');

    const avoid: string[] = [];
    const minDim = Math.min(input.asset.width ?? 0, input.asset.height ?? 0);
    if (minDim > 0 && minDim < 540) {
      avoid.push(`分辨率偏低(${input.asset.width}×${input.asset.height})`);
    }
    if (input.motionStats?.motionProfile === 'high_dynamic' && !hasFlash) {
      avoid.push('画面晃动/运动幅度偏大');
    }

    const clipAnalysis: ClipAnalysis = {
      scene: '[待真实 Vision 识别场景]',
      subject: '[待真实 Vision 识别主体]',
      shotType: 'unknown',
      cameraMotion,
      composition: `${aspectLabel} (${input.asset.width ?? '-'}×${input.asset.height ?? '-'})，动态范围 ${Math.round(stats.yHigh - stats.yLow)}`,
      lighting,
      color,
      qualityScore,
      visualTags,
      recommendedUse: {
        suitable: ['[待真实 Vision 评估剪辑用途]'],
        avoid,
      },
      confidence: 0.75,
    };

    const durationMs = Math.max(1, Date.now() - startedAt);

    return {
      provider: 'mock',
      visionModel: this.getModelId(),
      visionRawJson: {
        _provider: 'mock',
        _role: 'technical_media_analyzer_only',
        _localSignals: {
          luminanceAvg: Math.round(stats.yAvg * 10) / 10,
          dynamicRange: Math.round((stats.yHigh - stats.yLow) * 10) / 10,
          chromaWarmth: Math.round((stats.vAvg - stats.uAvg) * 10) / 10,
          saturationAvg: Math.round(stats.satAvg * 10) / 10,
          rawMeanMafd: input.motionStats?.rawMeanMafd ?? 0,
          compensatedMeanMafd: input.motionStats?.meanMafd ?? 0,
          flashAffectedFrames: input.motionStats?.flashAffectedFrames ?? 0,
          lightingEventsCount: lightingEvents.length,
        },
        ...clipAnalysis,
      },
      clipAnalysis,
      tokenUsage: {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        imageCount: 1,
        cacheHit: false,
      },
      durationMs,
    };
  }
}
