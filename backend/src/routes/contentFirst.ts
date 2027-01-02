import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import {
  assertProductionAuthorized,
  getLatestPipeline,
  persistPipelineState,
  recordContentPlanApproval,
  recordProductionAuthorization,
  startContentFirstPipeline,
  type ProductionAuthorizationScope,
} from '../pipeline/contentFirstOrchestrator.js';
import {
  assertSafeOpenFilmDir,
  openHandoffInOpenFilmStudio,
  renderHandoffWithOpenFilm,
  runApprovedPlanToOpenFilmHandoff,
  verifyBoundRenderOutput,
} from '../pipeline/openfilmHandoffBuilder.js';

export const contentFirstRouter = Router();

function sendRouteError(res: import('express').Response, err: unknown): void {
  const e = err as { status?: number; code?: string; message?: string };
  const status = e.status || 500;
  res.status(status).json({
    error: e.message || String(err),
    code: e.code || 'CONTENT_FIRST_ERROR',
  });
}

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
    sendRouteError(res, err);
  }
});

contentFirstRouter.get('/projects/:projectId/content-first/latest', (req, res) => {
  const state = getLatestPipeline(req.params.projectId);
  // Strict stale-file protection: NEVER backfill unverified output.mp4 from disk.
  // If renderOutput exists, verify its handoffId + sha256 match disk; invalidate if stale.
  if (state?.openfilmHandoff?.renderOutput) {
    const check = verifyBoundRenderOutput(state.openfilmHandoff);
    if (!check.valid) {
      state.openfilmHandoff.renderOutput = null;
    }
  }
  res.json({ pipeline: state });
});

/**
 * Gate 1: Backend-persisted Content Plan Approval.
 * Approval ONLY records content direction sign-off. ZERO LLM / OpenFilm / render calls, ZERO cost.
 */
contentFirstRouter.post('/projects/:projectId/content-first/plan-approval', (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const decision = body.decision === 'approved' || body.decision === 'rejected' ? body.decision : null;
    if (!decision) {
      res.status(400).json({ error: 'decision 必须为 approved 或 rejected', code: 'INVALID_DECISION' });
      return;
    }
    const decidedBy = typeof body.decidedBy === 'string' ? body.decidedBy : '';
    const note = typeof body.note === 'string' ? body.note : null;
    const state = recordContentPlanApproval({
      projectId: req.params.projectId,
      decision,
      decidedBy,
      note,
    });
    res.json({ pipeline: state, contentPlanApproval: state.contentPlanApproval });
  } catch (err) {
    sendRouteError(res, err);
  }
});

/**
 * Gate 2: Independent, Explicit, Auditable Production Execution Authorization.
 * Requires Gate 1 (approved) first. ZERO LLM / render calls, ZERO cost.
 */
contentFirstRouter.post('/projects/:projectId/content-first/production-authorization', (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const authorizedBy = typeof body.authorizedBy === 'string' ? body.authorizedBy : '';
    const scope: ProductionAuthorizationScope =
      body.scope === 'openfilm_handoff_and_render'
        ? 'openfilm_handoff_and_render'
        : 'openfilm_handoff_only';
    const note = typeof body.note === 'string' ? body.note : null;
    const state = recordProductionAuthorization({
      projectId: req.params.projectId,
      authorizedBy,
      scope,
      note,
    });
    res.json({ pipeline: state, productionAuthorization: state.productionAuthorization });
  } catch (err) {
    sendRouteError(res, err);
  }
});

/**
 * Production Execution — OpenFilm Handoff.
 * STRICTLY enforces Gate 1 (Content Plan approved) + Gate 2 (Production Execution authorized).
 * `autoAiEdit` and `autoRender` BOTH default to `false`.
 */
