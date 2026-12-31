import { Router } from 'express';
import { getProject, listAssets, listShotsByProject } from '../db/database.js';
import type { ContentIntelligenceReport } from '../intelligence/types.js';
import type { ContentStrategy } from '../strategy/types.js';
import { generateStrategyBoundEditPlan } from '../editDirector/editDirectorEngine.js';

export const editDirectorRouter = Router();

/**
 * Phase 6B — Strategy-Bound Edit Director endpoint.
 * Consumes frozen Phase 5 Intelligence + frozen Phase 6A Strategy + Phase 2 Shots;
 * outputs StrategyBoundEditPlan ONLY (does NOT render or modify Phase 1–6A).
 */
editDirectorRouter.post('/projects/:projectId/edit-director/plan', async (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }

  const body = (req.body || {}) as {
    strategy?: ContentStrategy;
    intelligenceReport?: ContentIntelligenceReport;
  };

  if (!body.strategy || !body.intelligenceReport) {
    res.status(400).json({ error: '请同时提供冻结版 Phase 6A strategy 与 Phase 5 intelligenceReport' });
    return;
  }

  try {
    const assets = listAssets(project.id);
    const shots = listShotsByProject(project.id);
    const plan = await generateStrategyBoundEditPlan({
      projectId: project.id,
      strategy: body.strategy,
      intelligenceReport: body.intelligenceReport,
      shots,
      assets,
    });
    res.json(plan);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Edit Director 生成失败: ${msg}` });
  }
});
