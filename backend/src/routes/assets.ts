import { Router } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { UPLOAD_TMP_DIR } from '../config.js';
import {
  createAsset,
  deleteAsset,
  getAsset,
  getProject,
  getShot,
  getShotKeyframeKeys,
  listAssets,
  listShotsByAsset,
} from '../db/database.js';
import { storage } from '../storage/storage.js';
import { computeFileHash, generateThumbnail, probeMedia } from '../media/ffprobe.js';
import type { Asset, AssetKind } from '../../../shared/types.js';

export const assetsRouter = Router();

const ALLOWED_EXTENSIONS: Record<string, { kind: AssetKind; mime: string }> = {
  '.mp4': { kind: 'video', mime: 'video/mp4' },
  '.mov': { kind: 'video', mime: 'video/quicktime' },
  '.webm': { kind: 'video', mime: 'video/webm' },
  '.jpg': { kind: 'image', mime: 'image/jpeg' },
  '.jpeg': { kind: 'image', mime: 'image/jpeg' },
  '.png': { kind: 'image', mime: 'image/png' },
  '.wav': { kind: 'audio', mime: 'audio/wav' },
  '.mp3': { kind: 'audio', mime: 'audio/mpeg' },
};

function decodeOriginalName(raw: string): string {
  try {
    const decoded = Buffer.from(raw, 'latin1').toString('utf8');
    if (!decoded.includes('\uFFFD')) {
      return decoded;
    }
  } catch {
    // Fallback
  }
  return raw;
}

function streamFileWithRange(
  req: { headers: { range?: string } },
  res: import('express').Response,
  filePath: string,
  mimeType: string
): void {
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;

  if (range) {
    const match = /bytes=(\d+)-(\d*)/.exec(range);
    if (!match) {
      res.status(416).end();
      return;
    }
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
    if (start >= fileSize || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': mimeType,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': fileSize,
      'Content-Type': mimeType,
    });
    fs.createReadStream(filePath).pipe(res);
  }
}

const upload = multer({
  dest: UPLOAD_TMP_DIR,
  limits: {
    fileSize: 2 * 1024 * 1024 * 1024,
    files: 50,
  },
});

assetsRouter.get('/projects/:projectId/assets', (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }
  res.json({ assets: listAssets(project.id) });
});

assetsRouter.post('/projects/:projectId/assets', upload.array('files', 50), async (req, res) => {
  const project = getProject(String(req.params.projectId));
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }

  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (files.length === 0) {
    res.status(400).json({ error: '请至少选择一个素材文件' });
    return;
  }

  const created: Asset[] = [];
  const rejected: Array<{ name: string; reason: string }> = [];

  for (const file of files) {
    const originalName = decodeOriginalName(file.originalname);
    const ext = path.extname(originalName).toLowerCase();
    const spec = ALLOWED_EXTENSIONS[ext];

    if (!spec) {
      await fs.promises.unlink(file.path).catch(() => {});
      rejected.push({ name: originalName, reason: `不支持的文件格式 (${ext || 'unknown'})` });
      continue;
    }

    const assetId = `clip_${crypto.randomUUID().slice(0, 10)}`;
    const storedFilename = `${assetId}${ext}`;
    const storageKey = path.posix.join(project.id, 'media', storedFilename);

    await storage.saveFromPath(file.path, storageKey);
    const fullMediaPath = storage.getAbsolutePath(storageKey);

    const [meta, contentHash] = await Promise.all([
      probeMedia(fullMediaPath),
      computeFileHash(fullMediaPath),
    ]);

    let thumbnailKey: string | null = null;
    if (spec.kind === 'video' || spec.kind === 'image') {
      const candidateThumbKey = path.posix.join(project.id, 'thumbs', `${assetId}.jpg`);
      const thumbPath = storage.getAbsolutePath(candidateThumbKey);
      const ok = await generateThumbnail(fullMediaPath, thumbPath, spec.kind, meta.durationSec);
      if (ok) {
        thumbnailKey = candidateThumbKey;
      }
    }

    const asset = createAsset({
      id: assetId,
      projectId: project.id,
      filename: storedFilename,
      originalName,
      mimeType: file.mimetype && file.mimetype !== 'application/octet-stream' ? file.mimetype : spec.mime,
      kind: spec.kind,
      sizeBytes: file.size,
      storageKey,
      thumbnailKey,
      contentHash,
      durationSec: meta.durationSec,
      width: meta.width,
      height: meta.height,
      fps: meta.fps,
      codec: meta.codec,
      hasAudio: meta.hasAudio,
      audioCodec: meta.audioCodec,
      rotation: meta.rotation,
      colorSpace: meta.colorSpace,
      colorTransfer: meta.colorTransfer,
      colorPrimaries: meta.colorPrimaries,
      isHdr: meta.isHdr,
      proxyKey: null,
      proxyWidth: null,
      proxyHeight: null,
      proxyFps: null,
      analysisStatus: 'pending',
    });

    created.push(asset);
  }

  res.status(201).json({ assets: created, rejected });
});

