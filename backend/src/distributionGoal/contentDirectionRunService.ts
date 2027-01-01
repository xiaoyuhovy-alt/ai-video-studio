import crypto from 'node:crypto';
import { getProject, listAssets } from '../db/database.js';
import { runContentDirectionSelectionPoc } from '../contentDirector/contentDirectionSelector.js';
import type {
  ContentDirectionPocInput,
  PathCandidateSummary,
  PathEvaluation,
} from '../contentDirector/contentDirectionTypes.js';
import { buildContentPlan } from '../contentDirector/contentPlanBuilder.js';
import type { ContentPlanBuildInput } from '../contentDirector/contentPlanTypes.js';
import type { DistributionGoalV0 } from '../contentDirector/goalFitTypes.js';
import type { InputSourceKind } from '../contentDirector/types.js';
import {
  archiveContentDirectionRun,
  findRunByIdempotencyKey,
  getContentDirectionRun,
  getContentPlanRecord,
  getProjectDistributionGoalDraft,
  hardDeleteContentDirectionRun,
  insertContentDirectionRun,
  insertContentPlanRecord,
  listContentDirectionRuns,
  setProjectDistributionGoalDraft,
  type ContentDirectionRunRecord,
  type ContentPlanRecord,
} from './contentDirectionRunRepo.js';
import {
  DistributionGoalHttpError,
  resolveDistributionGoalForRun,
  validateDistributionGoalObject,
} from './distributionGoalValidation.js';

export const SELECTOR_VERSION = 'content_direction_selector_v1_2';
export const GOAL_FIT_CONTRACT_VERSION = 'goal_fit_result_v1';
export const STAGE1_PROMPT_VERSION = 'content_direction_stage1_v1_2';
export const DEFAULT_CODE_REVISION = process.env.GIT_COMMIT_SHA || '74cfcd2+dg-v1-backend';

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function computeAssetSetHash(projectId: string): string {
  const assets = listAssets(projectId)
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((a) => `${a.id}:${a.contentHash ?? 'nohash'}:${a.createdAt}`);
  return sha256(assets.join('|'));
}

export interface CreateContentDirectionRunRequest {
  projectId: string;
  caseId?: string;
  domainLabel?: string;
  sourceKind?: InputSourceKind;
  syntheticNote?: string | null;
  existingFactsSummary: string[];
  humanContext?: string[];
  candidatesByPath: PathCandidateSummary[];
  preEvaluatedPaths?: PathEvaluation[] | null;
  upstreamSnapshotRefs?: Record<string, string>;
  parentRunId?: string | null;
  idempotencyKey?: string | null;
  /** Raw unvalidated inputs from API caller */
  distributionGoal?: unknown;
  goalFitEnabled?: unknown;
  /** Deliberately ignored if client attempts to spoof goalSource */
  goalSource?: unknown;
}

export interface CreateContentDirectionRunResponse {
  run: ContentDirectionRunRecord;
  idempotentReplay: boolean;
}

export function getDraftForProject(projectId: string): DistributionGoalV0 | null {
  const project = getProject(projectId);
  if (!project) {
    throw new DistributionGoalHttpError(404, 'PROJECT_NOT_FOUND', `Project not found: ${projectId}`);
  }
  return getProjectDistributionGoalDraft(projectId);
}

export function updateDraftForProject(
  projectId: string,
  rawDraft: unknown
): DistributionGoalV0 | null {
  const project = getProject(projectId);
  if (!project) {
    throw new DistributionGoalHttpError(404, 'PROJECT_NOT_FOUND', `Project not found: ${projectId}`);
  }
  if (rawDraft === null) {
    return setProjectDistributionGoalDraft(projectId, null);
  }
  const validated = validateDistributionGoalObject(rawDraft);
  return setProjectDistributionGoalDraft(projectId, validated);
}

/**
 * Creates an immutable, append-only Content Direction Run (Option C).
 * - Strictly validates (distributionGoal, goalFitEnabled) truth table
 * - NEVER reads Project.purpose or Project draft as execution fallback
 * - Derives goalSource exclusively on the backend (ignoring any client-supplied value)
 * - Enforces (projectId, idempotencyKey) replay / 409 conflict protection
 */
