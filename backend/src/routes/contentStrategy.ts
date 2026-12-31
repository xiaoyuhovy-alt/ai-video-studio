import { Router } from 'express';
import { getProject } from '../db/database.js';
import type { ContentIntelligenceReport } from '../intelligence/types.js';
import { generateContentStrategyV2 } from '../strategy/contentStrategyEngine.js';
import type { ConversionGoal } from '../strategy/types.js';

export const contentStrategyRouter = Router();

/**
 * Phase 6A — Content Strategy v2 endpoint.
 * Consumes a frozen Phase 5 ContentIntelligenceReport + optional userOverrides;
 * does NOT invoke Vision, Edit Director, or Renderer.
 */
contentStrategyRouter.post('/projects/:projectId/strategy/generate', async (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }

  const body = (req.body || {}) as {
    intelligenceReport?: ContentIntelligenceReport;
    selectedOpportunityId?: string;
    selectedStoryId?: string;
    userOverrides?: {
      targetDurationSec?: number;
      targetPlatform?: string;
      targetAudience?: string;
      conversionGoal?: ConversionGoal;
      brandConstraints?: string[];
    };
  };

  if (!body.intelligenceReport || !Array.isArray(body.intelligenceReport.contentOpportunities)) {
    res.status(400).json({ error: '请提供有效的冻结版 Phase 5 intelligenceReport' });
    return;
  }

  try {
    const strategy = await generateContentStrategyV2({
      projectId: project.id,
      intelligenceReport: body.intelligenceReport,
      selectedOpportunityId: body.selectedOpportunityId,
      selectedStoryId: body.selectedStoryId,
      userOverrides: body.userOverrides,
    });
    res.json(strategy);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Content Strategy 生成失败: ${msg}` });
  }
});
