import type {
  MusicCandidate,
  MusicIntent,
  MusicPoolTrackInput,
  MusicScoreBreakdown,
} from '../../../shared/types.js';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

const GENRE_AFFINITY: Record<string, Record<string, number>> = {
  'modern-industrial': {
    'modern-industrial': 100,
    'corporate-premium': 78,
    'ambient-technology': 62,
    'upbeat-commercial': 55,
    'cinematic-emotional': 40,
  },
  'corporate-premium': {
    'corporate-premium': 100,
    'modern-industrial': 82,
    'ambient-technology': 68,
    'cinematic-emotional': 55,
    'upbeat-commercial': 58,
  },
  'cinematic-emotional': {
    'cinematic-emotional': 100,
    'corporate-premium': 62,
    'ambient-technology': 58,
    'modern-industrial': 42,
    'upbeat-commercial': 30,
  },
  'upbeat-commercial': {
    'upbeat-commercial': 100,
    'modern-industrial': 60,
    'corporate-premium': 58,
    'ambient-technology': 35,
    'cinematic-emotional': 28,
  },
  'ambient-technology': {
    'ambient-technology': 100,
    'corporate-premium': 72,
    'modern-industrial': 64,
    'cinematic-emotional': 55,
    'upbeat-commercial': 35,
  },
};

const MOOD_SYNONYM_GROUPS: string[][] = [
  ['professional', 'corporate', 'reliable', 'trustworthy', 'steady', 'authoritative', 'confident'],
  ['premium', 'sleek', 'sophisticated', 'refined', 'clean', 'polished', 'high-end'],
  ['powerful', 'driving', 'strong', 'bold', 'industrial', 'impactful', 'energetic'],
  ['modern', 'tech', 'technological', 'innovative', 'futuristic', 'precise', 'contemporary'],
  ['emotional', 'warm', 'inspiring', 'uplifting', 'cinematic', 'epic', 'heartfelt'],
  ['calm', 'minimal', 'ambient', 'subtle', 'atmospheric', 'relaxed'],
  ['bright', 'upbeat', 'youthful', 'trendy', 'playful', 'fun'],
];

function moodGroupOf(word: string): number {
  const w = word.toLowerCase().trim();
  for (let i = 0; i < MOOD_SYNONYM_GROUPS.length; i++) {
    if (MOOD_SYNONYM_GROUPS[i].some((t) => t === w || w.includes(t) || t.includes(w))) {
      return i;
    }
  }
  return -1;
}

/**
 * Minimal deterministic structure token normalization (Phase 4B-1.1, zero LLM / zero NLP):
 * Maps modified labels like "steady_build", "mid_pulse", "subtle_climax", "resolved_outro"
 * onto canonical structure slots: intro | build | mid | climax | outro.
 */
export function normalizeStructureToken(raw: string): string {
  const s = raw.toLowerCase().trim();
  if (s.includes('intro') || s.includes('open')) return 'intro';
  if (s.includes('build') || s.includes('rise') || s.includes('pre')) return 'build';
  if (s.includes('climax') || s.includes('drop') || s.includes('peak') || s.includes('swell') || s.includes('hook') || s.includes('chorus')) {
    return 'climax';
  }
  if (s.includes('outro') || s.includes('end') || s.includes('resolve') || s.includes('tail') || s.includes('fade')) {
    return 'outro';
  }
  if (s.includes('mid') || s.includes('groove') || s.includes('pulse') || s.includes('verse') || s.includes('main') || s.includes('pad') || s.includes('drift')) {
    return 'mid';
  }
  return s;
}

const BPM_HARD_TOLERANCE = 15; // >15 BPM outside [bpmMin, bpmMax] is ineligible

function scoreBpm(bpm: number, minBpm: number, maxBpm: number): number {
  if (bpm >= minBpm && bpm <= maxBpm) {
    const center = (minBpm + maxBpm) / 2;
    const halfSpan = Math.max(1, (maxBpm - minBpm) / 2);
    const closeness = 1 - Math.abs(bpm - center) / halfSpan;
    return round2(90 + closeness * 10);
  }
  const dist = bpm < minBpm ? minBpm - bpm : bpm - maxBpm;
  if (dist <= BPM_HARD_TOLERANCE) {
    // Soft buffer zone: 90 down to 45
    return round2(90 - (dist / BPM_HARD_TOLERANCE) * 45);
  }
  // Outside hard tolerance: steep drop to 0
  return round2(Math.max(0, 45 - (dist - BPM_HARD_TOLERANCE) * 3));
}

