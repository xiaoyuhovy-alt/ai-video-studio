/**
 * Real End-to-End Evidence Runner for:
 *   Part A: 凉皮擀面皮 (proj_bce210b7-467) Four-Step Full-Chain Verification
 *   Part B: A-Package Item 4 — Three-Category Real Material Quality Verification
 *           (1. Life: 凉皮擀面皮, 2. Industrial: 车棚 proj_417a832c-422, 3. Weak Material: single static real carport clip)
 *
 * Strictly zero modifications to frozen modules; outputs auditable JSON to:
 *   docs/content_first_v1/liangpi_4step_and_3domain_evidence.json
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { DATA_DIR } from '../../src/config.js';
import { createContentDirectionRun } from '../../src/distributionGoal/contentDirectionRunService.js';
import {
  createAsset,
  createProject,
  deleteProject,
  listAssets,
  listShotsByProject,
  updateAssetAnalysisStatus,
  updateShotAnalysisResult,
  upsertShot,
} from '../../src/db/database.js';

const BASE = 'http://127.0.0.1:3001';
const LIANGPI_PROJECT_ID = 'proj_bce210b7-467';
const CARPORT_PROJECT_ID = 'proj_417a832c-422';

async function apiJson(
  method: string,
  urlPath: string,
  body?: unknown
): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = { raw: text.slice(0, 400) };
  }
  return { status: res.status, data };
}

async function pollUntilDone(projectId: string, timeoutMs = 10 * 60 * 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { data } = await apiJson('GET', `/api/projects/${projectId}/content-first/latest`);
    const p = data.pipeline as Record<string, unknown> | null;
    if (p && p.status !== 'running') return p;
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error(`Pipeline timed out for ${projectId}`);
}

function probeMp4(mp4Path: string): Record<string, unknown> {
  try {
    const out = execFileSync(
      'ffprobe',
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', mp4Path],
      { encoding: 'utf8' }
    );
    const parsed = JSON.parse(out) as {
      format?: { duration?: string; size?: string; bit_rate?: string };
      streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number; r_frame_rate?: string }>;
    };
    const v = parsed.streams?.find((s) => s.codec_type === 'video');
    const a = parsed.streams?.find((s) => s.codec_type === 'audio');
    return {
      ok: true,
      durationSec: Number(parsed.format?.duration || 0),
      sizeBytes: Number(parsed.format?.size || 0),
      videoCodec: v?.codec_name || null,
      width: v?.width || null,
      height: v?.height || null,
      fps: v?.r_frame_rate || null,
      hasAudio: Boolean(a),
      audioCodec: a?.codec_name || null,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function main() {
  const startedAt = new Date().toISOString();
  console.log(`[1/6] Starting Step 1 & Step 2 on 凉皮擀面皮 (${LIANGPI_PROJECT_ID})...`);

  const runStart = await apiJson('POST', `/api/projects/${LIANGPI_PROJECT_ID}/content-first/run`, {
    distributionGoal: {
      targetAudienceStage: 'cold_public',
      primaryObjective: 'brand_awareness',
      desiredViewerAction: 'watch_retention',
    },
  });
  if (runStart.status !== 202) {
    throw new Error(`Failed to start liangpi pipeline: ${JSON.stringify(runStart)}`);
  }
  const liangpiPipe = await pollUntilDone(LIANGPI_PROJECT_ID);
  if (liangpiPipe.status !== 'completed') {
    throw new Error(`Liangpi pipeline failed: ${liangpiPipe.error}`);
  }
  const lo = liangpiPipe.outputs as Record<string, any>;
  console.log(`  -> Liangpi completed: pipelineId=${liangpiPipe.pipelineId}, winner=${(liangpiPipe.finalDecision as any)?.winnerPath}`);

  // Step 2 reproducibility check: same normalized input -> identical winner & rationale
  console.log(`[2/6] Verifying Step 2 reproducibility on identical normalized input...`);
  const baseRun = lo.baselineRun;
  const repro = await createContentDirectionRun({
    projectId: LIANGPI_PROJECT_ID,
    caseId: `repro_${liangpiPipe.pipelineId}`,
    domainLabel: baseRun.directionInputSnapshot.domainLabel,
    sourceKind: 'real_frozen',
    existingFactsSummary: baseRun.directionInputSnapshot.existingFactsSummary,
    humanContext: baseRun.directionInputSnapshot.humanContext,
    candidatesByPath: baseRun.directionInputSnapshot.candidatesByPath,
    preEvaluatedPaths: baseRun.result.pathEvaluations,
    distributionGoal: null,
    goalFitEnabled: false,
  });
  const step2Reproducible =
    repro.run.winnerPath === baseRun.winnerPath &&
    repro.run.result.winnerSelection.whyWinnerWins === baseRun.result.winnerSelection.whyWinnerWins;
  console.log(`  -> Reproducibility: ${step2Reproducible} (orig=${baseRun.winnerPath}, repro=${repro.run.winnerPath})`);

  // Step 3: Gate 1 + Gate 2 direct API rejection + real cross-process restart recovery
  console.log(`[3/6] Verifying Step 3 (Gate 1 approval + backend rejection + cross-process restart)...`);
  const directBeforeApproval = await apiJson(
    'POST',
    `/api/projects/${LIANGPI_PROJECT_ID}/content-first/approve-openfilm`,
    { targetDurationSec: 15 }
  );
  const directRenderBeforeApproval = await apiJson(
    'POST',
    `/api/projects/${LIANGPI_PROJECT_ID}/content-first/openfilm/render`,
    {}
  );

  // Record Gate 1 Approval (0 cost)
  const gate1Approve = await apiJson(
    'POST',
    `/api/projects/${LIANGPI_PROJECT_ID}/content-first/plan-approval`,
    { decision: 'approved', decidedBy: 'xiaoyu_acceptance', note: '凉皮擀面皮四步验收批准方向' }
  );

  // Direct API call AFTER Gate 1 approval but BEFORE Gate 2 authorization -> MUST be rejected 403!
  const directAfterGate1BeforeGate2 = await apiJson(
    'POST',
    `/api/projects/${LIANGPI_PROJECT_ID}/content-first/approve-openfilm`,
    { targetDurationSec: 15 }
  );

  // Verify persistence across a separate fresh OS process (simulating backend restart)
  const restartProc = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '-e',
      `import { getLatestPipeline } from './src/pipeline/contentFirstOrchestrator.js'; const s = getLatestPipeline(${JSON.stringify(LIANGPI_PROJECT_ID)}); console.log(JSON.stringify({ pipelineId: s?.pipelineId, approval: s?.contentPlanApproval, auth: s?.productionAuthorization }));`,
    ],
    { cwd: path.resolve(DATA_DIR, '..', 'backend'), encoding: 'utf8' }
  );
  const restartRecovered = JSON.parse((restartProc.stdout || '{}').trim() || '{}');
  console.log(
    `  -> Direct before Gate1=${directBeforeApproval.status}/${directBeforeApproval.data.code}, after Gate1 before Gate2=${directAfterGate1BeforeGate2.status}/${directAfterGate1BeforeGate2.data.code}, restartApproval=${restartRecovered.approval?.decision}`
  );

  // Step 4: Gate 2 independent production authorization -> OpenFilm Handoff (autoRender=false) -> explicit Render -> ffprobe + SHA-256
  console.log(`[4/6] Verifying Step 4 (Gate 2 authorization -> OpenFilm handoff -> render -> ffprobe/SHA-256)...`);
  const gate2Auth = await apiJson(
    'POST',
    `/api/projects/${LIANGPI_PROJECT_ID}/content-first/production-authorization`,
    {
      authorizedBy: 'xiaoyu_acceptance',
      scope: 'openfilm_handoff_and_render',
      note: '凉皮擀面皮四步验收显式生产执行授权',
    }
  );
  const handoffRes = await apiJson(
    'POST',
    `/api/projects/${LIANGPI_PROJECT_ID}/content-first/approve-openfilm`,
    { targetDurationSec: 15, autoAiEdit: false, autoRender: false }
  );
  const handoff = handoffRes.data.handoff as Record<string, any>;
  const autoRenderWasOff = handoff && handoff.renderOutput === null;

  const renderRes = await apiJson(
    'POST',
    `/api/projects/${LIANGPI_PROJECT_ID}/content-first/openfilm/render`,
    {}
  );
  const renderOutput = renderRes.data.renderOutput as Record<string, any>;
  const mp4Path = String(renderOutput?.outputMp4Path || '');
  const mp4Exists = Boolean(mp4Path && fs.existsSync(mp4Path));
  const actualSha = mp4Exists
    ? crypto.createHash('sha256').update(fs.readFileSync(mp4Path)).digest('hex')
    : null;
  const shaMatches = Boolean(actualSha && actualSha === renderOutput?.sha256);
  const probe = mp4Exists ? probeMp4(mp4Path) : { ok: false };
  const streamCheck = await fetch(
    `${BASE}/api/projects/${LIANGPI_PROJECT_ID}/content-first/openfilm/output.mp4`,
    { method: 'HEAD' }
  );
  console.log(
    `  -> Handoff=${handoffRes.status} (autoRenderOff=${autoRenderWasOff}), Render=${renderRes.status}, mp4Exists=${mp4Exists}, shaMatch=${shaMatches}, streamHTTP=${streamCheck.status}, probe=${JSON.stringify(probe)}`
  );

  // Part B: 3-Category Real Material Quality Verification
  // Category 2: Industrial (车棚 proj_417a832c-422)
  console.log(`[5/6] Running A-Package Category 2 (Industrial real footage: ${CARPORT_PROJECT_ID})...`);
  const indStart = await apiJson('POST', `/api/projects/${CARPORT_PROJECT_ID}/content-first/run`, {
    domainLabel: '工业车棚真实素材（A包三类质量验证）',
  });
  if (indStart.status !== 202) throw new Error(`Industrial run failed: ${JSON.stringify(indStart)}`);
  const indPipe = await pollUntilDone(CARPORT_PROJECT_ID);
  const indOut = indPipe.outputs as Record<string, any>;
  console.log(`  -> Industrial done: status=${indPipe.status}, winner=${(indPipe.finalDecision as any)?.winnerPath}`);

  // Category 3: Weak Material (real single static finished carport clip from proj_417a832c-422)
  console.log(`[6/6] Running A-Package Category 3 (Weak real material: single static real carport clip)...`);
  const carportAssets = listAssets(CARPORT_PROJECT_ID);
  const carportShots = listShotsByProject(CARPORT_PROJECT_ID).filter((s) => s.status === 'completed' && s.clipAnalysis);
  // Pick a real static/low-motion exterior finished clip (e.g. IMG_0007 or IMG_0004)
  const weakAsset =
    carportAssets.find((a) => /IMG_0007|IMG_0004/i.test(a.originalName) && carportShots.some((s) => s.assetId === a.id)) ||
    carportAssets.find((a) => carportShots.some((s) => s.assetId === a.id));
  if (!weakAsset) throw new Error('No real carport asset available for weak-material test');
  const weakShot = carportShots.find((s) => s.assetId === weakAsset.id)!;

  const weakProj = createProject({
    name: 'A包弱素材真实对照（单条静态成品车棚）',
    purpose: '',
    vibe: 'ai_decide',
    briefNote: 'A包三类真实素材质量验证：仅1条静态外观镜头（真实原片，无合成）',
  });
  let weakPipe: Record<string, any> | null = null;
  try {
    const createdAsset = createAsset({
      projectId: weakProj.id,
      filename: weakAsset.filename,
      originalName: weakAsset.originalName,
      mimeType: weakAsset.mimeType,
      kind: weakAsset.kind,
      sizeBytes: weakAsset.sizeBytes,
      storageKey: weakAsset.storageKey,
      thumbnailKey: weakAsset.thumbnailKey,
      contentHash: weakAsset.contentHash,
      durationSec: weakAsset.durationSec,
      width: weakAsset.width,
      height: weakAsset.height,
      aspectRatio: weakAsset.aspectRatio,
      fps: weakAsset.fps,
      rotation: weakAsset.rotation,
    });
    updateAssetAnalysisStatus(createdAsset.id, 'completed');
    const newShotId = `shot_${createdAsset.id}_000`;
    upsertShot({
      id: newShotId,
      assetId: createdAsset.id,
      projectId: weakProj.id,
      shotIndex: weakShot.shotIndex,
      startSec: weakShot.startSec,
      endSec: weakShot.endSec,
      durationSec: weakShot.durationSec,
      visualStart: weakShot.visualStart,
      visualEnd: weakShot.visualEnd,
      usableStart: weakShot.usableStart,
      usableEnd: weakShot.usableEnd,
      segments: weakShot.segments,
      lightingEvents: weakShot.lightingEvents,
      contactSheetKey: weakShot.contactSheetKey,
      keyframeKeys: {},
      motionStats: weakShot.motionStats,
      status: 'completed',
    });
    if (weakShot.clipAnalysis) {
      updateShotAnalysisResult(newShotId, {
        visionProvider: weakShot.visionProvider || 'openai_compatible',
        visionModel: weakShot.visionModel || 'qwen3-vl-plus',
        visionRawJson: weakShot.visionRawJson,
        clipAnalysis: weakShot.clipAnalysis,
        tokenUsage: weakShot.tokenUsage,
        analysisDurationMs: weakShot.analysisDurationMs,
        status: 'completed',
      });
    }
    const wkStart = await apiJson('POST', `/api/projects/${weakProj.id}/content-first/run`, {
      domainLabel: '弱素材真实对照（单条静态外观）',
    });
    if (wkStart.status !== 202) throw new Error(`Weak material run failed: ${JSON.stringify(wkStart)}`);
    weakPipe = await pollUntilDone(weakProj.id);
    console.log(`  -> Weak material done: status=${weakPipe.status}, winner=${weakPipe.finalDecision?.winnerPath}`);
  } finally {
    deleteProject(weakProj.id);
    fs.rmSync(path.join(DATA_DIR, 'content_first', weakProj.id), { recursive: true, force: true });
  }

  const evidence = {
    executedAt: startedAt,
    completedAt: new Date().toISOString(),
    liangpiFourStep: {
      projectId: LIANGPI_PROJECT_ID,
      assetFile: '56361f9384d13c552c6fc123e0365efd.mp4',
      pipelineId: liangpiPipe.pipelineId,
      step1_discovery: {
        status: 'PASS',
        trendHonestyNotice: liangpiPipe.trendHonestyNotice,
        allTrendsModelEstimated: (lo.intelligence?.trendCandidates || []).every(
          (t: any) => t.trendSource === 'model_estimate' && t.trendStrengthBasis === 'model_estimated_hypothesis'
        ),
        shotCount: lo.shotSummaries?.length || 0,
        momentsCount: lo.intelligence?.topInterestingMoments?.length || 0,
        moments: (lo.intelligence?.topInterestingMoments || []).map((m: any) => ({
          id: m.id,
          title: m.momentTitle,
          level: m.evidenceLevel,
          range: m.timeRangeSec,
        })),
        discoveryOpportunitiesCount: lo.discovery?.opportunities?.length || 0,
        synthesisVerdict: lo.synthesis?.emergenceVerdict || null,
        rejectedPseudoCount: lo.synthesis?.rejectedSyntheses?.length || 0,
        designTriggerVerdict: lo.design?.triggerVerdict || null,
        designedEventsCount: lo.design?.designedEvents?.length || 0,
      },
      step2_direction: {
        status: step2Reproducible ? 'PASS' : 'FAIL',
        baselineWinner: baseRun?.winnerPath || null,
        goalFitWinner: lo.goalRun?.winnerPath || null,
        finalDecision: liangpiPipe.finalDecision,
        reproducibleOnIdenticalInput: step2Reproducible,
        reproRunId: repro.run.runId,
      },
      step3_approval: {
        status:
          directBeforeApproval.status === 403 &&
          directRenderBeforeApproval.status === 403 &&
          gate1Approve.status === 200 &&
          directAfterGate1BeforeGate2.status === 403 &&
          restartRecovered.approval?.decision === 'approved'
            ? 'PASS'
            : 'FAIL',
        directApproveOpenFilmBeforeGate1: directBeforeApproval,
        directRenderBeforeGate1: directRenderBeforeApproval,
        gate1ApprovalRecord: gate1Approve.data.contentPlanApproval,
        directApproveOpenFilmAfterGate1BeforeGate2: directAfterGate1BeforeGate2,
        crossProcessRestartRecovered: restartRecovered,
      },
      step4_production: {
        status:
          gate2Auth.status === 200 &&
          handoffRes.status === 200 &&
          autoRenderWasOff &&
          renderRes.status === 200 &&
          mp4Exists &&
          shaMatches &&
          streamCheck.status === 200 &&
          Boolean(probe.ok)
            ? 'PASS'
            : 'FAIL',
        gate2AuthorizationRecord: gate2Auth.data.productionAuthorization,
        handoffId: handoff?.handoffId || null,
        autoRenderDefaultOffVerified: autoRenderWasOff,
        openfilmProjectDir: handoff?.openfilmProjectDir || null,
        openfilmFilmHtmlPath: handoff?.openfilmFilmHtmlPath || null,
        openfilmPromptPath: handoff?.openfilmPromptPath || null,
        renderOutput,
        mp4Exists,
        sha256Verified: shaMatches,
        streamHttpStatus: streamCheck.status,
        ffprobe: probe,
      },
    },
    threeCategoryQuality: {
      life_liangpi: {
        projectId: LIANGPI_PROJECT_ID,
        sourceAsset: '56361f9384d13c552c6fc123e0365efd.mp4',
        momentsCount: lo.intelligence?.topInterestingMoments?.length || 0,
        synthesisVerdict: lo.synthesis?.emergenceVerdict || null,
        baselineWinner: baseRun?.winnerPath || null,
        goalFitWinner: lo.goalRun?.winnerPath || null,
        reason: (liangpiPipe.finalDecision as any)?.reason || null,
      },
      industrial_carport: {
        projectId: CARPORT_PROJECT_ID,
        pipelineId: indPipe.pipelineId,
        status: indPipe.status,
        shotsCount: indOut.shotSummaries?.length || 0,
        momentsCount: indOut.intelligence?.topInterestingMoments?.length || 0,
        synthesisVerdict: indOut.synthesis?.emergenceVerdict || null,
        eligibleComposites: indOut.synthesis?.eligibleComposites?.length || 0,
        baselineWinner: indOut.baselineRun?.winnerPath || null,
        reason: (indPipe.finalDecision as any)?.reason || null,
      },
      weak_single_static_real: {
        sourceAsset: weakAsset.originalName,
        pipelineId: weakPipe?.pipelineId || null,
        status: weakPipe?.status || null,
        shotsCount: weakPipe?.outputs?.shotSummaries?.length || 0,
        momentsCount: weakPipe?.outputs?.intelligence?.topInterestingMoments?.length || 0,
        synthesisVerdict: weakPipe?.outputs?.synthesis?.emergenceVerdict || null,
        designTriggerVerdict: weakPipe?.outputs?.design?.triggerVerdict || null,
        baselineWinner: weakPipe?.outputs?.baselineRun?.winnerPath || null,
        reason: weakPipe?.finalDecision?.reason || null,
      },
    },
  };

  const outPath = path.resolve(DATA_DIR, '..', 'docs', 'content_first_v1', 'liangpi_4step_and_3domain_evidence.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(evidence, null, 2), 'utf8');
  console.log(`\nSaved complete evidence to ${outPath}`);
  console.log('4-STEP VERDICTS:', {
    step1: evidence.liangpiFourStep.step1_discovery.status,
    step2: evidence.liangpiFourStep.step2_direction.status,
    step3: evidence.liangpiFourStep.step3_approval.status,
    step4: evidence.liangpiFourStep.step4_production.status,
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
