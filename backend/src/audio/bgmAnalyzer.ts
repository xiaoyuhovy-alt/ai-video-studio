import { spawn } from 'node:child_process';
import { getBgmAnalysisCache, setBgmAnalysisCache } from '../db/database.js';
import { probeMedia } from '../media/ffprobe.js';
import type { Asset, BgmBeatAnalysis } from '../../../shared/types.js';

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Decodes an audio file to mono 22050Hz float32 PCM via FFmpeg.
 */
async function decodeAudioToMonoPcm(filePath: string, sampleRate = 22050): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        filePath,
        '-ac',
        '1',
        '-ar',
        String(sampleRate),
        '-f',
        'f32le',
        'pipe:1',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );

    const chunks: Buffer[] = [];
    let stderr = '';

    proc.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    proc.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`FFmpeg PCM 解码失败 (code=${code}): ${stderr.slice(0, 300)}`));
        return;
      }
      const buf = Buffer.concat(chunks);
      const count = Math.floor(buf.byteLength / 4);
      const floats = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        floats[i] = buf.readFloatLE(i * 4);
      }
      resolve(floats);
    });
  });
}

/**
 * Deterministic, zero-LLM BGM rhythm analyzer:
 * Extracts BPM, beats[], downbeats[], and 1s energyCurve[] from PCM onset flux.
 */
