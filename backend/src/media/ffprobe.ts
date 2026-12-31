import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AssetKind } from '../../../shared/types.js';

const execFileAsync = promisify(execFile);

export interface MediaMetadata {
  durationSec: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  codec: string | null;
  hasAudio: boolean;
  audioCodec: string | null;
  rotation: number;
  colorSpace: string | null;
  colorTransfer: string | null;
  colorPrimaries: string | null;
  isHdr: boolean;
}

function parseFrameRate(rate?: string): number | null {
  if (!rate || rate === '0/0') return null;
  const parts = rate.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (den > 0 && Number.isFinite(num / den)) {
      return Math.round((num / den) * 100) / 100;
    }
  }
  const n = Number(rate);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

function normalizeRotation(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  const mod = ((Math.round(n) % 360) + 360) % 360;
  return mod;
}

let cachedFfmpegCheck: { available: boolean; version: string | null } | null = null;

export async function checkFfmpeg(): Promise<{ available: boolean; version: string | null }> {
  if (cachedFfmpegCheck) return cachedFfmpegCheck;
  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-version'], { timeout: 5000 });
    const firstLine = stdout.split(/\r?\n/)[0]?.trim() || 'ffmpeg available';
    cachedFfmpegCheck = { available: true, version: firstLine };
  } catch {
    cachedFfmpegCheck = { available: false, version: null };
  }
  return cachedFfmpegCheck;
}

export async function computeFileHash(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export async function probeMedia(filePath: string): Promise<MediaMetadata> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { timeout: 15000, maxBuffer: 4 * 1024 * 1024 }
    );
    const data = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        avg_frame_rate?: string;
        r_frame_rate?: string;
        color_space?: string;
        color_transfer?: string;
        color_primaries?: string;
        tags?: Record<string, string>;
        side_data_list?: Array<{ rotation?: number | string }>;
      }>;
    };

    const streams = data.streams ?? [];
    const videoStream = streams.find((s) => s.codec_type === 'video');
    const audioStream = streams.find((s) => s.codec_type === 'audio');

    const rawDuration = data.format?.duration ? Number(data.format.duration) : null;
    const durationSec =
      rawDuration !== null && Number.isFinite(rawDuration) && rawDuration > 0
        ? Math.round(rawDuration * 100) / 100
        : null;

    let rotation = 0;
    if (videoStream?.tags?.rotate !== undefined) {
      rotation = normalizeRotation(videoStream.tags.rotate);
    } else if (videoStream?.side_data_list) {
      const dm = videoStream.side_data_list.find((sd) => sd.rotation !== undefined);
      if (dm?.rotation !== undefined) {
        rotation = normalizeRotation(dm.rotation);
      }
    }

    const colorSpace = videoStream?.color_space ?? null;
    const colorTransfer = videoStream?.color_transfer ?? null;
    const colorPrimaries = videoStream?.color_primaries ?? null;
    const isHdr = Boolean(
      colorTransfer === 'smpte2084' ||
        colorTransfer === 'arib-std-b67' ||
        colorPrimaries === 'bt2020' ||
        colorSpace === 'bt2020nc' ||
        colorSpace === 'bt2020c'
    );

    return {
      durationSec,
      width: videoStream?.width ?? null,
      height: videoStream?.height ?? null,
      fps: parseFrameRate(videoStream?.avg_frame_rate) ?? parseFrameRate(videoStream?.r_frame_rate),
      codec: videoStream?.codec_name ?? audioStream?.codec_name ?? null,
      hasAudio: Boolean(audioStream),
      audioCodec: audioStream?.codec_name ?? null,
      rotation,
      colorSpace,
      colorTransfer,
      colorPrimaries,
      isHdr,
    };
  } catch {
    return {
      durationSec: null,
      width: null,
      height: null,
      fps: null,
      codec: null,
      hasAudio: false,
      audioCodec: null,
      rotation: 0,
      colorSpace: null,
      colorTransfer: null,
      colorPrimaries: null,
      isHdr: false,
    };
  }
}

export async function generateThumbnail(
  inputPath: string,
  outputPath: string,
  kind: AssetKind,
  durationSec: number | null
): Promise<boolean> {
  if (kind === 'audio') return false;
  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });

  const args: string[] = ['-y'];
  if (kind === 'video') {
    const seekSec = durationSec && durationSec > 1 ? Math.min(1.5, durationSec * 0.25) : 0;
    if (seekSec > 0) {
      args.push('-ss', seekSec.toFixed(2));
    }
    args.push('-i', inputPath, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', outputPath);
  } else {
    args.push('-i', inputPath, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', outputPath);
  }

  try {
    await execFileAsync('ffmpeg', args, { timeout: 20000 });
    return fs.existsSync(outputPath);
  } catch {
    return false;
  }
}
