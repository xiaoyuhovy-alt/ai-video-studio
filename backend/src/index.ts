import express from 'express';
import cors from 'cors';
import { PORT } from './config.js';
import { projectsRouter } from './routes/projects.js';
import { assetsRouter } from './routes/assets.js';
import { settingsRouter } from './routes/settings.js';
import { analysisRouter } from './routes/analysis.js';
import { directorRouter } from './routes/director.js';
import { rendersRouter } from './routes/renders.js';
import { audioRouter } from './routes/audio.js';
import { musicRouter } from './routes/music.js';
import { musicProvidersRouter } from './routes/musicProviders.js';
import { contentDirectorRouter } from './routes/contentDirector.js';
import { contentDirectionRunsRouter } from './routes/contentDirectionRuns.js';
import { contentFirstRouter } from './routes/contentFirst.js';
import { contentIntelligenceRouter } from './routes/contentIntelligence.js';
import { contentStrategyRouter } from './routes/contentStrategy.js';
import { editDirectorRouter } from './routes/editDirector.js';
import { checkFfmpeg } from './media/ffprobe.js';
import { registerAnalysisWorker } from './analysis/analysisWorker.js';
import { registerRenderWorker } from './render/renderWorker.js';

registerAnalysisWorker();
registerRenderWorker();

const app = express();

app.use(cors());
app.use(express.json({ limit: '10mb' }));

app.get('/api/health', async (_req, res) => {
  const ff = await checkFfmpeg();
  res.json({
    ok: true,
    service: 'ai-video-studio-backend',
    ffmpeg: ff,
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/projects', projectsRouter);
app.use('/api', assetsRouter);
app.use('/api', analysisRouter);
app.use('/api', directorRouter);
app.use('/api', rendersRouter);
app.use('/api', audioRouter);
app.use('/api', musicRouter);
app.use('/api', musicProvidersRouter);
app.use('/api', contentDirectorRouter);
app.use('/api', contentDirectionRunsRouter);
app.use('/api', contentFirstRouter);
app.use('/api', contentIntelligenceRouter);
app.use('/api', contentStrategyRouter);
app.use('/api', editDirectorRouter);
app.use('/api/settings', settingsRouter);

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[API Error]', err);
  const message = err instanceof Error ? err.message : 'Internal server error';
  res.status(500).json({ error: message });
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`[AI Video Studio API] listening on http://127.0.0.1:${PORT}`);
});
