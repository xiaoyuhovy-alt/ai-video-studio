import { Router } from 'express';
import {
  getAsset,
  getEditPlan,
  getProject,
  listEditPlans,
  listShotsByProject,
  saveEditPlan,
} from '../db/database.js';
import { storage } from '../storage/storage.js';
import { analyzeBgmFile } from '../audio/bgmAnalyzer.js';
import { alignPlanCutsToBeats } from '../audio/beatAligner.js';
import type { AudioPlan, BeatSnapDecision, EditPlan } from '../../../shared/types.js';

export const audioRouter = Router();

function clamp(val: number, lo: number, hi: number, fallback: number): number {
  if (!Number.isFinite(val)) return fallback;
  return Math.round(Math.min(hi, Math.max(lo, val)) * 100) / 100;
}

audioRouter.post('/assets/:assetId/analyze-bgm', async (req, res) => {
  const asset = getAsset(req.params.assetId);
  if (!asset) {
    res.status(404).json({ error: '音频素材不存在' });
    return;
  }
  if (!storage.exists(asset.storageKey)) {
    res.status(404).json({ error: '音频文件缺失' });
    return;
  }
  try {
    const force = Boolean((req.body as { force?: boolean } | undefined)?.force);
    const result = await analyzeBgmFile({
      asset,
      filePath: storage.getAbsolutePath(asset.storageKey),
      force,
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `BGM 节拍分析失败: ${msg}` });
  }
});

audioRouter.post('/projects/:projectId/director/plans/:planId/audio-plan', async (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }
  const existing = getEditPlan(req.params.planId);
  if (!existing || existing.projectId !== project.id) {
    res.status(404).json({ error: 'EditPlan 不存在' });
    return;
  }

  const body = (req.body || {}) as {
    bgmAssetId?: string | null;
    bgmOffsetSec?: number;
    bgmGainDb?: number;
    ambientGainDb?: number;
    bgmFadeInSec?: number;
    bgmFadeOutSec?: number;
    beatAlignment?: { enabled?: boolean; maxShiftSec?: number };
  };

  // Clear BGM -> exact Phase 3B fallback
  if (!body.bgmAssetId) {
    const cleared: EditPlan = {
      ...existing,
      audioPlan: null,
    };
    saveEditPlan(cleared);
    res.json({ plan: cleared, plans: listEditPlans(project.id), bgmAnalysis: null, cacheHit: false });
    return;
  }

  const bgmAsset = getAsset(String(body.bgmAssetId));
  if (!bgmAsset || bgmAsset.projectId !== project.id || !storage.exists(bgmAsset.storageKey)) {
    res.status(404).json({ error: '所选 BGM 素材不存在' });
    return;
  }

  try {
    const { analysis, cacheHit } = await analyzeBgmFile({
      asset: bgmAsset,
      filePath: storage.getAbsolutePath(bgmAsset.storageKey),
      force: false,
    });

    // Explicit deterministic parameters (default bgmOffsetSec = 0; never auto-pick "drop")
    const bgmOffsetSec = clamp(Number(body.bgmOffsetSec ?? 0), 0, Math.max(0, analysis.durationSec - 1), 0);
    const bgmGainDb = clamp(Number(body.bgmGainDb ?? -10), -30, 6, -10);
    const ambientGainDb = clamp(Number(body.ambientGainDb ?? -10), -30, 6, -10);
    const bgmFadeInSec = clamp(Number(body.bgmFadeInSec ?? 0.6), 0, 5, 0.6);
    const bgmFadeOutSec = clamp(Number(body.bgmFadeOutSec ?? 1.2), 0, 5, 1.2);
    const alignEnabled = Boolean(body.beatAlignment?.enabled);
    const maxShiftSec = clamp(Number(body.beatAlignment?.maxShiftSec ?? 0.35), 0.1, 0.5, 0.35);

    let nextSelected = existing.selectedShots;
    let decisions: BeatSnapDecision[] = [];

    if (alignEnabled) {
      const projectShots = listShotsByProject(project.id);
      const aligned = alignPlanCutsToBeats({
        plan: existing,
        shots: projectShots,
        bgmAnalysis: analysis,
        bgmOffsetSec,
        maxShiftSec,
      });
      nextSelected = aligned.selectedShots;
      decisions = aligned.decisions;
    }

    const actualDuration =
      nextSelected.length > 0
        ? Math.round(nextSelected[nextSelected.length - 1].timelineEnd * 100) / 100
        : existing.actualDuration;
    const durs = nextSelected.map((s) => s.duration);

    const audioPlan: AudioPlan = {
      bgmAssetId: bgmAsset.id,
      bgmAssetName: bgmAsset.originalName,
      bgmOffsetSec,
      bgmGainDb,
      ambientGainDb,
      bgmFadeInSec,
      bgmFadeOutSec,
      beatAlignment: {
        enabled: alignEnabled,
        maxShiftSec,
        decisions,
      },
    };

    const updatedPlan: EditPlan = {
      ...existing,
      selectedShots: nextSelected,
      actualDuration,
      pacing: {
        ...existing.pacing,
        avgShotDurationSec: durs.length > 0 ? Math.round((actualDuration / durs.length) * 100) / 100 : 0,
        minShotDurationSec: durs.length > 0 ? Math.min(...durs) : 0,
        maxShotDurationSec: durs.length > 0 ? Math.max(...durs) : 0,
      },
      timeline: nextSelected.map((s) => ({
        id: s.id,
        assetId: s.assetId,
        clipLabel: `${s.clipName} [${s.role}]`,
        sourceStart: s.sourceStart,
        sourceEnd: s.sourceEnd,
        timelineStart: s.timelineStart,
        timelineEnd: s.timelineEnd,
        reason: s.reason,
        transitionIn: s.transitionIntent === 'dissolve' ? 'crossfade' : 'hard_cut',
      })),
      audioPlan,
    };

    saveEditPlan(updatedPlan);
    res.json({
      plan: updatedPlan,
      plans: listEditPlans(project.id),
      bgmAnalysis: analysis,
      cacheHit,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `更新 AudioPlan 失败: ${msg}` });
  }
});