assetsRouter.get('/assets/:assetId/media', (req, res) => {
  const asset = getAsset(req.params.assetId);
  if (!asset || !storage.exists(asset.storageKey)) {
    res.status(404).json({ error: '素材文件不存在' });
    return;
  }
  streamFileWithRange(req, res, storage.getAbsolutePath(asset.storageKey), asset.mimeType);
});

assetsRouter.get('/assets/:assetId/proxy', (req, res) => {
  const asset = getAsset(req.params.assetId);
  if (!asset || !asset.proxyKey || !storage.exists(asset.proxyKey)) {
    res.status(404).json({ error: '代理视频尚未生成' });
    return;
  }
  streamFileWithRange(req, res, storage.getAbsolutePath(asset.proxyKey), 'video/mp4');
});

assetsRouter.get('/assets/:assetId/thumbnail', (req, res) => {
  const asset = getAsset(req.params.assetId);
  if (!asset || !asset.thumbnailKey || !storage.exists(asset.thumbnailKey)) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  fs.createReadStream(storage.getAbsolutePath(asset.thumbnailKey)).pipe(res);
});

assetsRouter.get('/shots/:shotId/contact-sheet', (req, res) => {
  const shot = getShot(req.params.shotId);
  if (!shot || !shot.contactSheetKey || !storage.exists(shot.contactSheetKey)) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  fs.createReadStream(storage.getAbsolutePath(shot.contactSheetKey)).pipe(res);
});

assetsRouter.get('/shots/:shotId/frame/:pos', (req, res) => {
  const pos = req.params.pos;
  if (pos !== 'start' && pos !== 'mid' && pos !== 'end') {
    res.status(400).end();
    return;
  }
  const keys = getShotKeyframeKeys(req.params.shotId);
  const key = keys?.[pos];
  if (!key || !storage.exists(key)) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  fs.createReadStream(storage.getAbsolutePath(key)).pipe(res);
});

assetsRouter.delete('/assets/:assetId', async (req, res) => {
  const shots = listShotsByAsset(req.params.assetId);
  const keyframeKeysToDelete: string[] = [];
  for (const s of shots) {
    const kf = getShotKeyframeKeys(s.id);
    if (kf?.start) keyframeKeysToDelete.push(kf.start);
    if (kf?.mid) keyframeKeysToDelete.push(kf.mid);
    if (kf?.end) keyframeKeysToDelete.push(kf.end);
  }
  const removed = deleteAsset(req.params.assetId);
  if (!removed) {
    res.status(404).json({ error: '素材不存在' });
    return;
  }
  await storage.delete(removed.storageKey);
  if (removed.thumbnailKey) await storage.delete(removed.thumbnailKey);
  if (removed.proxyKey) await storage.delete(removed.proxyKey);
  for (const s of shots) {
    if (s.contactSheetKey) await storage.delete(s.contactSheetKey);
  }
  for (const k of keyframeKeysToDelete) {
    await storage.delete(k);
  }
  res.json({ ok: true });
});
