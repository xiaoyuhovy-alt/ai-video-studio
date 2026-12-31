import fs from 'node:fs';
import { getAsset } from '../../db/database.js';
import { storage } from '../../storage/storage.js';
import { analyzeBgmFile } from '../../audio/bgmAnalyzer.js';
import type { MusicPoolTrackInput } from '../../../../shared/types.js';
import type {
  MusicCatalogMetadata,
  MusicCatalogProvider,
  MusicDownloadResult,
  MusicRightsInfo,
  MusicRightsProvider,
  MusicSearchQuery,
} from './types.js';

/**
 * Wraps the existing local licensed / synthetic-realistic test pool into the unified
 * MusicCatalogProvider + MusicRightsProvider interface.
 * Reuses existing Phase 4A BgmAnalyzer without duplicating any analysis logic.
 */
export class LocalLicensedPoolProvider implements MusicCatalogProvider, MusicRightsProvider {
  readonly providerId = 'local_licensed_pool';
  private readonly projectId: string;
  private readonly poolEntries: MusicPoolTrackInput[];
  private readonly resolvedCache = new Map<string, MusicCatalogMetadata>();

  constructor(params: { projectId: string; pool: MusicPoolTrackInput[] }) {
    this.projectId = params.projectId;
    this.poolEntries = params.pool;
  }

  private async resolveTrack(item: MusicPoolTrackInput): Promise<MusicCatalogMetadata> {
    const cached = this.resolvedCache.get(item.assetId);
    if (cached) return cached;

    const asset = getAsset(item.assetId);
    if (!asset || asset.projectId !== this.projectId || !storage.exists(asset.storageKey)) {
      throw new Error(`本地音乐池素材不存在: ${item.assetId}`);
    }

    // Reuse existing frozen Phase 4A BgmAnalyzer (cached by contentHash)
    const { analysis } = await analyzeBgmFile({
      asset,
      filePath: storage.getAbsolutePath(asset.storageKey),
      force: false,
    });

    const meta: MusicCatalogMetadata = {
      id: item.assetId,
      providerId: this.providerId,
      assetId: item.assetId,
      title: item.title,
      artist: null,
      durationSec: analysis.durationSec,
      bpm: analysis.bpm,
      genres: [item.genre],
      moods: item.mood,
      vocals: item.vocal ? 'lead' : 'none',
      structure: item.structure,
      energy: item.energy,
      popularity: null,
      previewUrl: `/api/assets/${item.assetId}/media`,
      waveformUrl: null,
      source: 'local_licensed_pool',
    };

    this.resolvedCache.set(item.assetId, meta);
    return meta;
  }

  async search(query: MusicSearchQuery): Promise<MusicCatalogMetadata[]> {
    const all: MusicCatalogMetadata[] = [];
    for (const item of this.poolEntries) {
      all.push(await this.resolveTrack(item));
    }
    const limit = query.limit && query.limit > 0 ? query.limit : all.length;
    const offset = query.offset && query.offset > 0 ? query.offset : 0;
    return all.slice(offset, offset + limit);
  }

  async getMetadata(trackId: string): Promise<MusicCatalogMetadata | null> {
    const item = this.poolEntries.find((p) => p.assetId === trackId);
    if (!item) return null;
    return this.resolveTrack(item);
  }

  async download(trackId: string): Promise<MusicDownloadResult> {
    const asset = getAsset(trackId);
    if (!asset || asset.projectId !== this.projectId || !storage.exists(asset.storageKey)) {
      throw new Error(`本地音乐池素材不存在: ${trackId}`);
    }
    const localFilePath = storage.getAbsolutePath(asset.storageKey);
    if (!fs.existsSync(localFilePath)) {
      throw new Error(`本地音频文件缺失: ${trackId}`);
    }
    return {
      trackId,
      providerId: this.providerId,
      localFilePath,
      format: asset.mimeType.includes('wav') ? 'wav' : 'mp3',
      quality: 'normal',
      temporary: false,
    };
  }

  async getRights(_trackId: string): Promise<MusicRightsInfo> {
    return {
      commercialUse: 'unknown',
      downloadAllowed: true,
      editingAllowed: true,
      platforms: 'unknown',
      regions: 'unknown',
      licenseType: 'local_test_pool',
      attributionRequired: 'unknown',
      source: this.providerId,
      verifiedAt: new Date().toISOString(),
    };
  }
}
