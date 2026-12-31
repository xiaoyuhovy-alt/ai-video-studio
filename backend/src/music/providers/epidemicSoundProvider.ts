import fs from 'node:fs';
import path from 'node:path';
import { UPLOAD_TMP_DIR } from '../../config.js';
import { mapEpidemicTaxonomy } from './epidemicTaxonomyMapper.js';
import type {
  MusicCatalogMetadata,
  MusicCatalogProvider,
  MusicDownloadResult,
  MusicRightsInfo,
  MusicRightsProvider,
  MusicSearchQuery,
} from './types.js';

interface EpidemicRawTag {
  id?: string;
  name?: string;
}

/**
 * Verified against live GET https://api.epidemicsound.com/v0/tracks/search response.
 */
interface EpidemicRawTrack {
  id?: string;
  title?: string;
  mainArtists?: string[];
  featuredArtists?: string[];
  bpm?: number;
  length?: number;
  duration?: number;
  genres?: EpidemicRawTag[];
  moods?: EpidemicRawTag[];
  hasVocals?: boolean;
  vocalType?: string;
  isPreviewOnly?: boolean;
  popularity?: number;
  streamUrl?: string;
  waveformUrl?: string;
}

interface EpidemicSearchResponse {
  tracks?: EpidemicRawTrack[];
}

interface EpidemicDownloadResponse {
  url?: string;
  downloadUrl?: string;
  download_url?: string;
}

export class EpidemicApiError extends Error {
  readonly status: number;
  readonly code:
    | 'UNAUTHORIZED'
    | 'FORBIDDEN'
    | 'RATE_LIMITED'
    | 'DOWNLOAD_NOT_ALLOWED'
    | 'TIMEOUT'
    | 'UPSTREAM_ERROR';
  readonly retryAfterSec?: number;

  constructor(
    message: string,
    status: number,
    code: EpidemicApiError['code'],
    retryAfterSec?: number
  ) {
    super(message);
    this.name = 'EpidemicApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}

function parseRetryAfterSec(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const num = Number(headerVal.trim());
  if (Number.isFinite(num) && num >= 0) return Math.ceil(num);
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.ceil((dateMs - Date.now()) / 1000));
  }
  return undefined;
}

/**
 * Minimal official Epidemic Sound v0 API Adapter (Phase 4B-2A):
 * - Base URL: https://api.epidemicsound.com
 * - Auth: Authorization: Bearer <EPIDEMIC_SOUND_API_KEY>
 * - Endpoints: GET /v0/tracks/search, GET /v0/tracks/{trackId}/download
 * - Strictly retrieval + metadata mapping + temporary POC file download.
 * - NEVER selects a track (MusicMatcher decides).
 * - NEVER logs, returns, or persists the API key or Authorization header.
 */
export class EpidemicSoundProvider implements MusicCatalogProvider, MusicRightsProvider {
  readonly providerId = 'epidemic_sound';
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly trackCache = new Map<string, MusicCatalogMetadata>();
  private readonly requestTimeoutMs: number;
  private readonly maxRetryAfterWaitSec: number;
  private readonly enableTaxonomyMapping: boolean;

  constructor(options?: {
    baseUrl?: string;
    fetchImpl?: typeof fetch;
    requestTimeoutMs?: number;
    maxRetryAfterWaitSec?: number;
    enableTaxonomyMapping?: boolean;
  }) {
    this.baseUrl = (
      options?.baseUrl ||
      process.env.EPIDEMIC_SOUND_API_BASE_URL ||
      'https://api.epidemicsound.com'
    ).replace(/\/+$/, '');
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.requestTimeoutMs = options?.requestTimeoutMs ?? 30_000;
    this.maxRetryAfterWaitSec = options?.maxRetryAfterWaitSec ?? 5;
    this.enableTaxonomyMapping = options?.enableTaxonomyMapping ?? true;
  }

  /** Safe status check; never exposes key value. */
  isConfigured(): boolean {
    const key = process.env.EPIDEMIC_SOUND_API_KEY;
    return typeof key === 'string' && key.trim().length > 0;
  }

  getSafeStatus(): { configured: boolean; baseUrl: string; licenseContext: string } {
    return {
      configured: this.isConfigured(),
      baseUrl: this.baseUrl,
      licenseContext: 'developer_sandbox',
    };
  }

  private requireApiKey(): string {
    const key = process.env.EPIDEMIC_SOUND_API_KEY?.trim();
    if (!key) {
      throw new EpidemicApiError(
        'Epidemic Sound API Key 未配置：请在后端 .env 中设置 EPIDEMIC_SOUND_API_KEY（切勿写入源码或日志）',
        401,
        'UNAUTHORIZED'
      );
    }
    return key;
  }

  private buildHeaders(apiKey: string): Record<string, string> {
    return {
      Accept: 'application/json',
      Authorization: `Bearer ${apiKey}`,
    };
  }

