import path from 'node:path';
import { UPLOAD_TMP_DIR } from '../config.js';
import {
  getEditPlan,
  getRenderRecord,
  listAssets,
  updateRenderRecord,
} from '../db/database.js';
import { jobQueue } from '../queue/jobQueue.js';
import { storage } from '../storage/storage.js';
import { compileAndRenderEditPlan } from './renderCompiler.js';
import type { Asset } from '../../../shared/types.js';

export async function runRenderJob(
  renderId: string,
  onProgress?: (pct: number) => void
): Promise<{ renderId: string; status: string; passed: boolean }> {
  const render = getRenderRecord(renderId);
  if (!render) {
    throw new Error(`渲染记录不存在: ${renderId}`);
  }

  const plan = getEditPlan(render.planId);
  if (!plan) {
    updateRenderRecord(renderId, { status: 'failed', error: '对应的 EditPlan 不存在' });
    throw new Error(`EditPlan 不存在: ${render.planId}`);
  }

  updateRenderRecord(renderId, { status: 'rendering', error: null });
  onProgress?.(5);

  const assets = listAssets(render.projectId);
  const assetMap = new Map<string, { asset: Asset; absolutePath: string }>();
  for (const asset of assets) {
    // Always render from untouched original source media (NOT 720p proxy)
    assetMap.set(asset.id, {
      asset,
      absolutePath: storage.getAbsolutePath(asset.storageKey),
    });
  }

  const outputKey = path.posix.join(render.projectId, 'renders', `${render.id}.mp4`);
  const outputPath = storage.getAbsolutePath(outputKey);
  const workDir = path.join(UPLOAD_TMP_DIR, `render_${render.id}`);

  try {
    const { renderDurationMs, validationReport } = await compileAndRenderEditPlan({
      plan,
      assetMap,
      target: {
        width: render.targetWidth,
        height: render.targetHeight,
        fps: render.targetFps,
      },
      workDir,
      outputPath,
      onProgress,
    });

    const failedChecks = validationReport.checks.filter((c) => c.status === 'FAIL');
    const finalStatus = validationReport.passed ? 'completed' : 'failed';
    const failMsg =
      failedChecks.length > 0
        ? `Post-Render 校验未通过: ${failedChecks.map((c) => `${c.name}(${c.detail})`).join('; ')}`
        : null;

    updateRenderRecord(renderId, {
      status: finalStatus,
      outputKey: validationReport.exists ? outputKey : null,
      actualDuration: validationReport.actualDurationSec,
      renderDurationMs,
      validationReport,
      error: failMsg,
    });

    return {
      renderId,
      status: finalStatus,
      passed: validationReport.passed,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    updateRenderRecord(renderId, {
      status: 'failed',
      error: msg,
    });
    throw err;
  }
}

export function registerRenderWorker(): void {
  jobQueue.registerHandler('render', async (job, updateProgress) => {
    const renderId = String(job.payload.renderId || '');
    if (!renderId) {
      throw new Error('缺少 renderId');
    }
    return runRenderJob(renderId, updateProgress);
  });
}