contentFirstRouter.post('/projects/:projectId/content-first/approve-openfilm', async (req, res) => {
  try {
    const projectId = req.params.projectId;
    const state = getLatestPipeline(projectId);
    if (!state) {
      res.status(404).json({ error: '尚未运行内容发现，请先点击「开始内容发现」', code: 'PIPELINE_NOT_FOUND' });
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
    const autoAiEdit = body.autoAiEdit === true;
    const autoRender = body.autoRender === true;

    // Backend hard gates (cannot be bypassed by direct API calls)
    assertProductionAuthorized(state, { requireRenderScope: autoRender });

    const handoff = await runApprovedPlanToOpenFilmHandoff({
      projectId,
      pipeline: state,
      targetDurationSec: typeof body.targetDurationSec === 'number' ? body.targetDurationSec : undefined,
      width: typeof body.width === 'number' ? body.width : undefined,
      height: typeof body.height === 'number' ? body.height : undefined,
      fps: typeof body.fps === 'number' ? body.fps : undefined,
      autoAiEdit,
      autoRender,
    });
    state.openfilmHandoff = handoff;
    persistPipelineState(state);
    res.json({ pipeline: state, handoff });
  } catch (err) {
    sendRouteError(res, err);
  }
});

/** One-click OpenFilm render — STRICTLY enforces Gate 1 + Gate 2 (render scope). */
contentFirstRouter.post('/projects/:projectId/content-first/openfilm/render', async (req, res) => {
  try {
    const projectId = req.params.projectId;
    const state = getLatestPipeline(projectId);
    if (!state) {
      res.status(404).json({ error: '尚未运行内容发现', code: 'PIPELINE_NOT_FOUND' });
      return;
    }
    assertProductionAuthorized(state, { requireRenderScope: true });
    if (!state.openfilmHandoff) {
      res.status(404).json({ error: '请先执行 OpenFilm 交接包生成', code: 'HANDOFF_NOT_FOUND' });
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
    sendRouteError(res, err);
  }
});

/**
 * Stream or download the verified OpenFilm-rendered MP4 for this project.
 * Strictly scoped to `output.mp4` inside the controlled OpenFilm dir with `dotfiles: 'deny'`
 * and verified handoffId + sha256 binding (never serves stale/unverified files).
 */
contentFirstRouter.get('/projects/:projectId/content-first/openfilm/output.mp4', (req, res) => {
  try {
    const state = getLatestPipeline(req.params.projectId);
    const handoff = state?.openfilmHandoff;
    if (!handoff) {
      res.status(404).json({ error: '未找到 OpenFilm 交接记录', code: 'HANDOFF_NOT_FOUND' });
      return;
    }
    const check = verifyBoundRenderOutput(handoff);
    if (!check.valid) {
      res.status(404).json({
        error: `无有效已绑定成片（${check.reason}），拒绝返回旧/未绑定文件`,
        code: check.reason || 'STALE_OUTPUT',
      });
      return;
    }
    const safeDir = assertSafeOpenFilmDir(handoff.openfilmProjectDir);
    if (req.query.download === '1') {
      const mp4 = path.join(safeDir, 'output.mp4');
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Disposition', `attachment; filename="${req.params.projectId}_${handoff.handoffId}.mp4"`);
      fs.createReadStream(mp4).pipe(res);
      return;
    }
    // `root: safeDir` with `dotfiles: 'deny'` scopes dotfile denial strictly inside safeDir
    res.sendFile('output.mp4', { root: safeDir, dotfiles: 'deny' });
  } catch (err) {
    sendRouteError(res, err);
  }
});

/** Launch OpenFilm Studio — STRICTLY enforces Gate 1 + Gate 2. */
contentFirstRouter.post('/projects/:projectId/content-first/openfilm/studio', async (req, res) => {
  try {
    const projectId = req.params.projectId;
    const state = getLatestPipeline(projectId);
    if (!state) {
      res.status(404).json({ error: '尚未运行内容发现', code: 'PIPELINE_NOT_FOUND' });
      return;
    }
    assertProductionAuthorized(state, { requireRenderScope: false });
    if (!state.openfilmHandoff) {
      res.status(404).json({ error: '请先执行 OpenFilm 交接包生成', code: 'HANDOFF_NOT_FOUND' });
      return;
    }
    const { studioUrl } = await openHandoffInOpenFilmStudio(state.openfilmHandoff.openfilmProjectDir);
    state.openfilmHandoff.studioUrl = studioUrl;
    persistPipelineState(state);
    res.json({ pipeline: state, studioUrl });
  } catch (err) {
    sendRouteError(res, err);
  }
});
