import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import {
  getLatestPipeline,
  persistPipelineState,
  startContentFirstPipeline,
} from '../pipeline/contentFirstOrchestrator.js';
import {
  openHandoffInOpenFilmStudio,
  renderHandoffWithOpenFilm,
  runApprovedPlanToOpenFilmHandoff,
} from '../pipeline/openfilmHandoffBuilder.js';

export const contentFirstRouter = Router();

/** Start the Content-First pipeline (the single upstream production entry). Async; poll /latest. */
contentFirstRouter.post('/projects/:projectId/content-first/run', (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const state = startContentFirstPipeline({
      projectId: req.params.projectId,
      humanContext: Array.isArray(body.humanContext) ? (body.humanContext as string[]) : [],
      distributionGoal: body.distributionGoal ?? null,
      domainLabel: typeof body.domainLabel === 'string' ? body.domainLabel : undefined,
    });
    res.status(202).json(state);
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

contentFirstRouter.get('/projects/:projectId/content-first/latest', (req, res) => {
  const state = getLatestPipeline(req.params.projectId);
  // Auto-detect pre-rendered output.mp4 on disk if present
  if (state?.openfilmHandoff && !state.openfilmHandoff.renderOutput) {
    const mp4 = path.join(state.openfilmHandoff.openfilmProjectDir, 'output.mp4');
    if (fs.existsSync(mp4)) {
      const stat = fs.statSync(mp4);
      state.openfilmHandoff.renderOutput = {
        outputMp4Path: mp4,
        outputMp4Url: `/api/projects/${req.params.projectId}/content-first/openfilm/output.mp4?t=${Math.floor(stat.mtimeMs)}`,
        renderedAt: stat.mtime.toISOString(),
        reviewSummary: '已检测到 OpenFilm 渲染成片 output.mp4',
      };
    }
  }
  res.json({ pipeline: state });
});

/**
 * Approve Content Plan -> run frozen 6A + 6B + Viewer Copy + OpenFilm compiler
 * and return a comprehensive, OpenFilm-native editing prompt + compiled film.html package.
 */
contentFirstRouter.post('/projects/:projectId/content-first/approve-openfilm', async (req, res) => {
  try {
    const projectId = req.params.projectId;
    const state = getLatestPipeline(projectId);
    if (!state) {
      res.status(404).json({ error: '尚未运行内容发现，请先点击「开始内容发现」' });
      return;
    }
    const body = (req.body || {}) as {
      targetDurationSec?: number;
      width?: number;
      height?: number;
      fps?: number;
      autoAiEdit?: boolean;
      autoRender?: boolean;
    };
    const handoff = await runApprovedPlanToOpenFilmHandoff({
      projectId,
      pipeline: state,
      targetDurationSec: typeof body.targetDurationSec === 'number' ? body.targetDurationSec : undefined,
      width: typeof body.width === 'number' ? body.width : undefined,
      height: typeof body.height === 'number' ? body.height : undefined,
      fps: typeof body.fps === 'number' ? body.fps : undefined,
      autoAiEdit: body.autoAiEdit !== false,
      autoRender: body.autoRender !== false,
    });
    state.openfilmHandoff = handoff;
    persistPipelineState(state);
    res.json({ pipeline: state, handoff });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

/** One-click OpenFilm render: runs `openfilm film look --check` + `openfilm film render --review`. */
contentFirstRouter.post('/projects/:projectId/content-first/openfilm/render', async (req, res) => {
  try {
    const projectId = req.params.projectId;
    const state = getLatestPipeline(projectId);
    if (!state?.openfilmHandoff) {
      res.status(404).json({ error: '请先批准 Content Plan 并生成 OpenFilm 交接包' });
      return;
    }
    const renderOutput = await renderHandoffWithOpenFilm({
      projectId,
      handoff: state.openfilmHandoff,
    });
    state.openfilmHandoff.renderOutput = renderOutput;
    persistPipelineState(state);
    res.json({ pipeline: state, renderOutput });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

/** Stream or download the latest OpenFilm-rendered MP4 for this project. */
contentFirstRouter.get('/projects/:projectId/content-first/openfilm/output.mp4', (req, res) => {
  const state = getLatestPipeline(req.params.projectId);
  const dir = state?.openfilmHandoff?.openfilmProjectDir;
  if (!dir) {
    res.status(404).json({ error: '未找到 OpenFilm 交接目录' });
    return;
  }
  const mp4 = path.join(dir, 'output.mp4');
  if (!fs.existsSync(mp4)) {
    res.status(404).json({ error: '尚未渲染成片，请先点击「一键 OpenFilm 渲染成片」' });
    return;
  }
  if (req.query.download === '1') {
    res.download(mp4, `${req.params.projectId}_openfilm.mp4`, { dotfiles: 'allow' });
    return;
  }
  res.sendFile(mp4, { dotfiles: 'allow' });
});

/** Launch OpenFilm Studio on the project's handoff directory and return its local URL. */
contentFirstRouter.post('/projects/:projectId/content-first/openfilm/studio', async (req, res) => {
  try {
    const projectId = req.params.projectId;
    const state = getLatestPipeline(projectId);
    if (!state?.openfilmHandoff) {
      res.status(404).json({ error: '请先批准 Content Plan 并生成 OpenFilm 交接包' });
      return;
    }
    const { studioUrl } = await openHandoffInOpenFilmStudio(state.openfilmHandoff.openfilmProjectDir);
    state.openfilmHandoff.studioUrl = studioUrl;
    persistPipelineState(state);
    res.json({ pipeline: state, studioUrl });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
