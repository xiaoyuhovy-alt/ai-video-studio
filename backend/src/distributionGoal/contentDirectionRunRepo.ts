import { db } from '../db/database.js';
import type {
  ContentDirectionPocInput,
  ContentDirectionPocResult,
  ProductionPathId,
} from '../contentDirector/contentDirectionTypes.js';
import type { ContentPlan } from '../contentDirector/contentPlanTypes.js';
import type { DistributionGoalV0 } from '../contentDirector/goalFitTypes.js';
import {
  DistributionGoalHttpError,
  type DistributionGoalSource,
} from './distributionGoalValidation.js';

export type ContentDirectionRunStatus = 'active' | 'archived';

export interface ContentDirectionRunRecord {
  runId: string;
  projectId: string;
  parentRunId: string | null;
  idempotencyKey: string | null;
  requestPayloadHash: string | null;
  assetSetHash: string;
  upstreamSnapshotRefs: Record<string, string>;
  directionInputSnapshot: ContentDirectionPocInput;
  distributionGoalSnapshot: DistributionGoalV0 | null;
  goalFitEnabled: boolean;
  goalSource: DistributionGoalSource;
  selectorVersion: string;
  contractSchemaVersion: string;
  goalFitContractVersion: string;
  stage1Model: string;
  promptVersion: string;
  promptHash: string;
  modelParams: Record<string, unknown>;
  codeRevision: string;
  result: ContentDirectionPocResult;
  winnerPath: ProductionPathId;
  allAuditChecksPassed: boolean;
  status: ContentDirectionRunStatus;
  createdAt: string;
  archivedAt: string | null;
}

export interface ContentPlanRecord {
  planId: string;
  projectId: string;
  sourceRunId: string;
  plan: ContentPlan;
  createdAt: string;
}

function mapRunRow(row: Record<string, unknown>): ContentDirectionRunRecord {
  return {
    runId: String(row.id),
    projectId: String(row.project_id),
    parentRunId: row.parent_run_id ? String(row.parent_run_id) : null,
    idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : null,
    requestPayloadHash: row.request_payload_hash ? String(row.request_payload_hash) : null,
    assetSetHash: String(row.asset_set_hash),
    upstreamSnapshotRefs: JSON.parse(String(row.upstream_snapshot_refs_json)) as Record<string, string>,
    directionInputSnapshot: JSON.parse(String(row.direction_input_snapshot_json)) as ContentDirectionPocInput,
    distributionGoalSnapshot: row.distribution_goal_snapshot_json
      ? (JSON.parse(String(row.distribution_goal_snapshot_json)) as DistributionGoalV0)
      : null,
    goalFitEnabled: Boolean(row.goal_fit_enabled),
    goalSource: String(row.goal_source) as DistributionGoalSource,
    selectorVersion: String(row.selector_version),
    contractSchemaVersion: String(row.contract_schema_version),
    goalFitContractVersion: String(row.goal_fit_contract_version),
    stage1Model: String(row.stage1_model),
    promptVersion: String(row.prompt_version),
    promptHash: String(row.prompt_hash),
    modelParams: JSON.parse(String(row.model_params_json)) as Record<string, unknown>,
    codeRevision: String(row.code_revision),
    result: JSON.parse(String(row.result_json)) as ContentDirectionPocResult,
    winnerPath: String(row.winner_path) as ProductionPathId,
    allAuditChecksPassed: Boolean(row.all_audit_checks_passed),
    status: String(row.status) as ContentDirectionRunStatus,
    createdAt: String(row.created_at),
    archivedAt: row.archived_at ? String(row.archived_at) : null,
  };
}

export function getProjectDistributionGoalDraft(projectId: string): DistributionGoalV0 | null {
  const row = db
    .prepare('SELECT default_distribution_goal_json FROM projects WHERE id = ?')
    .get(projectId) as Record<string, unknown> | undefined;
  if (!row || !row.default_distribution_goal_json) return null;
  return JSON.parse(String(row.default_distribution_goal_json)) as DistributionGoalV0;
}

