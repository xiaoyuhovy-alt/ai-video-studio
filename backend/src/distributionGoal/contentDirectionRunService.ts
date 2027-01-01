import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getActiveOpenAIConfig } from '../ai/openaiClient.js';
import { getProject } from '../db/database.js';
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
  captureProjectAssetSnapshot,
  findRunByIdempotencyKey,
  getContentDirectionRun,
  getContentPlanRecord,
  getProjectDistributionGoalDraft,
  hardDeleteContentDirectionRun,
  insertContentDirectionRun,
  insertContentPlanRecord,
  listContentDirectionRuns,
  setProjectDistributionGoalDraft,
  type AssetVersionSnapshotItem,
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

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Resolves the real runtime code revision without fabricating a fake commit string.
 * Priority: GIT_COMMIT_SHA / COMMIT_SHA env -> local .git/HEAD -> explicit 'unavailable:...' marker.
 */
export function resolveActualCodeRevision(): string {
  const envRev = (process.env.GIT_COMMIT_SHA || process.env.COMMIT_SHA || '').trim();
  if (envRev) return envRev;
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const gitHeadPath = path.resolve(here, '../../../.git/HEAD');
    if (fs.existsSync(gitHeadPath)) {
      const head = fs.readFileSync(gitHeadPath, 'utf8').trim();
      if (head.startsWith('ref:')) {
        const refRel = head.slice(4).trim();
        const refPath = path.resolve(here, '../../../.git', refRel);
        if (fs.existsSync(refPath)) {
          return fs.readFileSync(refPath, 'utf8').trim();
        }
      } else if (head) {
        return head;
      }
    }
  } catch {
    // Fall through to explicit unavailable marker
  }
  return 'unavailable:no_git_commit_env_or_repo';
}

/**
 * Extracts the actual Stage 1 systemPrompt text and LLM call parameters directly from
 * frozen contentDirectionSelector.ts without modifying the frozen selector file.
 */