export async function createContentDirectionRun(
  req: CreateContentDirectionRunRequest
): Promise<CreateContentDirectionRunResponse> {
  const project = getProject(req.projectId);
  if (!project) {
    throw new DistributionGoalHttpError(404, 'PROJECT_NOT_FOUND', `Project not found: ${req.projectId}`);
  }

  if (!Array.isArray(req.candidatesByPath) || req.candidatesByPath.length === 0) {
    throw new DistributionGoalHttpError(
      400,
      'INVALID_DIRECTION_INPUT',
      'candidatesByPath must be a non-empty array'
    );
  }

  if (req.parentRunId) {
    const parent = getContentDirectionRun(req.projectId, req.parentRunId);
    if (!parent) {
      throw new DistributionGoalHttpError(
        400,
        'PARENT_RUN_NOT_FOUND',
        `parentRunId ${req.parentRunId} does not exist in project ${req.projectId}`
      );
    }
  }

  const projectDraft = getProjectDistributionGoalDraft(req.projectId);
  const resolved = resolveDistributionGoalForRun({
    rawDistributionGoal: req.distributionGoal,
    rawGoalFitEnabled: req.goalFitEnabled,
    projectDefaultDraft: projectDraft,
  });

  const normalizedIdempotencyKey =
    typeof req.idempotencyKey === 'string' && req.idempotencyKey.trim()
      ? req.idempotencyKey.trim()
      : null;

  const payloadForHash = {
    projectId: req.projectId,
    caseId: req.caseId ?? null,
    domainLabel: req.domainLabel ?? project.name,
    existingFactsSummary: req.existingFactsSummary ?? [],
    humanContext: req.humanContext ?? [],
    candidatesByPath: req.candidatesByPath,
    preEvaluatedPaths: req.preEvaluatedPaths ?? null,
    upstreamSnapshotRefs: req.upstreamSnapshotRefs ?? {},
    parentRunId: req.parentRunId ?? null,
    distributionGoal: resolved.distributionGoal,
    goalFitEnabled: resolved.goalFitEnabled,
  };
  const requestPayloadHash = sha256(JSON.stringify(payloadForHash));

  if (normalizedIdempotencyKey) {
    const existing = findRunByIdempotencyKey(req.projectId, normalizedIdempotencyKey);
    if (existing) {
      if (existing.requestPayloadHash === requestPayloadHash) {
        return { run: existing, idempotentReplay: true };
      }
      throw new DistributionGoalHttpError(
        409,
        'IDEMPOTENCY_KEY_CONFLICT',
        `Idempotency key "${normalizedIdempotencyKey}" already used with a different request payload`
      );
    }
  }

  const runId = `cdrun_${crypto.randomUUID()}`;
  const directionInput: ContentDirectionPocInput = {
    caseId: req.caseId ?? runId,
    domainLabel: req.domainLabel ?? project.name,
    sourceKind: req.sourceKind ?? 'real_frozen',
    syntheticNote: req.syntheticNote ?? null,
    existingFactsSummary: Array.isArray(req.existingFactsSummary) ? req.existingFactsSummary : [],
    humanContext: Array.isArray(req.humanContext) ? req.humanContext : [],
    candidatesByPath: req.candidatesByPath,
    preEvaluatedPaths: req.preEvaluatedPaths ?? null,
    distributionGoal: resolved.distributionGoal,
    goalFitEnabled: resolved.goalFitEnabled,
  };

  // Delegate strictly to frozen Content Direction v1.2 single formal entry point
  const result = await runContentDirectionSelectionPoc(directionInput);

  const isPreEvaluated =
    Array.isArray(directionInput.preEvaluatedPaths) &&
    directionInput.preEvaluatedPaths.length > 0;

  const record: ContentDirectionRunRecord = {
    runId,
    projectId: req.projectId,
    parentRunId: req.parentRunId ?? null,
    idempotencyKey: normalizedIdempotencyKey,
    requestPayloadHash,
    assetSetHash: computeAssetSetHash(req.projectId),
    upstreamSnapshotRefs: req.upstreamSnapshotRefs ?? {},
    directionInputSnapshot: directionInput,
    distributionGoalSnapshot: resolved.distributionGoal,
    goalFitEnabled: resolved.goalFitEnabled,
    goalSource: resolved.goalSource,
    selectorVersion: SELECTOR_VERSION,
    contractSchemaVersion: result.schemaVersion,
    goalFitContractVersion: GOAL_FIT_CONTRACT_VERSION,
    stage1Model: result.model,
    promptVersion: isPreEvaluated ? 'n/a' : STAGE1_PROMPT_VERSION,
    promptHash: isPreEvaluated ? 'n/a' : sha256(STAGE1_PROMPT_VERSION),
    modelParams: isPreEvaluated ? {} : { temperature: 0.15, maxTokens: 4200 },
    codeRevision: DEFAULT_CODE_REVISION,
    result,
    winnerPath: result.winnerSelection.winnerPath,
    allAuditChecksPassed: result.allAuditChecksPassed,
    status: 'active',
    createdAt: new Date().toISOString(),
    archivedAt: null,
  };

  insertContentDirectionRun(record);
  return { run: record, idempotentReplay: false };
}

