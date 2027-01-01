import { Router, type Response } from 'express';
import {
  archiveRunForProject,
  createContentDirectionRun,
  createContentPlanFromRun,
  deleteRunForProject,
  getContentPlanWithRunTrace,
  getDraftForProject,
  getRunForProject,
  listRunsForProject,
  updateDraftForProject,
} from '../distributionGoal/contentDirectionRunService.js';
import { DistributionGoalHttpError } from '../distributionGoal/distributionGoalValidation.js';

export const contentDirectionRunsRouter = Router();

function sendError(res: Response, err: unknown): void {
  if (err instanceof DistributionGoalHttpError) {
    res.status(err.httpStatus).json({
      error: err.message,
      code: err.code,
      details: err.details ?? null,
    });
    return;
  }
  const msg = err instanceof Error ? err.message : String(err);
  res.status(500).json({ error: msg, code: 'INTERNAL_ERROR' });
}

// Project-level optional draft (UI pre-fill only; NEVER auto-applied during run execution)
contentDirectionRunsRouter.get('/projects/:projectId/distribution-goal-draft', (req, res) => {
  try {
    const draft = getDraftForProject(req.params.projectId);
    res.json({ projectId: req.params.projectId, defaultDistributionGoal: draft });
  } catch (err) {
    sendError(res, err);
  }
});

contentDirectionRunsRouter.put('/projects/:projectId/distribution-goal-draft', (req, res) => {
  try {
    const body = (req.body || {}) as { defaultDistributionGoal?: unknown };
    if (!('defaultDistributionGoal' in body)) {
      throw new DistributionGoalHttpError(
        400,
        'INVALID_DISTRIBUTION_GOAL',
        'Request body must explicitly contain defaultDistributionGoal (object or null)'
      );
    }
    const updated = updateDraftForProject(req.params.projectId, body.defaultDistributionGoal);
    res.json({ projectId: req.params.projectId, defaultDistributionGoal: updated });
  } catch (err) {
    sendError(res, err);
  }
});

// Append-only immutable Content Direction Runs (Option C)
contentDirectionRunsRouter.post('/projects/:projectId/content-direction/runs', async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const headerIdem = req.header('Idempotency-Key') ?? req.header('idempotency-key') ?? null;
    const bodyIdem = typeof body.idempotencyKey === 'string' ? body.idempotencyKey : null;
    const out = await createContentDirectionRun({
      projectId: req.params.projectId,
      caseId: typeof body.caseId === 'string' ? body.caseId : undefined,
      domainLabel: typeof body.domainLabel === 'string' ? body.domainLabel : undefined,
      sourceKind:
        body.sourceKind === 'real_frozen' || body.sourceKind === 'synthetic'
          ? body.sourceKind
          : undefined,
      syntheticNote: typeof body.syntheticNote === 'string' ? body.syntheticNote : null,
      existingFactsSummary: Array.isArray(body.existingFactsSummary)
        ? (body.existingFactsSummary as string[])
        : [],
      humanContext: Array.isArray(body.humanContext) ? (body.humanContext as string[]) : [],
      candidatesByPath: Array.isArray(body.candidatesByPath)
        ? (body.candidatesByPath as never[])
        : [],
      preEvaluatedPaths: Array.isArray(body.preEvaluatedPaths)
        ? (body.preEvaluatedPaths as never[])
        : null,
      upstreamSnapshotRefs:
        body.upstreamSnapshotRefs && typeof body.upstreamSnapshotRefs === 'object'
          ? (body.upstreamSnapshotRefs as Record<string, string>)
          : {},
      parentRunId: typeof body.parentRunId === 'string' ? body.parentRunId : null,
      idempotencyKey: headerIdem || bodyIdem,
      distributionGoal: body.distributionGoal,
      goalFitEnabled: body.goalFitEnabled,
      goalSource: body.goalSource,
    });
    res.status(out.idempotentReplay ? 200 : 201).json(out);
  } catch (err) {
    sendError(res, err);
  }
});

contentDirectionRunsRouter.get('/projects/:projectId/content-direction/runs', (req, res) => {
  try {
    const includeArchived = req.query.includeArchived === 'true';
    const runs = listRunsForProject(req.params.projectId, includeArchived);
    res.json({ projectId: req.params.projectId, runs });
  } catch (err) {
    sendError(res, err);
  }
});

contentDirectionRunsRouter.get('/projects/:projectId/content-direction/runs/:runId', (req, res) => {
  try {
    const run = getRunForProject(req.params.projectId, req.params.runId);
    res.json({ run });
  } catch (err) {
    sendError(res, err);
  }
});

contentDirectionRunsRouter.post(
  '/projects/:projectId/content-direction/runs/:runId/archive',
  (req, res) => {
    try {
      const run = archiveRunForProject(req.params.projectId, req.params.runId);
      res.json({ run });
    } catch (err) {
      sendError(res, err);
    }
  }
);

contentDirectionRunsRouter.delete(
  '/projects/:projectId/content-direction/runs/:runId',
  (req, res) => {
    try {
      deleteRunForProject(req.params.projectId, req.params.runId);
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  }
);

// Single-source Run-bound Content Plans
contentDirectionRunsRouter.post('/projects/:projectId/content-plans', (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    if (typeof body.sourceRunId !== 'string' || !body.sourceRunId.trim()) {
      throw new DistributionGoalHttpError(
        400,
        'INVALID_CONTENT_PLAN_REQUEST',
        'sourceRunId is required to bind a Content Plan to a single immutable run'
      );
    }
    const out = createContentPlanFromRun({
      projectId: req.params.projectId,
      sourceRunId: body.sourceRunId.trim(),
      selectedDesignProposal: (body.selectedDesignProposal ?? null) as never,
      notClaimingList: Array.isArray(body.notClaimingList)
        ? (body.notClaimingList as string[])
        : undefined,
    });
    res.status(201).json(out);
  } catch (err) {
    sendError(res, err);
  }
});

contentDirectionRunsRouter.get('/projects/:projectId/content-plans/:planId', (req, res) => {
  try {
    const out = getContentPlanWithRunTrace(req.params.projectId, req.params.planId);
    res.json(out);
  } catch (err) {
    sendError(res, err);
  }
});