export async function analyzeBgmFile(params: {
  asset: Asset;
  filePath: string;
  force?: boolean;
}): Promise<{ analysis: BgmBeatAnalysis; cacheHit: boolean }> {
  const hash = params.asset.contentHash || params.asset.id;
  if (!params.force) {
    const cached = getBgmAnalysisCache(hash);
    if (cached) {
      return {
        analysis: { ...cached, assetId: params.asset.id },
        cacheHit: true,
      };
    }
  }

  const sampleRate = 22050;
  const hopSamples = 220; // ~10ms hop -> ~100.227 fps
  const fps = sampleRate / hopSamples;

  const [samples, meta] = await Promise.all([
    decodeAudioToMonoPcm(params.filePath, sampleRate),
    probeMedia(params.filePath),
  ]);

  const durationSec = round3(meta.durationSec ?? samples.length / sampleRate);
  const numFrames = Math.floor(samples.length / hopSamples);
  if (numFrames < 20) {
    throw new Error('音频过短，无法进行节拍分析');
  }

  // 1. Short-time RMS per 10ms frame
  const rms = new Float32Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    let sumSq = 0;
    const base = f * hopSamples;
    for (let j = 0; j < hopSamples; j++) {
      const s = samples[base + j];
      sumSq += s * s;
    }
    rms[f] = Math.sqrt(sumSq / hopSamples);
  }

  // 2. Positive onset flux (first-order energy rise, local mean subtracted)
  const rawFlux = new Float32Array(numFrames);
  for (let f = 1; f < numFrames; f++) {
    const diff = rms[f] - rms[f - 1];
    rawFlux[f] = diff > 0 ? diff : 0;
  }
  const flux = new Float32Array(numFrames);
  const win = 10; // ±100ms local baseline
  for (let f = 0; f < numFrames; f++) {
    let sum = 0;
    let cnt = 0;
    const lo = Math.max(0, f - win);
    const hi = Math.min(numFrames - 1, f + win);
    for (let k = lo; k <= hi; k++) {
      sum += rawFlux[k];
      cnt++;
    }
    const val = rawFlux[f] - (sum / Math.max(1, cnt)) * 0.85;
    flux[f] = val > 0 ? val : 0;
  }

  // 3. Tempo estimation via autocorrelation across 70..170 BPM
  const minLag = Math.max(10, Math.floor((60 / 170) * fps));
  const maxLag = Math.min(Math.floor(numFrames / 3), Math.ceil((60 / 70) * fps));
  let bestLag = Math.round((60 / 120) * fps);
  let bestScore = -1;
  const scores = new Map<number, number>();

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    const limit = numFrames - lag;
    for (let i = 0; i < limit; i++) {
      corr += flux[i] * flux[i + lag];
    }
    corr /= Math.max(1, limit);
    const candBpm = (60 * fps) / lag;
    // Mild Gaussian preference around 115 BPM to avoid octave (half/double-time) errors
    const prior = Math.exp(-0.5 * Math.pow((candBpm - 115) / 38, 2));
    const weighted = corr * (0.7 + 0.3 * prior);
    scores.set(lag, weighted);
    if (weighted > bestScore) {
      bestScore = weighted;
      bestLag = lag;
    }
  }

  // Parabolic refinement around bestLag
  let refinedLag = bestLag;
  const sPrev = scores.get(bestLag - 1);
  const sCurr = scores.get(bestLag);
  const sNext = scores.get(bestLag + 1);
  if (sPrev !== undefined && sCurr !== undefined && sNext !== undefined) {
    const denom = sPrev - 2 * sCurr + sNext;
    if (Math.abs(denom) > 1e-12) {
      const shift = 0.5 * (sPrev - sNext) / denom;
      if (Math.abs(shift) <= 0.6) {
        refinedLag = bestLag + shift;
      }
    }
  }

  let bpm = (60 * fps) / refinedLag;
  // Snap to nearest 0.5 BPM if within 0.25 BPM (eliminates 10ms quantization jitter on steady tracks)
  const nearestHalf = Math.round(bpm * 2) / 2;
  if (Math.abs(bpm - nearestHalf) <= 0.25) {
    bpm = nearestHalf;
  } else {
    bpm = round2(bpm);
  }

  const beatPeriodSec = 60 / bpm;
  const beatPeriodFrames = beatPeriodSec * fps;

  // 4. Phase lock: find offset in [0, beatPeriodFrames) maximizing summed onset energy
  let bestPhase = 0;
  let bestPhaseScore = -1;
  const phaseSteps = Math.max(10, Math.round(beatPeriodFrames));
  for (let p = 0; p < phaseSteps; p++) {
    let score = 0;
    let count = 0;
    for (let pos = p; pos < numFrames; pos += beatPeriodFrames) {
      const idx = Math.round(pos);
      if (idx >= 0 && idx < numFrames) {
        // Small 3-frame neighborhood for onset width
        const local =
          (flux[Math.max(0, idx - 1)] ?? 0) * 0.5 +
          flux[idx] +
          (flux[Math.min(numFrames - 1, idx + 1)] ?? 0) * 0.5;
        score += local;
        count++;
      }
    }
    const avg = score / Math.max(1, count);
    if (avg > bestPhaseScore) {
      bestPhaseScore = avg;
      bestPhase = p;
    }
  }

  // Snap near-zero phase cleanly to 0.000s
  let startBeatSec = bestPhase / fps;
  if (startBeatSec < 0.025 || beatPeriodSec - startBeatSec < 0.025) {
    startBeatSec = 0;
  }

  // Generate beat grid with tiny local onset refinement (±25ms)
  const beats: number[] = [];
  const refineRadius = Math.max(1, Math.round(0.025 * fps));
  for (let t = startBeatSec; t <= durationSec - 0.01; t += beatPeriodSec) {
    const centerIdx = Math.round(t * fps);
    let peakIdx = centerIdx;
    let peakVal = flux[Math.min(numFrames - 1, Math.max(0, centerIdx))] ?? 0;
    for (let k = -refineRadius; k <= refineRadius; k++) {
      const idx = centerIdx + k;
      if (idx >= 0 && idx < numFrames && flux[idx] > peakVal * 1.15) {
        peakVal = flux[idx];
        peakIdx = idx;
      }
    }
    const snappedT = peakVal > 0 && Math.abs(peakIdx - centerIdx) <= 1 ? t : peakIdx / fps;
    beats.push(round3(Math.max(0, Math.min(durationSec, snappedT))));
  }

  // 5. Identify 4/4 downbeats by highest energy bar phase (0..3)
  let bestBarPhase = 0;
  let bestBarEnergy = -1;
  for (let m = 0; m < 4; m++) {
    let eSum = 0;
    let cnt = 0;
    for (let i = m; i < beats.length; i += 4) {
      const idx = Math.min(numFrames - 1, Math.round(beats[i] * fps));
      // Average RMS over 80ms following the beat
      let localRms = 0;
      const span = Math.min(8, numFrames - idx);
      for (let j = 0; j < span; j++) localRms += rms[idx + j];
      eSum += localRms / Math.max(1, span);
      cnt++;
    }
    const avg = eSum / Math.max(1, cnt);
    if (avg > bestBarEnergy) {
      bestBarEnergy = avg;
      bestBarPhase = m;
    }
  }
  const downbeats = beats.filter((_, idx) => idx % 4 === bestBarPhase);

  // 6. 1-second normalized energyCurve[]
  const totalSeconds = Math.max(1, Math.ceil(durationSec));
  const rawEnergy: number[] = [];
  let maxEnergy = 1e-6;
  for (let sec = 0; sec < totalSeconds; sec++) {
    const fStart = Math.floor(sec * fps);
    const fEnd = Math.min(numFrames, Math.floor((sec + 1) * fps));
    let sum = 0;
    let cnt = 0;
    for (let f = fStart; f < fEnd; f++) {
      sum += rms[f];
      cnt++;
    }
    const val = cnt > 0 ? sum / cnt : 0;
    rawEnergy.push(val);
    if (val > maxEnergy) maxEnergy = val;
  }
  const energyCurve = rawEnergy.map((v) => round3(v / maxEnergy));

  const analysis: BgmBeatAnalysis = {
    assetId: params.asset.id,
    contentHash: hash,
    durationSec,
    bpm,
    beats,
    downbeats,
    energyCurve,
    analyzedAt: new Date().toISOString(),
  };

  setBgmAnalysisCache(hash, analysis);
  return { analysis, cacheHit: false };
}