  private async fetchWithErrorHandling(url: string, apiKey: string): Promise<Response> {
    const doFetch = async (): Promise<Response> => {
      try {
        return await this.fetchImpl(url, {
          method: 'GET',
          headers: this.buildHeaders(apiKey),
          signal: AbortSignal.timeout(this.requestTimeoutMs),
        });
      } catch (err) {
        const isTimeout =
          err instanceof Error &&
          (err.name === 'TimeoutError' || err.name === 'AbortError' || /timeout/i.test(err.message));
        if (isTimeout) {
          throw new EpidemicApiError(
            `Epidemic Sound API 请求超时 (${this.requestTimeoutMs}ms)`,
            504,
            'TIMEOUT'
          );
        }
        throw new EpidemicApiError(
          `Epidemic Sound API 网络异常: ${err instanceof Error ? err.message : String(err)}`,
          502,
          'UPSTREAM_ERROR'
        );
      }
    };

    let res = await doFetch();

    // Respect Retry-After on 429 (single capped wait; never blind retry storm)
    if (res.status === 429) {
      const retryAfterSec = parseRetryAfterSec(res.headers.get('retry-after'));
      if (retryAfterSec !== undefined && retryAfterSec <= this.maxRetryAfterWaitSec) {
        await new Promise((r) => setTimeout(r, retryAfterSec * 1000));
        res = await doFetch();
      }
      if (res.status === 429) {
        const nextRetry = parseRetryAfterSec(res.headers.get('retry-after')) ?? retryAfterSec;
        throw new EpidemicApiError(
          `Epidemic Sound API 触发限流 (HTTP 429)${nextRetry !== undefined ? `，请遵守 Retry-After=${nextRetry}s 后重试` : ''}`,
          429,
          'RATE_LIMITED',
          nextRetry
        );
      }
    }

    if (res.status === 401) {
      throw new EpidemicApiError('Epidemic Sound API 鉴权失败 (HTTP 401)', 401, 'UNAUTHORIZED');
    }
    if (res.status === 403) {
      throw new EpidemicApiError('Epidemic Sound API 权限不足或当前计划禁止此操作 (HTTP 403)', 403, 'FORBIDDEN');
    }
    if (!res.ok) {
      const errSnippet = (await res.text().catch(() => '')).slice(0, 200);
      throw new EpidemicApiError(
        `Epidemic Sound API 请求失败 (HTTP ${res.status}): ${errSnippet}`,
        res.status,
        'UPSTREAM_ERROR'
      );
    }

    return res;
  }

  private mapRawTrack(raw: EpidemicRawTrack): MusicCatalogMetadata {
    const id = String(raw.id || '');
    const rawGenres = Array.isArray(raw.genres)
      ? raw.genres.map((g) => String(g.id || g.name || '').toLowerCase()).filter(Boolean)
      : [];
    const rawMoods = Array.isArray(raw.moods)
      ? raw.moods.map((m) => String(m.id || m.name || '').toLowerCase()).filter(Boolean)
      : [];

    const mapped = mapEpidemicTaxonomy({
      rawGenres,
      rawMoods,
      vocalType: raw.vocalType,
      hasVocals: raw.hasVocals,
    });

    const rawDuration =
      typeof raw.length === 'number' && Number.isFinite(raw.length)
        ? raw.length
        : typeof raw.duration === 'number' && Number.isFinite(raw.duration)
          ? raw.duration
          : null;

    const artist =
      Array.isArray(raw.mainArtists) && raw.mainArtists.length > 0
        ? raw.mainArtists.map((a) => String(a)).filter(Boolean).join(', ')
        : null;

    const meta: MusicCatalogMetadata = {
      id,
      providerId: this.providerId,
      title: String(raw.title || id || 'Untitled'),
      artist,
      durationSec: rawDuration,
      bpm: typeof raw.bpm === 'number' && Number.isFinite(raw.bpm) ? raw.bpm : null,
      genres: this.enableTaxonomyMapping ? mapped.canonicalGenres : rawGenres,
      moods: this.enableTaxonomyMapping ? mapped.canonicalMoods : rawMoods,
      vocals: mapped.vocals,
      // Upstream v0 /v0/tracks/search does NOT return structure, energy, popularity, or preview stream URL -> keep null
      structure: null,
      energy: null,
      popularity:
        typeof raw.popularity === 'number' && Number.isFinite(raw.popularity) ? raw.popularity : null,
      previewUrl: typeof raw.streamUrl === 'string' && raw.streamUrl ? raw.streamUrl : null,
      waveformUrl: typeof raw.waveformUrl === 'string' && raw.waveformUrl ? raw.waveformUrl : null,
      isPreviewOnly: typeof raw.isPreviewOnly === 'boolean' ? raw.isPreviewOnly : null,
      source: 'epidemic_sound',
    };

    if (id) {
      this.trackCache.set(id, meta);
    }
    return meta;
  }

