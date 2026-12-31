import { Router } from 'express';
import {
  getAsset,
  getEditPlan,
  getProject,
  listShotsByProject,
} from '../db/database.js';
import { storage } from '../storage/storage.js';
import { analyzeBgmFile } from '../audio/bgmAnalyzer.js';
import { generateMusicIntent } from '../music/musicIntent.js';
import { scoreMusicCandidates } from '../music/musicMatcher.js';
import type { MusicIntent, MusicPoolTrackInput } from '../../../shared/types.js';

export const musicRouter = Router();

/**
 * Phase 4B-1 Minimal Endpoint:
 * Generates MusicIntent (LLM JSON) from existing EditPlan + ClipAnalysis,
 * then deterministically scores the provided local test music pool using Phase 4A BgmAnalyzer BPM/duration.
 */
musicRouter.post('/projects/:projectId/director/plans/:planId/music-match', async (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }
  const plan = getEditPlan(req.params.planId);
  if (!plan || plan.projectId !== project.id) {
    res.status(404).json({ error: 'EditPlan 不存在' });
    return;
  }

  const body = (req.body || {}) as {
    pool?: MusicPoolTrackInput[];
    musicIntentOverride?: MusicIntent;
  };
  const poolInputs = Array.isArray(body.pool) ? body.pool : [];
  if (poolInputs.length === 0) {
    res.status(400).json({ error: '请提供本地测试音乐池 pool[]' });
    return;
  }

  try {
    const shots = listShotsByProject(project.id);

    // 1. Generate MusicIntent (or reuse explicit override for pure scoring determinism check)
    let musicIntent: MusicIntent;
    let model = 'override';
    let tokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

    if (body.musicIntentOverride) {
      musicIntent = body.musicIntentOverride;
    } else {
      const intentRes = await generateMusicIntent({ plan, shots });
      musicIntent = intentRes.musicIntent;
      model = intentRes.model;
      tokenUsage = intentRes.tokenUsage;
    }

    // 2. Enrich pool tracks with real Phase 4A BgmAnalyzer BPM + duration (cached, zero modification to Phase 4A)
    const enrichedPool: Array<MusicPoolTrackInput & { bpm: number; duration: number }> = [];
    for (const item of poolInputs) {
      const asset = getAsset(item.assetId);
      if (!asset || asset.projectId !== project.id || !storage.exists(asset.storageKey)) {
        res.status(404).json({ error: `音乐池素材不存在: ${item.assetId}` });
        return;
      }
      const { analysis } = await analyzeBgmFile({
        asset,
        filePath: storage.getAbsolutePath(asset.storageKey),
        force: false,
      });
      enrichedPool.push({
        ...item,
        bpm: analysis.bpm,
        duration: analysis.durationSec,
      });
    }

    // 3. Programmatic deterministic scoring (LLM NEVER chooses the track)
    const { top3, allCandidates, hasEligibleMatch } = scoreMusicCandidates({
      intent: musicIntent,
      targetDurationSec: plan.actualDuration || plan.targetDuration,
      pool: enrichedPool,
    });

    res.json({
      musicIntent,
      model,
      tokenUsage,
      hasEligibleMatch,
      top3,
      allCandidates,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Phase 4B-1 音乐匹配失败: ${msg}` });
  }
});