function scoreEnergy(trackEnergy: number, intentEnergy: number): number {
  const diff = Math.abs(trackEnergy - intentEnergy);
  return round2(Math.max(0, 100 * (1 - diff / 0.65)));
}

function scoreGenre(trackGenre: string, intentGenre: string): number {
  const tg = trackGenre.toLowerCase().trim();
  const ig = intentGenre.toLowerCase().trim();
  if (tg === ig) return 100;
  if (GENRE_AFFINITY[ig]?.[tg] !== undefined) {
    return GENRE_AFFINITY[ig][tg];
  }
  const tTokens = tg.split(/[\s/_-]+/).filter(Boolean);
  const iTokens = ig.split(/[\s/_-]+/).filter(Boolean);
  let best = 45;
  for (const [canonical, row] of Object.entries(GENRE_AFFINITY)) {
    const cTokens = canonical.split('-');
    if (iTokens.some((tok) => cTokens.includes(tok)) && row[tg] !== undefined) {
      best = Math.max(best, row[tg]);
    }
  }
  const directOverlap = tTokens.filter((t) => iTokens.includes(t)).length;
  if (directOverlap > 0) {
    best = Math.max(best, Math.min(95, 70 + directOverlap * 15));
  }
  return round2(best);
}

function scoreMood(trackMoods: string[], intentMoods: string[]): number {
  if (intentMoods.length === 0) return 75;
  const trackSet = new Set(trackMoods.map((m) => m.toLowerCase().trim()));
  const trackGroups = new Set(trackMoods.map(moodGroupOf).filter((g) => g >= 0));

  let matched = 0;
  for (const im of intentMoods) {
    const lower = im.toLowerCase().trim();
    if (trackSet.has(lower)) {
      matched += 1.0;
    } else {
      const grp = moodGroupOf(lower);
      if (grp >= 0 && trackGroups.has(grp)) {
        matched += 0.78;
      }
    }
  }
  return round2(Math.min(100, (matched / intentMoods.length) * 100));
}

function scoreStructure(trackStructure: string[], intentStructure: string[]): number {
  if (intentStructure.length === 0) return 80;
  const trackNorm = new Set(trackStructure.map(normalizeStructureToken));
  const intentNorm = Array.from(new Set(intentStructure.map(normalizeStructureToken)));
  let hits = 0;
  for (const part of intentNorm) {
    if (trackNorm.has(part)) {
      hits += 1;
    }
  }
  return round2(Math.min(100, (hits / Math.max(1, intentNorm.length)) * 100));
}

function scoreDuration(trackDurationSec: number, targetVideoDurationSec: number): number {
  if (trackDurationSec >= targetVideoDurationSec) {
    const extra = trackDurationSec - targetVideoDurationSec;
    return extra <= 30 ? 100 : round2(Math.max(85, 100 - (extra - 30) * 0.2));
  }
  const shortfallRatio = (targetVideoDurationSec - trackDurationSec) / Math.max(1, targetVideoDurationSec);
  return round2(Math.max(20, 100 * (1 - shortfallRatio * 1.4)));
}

/**
 * Pure deterministic programmatic music scorer (Phase 4B-1.1):
 * Explicitly separates:
 * 1. Candidate Eligibility (Hard Constraints): vocal mismatch, BPM > ±15 outside Intent range, duration < 50% target
 * 2. Soft Preferences (6 normalized dimensions)
 * 3. Deterministic Weights + Non-Compensatory Guard (prevents BPM=0 from beating eligible tracks)
 */
