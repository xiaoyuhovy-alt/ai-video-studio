import { Router } from 'express';
import { DEFAULT_AI_CONFIG } from '../config.js';
import { getSetting, setSetting } from '../db/database.js';
import { checkFfmpeg } from '../media/ffprobe.js';
import type { AppSettings, UpdateSettingsPayload, VisionMode } from '../../../shared/types.js';

export const settingsRouter = Router();

function maskApiKey(key: string): string {
  if (!key) return '';
  if (key.length <= 8) return '••••••••';
  return `${key.slice(0, 4)}••••••${key.slice(-4)}`;
}

async function buildSettingsResponse(): Promise<AppSettings> {
  const savedMode = getSetting('aiVisionMode');
  const aiVisionMode: VisionMode =
    savedMode === 'api' || savedMode === 'mock' ? savedMode : DEFAULT_AI_CONFIG.aiVisionMode;
  const aiBaseUrl = getSetting('aiBaseUrl') ?? DEFAULT_AI_CONFIG.aiBaseUrl;
  const aiApiKey = getSetting('aiApiKey') ?? DEFAULT_AI_CONFIG.aiApiKey;
  const aiDirectorModel = getSetting('aiDirectorModel') ?? DEFAULT_AI_CONFIG.aiDirectorModel;
  const aiVisionModel = getSetting('aiVisionModel') ?? DEFAULT_AI_CONFIG.aiVisionModel;
  const ff = await checkFfmpeg();

  return {
    aiVisionMode,
    aiBaseUrl,
    aiApiKeyMasked: maskApiKey(aiApiKey),
    hasApiKey: Boolean(aiApiKey),
    aiDirectorModel,
    aiVisionModel,
    ffmpegAvailable: ff.available,
    ffmpegVersion: ff.version,
  };
}

settingsRouter.get('/', async (_req, res) => {
  res.json({ settings: await buildSettingsResponse() });
});

settingsRouter.put('/', async (req, res) => {
  const body = req.body as UpdateSettingsPayload;
  if (body.aiVisionMode === 'mock' || body.aiVisionMode === 'api') {
    setSetting('aiVisionMode', body.aiVisionMode);
  }
  if (body.aiBaseUrl !== undefined) {
    setSetting('aiBaseUrl', body.aiBaseUrl.trim() || DEFAULT_AI_CONFIG.aiBaseUrl);
  }
  if (body.aiApiKey !== undefined && body.aiApiKey.trim() !== '') {
    setSetting('aiApiKey', body.aiApiKey.trim());
  }
  if (body.aiDirectorModel !== undefined) {
    setSetting('aiDirectorModel', body.aiDirectorModel.trim() || DEFAULT_AI_CONFIG.aiDirectorModel);
  }
  if (body.aiVisionModel !== undefined) {
    setSetting('aiVisionModel', body.aiVisionModel.trim() || DEFAULT_AI_CONFIG.aiVisionModel);
  }
  res.json({ settings: await buildSettingsResponse() });
});
