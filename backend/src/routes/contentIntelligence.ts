import { Router } from 'express';
import { getProject, listAssets, listShotsByProject } from '../db/database.js';
import { runContentIntelligence } from '../intelligence/opportunityDirector.js';
import type { TrendSignalInput } from '../intelligence/types.js';

export const contentIntelligenceRouter = Router();

/**
 * Phase 5 AI Content Intelligence minimal verification route:
 * Media/Vision -> Content Discovery + Value Mining + Trend Fit -> Content Opportunities + Story Candidates.
 * Strictly read-only on Phase 1–4B data; does NOT modify EditPlan or trigger rendering.
 */
contentIntelligenceRouter.post('/projects/:projectId/intelligence/analyze', async (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }

  const body = (req.body || {}) as {
    trends?: TrendSignalInput[];
    targetPlatform?: string;
    targetAudience?: string;
    projectGoal?: string;
  };

  if (!Array.isArray(body.trends) || body.trends.length === 0) {
    res.status(400).json({ error: '请提供至少 1 条 trends 趋势样本' });
    return;
  }

  try {
    const assets = listAssets(project.id);
    const shots = listShotsByProject(project.id);

    const report = await runContentIntelligence({
      project,
      assets,
      shots,
      trends: body.trends,
      targetPlatform: body.targetPlatform || '抖音/视频号/小红书竖屏短视频',
      targetAudience: body.targetAudience || '企业/园区/物业/工程采购决策者',
      projectGoal: body.projectGoal || `为「${project.name}」基于真实素材发现高传播与高信任度的短视频内容机会`,
    });

    res.json(report);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Content Intelligence 分析失败: ${msg}` });
  }
});
