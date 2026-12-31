import crypto from 'node:crypto';
import { db } from '../db/database.js';

export type JobType = 'analysis' | 'director' | 'render' | 'quality_check';
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed';

export interface JobRecord {
  id: string;
  projectId: string;
  type: JobType;
  status: JobStatus;
  progress: number;
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export type JobHandler = (
  job: JobRecord,
  updateProgress: (progress: number) => void
) => Promise<Record<string, unknown> | void>;

/**
 * JobQueue abstraction so Phase 1-4 runs in-process with SQLite persistence
 * and can later swap to BullMQ + Redis without changing callers.
 */
export interface JobQueue {
  registerHandler(type: JobType, handler: JobHandler): void;
  enqueue(projectId: string, type: JobType, payload: Record<string, unknown>): JobRecord;
  getJob(jobId: string): JobRecord | null;
  listByProject(projectId: string): JobRecord[];
}

class InProcessJobQueue implements JobQueue {
  private handlers = new Map<JobType, JobHandler>();
  private pendingIds: string[] = [];
  private processing = false;

  registerHandler(type: JobType, handler: JobHandler): void {
    this.handlers.set(type, handler);
  }

  enqueue(projectId: string, type: JobType, payload: Record<string, unknown>): JobRecord {
    const id = `job_${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO jobs (id, project_id, type, status, progress, payload_json, result_json, error, created_at, updated_at)
       VALUES (?, ?, ?, 'queued', 0, ?, NULL, NULL, ?, ?)`
    ).run(id, projectId, type, JSON.stringify(payload), now, now);

    this.pendingIds.push(id);
    void this.drain();
    return this.getJob(id)!;
  }

  getJob(jobId: string): JobRecord | null {
    const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) as Record<string, unknown> | undefined;
    return row ? this.mapRow(row) : null;
  }

  listByProject(projectId: string): JobRecord[] {
    const rows = db
      .prepare('SELECT * FROM jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(projectId) as Record<string, unknown>[];
    return rows.map((r) => this.mapRow(r));
  }

  private async drain(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.pendingIds.length > 0) {
        const jobId = this.pendingIds.shift()!;
        const job = this.getJob(jobId);
        if (!job) continue;
        const handler = this.handlers.get(job.type);
        if (!handler) continue;

        this.updateJob(jobId, { status: 'running', progress: 5 });
        try {
          const result = await handler(job, (progress) => {
            this.updateJob(jobId, { progress: Math.max(0, Math.min(100, progress)) });
          });
          this.updateJob(jobId, {
            status: 'completed',
            progress: 100,
            result: result ?? {},
          });
        } catch (err) {
          this.updateJob(jobId, {
            status: 'failed',
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } finally {
      this.processing = false;
    }
  }

  private updateJob(
    jobId: string,
    patch: { status?: JobStatus; progress?: number; result?: Record<string, unknown>; error?: string }
  ): void {
    const now = new Date().toISOString();
    if (patch.status !== undefined && patch.result !== undefined) {
      db.prepare('UPDATE jobs SET status = ?, progress = ?, result_json = ?, updated_at = ? WHERE id = ?').run(
        patch.status,
        patch.progress ?? 100,
        JSON.stringify(patch.result),
        now,
        jobId
      );
    } else if (patch.status !== undefined && patch.error !== undefined) {
      db.prepare('UPDATE jobs SET status = ?, error = ?, updated_at = ? WHERE id = ?').run(
        patch.status,
        patch.error,
        now,
        jobId
      );
    } else if (patch.status !== undefined) {
      db.prepare('UPDATE jobs SET status = ?, progress = ?, updated_at = ? WHERE id = ?').run(
        patch.status,
        patch.progress ?? 0,
        now,
        jobId
      );
    } else if (patch.progress !== undefined) {
      db.prepare('UPDATE jobs SET progress = ?, updated_at = ? WHERE id = ?').run(patch.progress, now, jobId);
    }
  }

  private mapRow(row: Record<string, unknown>): JobRecord {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      type: row.type as JobType,
      status: row.status as JobStatus,
      progress: Number(row.progress ?? 0),
      payload: row.payload_json ? JSON.parse(String(row.payload_json)) : {},
      result: row.result_json ? JSON.parse(String(row.result_json)) : null,
      error: row.error ? String(row.error) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }
}

export const jobQueue: JobQueue = new InProcessJobQueue();
