import { Router } from 'express';
import {
  getLatestPipeline,
  persistPipelineState,
  startContentFirstPipeline,
} from '../pipeline/contentFirstOrchestrator.js';
import { runApprovedPlanToOpenFilmHandoff } from '../pipeline/openfilmHandoffBuilder.js';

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
    };
    const handoff = await runApprovedPlanToOpenFilmHandoff({
      projectId,
      pipeline: state,
      targetDurationSec: typeof body.targetDurationSec === 'number' ? body.targetDurationSec : undefined,
      width: typeof body.width === 'number' ? body.width : undefined,
      height: typeof body.height === 'number' ? body.height : undefined,
      fps: typeof body.fps === 'number' ? body.fps : undefined,
    });
    state.openfilmHandoff = handoff;
    persistPipelineState(state);
    res.json({ pipeline: state, handoff });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