export function setProjectDistributionGoalDraft(
  projectId: string,
  draft: DistributionGoalV0 | null
): DistributionGoalV0 | null {
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE projects SET default_distribution_goal_json = ?, updated_at = ? WHERE id = ?'
  ).run(draft ? JSON.stringify(draft) : null, now, projectId);
  return draft;
}

export function insertContentDirectionRun(record: ContentDirectionRunRecord): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (record.parentRunId) {
      const parent = getContentDirectionRun(record.projectId, record.parentRunId);
      if (!parent) {
        throw new DistributionGoalHttpError(
          400,
          'PARENT_RUN_NOT_FOUND',
          `parentRunId ${record.parentRunId} does not exist in project ${record.projectId}`
        );
      }
    }
    db.prepare(
      `INSERT INTO content_direction_runs (
        id, project_id, parent_run_id, idempotency_key, request_payload_hash,
        asset_set_hash, upstream_snapshot_refs_json, direction_input_snapshot_json,
        distribution_goal_snapshot_json, goal_fit_enabled, goal_source,
        selector_version, contract_schema_version, goal_fit_contract_version,
        stage1_model, prompt_version, prompt_hash, model_params_json, code_revision,
        result_json, winner_path, all_audit_checks_passed, status, created_at, archived_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      record.runId,
      record.projectId,
      record.parentRunId,
      record.idempotencyKey,
      record.requestPayloadHash,
      record.assetSetHash,
      JSON.stringify(record.upstreamSnapshotRefs),
      JSON.stringify(record.directionInputSnapshot),
      record.distributionGoalSnapshot ? JSON.stringify(record.distributionGoalSnapshot) : null,
      record.goalFitEnabled ? 1 : 0,
      record.goalSource,
      record.selectorVersion,
      record.contractSchemaVersion,
      record.goalFitContractVersion,
      record.stage1Model,
      record.promptVersion,
      record.promptHash,
      JSON.stringify(record.modelParams),
      record.codeRevision,
      JSON.stringify(record.result),
      record.winnerPath,
      record.allAuditChecksPassed ? 1 : 0,
      record.status,
      record.createdAt,
      record.archivedAt
    );
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

export function getContentDirectionRun(
  projectId: string,
  runId: string
): ContentDirectionRunRecord | null {
  const row = db
    .prepare('SELECT * FROM content_direction_runs WHERE project_id = ? AND id = ?')
    .get(projectId, runId) as Record<string, unknown> | undefined;
  return row ? mapRunRow(row) : null;
}

export function listContentDirectionRuns(
  projectId: string,
  includeArchived = false
): ContentDirectionRunRecord[] {
  const sql = includeArchived
    ? 'SELECT * FROM content_direction_runs WHERE project_id = ? ORDER BY created_at DESC'
    : `SELECT * FROM content_direction_runs WHERE project_id = ? AND status = 'active' ORDER BY created_at DESC`;
  const rows = db.prepare(sql).all(projectId) as Record<string, unknown>[];
  return rows.map(mapRunRow);
}

export function findRunByIdempotencyKey(
  projectId: string,
  idempotencyKey: string
): ContentDirectionRunRecord | null {
  const row = db
    .prepare(
      'SELECT * FROM content_direction_runs WHERE project_id = ? AND idempotency_key = ?'
    )
    .get(projectId, idempotencyKey) as Record<string, unknown> | undefined;
  return row ? mapRunRow(row) : null;
}

export function archiveContentDirectionRun(
  projectId: string,
  runId: string
): ContentDirectionRunRecord | null {
  const existing = getContentDirectionRun(projectId, runId);
  if (!existing) return null;
  if (existing.status === 'archived') return existing;
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE content_direction_runs SET status = 'archived', archived_at = ? WHERE project_id = ? AND id = ?`
  ).run(now, projectId, runId);
  return getContentDirectionRun(projectId, runId);
}

export interface AssetVersionSnapshotItem {
  assetId: string;
  contentHash: string | null;
  updatedAt: string;
}

