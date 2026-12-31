import { Router } from 'express';
import { getAsset, getProject, listAssets, listShotsByAsset } from '../db/database.js';
import { jobQueue } from '../queue/jobQueue.js';
import { getActiveVisionProvider } from '../ai/visionProvider.js';
import type { AssetAnalysisDetail } from '../../../shared/types.js';

export const analysisRouter = Router();

analysisRouter.post('/projects/:projectId/analyze', (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }

  const force = Boolean((req.body as { force?: boolean } | undefined)?.force);
  const assets = listAssets(project.id).filter((a) => a.kind === 'video' || a.kind === 'image');
  const targets = force
    ? assets
    : assets.filter((a) => a.analysisStatus === 'pending' || a.analysisStatus === 'failed');

  if (targets.length === 0) {
    res.json({
      queued: false,
      cached: true,
      message: '所有视频/图片素材已完成分析（已命中缓存）',
      job: null,
    });
    return;
  }

  const job = jobQueue.enqueue(project.id, 'analysis', {
    assetIds: targets.map((a) => a.id),
    force,
  });

  res.status(202).json({
    queued: true,
    cached: false,
    targetCount: targets.length,
    job,
  });
});

analysisRouter.post('/assets/:assetId/analyze', (req, res) => {
  const asset = getAsset(req.params.assetId);
  if (!asset) {
    res.status(404).json({ error: '素材不存在' });
    return;
  }

  const force = Boolean((req.body as { force?: boolean } | undefined)?.force);
  const provider = getActiveVisionProvider();
  if (asset.analysisStatus === 'completed' && !force) {
    const existingShots = listShotsByAsset(asset.id);
    const sameVersion =
      existingShots.length > 0 &&
      existingShots.every(
        (s) => s.visionProvider === provider.providerType && s.visionModel === provider.getModelId()
      );
    if (sameVersion) {
      res.json({
        queued: false,
        cached: true,
        asset,
        shots: existingShots,
        job: null,
      });
      return;
    }
  }

  const job = jobQueue.enqueue(asset.projectId, 'analysis', {
    assetId: asset.id,
    force,
  });

  res.status(202).json({
    queued: true,
    cached: false,
    job,
  });
});

analysisRouter.get('/assets/:assetId/analysis', (req, res) => {
  const asset = getAsset(req.params.assetId);
  if (!asset) {
    res.status(404).json({ error: '素材不存在' });
    return;
  }

  const shots = listShotsByAsset(asset.id);
  const summary = {
    totalShots: shots.length,
    completedShots: shots.filter((s) => s.status === 'completed').length,
    failedShots: shots.filter((s) => s.status === 'failed').length,
    cacheHits: shots.filter((s) => s.tokenUsage?.cacheHit).length,
    totalPromptTokens: shots.reduce((sum, s) => sum + (s.tokenUsage?.promptTokens ?? 0), 0),
    totalCompletionTokens: shots.reduce((sum, s) => sum + (s.tokenUsage?.completionTokens ?? 0), 0),
    totalTokens: shots.reduce((sum, s) => sum + (s.tokenUsage?.totalTokens ?? 0), 0),
    totalImagesSent: shots.reduce((sum, s) => sum + (s.tokenUsage?.imageCount ?? 0), 0),
    totalDurationMs: shots.reduce((sum, s) => sum + (s.analysisDurationMs ?? 0), 0),
    visionProvider: shots.find((s) => s.visionProvider)?.visionProvider ?? null,
  };

  const payload: AssetAnalysisDetail = { asset, shots, summary };
  res.json(payload);
});

analysisRouter.get('/projects/:projectId/jobs', (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }
  res.json({ jobs: jobQueue.listByProject(project.id) });
});
