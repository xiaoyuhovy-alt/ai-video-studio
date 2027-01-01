/**
 * P0 Cross-Process Concurrency, Legacy DB Delete Protection & Full Prompt Traceability Evidence Suite.
 * Spawns REAL separate OS Node processes sharing the same SQLite DB.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { getActiveOpenAIConfig } from '../../src/ai/openaiClient.js';
import {
  computeActualFullStage1PromptHash,
  inspectActualStage1ExecutionMetadata,
  resolveActualCodeRevision,
} from '../../src/distributionGoal/contentDirectionRunService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.resolve(__dirname, '../..');
const WORKER_SCRIPT = path.join(__dirname, 'cross_process_worker.ts');
const DOC_OUT_DIR = path.resolve(BACKEND_DIR, '../docs/distribution_goal_integration_v1');

interface WorkerResult {
  pid: number;
  httpStatus: number;
  code: string;
  runId?: string;
  idempotentReplay?: boolean;
  deleted?: boolean;
  error?: string;
}

function sha256(t: string): string {
  return crypto.createHash('sha256').update(t, 'utf8').digest('hex');
}

function spawnWorker(dataDir: string, payload: Record<string, unknown>): Promise<WorkerResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      ['tsx', WORKER_SCRIPT],
      {
        cwd: BACKEND_DIR,
        env: {
          ...process.env,
          DATA_DIR: dataDir,
          WORKER_PAYLOAD_JSON: JSON.stringify(payload),
        },
        shell: process.platform === 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      const lines = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.startsWith('{') && l.endsWith('}'));
      if (lines.length === 0) {
        reject(new Error(`Worker exited ${code} without JSON. stdout=${stdout} stderr=${stderr}`));
        return;
      }
      resolve(JSON.parse(lines[lines.length - 1]) as WorkerResult);
    });
  });
}

function initProjectInDb(dataDir: string, projectId: string, legacySchema = false): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'studio.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT '',
      vibe TEXT NOT NULL DEFAULT 'ai_decide',
      brief_note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      active_timeline_json TEXT,
      default_distribution_goal_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  if (legacySchema) {
    // Exact legacy 505a561 schema with ON DELETE SET NULL on parent_run_id
    db.exec(`
      CREATE TABLE IF NOT EXISTS content_direction_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        parent_run_id TEXT,
        idempotency_key TEXT,
        request_payload_hash TEXT,
        asset_set_hash TEXT NOT NULL,
        upstream_snapshot_refs_json TEXT NOT NULL,
        direction_input_snapshot_json TEXT NOT NULL,
        distribution_goal_snapshot_json TEXT,
        goal_fit_enabled INTEGER NOT NULL,
        goal_source TEXT NOT NULL,
        selector_version TEXT NOT NULL,
        contract_schema_version TEXT NOT NULL,
        goal_fit_contract_version TEXT NOT NULL,
        stage1_model TEXT NOT NULL,
        prompt_version TEXT NOT NULL,
        prompt_hash TEXT NOT NULL,
        model_params_json TEXT NOT NULL,
        code_revision TEXT NOT NULL,
        result_json TEXT NOT NULL,
        winner_path TEXT NOT NULL,
        all_audit_checks_passed INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        archived_at TEXT,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (parent_run_id) REFERENCES content_direction_runs(id) ON DELETE SET NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_cd_runs_project_idempotency
        ON content_direction_runs(project_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL;
      CREATE TRIGGER IF NOT EXISTS trg_cd_runs_immutable
      BEFORE UPDATE ON content_direction_runs
      WHEN NEW.parent_run_id IS NOT OLD.parent_run_id OR NEW.winner_path IS NOT OLD.winner_path
      BEGIN
        SELECT RAISE(ABORT, 'content_direction_runs decision fields are immutable (append-only)');
      END;
    `);
  }
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, 'CrossProcTest', ?, ?)`
  ).run(projectId, now, now);
  db.close();
}

async function main() {
  fs.mkdirSync(DOC_OUT_DIR, { recursive: true });
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-p0-evidence-'));
  const results: Array<{
    id: string;
    name: string;
    concurrencyMode: string;
    expected: string;
    actual: string;
    passed: boolean;
  }> = [];

  try {
    const goalTrust = {
      targetAudienceStage: 'existing_prospect',
      primaryObjective: 'trust_building',
      desiredViewerAction: 'inquiry',
    };

    // =========================================================================
    // E1: Real 2-Process Concurrent Same Idempotency-Key + Same Payload
    // =========================================================================
    const dirE1 = path.join(tmpRoot, 'e1');
    const projE1 = 'proj_e1';
    initProjectInDb(dirE1, projE1, false);
    const startE1 = Date.now() + 900;
    const keyE1 = 'cross_proc_same_key_1';
    const [e1w1, e1w2] = await Promise.all([
      spawnWorker(dirE1, {
        mode: 'create_run',
        startAtMs: startE1,
        projectId: projE1,
        idempotencyKey: keyE1,
        distributionGoal: goalTrust,
        goalFitEnabled: true,
        delayBeforePersistMs: 120,
      }),
      spawnWorker(dirE1, {
        mode: 'create_run',
        startAtMs: startE1,
        projectId: projE1,
        idempotencyKey: keyE1,
        distributionGoal: goalTrust,
        goalFitEnabled: true,
        delayBeforePersistMs: 120,
      }),
    ]);
    const dbE1 = new DatabaseSync(path.join(dirE1, 'studio.sqlite'));
    const countE1 = Number(
      (dbE1.prepare('SELECT COUNT(*) AS cnt FROM content_direction_runs WHERE idempotency_key = ?').get(keyE1) as Record<string, unknown>).cnt
    );
    dbE1.close();
    const statusesE1 = [e1w1.httpStatus, e1w2.httpStatus].sort();
    const e1Pass =
      e1w1.pid !== e1w2.pid &&
      countE1 === 1 &&
      Boolean(e1w1.runId) &&
      e1w1.runId === e1w2.runId &&
      statusesE1[0] === 200 &&
      statusesE1[1] === 201;
    results.push({
      id: 'E1',
      name: '2-Process Concurrent Same Idempotency-Key + Same Payload',
      concurrencyMode: `2 separate OS Node processes (pid=${e1w1.pid}, pid=${e1w2.pid}) sharing WAL SQLite`,
      expected: '1 DB row, identical runId, one 201 + one 200 replay',
      actual: `dbRows=${countE1}, runIds=[${e1w1.runId}, ${e1w2.runId}], statuses=[${e1w1.httpStatus}, ${e1w2.httpStatus}]`,
      passed: e1Pass,
    });

    // =========================================================================
    // E2: Real 2-Process Concurrent Same Idempotency-Key + Different Payload
    // =========================================================================
    const dirE2 = path.join(tmpRoot, 'e2');
    const projE2 = 'proj_e2';
    initProjectInDb(dirE2, projE2, false);
    const startE2 = Date.now() + 900;
    const keyE2 = 'cross_proc_diff_key_2';
    const [e2w1, e2w2] = await Promise.all([
      spawnWorker(dirE2, {
        mode: 'create_run',
        startAtMs: startE2,
        projectId: projE2,
        idempotencyKey: keyE2,
        distributionGoal: goalTrust,
        goalFitEnabled: true,
        delayBeforePersistMs: 120,
      }),
      spawnWorker(dirE2, {
        mode: 'create_run',
        startAtMs: startE2,
        projectId: projE2,
        idempotencyKey: keyE2,
        distributionGoal: goalTrust,
        goalFitEnabled: false,
        delayBeforePersistMs: 120,
      }),
    ]);
    const dbE2 = new DatabaseSync(path.join(dirE2, 'studio.sqlite'));
    const countE2 = Number(
      (dbE2.prepare('SELECT COUNT(*) AS cnt FROM content_direction_runs WHERE idempotency_key = ?').get(keyE2) as Record<string, unknown>).cnt
    );
    dbE2.close();
    const e2Statuses = [e2w1.httpStatus, e2w2.httpStatus].sort();
    const e2Codes = [e2w1.code, e2w2.code].sort();
    const e2Pass =
      e2w1.pid !== e2w2.pid &&
      countE2 === 1 &&
      e2Statuses[0] === 201 &&
      e2Statuses[1] === 409 &&
      e2Codes.includes('IDEMPOTENCY_KEY_CONFLICT');
    results.push({
      id: 'E2',
      name: '2-Process Concurrent Same Idempotency-Key + Different Payload',
      concurrencyMode: `2 separate OS Node processes (pid=${e2w1.pid}, pid=${e2w2.pid}) sharing WAL SQLite`,
      expected: '1 DB row, one 201 + one 409 IDEMPOTENCY_KEY_CONFLICT (never 500)',
      actual: `dbRows=${countE2}, w1=${e2w1.httpStatus}/${e2w1.code}, w2=${e2w2.httpStatus}/${e2w2.code}`,
      passed: e2Pass,
    });

    // =========================================================================
    // E3: Legacy 505a561 SQLite Schema (ON DELETE SET NULL) Parent Delete Guard
    // =========================================================================
    const dirE3 = path.join(tmpRoot, 'e3_legacy');
    const projE3 = 'proj_e3';
    initProjectInDb(dirE3, projE3, true); // Legacy ON DELETE SET NULL schema!
    const parentE3 = await spawnWorker(dirE3, {
      mode: 'create_run',
      startAtMs: Date.now(),
      projectId: projE3,
      distributionGoal: null,
    });
    const childE3 = await spawnWorker(dirE3, {
      mode: 'create_run',
      startAtMs: Date.now(),
      projectId: projE3,
      parentRunId: parentE3.runId,
      distributionGoal: goalTrust,
      goalFitEnabled: true,
    });
    const delE3 = await spawnWorker(dirE3, {
      mode: 'delete_parent',
      startAtMs: Date.now(),
      projectId: projE3,
      targetRunId: parentE3.runId,
    });
    const dbE3 = new DatabaseSync(path.join(dirE3, 'studio.sqlite'));
    const childRowE3 = dbE3
      .prepare('SELECT parent_run_id FROM content_direction_runs WHERE id = ?')
      .get(childE3.runId!) as Record<string, unknown> | undefined;
    dbE3.close();
    const e3Pass =
      delE3.httpStatus === 409 &&
      delE3.code === 'RUN_HAS_CHILD_RUNS' &&
      childRowE3?.parent_run_id === parentE3.runId;
    results.push({
      id: 'E3',
      name: 'Legacy DB (ON DELETE SET NULL) Parent Run Delete Protection',
      concurrencyMode: 'Legacy 505a561 SQLite schema + transactional BEGIN IMMEDIATE guard',
      expected: '409 RUN_HAS_CHILD_RUNS and child parent_run_id preserved (not nulled)',
      actual: `status=${delE3.httpStatus}/${delE3.code}, childParentPreserved=${childRowE3?.parent_run_id === parentE3.runId}`,
      passed: e3Pass,
    });

    // =========================================================================
    // E4: Real 2-Process Concurrent Child-Create vs Parent-Delete on Legacy DB
    // =========================================================================
    const dirE4 = path.join(tmpRoot, 'e4_race');
    const projE4 = 'proj_e4';
    initProjectInDb(dirE4, projE4, true);
    const parentE4 = await spawnWorker(dirE4, {
      mode: 'create_run',
      startAtMs: Date.now(),
      projectId: projE4,
      distributionGoal: null,
    });
    const startE4 = Date.now() + 900;
    const [childRace, delRace] = await Promise.all([
      spawnWorker(dirE4, {
        mode: 'create_run',
        startAtMs: startE4,
        projectId: projE4,
        parentRunId: parentE4.runId,
        distributionGoal: goalTrust,
        goalFitEnabled: true,
      }),
      spawnWorker(dirE4, {
        mode: 'delete_parent',
        startAtMs: startE4,
        projectId: projE4,
        targetRunId: parentE4.runId,
      }),
    ]);
    const dbE4 = new DatabaseSync(path.join(dirE4, 'studio.sqlite'));
    const parentExists = Boolean(
      dbE4.prepare('SELECT id FROM content_direction_runs WHERE id = ?').get(parentE4.runId!)
    );
    const orphanCount = Number(
      (
        dbE4
          .prepare(
            `SELECT COUNT(*) AS cnt FROM content_direction_runs c
             WHERE c.parent_run_id IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM content_direction_runs p WHERE p.id = c.parent_run_id)`
          )
          .get() as Record<string, unknown>
      ).cnt
    );
    dbE4.close();
    // Valid serialized outcomes:
    // Case 1: Child created first (201) -> Parent delete rejected (409 RUN_HAS_CHILD_RUNS) & parentExists=true
    // Case 2: Parent deleted first (200) -> Child rejected (400 PARENT_RUN_NOT_FOUND) & parentExists=false
    const validOutcome1 =
      childRace.httpStatus === 201 &&
      delRace.httpStatus === 409 &&
      delRace.code === 'RUN_HAS_CHILD_RUNS' &&
      parentExists;
    const validOutcome2 =
      delRace.httpStatus === 200 &&
      childRace.httpStatus === 400 &&
      childRace.code === 'PARENT_RUN_NOT_FOUND' &&
      !parentExists;
    const e4Pass = childRace.pid !== delRace.pid && orphanCount === 0 && (validOutcome1 || validOutcome2);
    results.push({
      id: 'E4',
      name: '2-Process Concurrent Child-Create vs Parent-Delete on Legacy DB',
      concurrencyMode: `2 separate OS Node processes (pid=${childRace.pid}, pid=${delRace.pid}) serialized by BEGIN IMMEDIATE`,
      expected: 'Zero orphan/nulled lineage: either (child=201 & del=409) OR (del=200 & child=400)',
      actual: `child=${childRace.httpStatus}/${childRace.code}, del=${delRace.httpStatus}/${delRace.code}, parentExists=${parentExists}, orphans=${orphanCount}`,
      passed: e4Pass,
    });

    // =========================================================================
    // E5: Full Prompt Hash (systemPrompt + dynamic userPayload) + modelParams + codeRevision
    // =========================================================================
    const meta = inspectActualStage1ExecutionMetadata();
    const cfg = getActiveOpenAIConfig();
    const inputA = {
      caseId: 'trace_case_a',
      domainLabel: 'Carport',
      existingFactsSummary: ['Fact A'],
      humanContext: ['HC A'],
      candidatesByPath: [],
    };
    const inputB = {
      ...inputA,
      existingFactsSummary: ['Fact B (changed dynamic input)'],
    };
    const hashA = computeActualFullStage1PromptHash(inputA);
    const hashB = computeActualFullStage1PromptHash(inputB);
    const expectedHashA = sha256(
      JSON.stringify({
        system: meta.systemPromptText,
        user: JSON.stringify(inputA),
      })
    );
    const prevEnv = process.env.GIT_COMMIT_SHA;
    delete process.env.GIT_COMMIT_SHA;
    const revNoGit = resolveActualCodeRevision();
    if (prevEnv !== undefined) process.env.GIT_COMMIT_SHA = prevEnv;

    const e5Pass =
      Boolean(meta.systemPromptText) &&
      hashA === expectedHashA &&
      hashA !== hashB &&
      meta.configuredDirectorModel === cfg.directorModel &&
      meta.temperature === 0.15 &&
      meta.maxTokens === 4200 &&
      revNoGit === 'unavailable:no_git_commit_env_or_repo';
    results.push({
      id: 'E5',
      name: 'Full Prompt Hash (system + dynamic userPayload) + Real modelParams + Honest codeRevision',
      concurrencyMode: 'Deterministic traceability verification against frozen contentDirectionSelector.ts',
      expected: 'hashA === sha256(system+userA), hashA !== hashB, modelParams === real config, no fake commit',
      actual: `exactFullMatch=${hashA === expectedHashA}, dynamicDiff=${hashA !== hashB}, model=${meta.configuredDirectorModel}, temp=${meta.temperature}, maxTokens=${meta.maxTokens}, rev=${revNoGit}`,
      passed: e5Pass,
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  const passedCount = results.filter((r) => r.passed).length;
  const allPassed = passedCount === results.length;
  const summary = {
    schemaVersion: 'distribution_goal_backend_p0_evidence_v1',
    status: allPassed
      ? 'BACKEND PASS / PAUSED FOR FRONTEND APPROVAL (NOT FROZEN)'
      : 'P0_EVIDENCE_FAILED',
    passedCount: `${passedCount}/${results.length}`,
    allPassed,
    results,
  };

  fs.writeFileSync(
    path.join(DOC_OUT_DIR, 'backend_p0_evidence_results.json'),
    JSON.stringify(summary, null, 2),
    'utf-8'
  );

  console.log('=== DISTRIBUTION GOAL BACKEND P0 EVIDENCE SUITE (E1-E5) ===');
  for (const r of results) {
    console.log(`[${r.passed ? 'PASS' : 'FAIL'}] ${r.id} ${r.name}`);
    console.log(`   mode: ${r.concurrencyMode}`);
    console.log(`   actual: ${r.actual}`);
  }
  console.log(`TOTAL: ${summary.passedCount} | ALL PASSED: ${allPassed}`);
  if (!allPassed) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
