import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  createRenderRecord,
  getEditPlan,
  getProject,
  getRenderRecord,
  listAssets,
  listEditPlans,
  listRendersByProject,
} from '../db/database.js';
import { jobQueue } from '../queue/jobQueue.js';
import { storage } from '../storage/storage.js';
import { resolveRenderTargetSpec } from '../render/renderCompiler.js';
import type { Asset, RenderPreset } from '../../../shared/types.js';

export const rendersRouter = Router();

const VALID_PRESETS = new Set<RenderPreset>(['auto', 'portrait_1080p', 'landscape_1080p']);

function streamRenderFile(
  req: { headers: { range?: string }; query: Record<string, unknown> },
  res: import('express').Response,
  filePath: string,
  downloadFilename?: string
): void {
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;

  const extraHeaders: Record<string, string> = {};
  if (downloadFilename) {
    extraHeaders['Content-Disposition'] = `attachment; filename="${downloadFilename}"`;
  }

  if (range) {
    const match = /bytes=(\d+)-(\d*)/.exec(range);
    if (!match) {
      res.status(416).end();
      return;
    }
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
    if (start >= fileSize || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': 'video/mp4',
      ...extraHeaders,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': fileSize,
      'Content-Type': 'video/mp4',
      ...extraHeaders,
    });
    fs.createReadStream(filePath).pipe(res);
  }
}

rendersRouter.get('/projects/:projectId/renders', (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }
  res.json({ renders: listRendersByProject(project.id) });
});

rendersRouter.post('/projects/:projectId/renders', (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }

  const requestedPlanId = req.body?.planId ? String(req.body.planId) : null;
  const plan = requestedPlanId
    ? getEditPlan(requestedPlanId)
    : listEditPlans(project.id).find((p) => p.isActive) ?? listEditPlans(project.id)[0] ?? null;

  if (!plan || plan.projectId !== project.id) {
    res.status(400).json({ error: '请先生成并选择一个有效的 AI 导演 EditPlan' });
    return;
  }

  if (plan.selectedShots.length === 0) {
    res.status(400).json({ error: '当前 EditPlan 没有入选镜头，无法渲染' });
    return;
  }

  const rawPreset = String(req.body?.preset || 'auto') as RenderPreset;
  const preset: RenderPreset = VALID_PRESETS.has(rawPreset) ? rawPreset : 'auto';

  const allAssets = listAssets(project.id);
  const assetById = new Map<string, Asset>(allAssets.map((a) => [a.id, a]));
  const selectedAssets: Asset[] = [];
  for (const s of plan.selectedShots) {
    const a = assetById.get(s.assetId);
    if (a) selectedAssets.push(a);
  }

  const target = resolveRenderTargetSpec(preset, selectedAssets);
  const renderId = `render_${crypto.randomUUID().slice(0, 10)}`;

  const render = createRenderRecord({
    id: renderId,
    projectId: project.id,
    planId: plan.id,
    styleKey: plan.styleKey,
    styleLabel: plan.styleLabel,
    preset,
    targetWidth: target.width,
    targetHeight: target.height,
    targetFps: target.fps,
    plannedDuration: plan.actualDuration,
  });

  const job = jobQueue.enqueue(project.id, 'render', {
    renderId: render.id,
    planId: plan.id,
  });

  res.status(202).json({ render, job });
});

rendersRouter.get('/renders/:renderId', (req, res) => {
  const render = getRenderRecord(req.params.renderId);
  if (!render) {
    res.status(404).json({ error: '渲染任务不存在' });
    return;
  }
  res.json({ render });
});

rendersRouter.get('/renders/:renderId/media', (req, res) => {
  const render = getRenderRecord(req.params.renderId);
  if (!render || !render.outputKey || !storage.exists(render.outputKey)) {
    res.status(404).json({ error: '渲染成片文件不存在' });
    return;
  }
  const filePath = storage.getAbsolutePath(render.outputKey);
  const isDownload = String(req.query.download || '') === '1';
  const safeFilename = isDownload ? `${render.styleKey}_${render.id}.mp4` : undefined;
  streamRenderFile(req, res, filePath, safeFilename);
});
