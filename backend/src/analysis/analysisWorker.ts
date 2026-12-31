import path from 'node:path';
import {
  deleteShotsByAsset,
  getAsset,
  getShotKeyframeKeys,
  getVisionCache,
  listShotsByAsset,
  setVisionCache,
  updateAssetAnalysisStatus,
  updateAssetProxy,
  updateShotAnalysisResult,
  upsertShot,
} from '../db/database.js';
import { storage } from '../storage/storage.js';
import { jobQueue } from '../queue/jobQueue.js';
import {
  analyzeShotDynamics,
  detectLightingEvents,
  detectShots,
  generateKeyframesAndContactSheet,
  generateProxyVideo,
  sampleVideoSignals,
} from '../media/preprocess.js';
import { buildVisionCacheKey } from '../ai/visionAnalyzer.js';
import { getActiveVisionProvider } from '../ai/visionProvider.js';

export async function runAssetAnalysis(
  assetId: string,
  options: { force?: boolean } = {},
  onProgress?: (pct: number) => void
): Promise<{
  assetId: string;
  totalShots: number;
  completedShots: number;
  failedShots: number;
  cacheHits: number;
}> {
  const asset = getAsset(assetId);
  if (!asset) {
    throw new Error(`素材不存在: ${assetId}`);
  }

  if (asset.kind === 'audio') {
    updateAssetAnalysisStatus(asset.id, 'completed', null);
    onProgress?.(100);
    return { assetId: asset.id, totalShots: 0, completedShots: 0, failedShots: 0, cacheHits: 0 };
  }

  const provider = getActiveVisionProvider();
  const activeModelId = `${provider.providerType}:${provider.getModelId()}`;

  if (asset.analysisStatus === 'completed' && !options.force) {
    const existingShots = listShotsByAsset(asset.id);
    const sameProvider =
      existingShots.length > 0 &&
      existingShots.every(
        (s) =>
          s.status === 'completed' &&
          s.visionProvider === provider.providerType &&
          s.visionModel === provider.getModelId()
      );
    if (sameProvider) {
      onProgress?.(100);
      return {
        assetId: asset.id,
        totalShots: existingShots.length,
        completedShots: existingShots.length,
        failedShots: 0,
        cacheHits: existingShots.length,
      };
    }
  }

  updateAssetAnalysisStatus(asset.id, 'analyzing', null);
  onProgress?.(10);

  const originalPath = storage.getAbsolutePath(asset.storageKey);
  if (!storage.exists(asset.storageKey)) {
    updateAssetAnalysisStatus(asset.id, 'failed', '原始素材文件不存在');
    throw new Error('原始素材文件不存在');
  }

  try {
    let workingMediaPath = originalPath;
    let durationSec = asset.durationSec ?? 3;
    let workingWidth = asset.width;
    let workingHeight = asset.height;

    // 1. Video normalization -> 720p / 30fps / H.264 / SDR Rec.709 proxy (original stays untouched)
    if (asset.kind === 'video') {
      const proxyKey = asset.proxyKey || path.posix.join(asset.projectId, 'proxies', `${asset.id}_720p30.mp4`);
      const proxyAbsPath = storage.getAbsolutePath(proxyKey);

      if (!asset.proxyKey || !storage.exists(proxyKey) || options.force) {
        const proxyInfo = await generateProxyVideo(originalPath, proxyAbsPath, {
          isHdr: asset.isHdr,
          hasAudio: asset.hasAudio,
        });
        updateAssetProxy(asset.id, {
          proxyKey,
          proxyWidth: proxyInfo.width,
          proxyHeight: proxyInfo.height,
          proxyFps: proxyInfo.fps,
        });
        if (proxyInfo.durationSec) durationSec = proxyInfo.durationSec;
        workingWidth = proxyInfo.width ?? workingWidth;
        workingHeight = proxyInfo.height ?? workingHeight;
      } else {
        workingWidth = asset.proxyWidth ?? workingWidth;
        workingHeight = asset.proxyHeight ?? workingHeight;
      }
      workingMediaPath = proxyAbsPath;
    }
    onProgress?.(25);

    // 2. Single-pass 4fps signal sampling -> lighting/flash event detection
    const allSignals = asset.kind === 'video' ? await sampleVideoSignals(workingMediaPath, 4) : [];
    const lightingEvents = detectLightingEvents(allSignals);
    onProgress?.(38);

    // 3. Shot detection (suppresses false cuts caused by welding / transient flash events)
    let shots = listShotsByAsset(asset.id);
    if (shots.length === 0 || options.force) {
      if (options.force && shots.length > 0) {
        const oldShots = deleteShotsByAsset(asset.id);
        for (const old of oldShots) {
          if (old.contactSheetKey) await storage.delete(old.contactSheetKey);
        }
      }

      const detected =
        asset.kind === 'video'
          ? (await detectShots(workingMediaPath, durationSec, lightingEvents)).shots
          : [{ shotIndex: 0, startSec: 0, endSec: 3, durationSec: 3 }];

      for (const seg of detected) {
        const shotId = `shot_${asset.id}_${String(seg.shotIndex).padStart(3, '0')}`;
        const dynamics =
          asset.kind === 'video'
            ? analyzeShotDynamics(allSignals, seg.startSec, seg.endSec, lightingEvents, 4)
            : null;

        upsertShot({
          id: shotId,
          assetId: asset.id,
          projectId: asset.projectId,
          shotIndex: seg.shotIndex,
          startSec: seg.startSec,
          endSec: seg.endSec,
          durationSec: seg.durationSec,
          usableStart: dynamics?.usableStart ?? seg.startSec,
          usableEnd: dynamics?.usableEnd ?? seg.endSec,
          segments: dynamics?.segments ?? [],
          lightingEvents: dynamics?.shotLightingEvents ?? [],
          contactSheetKey: null,
          keyframeKeys: null,
          motionStats: dynamics?.motionStats ?? null,
          status: 'pending',
        });
      }
      shots = listShotsByAsset(asset.id);
    }
    onProgress?.(50);

    // 4. Per-shot zero-black-bar keyframes/Contact Sheet + VisionProvider (with cache)
    const refreshedAsset = getAsset(asset.id)!;
    let completedShots = 0;
    let failedShots = 0;
    let cacheHits = 0;
    let firstError: string | null = null;

    for (let i = 0; i < shots.length; i++) {
      const shot = shots[i];
      if (
        shot.status === 'completed' &&
        !options.force &&
        shot.visionProvider === provider.providerType &&
        shot.visionModel === provider.getModelId()
      ) {
        completedShots++;
        cacheHits++;
        continue;
      }

      updateShotAnalysisResult(shot.id, { status: 'analyzing', error: null });

      try {
        let motionStats = shot.motionStats;
        let segments = shot.segments;
        let usableStart = shot.usableStart;
        let usableEnd = shot.usableEnd;
        let shotLightingEvents = shot.lightingEvents;

        if (!motionStats && refreshedAsset.kind === 'video') {
          const dynamics = analyzeShotDynamics(allSignals, shot.startSec, shot.endSec, lightingEvents, 4);
          motionStats = dynamics.motionStats;
          segments = dynamics.segments;
          usableStart = dynamics.usableStart;
          usableEnd = dynamics.usableEnd;
          shotLightingEvents = dynamics.shotLightingEvents;
        }

        const existingKf = getShotKeyframeKeys(shot.id);
        let contactSheetKey = shot.contactSheetKey;
        let keyframeKeys =
          existingKf?.start && existingKf?.mid && existingKf?.end
            ? { start: existingKf.start, mid: existingKf.mid, end: existingKf.end }
            : null;

        const needMediaExtract =
          options.force ||
          !contactSheetKey ||
          !storage.exists(contactSheetKey) ||
          !keyframeKeys ||
          !storage.exists(keyframeKeys.start) ||
          !storage.exists(keyframeKeys.mid) ||
          !storage.exists(keyframeKeys.end);

        if (needMediaExtract) {
          const basePrefix = path.posix.join(
            refreshedAsset.projectId,
            'analysis',
            refreshedAsset.id,
            `shot_${String(shot.shotIndex).padStart(3, '0')}`
          );
          const candidateKf = {
            start: `${basePrefix}_start.jpg`,
            mid: `${basePrefix}_mid.jpg`,
            end: `${basePrefix}_end.jpg`,
          };
          const candidateSheet = `${basePrefix}_sheet.jpg`;

          const dims = { width: workingWidth, height: workingHeight };
          const ok =
            refreshedAsset.kind === 'video'
              ? await generateKeyframesAndContactSheet(workingMediaPath, shot.startSec, shot.endSec, dims, {
                  startPath: storage.getAbsolutePath(candidateKf.start),
                  midPath: storage.getAbsolutePath(candidateKf.mid),
                  endPath: storage.getAbsolutePath(candidateKf.end),
                  sheetPath: storage.getAbsolutePath(candidateSheet),
                })
              : await generateKeyframesAndContactSheet(originalPath, 0, 0.2, dims, {
                  startPath: storage.getAbsolutePath(candidateKf.start),
                  midPath: storage.getAbsolutePath(candidateKf.mid),
                  endPath: storage.getAbsolutePath(candidateKf.end),
                  sheetPath: storage.getAbsolutePath(candidateSheet),
                });

          if (!ok) {
            throw new Error('提取首/中/尾帧与无黑边 Contact Sheet 失败');
          }
          contactSheetKey = candidateSheet;
          keyframeKeys = candidateKf;
        }

        upsertShot({
          id: shot.id,
          assetId: shot.assetId,
          projectId: shot.projectId,
          shotIndex: shot.shotIndex,
          startSec: shot.startSec,
          endSec: shot.endSec,
          durationSec: shot.durationSec,
          usableStart,
          usableEnd,
          segments,
          lightingEvents: shotLightingEvents,
          contactSheetKey,
          keyframeKeys,
          motionStats,
          status: 'analyzing',
        });

        const cacheKey = buildVisionCacheKey({
          contentHash: refreshedAsset.contentHash || refreshedAsset.id,
          startSec: shot.startSec,
          endSec: shot.endSec,
          motionProfile: motionStats?.motionProfile || 'static',
          visionModel: activeModelId,
        });

        const cached = !options.force ? getVisionCache(cacheKey) : null;
        if (cached) {
          cacheHits++;
          completedShots++;
          updateShotAnalysisResult(shot.id, {
            status: 'completed',
            visionCacheKey: cacheKey,
            visionProvider: cached.visionProvider,
            visionModel: cached.visionModel,
            visionRawJson: cached.visionRawJson,
            clipAnalysis: cached.clipAnalysis,
            tokenUsage: {
              promptTokens: 0,
              completionTokens: 0,
              totalTokens: 0,
              imageCount: 0,
              cacheHit: true,
            },
            analysisDurationMs: 0,
            error: null,
          });
        } else {
          const visionResult = await provider.analyzeShot({
            asset: refreshedAsset,
            shotIndex: shot.shotIndex,
            startSec: shot.startSec,
            endSec: shot.endSec,
            durationSec: shot.durationSec,
            contactSheetPath: storage.getAbsolutePath(contactSheetKey!),
            motionStats,
          });

          setVisionCache({
            cacheKey,
            visionProvider: visionResult.provider,
            visionModel: visionResult.visionModel,
            visionRawJson: visionResult.visionRawJson,
            clipAnalysis: visionResult.clipAnalysis,
            tokenUsage: visionResult.tokenUsage,
          });

          completedShots++;
          // If Vision provided refined usableStart/usableEnd within the shot bounds, persist them
          const vStart = visionResult.clipAnalysis.usableStart;
          const vEnd = visionResult.clipAnalysis.usableEnd;
          if (
            vStart !== undefined &&
            vEnd !== undefined &&
            vEnd > vStart &&
            vStart >= shot.startSec &&
            vEnd <= shot.endSec
          ) {
            upsertShot({
              id: shot.id,
              assetId: shot.assetId,
              projectId: shot.projectId,
              shotIndex: shot.shotIndex,
              startSec: shot.startSec,
              endSec: shot.endSec,
              durationSec: shot.durationSec,
              usableStart: vStart,
              usableEnd: vEnd,
              segments,
              lightingEvents: shotLightingEvents,
              contactSheetKey,
              keyframeKeys,
              motionStats,
              status: 'completed',
            });
          }

          updateShotAnalysisResult(shot.id, {
            status: 'completed',
            visionCacheKey: cacheKey,
            visionProvider: visionResult.provider,
            visionModel: visionResult.visionModel,
            visionRawJson: visionResult.visionRawJson,
            clipAnalysis: visionResult.clipAnalysis,
            tokenUsage: visionResult.tokenUsage,
            analysisDurationMs: visionResult.durationMs,
            error: null,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        failedShots++;
        if (!firstError) firstError = msg;
        updateShotAnalysisResult(shot.id, {
          status: 'failed',
          error: msg,
        });
      }

      const pct = 50 + Math.round(((i + 1) / Math.max(1, shots.length)) * 45);
      onProgress?.(pct);
    }

    if (failedShots > 0) {
      updateAssetAnalysisStatus(
        asset.id,
        'failed',
        `${failedShots}/${shots.length} 个镜头分析失败：${firstError || '未知错误'}`
      );
    } else {
      updateAssetAnalysisStatus(asset.id, 'completed', null);
    }
    onProgress?.(100);

    return {
      assetId: asset.id,
      totalShots: shots.length,
      completedShots,
      failedShots,
      cacheHits,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    updateAssetAnalysisStatus(asset.id, 'failed', msg);
    throw err;
  }
}

export function registerAnalysisWorker(): void {
  jobQueue.registerHandler('analysis', async (job, updateProgress) => {
    const assetIds = Array.isArray(job.payload.assetIds)
      ? (job.payload.assetIds as string[])
      : job.payload.assetId
        ? [String(job.payload.assetId)]
        : [];
    const force = Boolean(job.payload.force);

    const results: Array<Record<string, unknown>> = [];
    for (let i = 0; i < assetIds.length; i++) {
      const id = assetIds[i];
      const base = Math.round((i / Math.max(1, assetIds.length)) * 100);
      const span = Math.round(100 / Math.max(1, assetIds.length));
      try {
        const r = await runAssetAnalysis(id, { force }, (subPct) => {
          updateProgress(base + Math.round((subPct / 100) * span));
        });
        results.push(r);
      } catch (err) {
        results.push({
          assetId: id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return { results };
  });
}