export function getRunForProject(
  projectId: string,
  runId: string
): ContentDirectionRunRecord {
  const run = getContentDirectionRun(projectId, runId);
  if (!run) {
    throw new DistributionGoalHttpError(404, 'RUN_NOT_FOUND', `Run not found: ${runId}`);
  }
  return run;
}

export function listRunsForProject(
  projectId: string,
  includeArchived = false
): ContentDirectionRunRecord[] {
  const project = getProject(projectId);
  if (!project) {
    throw new DistributionGoalHttpError(404, 'PROJECT_NOT_FOUND', `Project not found: ${projectId}`);
  }
  return listContentDirectionRuns(projectId, includeArchived);
}

export function archiveRunForProject(
  projectId: string,
  runId: string
): ContentDirectionRunRecord {
  const archived = archiveContentDirectionRun(projectId, runId);
  if (!archived) {
    throw new DistributionGoalHttpError(404, 'RUN_NOT_FOUND', `Run not found: ${runId}`);
  }
  return archived;
}

export function deleteRunForProject(projectId: string, runId: string): void {
  const deleted = hardDeleteContentDirectionRun(projectId, runId);
  if (!deleted) {
    throw new DistributionGoalHttpError(404, 'RUN_NOT_FOUND', `Run not found: ${runId}`);
  }
}

export interface ContentPlanWithRunTrace {
  record: ContentPlanRecord;
  sourceRunTrace: {
    runId: string;
    distributionGoalSnapshot: DistributionGoalV0 | null;
    goalFitEnabled: boolean;
    goalSource: ContentDirectionRunRecord['goalSource'];
    winnerPath: ContentDirectionRunRecord['winnerPath'];
    selectorVersion: string;
    contractSchemaVersion: string;
    stage1Model: string;
    assetSetHash: string;
    status: ContentDirectionRunRecord['status'];
  };
}

/**
 * Single-Source Run Binding for Content Plan:
 * Builds and persists a Content Plan strictly from ONE immutable sourceRunId.
 * Never mixes inputs across runs and NEVER reads project draft.
 */
export function createContentPlanFromRun(params: {
  projectId: string;
  sourceRunId: string;
  selectedDesignProposal?: ContentPlanBuildInput['selectedDesignProposal'];
  notClaimingList?: string[];
}): ContentPlanWithRunTrace {
  const run = getRunForProject(params.projectId, params.sourceRunId);
  const plan = buildContentPlan({
    directionId: run.runId,
    directionInput: run.directionInputSnapshot,
    directionResult: run.result,
    selectedDesignProposal: params.selectedDesignProposal ?? null,
    notClaimingList: params.notClaimingList,
  });

  const record: ContentPlanRecord = {
    planId: `cplan_${crypto.randomUUID()}`,
    projectId: params.projectId,
    sourceRunId: run.runId,
    plan,
    createdAt: new Date().toISOString(),
  };
  insertContentPlanRecord(record);

  return {
    record,
    sourceRunTrace: {
      runId: run.runId,
      distributionGoalSnapshot: run.distributionGoalSnapshot,
      goalFitEnabled: run.goalFitEnabled,
      goalSource: run.goalSource,
      winnerPath: run.winnerPath,
      selectorVersion: run.selectorVersion,
      contractSchemaVersion: run.contractSchemaVersion,
      stage1Model: run.stage1Model,
      assetSetHash: run.assetSetHash,
      status: run.status,
    },
  };
}

export function getContentPlanWithRunTrace(
  projectId: string,
  planId: string
): ContentPlanWithRunTrace {
  const record = getContentPlanRecord(projectId, planId);
  if (!record) {
    throw new DistributionGoalHttpError(404, 'CONTENT_PLAN_NOT_FOUND', `Content Plan not found: ${planId}`);
  }
  const run = getRunForProject(projectId, record.sourceRunId);
  return {
    record,
    sourceRunTrace: {
      runId: run.runId,
      distributionGoalSnapshot: run.distributionGoalSnapshot,
      goalFitEnabled: run.goalFitEnabled,
      goalSource: run.goalSource,
      winnerPath: run.winnerPath,
      selectorVersion: run.selectorVersion,
      contractSchemaVersion: run.contractSchemaVersion,
      stage1Model: run.stage1Model,
      assetSetHash: run.assetSetHash,
      status: run.status,
    },
  };
}
