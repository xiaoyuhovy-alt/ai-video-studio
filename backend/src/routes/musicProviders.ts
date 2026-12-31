import { Router } from 'express';
import { getProject } from '../db/database.js';
import { EpidemicSoundProvider } from '../music/providers/epidemicSoundProvider.js';
import type { MusicSearchQuery } from '../music/providers/types.js';

export const musicProvidersRouter = Router();

/**
 * Minimal backend-only POC route for Epidemic Sound search verification.
 * Never returns or logs API keys; fails safely when EPIDEMIC_SOUND_API_KEY is not configured.
 */
musicProvidersRouter.post('/projects/:projectId/music/providers/epidemic/search', async (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: '项目不存在' });
    return;
  }

  const provider = new EpidemicSoundProvider();
  const status = provider.getSafeStatus();
  console.log(`[Phase 4B-2A] Epidemic API configured: ${status.configured}`);

  if (!status.configured) {
    res.status(400).json({
      error: 'EPIDEMIC_SOUND_API_KEY 未配置，无法发起真实 Epidemic Sound API 搜索',
      configured: false,
    });
    return;
  }

  try {
    const body = (req.body || {}) as MusicSearchQuery;
    const tracks = await provider.search({
      term: body.term,
      genres: Array.isArray(body.genres) ? body.genres : undefined,
      moods: Array.isArray(body.moods) ? body.moods : undefined,
      bpmMin: typeof body.bpmMin === 'number' ? body.bpmMin : undefined,
      bpmMax: typeof body.bpmMax === 'number' ? body.bpmMax : undefined,
      vocalPreference: body.vocalPreference,
      limit: typeof body.limit === 'number' ? body.limit : 10,
      offset: typeof body.offset === 'number' ? body.offset : 0,
    });

    const rightsSample = tracks[0] ? await provider.getRights(tracks[0].id) : null;
    res.json({
      providerId: provider.providerId,
      configured: true,
      count: tracks.length,
      tracks,
      rightsSample,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(502).json({ error: msg });
  }
});