export function inspectActualStage1ExecutionMetadata(): {
  systemPromptText: string | null;
  promptHash: string;
  temperature: number | null;
  maxTokens: number | null;
  configuredDirectorModel: string;
} {
  const cfg = getActiveOpenAIConfig();
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const selectorPath = path.resolve(here, '../contentDirector/contentDirectionSelector.ts');
    const src = fs.readFileSync(selectorPath, 'utf8');
    const promptMatch = /const systemPrompt = \[([\s\S]*?)\]\.join\('\\n'\);/.exec(src);
    let systemPromptText: string | null = null;
    if (promptMatch) {
      const lines: string[] = [];
      const lineRe = /'((?:\\.|[^'\\])*)'/g;
      let m: RegExpExecArray | null;
      while ((m = lineRe.exec(promptMatch[1])) !== null) {
        lines.push(m[1].replace(/\\'/g, "'").replace(/\\n/g, '\n'));
      }
      systemPromptText = lines.join('\n');
    }
    const promptHash = promptMatch
      ? sha256(promptMatch[1])
      : 'unavailable:prompt_block_not_found';
    const tempMatch = /callOpenAIChatCompletion\(\{[\s\S]*?temperature:\s*([0-9.]+)/.exec(src);
    const maxTokMatch = /callOpenAIChatCompletion\(\{[\s\S]*?maxTokens:\s*(\d+)/.exec(src);
    return {
      systemPromptText,
      promptHash,
      temperature: tempMatch ? Number(tempMatch[1]) : null,
      maxTokens: maxTokMatch ? Number(maxTokMatch[1]) : null,
      configuredDirectorModel: cfg.directorModel,
    };
  } catch {
    return {
      systemPromptText: null,
      promptHash: 'unavailable:selector_source_unreadable',
      temperature: null,
      maxTokens: null,
      configuredDirectorModel: cfg.directorModel,
    };
  }
}

/**
 * Computes SHA-256 of the FULL Stage 1 prompt payload actually sent to the model
 * (exact systemPrompt text + dynamic userPayload JSON constructed by contentDirectionSelector.ts).
 */
export function computeActualFullStage1PromptHash(
  directionInput: Pick<
    ContentDirectionPocInput,
    'caseId' | 'domainLabel' | 'existingFactsSummary' | 'humanContext' | 'candidatesByPath'
  >
): string {
  const meta = inspectActualStage1ExecutionMetadata();
  if (meta.systemPromptText === null) {
    return meta.promptHash;
  }
  const userPayload = JSON.stringify({
    caseId: directionInput.caseId,
    domainLabel: directionInput.domainLabel,
    existingFactsSummary: directionInput.existingFactsSummary,
    humanContext: directionInput.humanContext,
    candidatesByPath: directionInput.candidatesByPath,
  });
  return sha256(
    JSON.stringify({
      system: meta.systemPromptText,
      user: userPayload,
    })
  );
}

function isSqliteUniqueError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const rec = err as { errcode?: number; message?: string };
  if (rec.errcode === 2067 || rec.errcode === 1555) return true;
  return /UNIQUE constraint failed/i.test(String(rec.message ?? err));
}

export function computeAssetSetHashFromSnapshot(snapshot: AssetVersionSnapshotItem[]): string {
  const lines = snapshot
    .slice()
    .sort((a, b) => a.assetId.localeCompare(b.assetId))
    .map((a) => `${a.assetId}:${a.contentHash ?? 'nohash'}:${a.updatedAt}`);
  return sha256(lines.join('|'));
}

// In-process single-flight coordinator eliminating concurrent Idempotency-Key race conditions
const inFlightIdempotentRuns = new Map<
  string,
  { requestPayloadHash: string; promise: Promise<CreateContentDirectionRunResponse> }
>();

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
  /** Optional async hook executed between snapshot capture and persistence (for deterministic mid-flight testing) */
  onBeforeExecuteForTest?: () => Promise<void>;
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

  const normalizedSourceKind: InputSourceKind = req.sourceKind ?? 'real_frozen';
  const normalizedSyntheticNote: string | null = req.syntheticNote ?? null;

  const payloadForHash = {
    projectId: req.projectId,
    caseId: req.caseId ?? null,
    domainLabel: req.domainLabel ?? project.name,
    sourceKind: normalizedSourceKind,
    syntheticNote: normalizedSyntheticNote,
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
  const flightKey = normalizedIdempotencyKey
    ? `${req.projectId}::${normalizedIdempotencyKey}`
    : null;

  if (normalizedIdempotencyKey && flightKey) {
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

    const inFlight = inFlightIdempotentRuns.get(flightKey);
    if (inFlight) {
      if (inFlight.requestPayloadHash === requestPayloadHash) {
        const shared = await inFlight.promise;
        return { run: shared.run, idempotentReplay: true };
      }
      throw new DistributionGoalHttpError(
        409,
        'IDEMPOTENCY_KEY_CONFLICT',
        `Concurrent idempotency key "${normalizedIdempotencyKey}" conflict with a different request payload`
      );
    }
  }

  // Capture asset version snapshot ONCE at analysis start (assetId + contentHash + updatedAt)
  const capturedAssetSnapshot = captureProjectAssetSnapshot(req.projectId);
  const capturedAssetSetHash = computeAssetSetHashFromSnapshot(capturedAssetSnapshot);

  const executeAndPersist = async (): Promise<CreateContentDirectionRunResponse> => {
    if (req.onBeforeExecuteForTest) {
      await req.onBeforeExecuteForTest();
    }

    const runId = `cdrun_${crypto.randomUUID()}`;
    const directionInput: ContentDirectionPocInput = {
      caseId: req.caseId ?? runId,
      domainLabel: req.domainLabel ?? project.name,
      sourceKind: normalizedSourceKind,
      syntheticNote: normalizedSyntheticNote,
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
    const stage1Meta = inspectActualStage1ExecutionMetadata();
    const fullPromptHash = isPreEvaluated
      ? 'n/a'
      : computeActualFullStage1PromptHash(directionInput);
    const codeRevision = resolveActualCodeRevision();

    const record: ContentDirectionRunRecord = {
      runId,
      projectId: req.projectId,
      parentRunId: req.parentRunId ?? null,
      idempotencyKey: normalizedIdempotencyKey,
      requestPayloadHash,
      assetSetHash: capturedAssetSetHash,
      upstreamSnapshotRefs: {
        ...(req.upstreamSnapshotRefs ?? {}),
        assetSnapshotCount: String(capturedAssetSnapshot.length),
      },
      directionInputSnapshot: directionInput,
      distributionGoalSnapshot: resolved.distributionGoal,
      goalFitEnabled: resolved.goalFitEnabled,
      goalSource: resolved.goalSource,
      selectorVersion: SELECTOR_VERSION,
      contractSchemaVersion: result.schemaVersion,
      goalFitContractVersion: GOAL_FIT_CONTRACT_VERSION,
      stage1Model: result.model,
      promptVersion: isPreEvaluated ? 'n/a' : STAGE1_PROMPT_VERSION,
      promptHash: fullPromptHash,
      modelParams: isPreEvaluated
        ? { executionMode: 'pre_evaluated_deterministic' }
        : {
            configuredDirectorModel: stage1Meta.configuredDirectorModel,
            temperature: stage1Meta.temperature,
            maxTokens: stage1Meta.maxTokens,
          },
      codeRevision,
      result,
      winnerPath: result.winnerSelection.winnerPath,
      allAuditChecksPassed: result.allAuditChecksPassed,
      status: 'active',
      createdAt: new Date().toISOString(),
      archivedAt: null,
    };

    try {
      insertContentDirectionRun(record);
      return { run: record, idempotentReplay: false };
    } catch (err) {
      // Cross-process race fallback: handle SQLite UNIQUE constraint on (project_id, idempotency_key)
      if (normalizedIdempotencyKey && isSqliteUniqueError(err)) {
        const raced = findRunByIdempotencyKey(req.projectId, normalizedIdempotencyKey);
        if (raced) {
          if (raced.requestPayloadHash === requestPayloadHash) {
            return { run: raced, idempotentReplay: true };
          }
          throw new DistributionGoalHttpError(
            409,
            'IDEMPOTENCY_KEY_CONFLICT',
            `Idempotency key "${normalizedIdempotencyKey}" already committed with a different request payload`
          );
        }
      }
      throw err;
    }
  };

  if (flightKey) {
    const promise = executeAndPersist();
    inFlightIdempotentRuns.set(flightKey, { requestPayloadHash, promise });
    try {
      return await promise;
    } finally {
      inFlightIdempotentRuns.delete(flightKey);
    }
  }

  return await executeAndPersist();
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