export function scoreMusicCandidates(params: {
  intent: MusicIntent;
  targetDurationSec: number;
  pool: Array<MusicPoolTrackInput & { bpm: number; duration: number }>;
}): {
  top3: MusicCandidate[];
  allCandidates: MusicCandidate[];
  hasEligibleMatch: boolean;
} {
  const W = {
    bpm: 0.28,
    genre: 0.20,
    energy: 0.20,
    mood: 0.14,
    structure: 0.10,
    duration: 0.08,
  };

  const scored: MusicCandidate[] = params.pool.map((track) => {
    const ineligibleReasons: string[] = [];

    // Hard Constraint 1: Vocal preference
    if (params.intent.vocalPreference === 'instrumental' && track.vocal) {
      ineligibleReasons.push('vocal_hard_mismatch (要求纯音乐但候选含人声)');
    }

    // Hard Constraint 2: BPM outside Intent range by > ±15 BPM
    const bpmDist =
      track.bpm < params.intent.bpmMin
        ? params.intent.bpmMin - track.bpm
        : track.bpm > params.intent.bpmMax
          ? track.bpm - params.intent.bpmMax
          : 0;
    if (bpmDist > BPM_HARD_TOLERANCE) {
      ineligibleReasons.push(
        `bpm_out_of_tolerance (${track.bpm} BPM 偏离 [${params.intent.bpmMin}-${params.intent.bpmMax}] 达 ${round2(bpmDist)} BPM > ${BPM_HARD_TOLERANCE})`
      );
    }

    // Hard Constraint 3: Duration severely shorter than video
    if (track.duration < params.targetDurationSec * 0.5) {
      ineligibleReasons.push(`duration_too_short (${track.duration}s < 50% 目标时长)`);
    }

    const eligible = ineligibleReasons.length === 0;

    const breakdown: MusicScoreBreakdown = {
      bpmScore: scoreBpm(track.bpm, params.intent.bpmMin, params.intent.bpmMax),
      energyScore: scoreEnergy(track.energy, params.intent.energy),
      moodScore: scoreMood(track.mood, params.intent.mood),
      genreScore: scoreGenre(track.genre, params.intent.genre),
      structureScore: scoreStructure(track.structure, params.intent.structure),
      durationScore: scoreDuration(track.duration, params.targetDurationSec),
    };

    let total =
      breakdown.bpmScore * W.bpm +
      breakdown.energyScore * W.energy +
      breakdown.genreScore * W.genre +
      breakdown.moodScore * W.mood +
      breakdown.structureScore * W.structure +
      breakdown.durationScore * W.duration;

    // Non-compensatory guard: ineligible candidates are capped below 50 so a BPM=0 track cannot mask itself as a high-scoring match
    if (!eligible) {
      total = Math.min(total, 49.0);
    }

    const score = round2(total);

    const strengths: string[] = [];
    const weaknesses: string[] = [];
    if (breakdown.bpmScore >= 90) {
      strengths.push(`BPM(${track.bpm})命中目标区间[${params.intent.bpmMin}-${params.intent.bpmMax}]`);
    } else if (breakdown.bpmScore >= 45) {
      strengths.push(`BPM(${track.bpm})在容差缓冲内`);
    } else {
      weaknesses.push(`BPM(${track.bpm})严重偏离[${params.intent.bpmMin}-${params.intent.bpmMax}]`);
    }

    if (breakdown.genreScore >= 80) strengths.push(`风格(${track.genre})高度契合`);
    else if (breakdown.genreScore < 65) weaknesses.push(`风格(${track.genre})匹配度偏低`);

    if (breakdown.energyScore >= 80) strengths.push(`能量(${track.energy})接近目标(${params.intent.energy})`);
    else if (breakdown.energyScore < 65) weaknesses.push(`能量(${track.energy})与目标(${params.intent.energy})偏差较大`);

    if (breakdown.structureScore >= 80) strengths.push(`结构完整覆盖(${track.structure.join('→')})`);
    else weaknesses.push(`结构覆盖不足(${track.structure.join('→')})`);

    const explanation = [
      eligible ? '资格：ELIGIBLE' : `资格：INELIGIBLE(${ineligibleReasons.join('; ')})`,
      strengths.length > 0 ? `优势：${strengths.join('；')}` : null,
      weaknesses.length > 0 ? `短板：${weaknesses.join('；')}` : null,
    ]
      .filter(Boolean)
      .join(' | ');

    return {
      assetId: track.assetId,
      title: track.title,
      bpm: track.bpm,
      duration: track.duration,
      genre: track.genre,
      mood: track.mood,
      energy: track.energy,
      structure: track.structure,
      eligible,
      ineligibleReasons,
      score,
      scoreBreakdown: breakdown,
      explanation,
    };
  });

  // Deterministic ranking: eligible ALWAYS before ineligible, then descending totalScore, then assetId
  scored.sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    return a.assetId.localeCompare(b.assetId);
  });

  return {
    top3: scored.slice(0, 3),
    allCandidates: scored,
    hasEligibleMatch: scored.some((c) => c.eligible),
  };
}
