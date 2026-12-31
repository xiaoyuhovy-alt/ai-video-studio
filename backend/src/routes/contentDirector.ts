import { Router } from 'express';
import {
  getProject,
  listAssets,
  listEditPlans,
  listShotsByProject,
} from '../db/database.js';
import { generateContentStrategy } from '../director/contentDirector.js';

export const contentDirectorRouter = Router();

/**
 * Phase 5 Gate 1 minimal verification route:
 * Generates a strict JSON ContentStrategy from existing Project + Phase 2 Media/Vision intelligence.
 * Strictly read-only on Phase 3A/3B/4A data; does NOT modify EditPlan or trigger rendering.
 */
contentDirectorRouter.post('/projects/:projectId/director/content-strategy', async (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }

  const body = (req.body || {}) as {
    targetDuration?: number;
    objective?: string;
    targetAudience?: string;
    targetPlatform?: string;
    userGoalNote?: string;
  };

  try {
    const assets = listAssets(project.id);
    const shots = listShotsByProject(project.id);
    const plans = listEditPlans(project.id);
    const baselinePlan = plans.find((p) => p.styleKey === 'pro_corporate') ?? plans[0] ?? null;

    const result = await generateContentStrategy({
      project,
      assets,
      shots,
      baselinePlan,
      targetDuration: typeof body.targetDuration === 'number' ? body.targetDuration : 30,
      objectiveOverride: body.objective,
      targetAudienceOverride: body.targetAudience,
      targetPlatformOverride: body.targetPlatform,
      userGoalNote: body.userGoalNote,
    });

    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Content Director 生成失败: ${msg}` });
  }
});