  async search(query: MusicSearchQuery): Promise<MusicCatalogMetadata[]> {
    const apiKey = this.requireApiKey();
    const params = new URLSearchParams();

    if (query.term && query.term.trim()) {
      params.append('term', query.term.trim());
    }
    for (const mood of query.moods ?? []) {
      if (mood.trim()) params.append('mood', mood.trim());
    }
    for (const genre of query.genres ?? []) {
      if (genre.trim()) params.append('genre', genre.trim());
    }
    if (typeof query.bpmMin === 'number' && Number.isFinite(query.bpmMin)) {
      params.append('bpmMin', String(Math.round(query.bpmMin)));
    }
    if (typeof query.bpmMax === 'number' && Number.isFinite(query.bpmMax)) {
      params.append('bpmMax', String(Math.round(query.bpmMax)));
    }
    if (query.vocalPreference === 'instrumental') {
      params.append('vocalType', 'NONE');
    }
    const limit = Math.min(60, Math.max(1, Math.round(query.limit ?? 25)));
    params.append('limit', String(limit));
    if (typeof query.offset === 'number' && query.offset > 0) {
      params.append('offset', String(Math.round(query.offset)));
    }

    const url = `${this.baseUrl}/v0/tracks/search?${params.toString()}`;
    const res = await this.fetchWithErrorHandling(url, apiKey);
    const json = (await res.json()) as EpidemicSearchResponse;
    const rawTracks = Array.isArray(json.tracks) ? json.tracks : [];
    return rawTracks.map((t) => this.mapRawTrack(t));
  }

  async getMetadata(trackId: string): Promise<MusicCatalogMetadata | null> {
    return this.trackCache.get(trackId) ?? null;
  }

  /**
   * Downloads track to a local temporary POC file via official GET /v0/tracks/{trackId}/download.
   * Refuses download if cached metadata explicitly marks isPreviewOnly === true.
   * Never persists the temporary CDN URL, never touches StorageProvider or formal Asset table.
   */
  async download(
    trackId: string,
    options?: { format?: 'mp3'; quality?: 'normal' | 'high' }
  ): Promise<MusicDownloadResult> {
    const apiKey = this.requireApiKey();

    const cached = this.trackCache.get(trackId);
    if (cached && cached.isPreviewOnly === true) {
      throw new EpidemicApiError(
        `曲目 ${trackId} 标记为 isPreviewOnly=true，当前计划不允许下载`,
        403,
        'DOWNLOAD_NOT_ALLOWED'
      );
    }

    const format = options?.format ?? 'mp3';
    const quality = options?.quality ?? 'normal';

    const params = new URLSearchParams({ format, quality });
    const endpoint = `${this.baseUrl}/v0/tracks/${encodeURIComponent(trackId)}/download?${params.toString()}`;

    const res = await this.fetchWithErrorHandling(endpoint, apiKey);

    const pocDir = path.join(UPLOAD_TMP_DIR, 'epidemic_poc');
    await fs.promises.mkdir(pocDir, { recursive: true });
    const safeId = trackId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const localFilePath = path.join(pocDir, `es_${safeId}_${quality}.${format}`);

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = (await res.json()) as EpidemicDownloadResponse;
      const fileUrl = data.url || data.downloadUrl || data.download_url;
      if (!fileUrl) {
        throw new EpidemicApiError('Epidemic Sound Download API 未返回有效下载链接', 502, 'UPSTREAM_ERROR');
      }
      const audioRes = await this.fetchImpl(fileUrl, { signal: AbortSignal.timeout(60_000) });
      if (!audioRes.ok) {
        throw new EpidemicApiError(
          `下载 Epidemic Sound 临时 CDN 音频失败 (HTTP ${audioRes.status})`,
          audioRes.status,
          'UPSTREAM_ERROR'
        );
      }
      const buf = Buffer.from(await audioRes.arrayBuffer());
      await fs.promises.writeFile(localFilePath, buf);
    } else {
      const buf = Buffer.from(await res.arrayBuffer());
      await fs.promises.writeFile(localFilePath, buf);
    }

    return {
      trackId,
      providerId: this.providerId,
      localFilePath,
      format,
      quality,
      temporary: true,
      expiresNote: quality === 'high' ? 'temporary CDN URL (~1h), not persisted' : 'temporary CDN URL (~24h), not persisted',
    };
  }

  /**
   * Factual Rights mapping from track metadata + Developer Sandbox context.
   * Free Developer Sandbox does NOT grant production commercial license -> commercialUse remains 'unknown'.
   */
  async getRights(trackId: string): Promise<MusicRightsInfo> {
    const cached = this.trackCache.get(trackId);
    const downloadAllowed: boolean | 'unknown' =
      cached?.isPreviewOnly === true
        ? false
        : cached?.isPreviewOnly === false
          ? true
          : 'unknown';

    return {
      commercialUse: 'unknown',
      downloadAllowed,
      editingAllowed: 'unknown',
      platforms: 'unknown',
      regions: 'unknown',
      licenseType: 'developer_sandbox',
      attributionRequired: 'unknown',
      source: this.providerId,
      verifiedAt: new Date().toISOString(),
    };
  }
}
