import type { MusicCandidate, MusicIntent } from '../../../../shared/types.js';

/**
 * Structured rights facts returned by a MusicRightsProvider.
 * Uses 'unknown' whenever a fact cannot be confirmed from the API or license context.
 */
export interface MusicRightsInfo {
  commercialUse: boolean | 'unknown';
  downloadAllowed: boolean | 'unknown';
  editingAllowed: boolean | 'unknown';
  platforms: string[] | 'unknown';
  regions: string[] | 'unknown';
  licenseType: string;
  attributionRequired: boolean | 'unknown';
  source: string;
  verifiedAt: string;
}

/**
 * Normalized catalog track metadata returned by a MusicCatalogProvider.
 * Fields not provided by the upstream API MUST remain null (never guessed).
 */
export interface MusicCatalogMetadata {
  id: string;
  providerId: string;
  assetId?: string;
  title: string;
  artist: string | null;
  durationSec: number | null;
  bpm: number | null;
  genres: string[];
  moods: string[];
  vocals: 'none' | 'presence' | 'lead' | 'unknown';
  structure: string[] | null;
  energy: number | null;
  popularity: number | null;
  previewUrl: string | null;
  waveformUrl: string | null;
  isPreviewOnly?: boolean | null;
  source: string;
}

export interface MusicSearchQuery {
  term?: string;
  genres?: string[];
  moods?: string[];
  bpmMin?: number;
  bpmMax?: number;
  vocalPreference?: MusicIntent['vocalPreference'];
  limit?: number;
  offset?: number;
}

export interface MusicDownloadResult {
  trackId: string;
  providerId: string;
  localFilePath: string;
  format: string;
  quality: string;
  temporary: boolean;
  expiresNote?: string;
}

export interface MusicCatalogProvider {
  readonly providerId: string;
  search(query: MusicSearchQuery): Promise<MusicCatalogMetadata[]>;
  getMetadata(trackId: string): Promise<MusicCatalogMetadata | null>;
  download(trackId: string, options?: { format?: 'mp3'; quality?: 'normal' | 'high' }): Promise<MusicDownloadResult>;
}

export interface MusicRightsProvider {
  readonly providerId: string;
  getRights(trackId: string): Promise<MusicRightsInfo>;
}

export interface ResolvedCandidateEntry {
  metadata: MusicCatalogMetadata;
  rights: MusicRightsInfo;
  candidate: MusicCandidate;
}
