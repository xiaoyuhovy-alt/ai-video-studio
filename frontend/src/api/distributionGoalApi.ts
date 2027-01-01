import type {
  ContentDirectionRunView,
  ContentPlanWithRunTraceView,
  DistributionGoalV0,
} from '../types/distributionGoal';

export class ApiHttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
    this.code = code;
  }
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
  };
  if (!res.ok) {
    throw new ApiHttpError(
      res.status,
      data.code || `HTTP_${res.status}`,
      data.error || `请求失败 (${res.status})`
    );
  }
  return data as T;
}

export const distributionGoalApi = {
  getDraft: (projectId: string) =>
    req<{ projectId: string; defaultDistributionGoal: DistributionGoalV0 | null }>(
      `/api/projects/${projectId}/distribution-goal-draft`
    ),

  saveDraft: (projectId: string, defaultDistributionGoal: DistributionGoalV0 | null) =>
    req<{ projectId: string; defaultDistributionGoal: DistributionGoalV0 | null }>(
      `/api/projects/${projectId}/distribution-goal-draft`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultDistributionGoal }),
      }
    ),

  listRuns: (projectId: string, includeArchived = false) =>
    req<{ projectId: string; runs: ContentDirectionRunView[] }>(
      `/api/projects/${projectId}/content-direction/runs?includeArchived=${includeArchived ? 'true' : 'false'}`
    ),

  createRun: (
    projectId: string,
    payload: {
      domainLabel?: string;
      existingFactsSummary: string[];
      humanContext: string[];
      candidatesByPath: Array<{
        pathId: string;
        available: boolean;
        summary: string;
        evidenceBasis: string[];
        requiredNewActions: string[];
      }>;
      distributionGoal: DistributionGoalV0 | null;
      goalFitEnabled: boolean;
      parentRunId?: string | null;
    },
    idempotencyKey: string
  ) =>
    req<{ run: ContentDirectionRunView; idempotentReplay: boolean }>(
      `/api/projects/${projectId}/content-direction/runs`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(payload),
      }
    ),

  archiveRun: (projectId: string, runId: string) =>
    req<{ run: ContentDirectionRunView }>(
      `/api/projects/${projectId}/content-direction/runs/${runId}/archive`,
      { method: 'POST' }
    ),

  deleteRun: (projectId: string, runId: string) =>
    req<{ ok: boolean }>(`/api/projects/${projectId}/content-direction/runs/${runId}`, {
      method: 'DELETE',
    }),

  createContentPlan: (projectId: string, sourceRunId: string) =>
    req<ContentPlanWithRunTraceView>(`/api/projects/${projectId}/content-plans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceRunId }),
    }),
};