/**
 * Captures the ordered (assetId, contentHash, updatedAt) snapshot directly from SQLite
 * at the start of analysis. Uses COALESCE(updated_at, analyzed_at, created_at) so
 * existing rows without explicit updated_at remain backward-compatible.
 */
export function captureProjectAssetSnapshot(projectId: string): AssetVersionSnapshotItem[] {
  const rows = db
    .prepare(
      `SELECT id, content_hash, COALESCE(updated_at, analyzed_at, created_at) AS effective_updated_at
       FROM assets
       WHERE project_id = ?
       ORDER BY id ASC`
    )
    .all(projectId) as Record<string, unknown>[];
  return rows.map((r) => ({
    assetId: String(r.id),
    contentHash: r.content_hash ? String(r.content_hash) : null,
    updatedAt: String(r.effective_updated_at ?? ''),
  }));
}

export function countContentPlansByRun(runId: string): number {
  const row = db
    .prepare('SELECT COUNT(*) AS cnt FROM content_plan_records WHERE source_run_id = ?')
    .get(runId) as Record<string, unknown> | undefined;
  return Number(row?.cnt ?? 0);
}

export function countChildRuns(runId: string): number {
  const row = db
    .prepare('SELECT COUNT(*) AS cnt FROM content_direction_runs WHERE parent_run_id = ?')
    .get(runId) as Record<string, unknown> | undefined;
  return Number(row?.cnt ?? 0);
}

export function hardDeleteContentDirectionRun(
  projectId: string,
  runId: string
): boolean {
  // BEGIN IMMEDIATE acquires SQLite RESERVED write lock immediately, serializing
  // concurrent child-run inserts and parent-run deletes across processes & legacy DBs.
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = getContentDirectionRun(projectId, runId);
    if (!existing) {
      db.exec('COMMIT');
      return false;
    }
    if (countContentPlansByRun(runId) > 0) {
      throw new DistributionGoalHttpError(
        409,
        'RUN_REFERENCED_BY_CONTENT_PLAN',
        `Cannot hard-delete run ${runId} because it is referenced by one or more Content Plans (use archive instead)`
      );
    }
    if (countChildRuns(runId) > 0) {
      throw new DistributionGoalHttpError(
        409,
        'RUN_HAS_CHILD_RUNS',
        `Cannot hard-delete run ${runId} because it is referenced as parentRunId by one or more child runs (use archive instead)`
      );
    }
    const res = db
      .prepare('DELETE FROM content_direction_runs WHERE project_id = ? AND id = ?')
      .run(projectId, runId);
    db.exec('COMMIT');
    return Number(res.changes) > 0;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

export function insertContentPlanRecord(record: ContentPlanRecord): void {
  db.prepare(
    `INSERT INTO content_plan_records (id, project_id, source_run_id, plan_json, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    record.planId,
    record.projectId,
    record.sourceRunId,
    JSON.stringify(record.plan),
    record.createdAt
  );
}

export function getContentPlanRecord(
  projectId: string,
  planId: string
): ContentPlanRecord | null {
  const row = db
    .prepare('SELECT * FROM content_plan_records WHERE project_id = ? AND id = ?')
    .get(projectId, planId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    planId: String(row.id),
    projectId: String(row.project_id),
    sourceRunId: String(row.source_run_id),
    plan: JSON.parse(String(row.plan_json)) as ContentPlan,
    createdAt: String(row.created_at),
  };
}

export function listContentPlanRecords(projectId: string): ContentPlanRecord[] {
  const rows = db
    .prepare('SELECT * FROM content_plan_records WHERE project_id = ? ORDER BY created_at DESC')
    .all(projectId) as Record<string, unknown>[];
  return rows.map((row) => ({
    planId: String(row.id),
    projectId: String(row.project_id),
    sourceRunId: String(row.source_run_id),
    plan: JSON.parse(String(row.plan_json)) as ContentPlan,
    createdAt: String(row.created_at),
  }));
}
