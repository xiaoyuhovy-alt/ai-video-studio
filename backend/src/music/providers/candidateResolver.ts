import { scoreMusicCandidates } from '../musicMatcher.js';
import type { MusicCandidate, MusicIntent, MusicPoolTrackInput } from '../../../../shared/types.js';
import type {
  MusicCatalogMetadata,
  MusicCatalogProvider,
  MusicRightsInfo,
  MusicRightsProvider,
  MusicSearchQuery,
  ResolvedCandidateEntry,
} from './types.js';

/**
 * MusicCandidateResolver (Phase 4B-2A):
 * Bridges CatalogProvider + RightsProvider -> existing deterministic MusicMatcher.
 * NEVER reimplements or alters MusicMatcher scoring rules.
 */
export class MusicCandidateResolver {
  async resolveAndRank(params: {
    catalogProvider: MusicCatalogProvider;
    rightsProvider: MusicRightsProvider;
    query: MusicSearchQuery;
    intent: MusicIntent;
    targetDurationSec: number;
  }): Promise<{
    entries: ResolvedCandidateEntry[];
    top3: MusicCandidate[];
    allCandidates: MusicCandidate[];
    hasEligibleMatch: boolean;
  }> {
    const metadataList = await params.catalogProvider.search(params.query);

    const rightsMap = new Map<string, MusicRightsInfo>();
    const metaMap = new Map<string, MusicCatalogMetadata>();
    const matcherPool: Array<MusicPoolTrackInput & { bpm: number; duration: number }> = [];

    for (const meta of metadataList) {
      const rights = await params.rightsProvider.getRights(meta.id);
      rightsMap.set(meta.id, rights);
      metaMap.set(meta.id, meta);

      // Map catalog metadata into existing MusicMatcher input without modifying MusicMatcher
      if (meta.bpm === null || meta.durationSec === null) {
        continue;
      }

      matcherPool.push({
        assetId: meta.assetId || meta.id,
        title: meta.title,
        genre: meta.genres[0] || 'unknown',
        mood: meta.moods,
        // Preserve exact energy when provided; use neutral 0.5 only when upstream API omits energy
        energy: meta.energy !== null ? meta.energy : 0.5,
        vocal: meta.vocals === 'lead' || meta.vocals === 'presence',
        structure: meta.structure ?? [],
        bpm: meta.bpm,
        duration: meta.durationSec,
      });
    }

    const { top3, allCandidates, hasEligibleMatch } = scoreMusicCandidates({
      intent: params.intent,
      targetDurationSec: params.targetDurationSec,
      pool: matcherPool,
    });

    const entries: ResolvedCandidateEntry[] = allCandidates.map((candidate) => ({
      metadata: metaMap.get(candidate.assetId)!,
      rights: rightsMap.get(candidate.assetId)!,
      candidate,
    }));

    return {
      entries,
      top3,
      allCandidates,
      hasEligibleMatch,
    };
  }
}
