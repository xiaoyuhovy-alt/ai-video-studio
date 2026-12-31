import type {
  AppSettings,
  Asset,
  AssetAnalysisDetail,
  BgmBeatAnalysis,
  EditPlan,
  Project,
  ProjectPurpose,
  ProjectVibe,
  RenderPreset,
  RenderRecord,
  SelectedShot,
  UpdateSettingsPayload,
} from '@shared/types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `请求失败 (${res.status})`);
  }
  return data as T;
}

export const api = {
  listProjects: () => request<{ projects: Project[] }>('/api/projects'),

  getProject: (id: string) => request<{ project: Project; assets: Asset[] }>(`/api/projects/${id}`),

  createProject: (payload: {
    name: string;
    purpose?: ProjectPurpose;
    vibe?: ProjectVibe;
    briefNote?: string;
  }) =>
    request<{ project: Project }>('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  updateProject: (
    id: string,
    payload: Partial<{
      name: string;
      purpose: ProjectPurpose;
      vibe: ProjectVibe;
      briefNote: string;
    }>
  ) =>
    request<{ project: Project }>(`/api/projects/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteProject: (id: string) =>
    request<{ ok: boolean }>(`/api/projects/${id}`, { method: 'DELETE' }),

  uploadAssets: (
    projectId: string,
    files: File[],
    onProgress?: (percent: number) => void
  ): Promise<{ assets: Asset[]; rejected: Array<{ name: string; reason: string }> }> => {
    return new Promise((resolve, reject) => {
      const formData = new FormData();
      for (const file of files) {
        formData.append('files', file);
      }
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/projects/${projectId}/assets`);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) {
          onProgress(Math.round((e.loaded / e.total) * 100));
        }
      };
      xhr.onload = () => {
        try {
          const json = JSON.parse(xhr.responseText);
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(json);
          } else {
            reject(new Error(json.error || `上传失败 (${xhr.status})`));
          }
        } catch {
          reject(new Error(`上传失败 (${xhr.status})`));
        }
      };
      xhr.onerror = () => reject(new Error('网络错误，上传中断'));
      xhr.send(formData);
    });
  },

  deleteAsset: (assetId: string) =>
    request<{ ok: boolean }>(`/api/assets/${assetId}`, { method: 'DELETE' }),

  analyzeProject: (projectId: string, force = false) =>
    request<{ queued: boolean; cached: boolean; targetCount?: number; message?: string }>(
      `/api/projects/${projectId}/analyze`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force }),
      }
    ),

  analyzeAsset: (assetId: string, force = false) =>
    request<{ queued: boolean; cached: boolean }>(`/api/assets/${assetId}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force }),
    }),

  getAssetAnalysis: (assetId: string) =>
    request<AssetAnalysisDetail>(`/api/assets/${assetId}/analysis`),

  listDirectorPlans: (projectId: string) =>
    request<{ plans: EditPlan[] }>(`/api/projects/${projectId}/director/plans`),

  generateDirectorPlans: (projectId: string, targetDuration = 30) =>
    request<{ plans: EditPlan[] }>(`/api/projects/${projectId}/director/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetDuration }),
    }),

  selectDirectorPlan: (projectId: string, planId: string) =>
    request<{ plan: EditPlan; plans: EditPlan[] }>(
      `/api/projects/${projectId}/director/plans/${planId}/select`,
      { method: 'POST' }
    ),

  updateDirectorPlan: (
    projectId: string,
    planId: string,
    payload: { selectedShots?: SelectedShot[]; rejectedShots?: EditPlan['rejectedShots'] }
  ) =>
    request<{ plan: EditPlan; plans: EditPlan[] }>(
      `/api/projects/${projectId}/director/plans/${planId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),

  getAssetMediaUrl: (assetId: string) => `/api/assets/${assetId}/media`,
  getAssetProxyUrl: (assetId: string) => `/api/assets/${assetId}/proxy`,
  getAssetThumbnailUrl: (assetId: string) => `/api/assets/${assetId}/thumbnail`,
  getShotContactSheetUrl: (shotId: string) => `/api/shots/${shotId}/contact-sheet`,

  listRenders: (projectId: string) =>
    request<{ renders: RenderRecord[] }>(`/api/projects/${projectId}/renders`),

  startRender: (projectId: string, payload: { planId?: string; preset?: RenderPreset }) =>
    request<{ render: RenderRecord }>(`/api/projects/${projectId}/renders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getRender: (renderId: string) => request<{ render: RenderRecord }>(`/api/renders/${renderId}`),

  analyzeBgm: (assetId: string, force = false) =>
    request<{ analysis: BgmBeatAnalysis; cacheHit: boolean }>(`/api/assets/${assetId}/analyze-bgm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force }),
    }),

  updatePlanAudio: (
    projectId: string,
    planId: string,
    payload: {
      bgmAssetId: string | null;
      bgmOffsetSec?: number;
      bgmGainDb?: number;
      ambientGainDb?: number;
      bgmFadeInSec?: number;
      bgmFadeOutSec?: number;
      beatAlignment?: { enabled?: boolean; maxShiftSec?: number };
    }
  ) =>
    request<{
      plan: EditPlan;
      plans: EditPlan[];
      bgmAnalysis: BgmBeatAnalysis | null;
      cacheHit: boolean;
    }>(`/api/projects/${projectId}/director/plans/${planId}/audio-plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getSettings: () => request<{ settings: AppSettings }>('/api/settings'),

  updateSettings: (payload: UpdateSettingsPayload) =>
    request<{ settings: AppSettings }>('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
};
