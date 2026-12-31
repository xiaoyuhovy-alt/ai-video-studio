import { Router } from 'express';
import {
  deleteEditPlansByProject,
  getEditPlan,
  getProject,
  listEditPlans,
  listShotsByProject,
  saveEditPlan,
  setActiveEditPlan,
} from '../db/database.js';
import {
  evaluateMaterialSufficiencyForTarget,
  generateDualEditPlans,
  validateEditPlanConsistency,
} from '../ai/aiDirector.js';
import type { EditPlan, SelectedShot } from '../../../shared/types.js';

export const directorRouter = Router();

directorRouter.get('/projects/:projectId/director/plans', (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }
  const plans = listEditPlans(project.id);
  res.json({ plans });
});

directorRouter.post('/projects/:projectId/director/generate', async (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }

  const rawTarget = Number((req.body as { targetDuration?: number } | undefined)?.targetDuration ?? 30);
  const targetDuration = [15, 30, 60].includes(rawTarget) ? rawTarget : 30;

  const allShots = listShotsByProject(project.id);
  const analyzedShots = allShots.filter((s) => s.status === 'completed' && s.clipAnalysis);
  if (analyzedShots.length === 0) {
    res.status(400).json({ error: '请先在左侧素材库完成素材分析（Phase 2），再调用 AI 导演生成方案' });
    return;
  }

  try {
    const plans = await generateDualEditPlans({
      project,
      shots: analyzedShots,
      targetDuration,
    });
    deleteEditPlansByProject(project.id);
    for (const plan of plans) {
      saveEditPlan(plan);
    }
    const consistency = plans.map((p) => ({
      planId: p.id,
      styleKey: p.styleKey,
      ...validateEditPlanConsistency(p, analyzedShots),
    }));
    res.status(201).json({ plans, consistency });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `AI 导演生成失败: ${msg}` });
  }
});

directorRouter.get('/projects/:projectId/director/sufficiency', (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }
  const target = Number(req.query.targetDuration ?? 60);
  const analyzedShots = listShotsByProject(project.id).filter((s) => s.status === 'completed' && s.clipAnalysis);
  res.json({ sufficiency: evaluateMaterialSufficiencyForTarget(analyzedShots, target) });
});

directorRouter.post('/projects/:projectId/director/plans/:planId/select', (req, res) => {
  const updated = setActiveEditPlan(req.params.projectId, req.params.planId);
  if (!updated) {
    res.status(404).json({ error: '方案不存在' });
    return;
  }
  res.json({ plan: updated, plans: listEditPlans(req.params.projectId) });
});

directorRouter.patch('/projects/:projectId/director/plans/:planId', (req, res) => {
  const existing = getEditPlan(req.params.planId);
  if (!existing || existing.projectId !== req.params.projectId) {
    res.status(404).json({ error: '方案不存在' });
    return;
  }

  const body = req.body as { selectedShots?: SelectedShot[]; rejectedShots?: EditPlan['rejectedShots'] };
  const nextSelected = Array.isArray(body.selectedShots) ? body.selectedShots : existing.selectedShots;

  // Recompute timeline positions & pacing cleanly
  let cursor = 0;
  const recomputed: SelectedShot[] = nextSelected.map((s) => {
    const dur = Math.round(Math.max(0.5, s.sourceEnd - s.sourceStart) * 100) / 100;
    const tStart = Math.round(cursor * 100) / 100;
    const tEnd = Math.round((cursor + dur) * 100) / 100;
    cursor = tEnd;
    return {
      ...s,
      duration: dur,
      timelineStart: tStart,
      timelineEnd: tEnd,
    };
  });

  const actualDuration = Math.round(cursor * 100) / 100;
  const durs = recomputed.map((s) => s.duration);
  const updatedPlan: EditPlan = {
    ...existing,
    selectedShots: recomputed,
    rejectedShots: Array.isArray(body.rejectedShots) ? body.rejectedShots : existing.rejectedShots,
    actualDuration,
    pacing: {
      ...existing.pacing,
      avgShotDurationSec: durs.length > 0 ? Math.round((actualDuration / durs.length) * 100) / 100 : 0,
      minShotDurationSec: durs.length > 0 ? Math.min(...durs) : 0,
      maxShotDurationSec: durs.length > 0 ? Math.max(...durs) : 0,
    },
    timeline: recomputed.map((s) => ({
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
  };

  saveEditPlan(updatedPlan);
  res.json({ plan: updatedPlan, plans: listEditPlans(req.params.projectId) });
});
