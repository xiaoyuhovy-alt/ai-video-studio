import { Router } from 'express';
import { getLatestPipeline, startContentFirstPipeline } from '../pipeline/contentFirstOrchestrator.js';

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
