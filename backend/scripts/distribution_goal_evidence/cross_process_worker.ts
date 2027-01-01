/**
 * Independent OS Child Process Worker for Cross-Process SQLite Concurrency Evidence (E1, E2, E4).
 * Connects to the shared SQLite DB specified by process.env.DATA_DIR.
 */
import type {
  PathCandidateSummary,
  PathEvaluation,
} from '../../src/contentDirector/contentDirectionTypes.js';
import type { DistributionGoalV0 } from '../../src/contentDirector/goalFitTypes.js';
import {
  createContentDirectionRun,
  deleteRunForProject,
} from '../../src/distributionGoal/contentDirectionRunService.js';
import { DistributionGoalHttpError } from '../../src/distributionGoal/distributionGoalValidation.js';

interface WorkerPayload {
  mode: 'create_run' | 'delete_parent';
  startAtMs: number;
  projectId: string;
  idempotencyKey?: string;
  parentRunId?: string;
  targetRunId?: string;
  distributionGoal?: DistributionGoalV0 | null;
  goalFitEnabled?: boolean;
  delayBeforePersistMs?: number;
}

function makeFixture() {
  const preEvaluatedPaths: PathEvaluation[] = [
    { pathId: 'PATH_1_ATOMIC', applicable: true, contentReward: 'high', evidenceConfidence: 'high', executionCost: 'zero_reshoot', outcomeUncertainty: 'low', rationale: 'Strong atomic shot', strengths: ['Clear'], weaknesses: [], prerequisites: [], downsideIfFails: 'None' },
    { pathId: 'PATH_2_COMPOSITE', applicable: false, contentReward: 'negligible', evidenceConfidence: 'none', executionCost: 'zero_reshoot', outcomeUncertainty: 'none_abort', rationale: 'N/A', strengths: [], weaknesses: [], prerequisites: [], downsideIfFails: 'N/A' },
    { pathId: 'PATH_3_HUMAN_CONTEXT_COMPOSITE', applicable: false, contentReward: 'negligible', evidenceConfidence: 'none', executionCost: 'low_context_only', outcomeUncertainty: 'none_abort', rationale: 'N/A', strengths: [], weaknesses: [], prerequisites: [], downsideIfFails: 'N/A' },
    { pathId: 'PATH_4_CONTENT_DESIGN', applicable: true, contentReward: 'low', evidenceConfidence: 'low', executionCost: 'high_reshoot', outcomeUncertainty: 'high', rationale: 'Expensive', strengths: [], weaknesses: [], prerequisites: [], downsideIfFails: 'High' },
    { pathId: 'PATH_5_ABORT', applicable: true, contentReward: 'negligible', evidenceConfidence: 'none', executionCost: 'none_abort', outcomeUncertainty: 'none_abort', rationale: 'Abort', strengths: [], weaknesses: [], prerequisites: [], downsideIfFails: 'None' },
  ];
  const candidatesByPath: PathCandidateSummary[] = preEvaluatedPaths.map((e) => ({
    pathId: e.pathId,
    available: e.applicable,
    summary: e.rationale,
    evidenceBasis: ['Observed footage'],
    requiredNewActions: [],
  }));
  return {
    existingFactsSummary: ['Observed footage'],
    humanContext: [],
    candidatesByPath,
    preEvaluatedPaths,
  };
}

async function main() {
  const rawArg = process.env.WORKER_PAYLOAD_JSON || process.argv[2];
  if (!rawArg) throw new Error('Missing worker JSON payload');
  const payload = JSON.parse(rawArg) as WorkerPayload;

  // Synchronized wall-clock barrier so both OS processes hit SQLite concurrently
  const waitMs = Math.max(0, payload.startAtMs - Date.now());
  if (waitMs > 0) {
    await new Promise((r) => setTimeout(r, waitMs));
  }

  try {
    if (payload.mode === 'create_run') {
      const fixture = makeFixture();
      const out = await createContentDirectionRun({
        projectId: payload.projectId,
        caseId: 'cross_proc_case',
        domainLabel: 'CrossProc',
        ...fixture,
        parentRunId: payload.parentRunId ?? null,
        idempotencyKey: payload.idempotencyKey ?? null,
        distributionGoal: payload.distributionGoal,
        goalFitEnabled: payload.goalFitEnabled,
        onBeforeExecuteForTest:
          payload.delayBeforePersistMs && payload.delayBeforePersistMs > 0
            ? () => new Promise((r) => setTimeout(r, payload.delayBeforePersistMs))
            : undefined,
      });
      console.log(
        JSON.stringify({
          pid: process.pid,
          httpStatus: out.idempotentReplay ? 200 : 201,
          code: 'OK',
          runId: out.run.runId,
          idempotentReplay: out.idempotentReplay,
        })
      );
    } else if (payload.mode === 'delete_parent') {
      deleteRunForProject(payload.projectId, payload.targetRunId!);
      console.log(
        JSON.stringify({
          pid: process.pid,
          httpStatus: 200,
          code: 'DELETED',
          deleted: true,
        })
      );
    }
  } catch (err) {
    if (err instanceof DistributionGoalHttpError) {
      console.log(
        JSON.stringify({
          pid: process.pid,
          httpStatus: err.httpStatus,
          code: err.code,
          error: err.message,
        })
      );
      return;
    }
    console.log(
      JSON.stringify({
        pid: process.pid,
        httpStatus: 500,
        code: 'UNHANDLED_ERROR',
        error: err instanceof Error ? err.message : String(err),
      })
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
