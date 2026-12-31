/**
 * Phase 4B-2B: Pure deterministic Epidemic Sound -> Canonical Music Taxonomy Mapper.
 *
 * Rules:
 * - 100% deterministic table lookup (zero LLM, zero NLP).
 * - Unknown Epidemic tags map to 'unknown' (never guessed).
 * - NEVER infers `structure` or `energy` from genre/mood.
 * - Does NOT touch or modify MusicMatcher weights/thresholds.
 */

export const EPIDEMIC_GENRE_TO_CANONICAL: Readonly<Record<string, string>> = {
  // Modern Industrial / Electronic Pulse
  pulses: 'modern-industrial',
  industrial: 'modern-industrial',
  techno: 'modern-industrial',
  electro: 'modern-industrial',
  electronic: 'modern-industrial',
  beats: 'modern-industrial',
  synthwave: 'modern-industrial',
  indietronica: 'modern-industrial',

  // Corporate Premium
  corporate: 'corporate-premium',
  'soft-house': 'corporate-premium',
  'deep-house': 'corporate-premium',
  lounge: 'corporate-premium',

  // Ambient Technology
  ambient: 'ambient-technology',
  downtempo: 'ambient-technology',
  chillout: 'ambient-technology',
  drone: 'ambient-technology',

  // Upbeat Commercial
  dance: 'upbeat-commercial',
  house: 'upbeat-commercial',
  pop: 'upbeat-commercial',
  'indie-pop': 'upbeat-commercial',
  'synth-pop': 'upbeat-commercial',
  funk: 'upbeat-commercial',

  // Cinematic Emotional
  classical: 'cinematic-emotional',
  orchestral: 'cinematic-emotional',
  film: 'cinematic-emotional',
  acoustic: 'cinematic-emotional',
  'solo-instrumental': 'cinematic-emotional',
};

export const EPIDEMIC_MOOD_TO_CANONICAL: Readonly<Record<string, string>> = {
  smooth: 'sleek',
  'laid-back': 'calm',
  relaxing: 'calm',
  peaceful: 'calm',
  floating: 'atmospheric',
  dreamy: 'atmospheric',
  'sci-fi-space': 'tech',
  hopeful: 'inspiring',
  epic: 'epic',
  'heavy-ponderous': 'powerful',
  happy: 'bright',
  euphoric: 'upbeat',
  glamorous: 'premium',
  elegant: 'premium',
  restless: 'driving',
  chasing: 'driving',
  running: 'driving',
  sentimental: 'emotional',
};

export interface TaxonomyMappingResult {
  canonicalGenres: string[];
  unmappedGenres: string[];
  canonicalMoods: string[];
  unmappedMoods: string[];
  vocals: 'none' | 'presence' | 'lead' | 'unknown';
}

/**
 * Deterministically maps Epidemic genre IDs to Canonical genres.
 * Orders mapped canonical genres by vote count across the track's tags (tie-break: first seen).
 * If none map, returns ['unknown'].
 */
export function mapEpidemicGenres(rawGenreIds: string[]): {
  canonicalGenres: string[];
  unmappedGenres: string[];
} {
  const counts = new Map<string, number>();
  const firstIndex = new Map<string, number>();
  const unmappedGenres: string[] = [];

  for (let i = 0; i < rawGenreIds.length; i++) {
    const raw = rawGenreIds[i].toLowerCase().trim();
    if (!raw) continue;
    const mapped = EPIDEMIC_GENRE_TO_CANONICAL[raw];
    if (mapped) {
      counts.set(mapped, (counts.get(mapped) ?? 0) + 1);
      if (!firstIndex.has(mapped)) firstIndex.set(mapped, i);
    } else {
      unmappedGenres.push(raw);
    }
  }

  if (counts.size === 0) {
    return { canonicalGenres: ['unknown'], unmappedGenres };
  }

  const canonicalGenres = Array.from(counts.keys()).sort((a, b) => {
    const diff = (counts.get(b) ?? 0) - (counts.get(a) ?? 0);
    if (diff !== 0) return diff;
    return (firstIndex.get(a) ?? 0) - (firstIndex.get(b) ?? 0);
  });

  return { canonicalGenres, unmappedGenres };
}

/**
 * Deterministically maps Epidemic mood IDs to Canonical moods.
 * Unmapped moods are recorded in `unmappedMoods` and NOT guessed.
 */
export function mapEpidemicMoods(rawMoodIds: string[]): {
  canonicalMoods: string[];
  unmappedMoods: string[];
} {
  const seen = new Set<string>();
  const canonicalMoods: string[] = [];
  const unmappedMoods: string[] = [];

  for (const r of rawMoodIds) {
    const raw = r.toLowerCase().trim();
    if (!raw) continue;
    const mapped = EPIDEMIC_MOOD_TO_CANONICAL[raw];
    if (mapped) {
      if (!seen.has(mapped)) {
        seen.add(mapped);
        canonicalMoods.push(mapped);
      }
    } else {
      unmappedMoods.push(raw);
    }
  }

  return { canonicalMoods, unmappedMoods };
}

export function mapEpidemicVocals(
  vocalType?: string | null,
  hasVocals?: boolean | null
): 'none' | 'presence' | 'lead' | 'unknown' {
  const upper = String(vocalType || '').toUpperCase();
  if (upper === 'NONE') return 'none';
  if (upper === 'PRESENCE') return 'presence';
  if (upper === 'LEAD') return 'lead';
  if (hasVocals === false) return 'none';
  if (hasVocals === true) return 'lead';
  return 'unknown';
}

export function mapEpidemicTaxonomy(params: {
  rawGenres: string[];
  rawMoods: string[];
  vocalType?: string | null;
  hasVocals?: boolean | null;
}): TaxonomyMappingResult {
  const { canonicalGenres, unmappedGenres } = mapEpidemicGenres(params.rawGenres);
  const { canonicalMoods, unmappedMoods } = mapEpidemicMoods(params.rawMoods);
  const vocals = mapEpidemicVocals(params.vocalType, params.hasVocals);
  return {
    canonicalGenres,
    unmappedGenres,
    canonicalMoods,
    unmappedMoods,
    vocals,
  };
}
