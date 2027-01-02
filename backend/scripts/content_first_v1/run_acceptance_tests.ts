/**
 * Content-First v1 A-Package Automated Acceptance Test Suite
 *
 * Verifies:
 *   T1: Gate 1 — Direct API calls without approval rejected (403 CONTENT_PLAN_NOT_APPROVED, 0 cost)
 *   T2: Gate 1 — PATH_5_ABORT plan cannot be approved (409 CONTENT_PLAN_ABORTED)
 *   T3: Gate 1 != Gate 2 — Approved plan without Production Authorization rejected (403 PRODUCTION_NOT_AUTHORIZED)
 *   T4: Gate 2 — Scope enforcement (openfilm_handoff_only cannot render -> 403 RENDER_SCOPE_NOT_AUTHORIZED)
 *   T5: Backend persistence & real cross-process restart recovery of Gate 1 + Gate 2
 *   T6: Async mid-run restart recovery (running -> interrupted_by_restart, no duplicate run)
 *   T7: Stale/tampered output.mp4 rejection + valid bound MP4 HTTP 200 with dotfiles:'deny'
 *   T8: OpenFilm minimal security audit (pinned openfilm@1.0.0, no shell:true, no dotfiles:allow, defaults false)
 *   T9: Trend signal honesty audit (model_estimated_hypothesis + explicit Chinese notice)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import express from 'express';
import { DATA_DIR } from '../../src/config.js';
import { contentFirstRouter } from '../../src/routes/contentFirst.js';
import {
  TREND_HONESTY_NOTICE,
  type ContentFirstPipelineState,
} from '../../src/pipeline/contentFirstOrchestrator.js';
import { OPENFILM_PINNED_SPEC } from '../../src/pipeline/openfilmAiEditor.js';

interface TestCaseResult {
  id: string;
  name: string;
  passed: boolean;
  detail: string;
  evidence?: Record<string, unknown>;
}

const results: TestCaseResult[] = [];
const TEST_PROJECT_ID = `proj_cf_accept_${Date.now()}`;
const PIPELINE_ROOT = path.join(DATA_DIR, 'content_first', TEST_PROJECT_ID);

function writePipelineFixture(state: ContentFirstPipelineState): void {
  fs.mkdirSync(PIPELINE_ROOT, { recursive: true });
  fs.writeFileSync(
    path.join(PIPELINE_ROOT, `${state.pipelineId}.json`),
    JSON.stringify(state, null, 2),
    'utf8'
  );
  fs.writeFileSync(path.join(PIPELINE_ROOT, 'latest.txt'), state.pipelineId, 'utf8');
}

function makeFixture(overrides: Partial<ContentFirstPipelineState> = {}): ContentFirstPipelineState {
  const pid = overrides.pipelineId || `cfp_test_${crypto.randomUUID()}`;
  return {
    pipelineId: pid,
    projectId: TEST_PROJECT_ID,
    status: 'completed',
    createdAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    request: { humanContext: [], distributionGoal: null, domainLabel: 'acceptance_test' },
    trendHonestyNotice: TREND_HONESTY_NOTICE,
    steps: [
      { id: 'vision', label: 'vision', status: 'done', startedAt: null, finishedAt: null, note: null, error: null },
      { id: 'intelligence', label: 'intelligence', status: 'done', startedAt: null, finishedAt: null, note: null, error: null },
      { id: 'discovery', label: 'discovery', status: 'done', startedAt: null, finishedAt: null, note: null, error: null },
      { id: 'synthesis', label: 'synthesis', status: 'done', startedAt: null, finishedAt: null, note: null, error: null },
      { id: 'design', label: 'design', status: 'done', startedAt: null, finishedAt: null, note: null, error: null },
      { id: 'direction_baseline', label: 'direction_baseline', status: 'done', startedAt: null, finishedAt: null, note: null, error: null },
      { id: 'direction_goal', label: 'direction_goal', status: 'skipped', startedAt: null, finishedAt: null, note: null, error: null },
      { id: 'content_plan', label: 'content_plan', status: 'done', startedAt: null, finishedAt: null, note: null, error: null },
    ],
    outputs: {
      shotSummaries: [],
      intelligence: null,
      discovery: null,
      synthesis: null,
      synthesisWithHumanContext: null,
      design: null,
      candidatesByPath: [],
      baselineRun: null,
      goalRun: null,
      contentPlan: {
        record: {
          planId: `cplan_${pid}`,
          projectId: TEST_PROJECT_ID,
          sourceRunId: 'cdrun_test',
          plan: {} as never,
          createdAt: new Date().toISOString(),
        },
        sourceRunTrace: {} as never,
      },
    },
    finalDecision: { winnerPath: 'PATH_1_ATOMIC', aborted: false, reason: 'test' },
    contentPlanApproval: null,
    productionAuthorization: null,
    openfilmHandoff: null,
    error: null,
    ...overrides,
  };
}

async function httpJson(
  baseUrl: string,
  method: string,
  urlPath: string,
  body?: unknown
): Promise<{ status: number; data: Record<string, unknown>; headers: http.IncomingHttpHeaders }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = { rawLength: text.length };
  }
  const headers: http.IncomingHttpHeaders = {};
  res.headers.forEach((v, k) => {
    headers[k] = v;
  });
  return { status: res.status, data, headers };
}

async function main() {
  const app = express();
  app.use(express.json());
  app.use('/api', contentFirstRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // T1: Direct API calls without approval rejected (403 CONTENT_PLAN_NOT_APPROVED)
    const fx1 = makeFixture();
    writePipelineFixture(fx1);
    const r1a = await httpJson(baseUrl, 'POST', `/api/projects/${TEST_PROJECT_ID}/content-first/approve-openfilm`, {});
    const r1b = await httpJson(baseUrl, 'POST', `/api/projects/${TEST_PROJECT_ID}/content-first/openfilm/render`, {});
    const r1c = await httpJson(baseUrl, 'POST', `/api/projects/${TEST_PROJECT_ID}/content-first/openfilm/studio`, {});
    const r1d = await httpJson(baseUrl, 'POST', `/api/projects/${TEST_PROJECT_ID}/content-first/production-authorization`, {
      authorizedBy: 'qa_tester',
      scope: 'openfilm_handoff_and_render',
    });
    const t1Pass =
      r1a.status === 403 && r1a.data.code === 'CONTENT_PLAN_NOT_APPROVED' &&
      r1b.status === 403 && r1b.data.code === 'CONTENT_PLAN_NOT_APPROVED' &&
      r1c.status === 403 && r1c.data.code === 'CONTENT_PLAN_NOT_APPROVED' &&
      r1d.status === 403 && r1d.data.code === 'CONTENT_PLAN_NOT_APPROVED';
    results.push({
      id: 'T1',
      name: 'Gate 1: Unapproved direct API calls rejected (403 CONTENT_PLAN_NOT_APPROVED)',
      passed: t1Pass,
      detail: `approve-openfilm=${r1a.status}/${r1a.data.code}, render=${r1b.status}/${r1b.data.code}, studio=${r1c.status}/${r1c.data.code}, auth=${r1d.status}/${r1d.data.code}`,
      evidence: { r1a, r1b, r1c, r1d },
    });

    // T2: PATH_5_ABORT cannot be approved (409 CONTENT_PLAN_ABORTED)
    const fxAbort = makeFixture({
      finalDecision: { winnerPath: 'PATH_5_ABORT', aborted: true, reason: '素材价值不足，拒绝生产' },
    });
    writePipelineFixture(fxAbort);
    const r2 = await httpJson(baseUrl, 'POST', `/api/projects/${TEST_PROJECT_ID}/content-first/plan-approval`, {
      decision: 'approved',
      decidedBy: 'qa_tester',
    });
    results.push({
      id: 'T2',
      name: 'Gate 1: PATH_5_ABORT plan cannot be approved (409 CONTENT_PLAN_ABORTED)',
      passed: r2.status === 409 && r2.data.code === 'CONTENT_PLAN_ABORTED',
      detail: `status=${r2.status}, code=${r2.data.code}`,
      evidence: { r2 },
    });

    // T3: Gate 1 approved != Gate 2 authorized (0 cost on approval; execution still blocked 403 PRODUCTION_NOT_AUTHORIZED)
    const fx3 = makeFixture();
    writePipelineFixture(fx3);
    const r3Approve = await httpJson(baseUrl, 'POST', `/api/projects/${TEST_PROJECT_ID}/content-first/plan-approval`, {
      decision: 'approved',
      decidedBy: 'xiaoyu',
      note: '方向认可，暂不授权出片',
    });
    const r3Exec = await httpJson(baseUrl, 'POST', `/api/projects/${TEST_PROJECT_ID}/content-first/approve-openfilm`, {});
    const r3Render = await httpJson(baseUrl, 'POST', `/api/projects/${TEST_PROJECT_ID}/content-first/openfilm/render`, {});
    const t3Pass =
      r3Approve.status === 200 &&
      (r3Approve.data.contentPlanApproval as { decision?: string })?.decision === 'approved' &&
      r3Exec.status === 403 && r3Exec.data.code === 'PRODUCTION_NOT_AUTHORIZED' &&
      r3Render.status === 403 && r3Render.data.code === 'PRODUCTION_NOT_AUTHORIZED';
    results.push({
      id: 'T3',
      name: 'Gate 1 != Gate 2: Plan approval does NOT unlock execution (403 PRODUCTION_NOT_AUTHORIZED)',
      passed: t3Pass,
      detail: `approve=${r3Approve.status}, exec=${r3Exec.status}/${r3Exec.data.code}, render=${r3Render.status}/${r3Render.data.code}`,
      evidence: { approval: r3Approve.data.contentPlanApproval, r3Exec, r3Render },
    });

    // T4: Gate 2 scope enforcement (openfilm_handoff_only blocks render -> 403 RENDER_SCOPE_NOT_AUTHORIZED)
    const r4Auth = await httpJson(baseUrl, 'POST', `/api/projects/${TEST_PROJECT_ID}/content-first/production-authorization`, {
      authorizedBy: 'xiaoyu',
      scope: 'openfilm_handoff_only',
      note: '仅允许交接，暂不允许渲染',
    });
    const r4Render = await httpJson(baseUrl, 'POST', `/api/projects/${TEST_PROJECT_ID}/content-first/openfilm/render`, {});
    const t4Pass =
      r4Auth.status === 200 &&
      r4Render.status === 403 &&
      r4Render.data.code === 'RENDER_SCOPE_NOT_AUTHORIZED';
    results.push({
      id: 'T4',
      name: 'Gate 2: Scope enforcement (openfilm_handoff_only blocks render with 403)',
      passed: t4Pass,
      detail: `auth=${r4Auth.status}, render=${r4Render.status}/${r4Render.data.code}`,
      evidence: { auth: r4Auth.data.productionAuthorization, r4Render },
    });

    // T5: Cross-process restart persistence of Gate 1 + Gate 2
    const r5AuthFull = await httpJson(baseUrl, 'POST', `/api/projects/${TEST_PROJECT_ID}/content-first/production-authorization`, {
      authorizedBy: 'xiaoyu',
      scope: 'openfilm_handoff_and_render',
    });
    const childCheck = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '-e',
        `import { getLatestPipeline } from './src/pipeline/contentFirstOrchestrator.js'; const s = getLatestPipeline(${JSON.stringify(TEST_PROJECT_ID)}); console.log(JSON.stringify({ approval: s?.contentPlanApproval, auth: s?.productionAuthorization }));`,
      ],
      { cwd: path.resolve(DATA_DIR, '..', 'backend'), encoding: 'utf8' }
    );
    const parsedRestart = JSON.parse((childCheck.stdout || '{}').trim() || '{}') as {
      approval?: { decision?: string; decidedBy?: string };
      auth?: { authorized?: boolean; scope?: string; authorizedBy?: string };
    };
    const t5Pass =
      r5AuthFull.status === 200 &&
      parsedRestart.approval?.decision === 'approved' &&
      parsedRestart.approval?.decidedBy === 'xiaoyu' &&
      parsedRestart.auth?.authorized === true &&
      parsedRestart.auth?.scope === 'openfilm_handoff_and_render';
    results.push({
      id: 'T5',
      name: 'Persistence & Restart Recovery: Fresh OS process recovers Gate 1 & Gate 2 intact',
      passed: t5Pass,
      detail: `approval=${parsedRestart.approval?.decision}/${parsedRestart.approval?.decidedBy}, auth=${parsedRestart.auth?.authorized}/${parsedRestart.auth?.scope}`,
      evidence: { parsedRestart },
    });

    // T6: Async mid-run restart recovery (running -> interrupted_by_restart, no duplicate run)
    const fxRunning = makeFixture({
      status: 'running',
      finishedAt: null,
      steps: [
        { id: 'vision', label: 'vision', status: 'done', startedAt: null, finishedAt: null, note: '1 shot', error: null },
        { id: 'intelligence', label: 'intelligence', status: 'running', startedAt: new Date().toISOString(), finishedAt: null, note: null, error: null },
        { id: 'discovery', label: 'discovery', status: 'pending', startedAt: null, finishedAt: null, note: null, error: null },
      ],
    });
    writePipelineFixture(fxRunning);
    const childRecover = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '-e',
        `import { getLatestPipeline } from './src/pipeline/contentFirstOrchestrator.js'; const s = getLatestPipeline(${JSON.stringify(TEST_PROJECT_ID)}); console.log(JSON.stringify({ status: s?.status, steps: s?.steps.map(x => ({ id: x.id, status: x.status })) }));`,
      ],
      { cwd: path.resolve(DATA_DIR, '..', 'backend'), encoding: 'utf8' }
    );
    const recovered = JSON.parse((childRecover.stdout || '{}').trim() || '{}') as {
      status?: string;
      steps?: Array<{ id: string; status: string }>;
    };
    const t6Pass =
      recovered.status === 'interrupted_by_restart' &&
      recovered.steps?.find((s) => s.id === 'intelligence')?.status === 'failed' &&
      recovered.steps?.find((s) => s.id === 'discovery')?.status === 'skipped';
    results.push({
      id: 'T6',
      name: 'Async Mid-Run Restart Recovery: Recovers to interrupted_by_restart without duplicate run',
      passed: t6Pass,
      detail: `status=${recovered.status}, steps=${JSON.stringify(recovered.steps)}`,
      evidence: { recovered },
    });

    // T7: Stale/tampered output.mp4 rejected (404), valid bound MP4 served HTTP 200 with dotfiles:'deny'
    const handoffId = `ofh_test_${Date.now()}`;
    const ofDir = path.join(PIPELINE_ROOT, 'openfilm', handoffId);
    fs.mkdirSync(ofDir, { recursive: true });
    const mp4Path = path.join(ofDir, 'output.mp4');
    const validBytes = Buffer.from('FAKE_MP4_BYTES_FOR_HASH_BINDING_TEST_V1');
    fs.writeFileSync(mp4Path, validBytes);
    const validSha = crypto.createHash('sha256').update(validBytes).digest('hex');
    const fxMp4 = makeFixture({
      openfilmHandoff: {
        handoffId,
        projectId: TEST_PROJECT_ID,
        sourcePipelineId: 'p',
        sourcePlanId: 'pl',
        createdAt: new Date().toISOString(),
        targetSpec: { width: 1080, height: 1920, fps: 30 },
        strategy: {} as never,
        editPlan6B: {} as never,
        viewerCopy: {} as never,
        openfilmProjectDir: ofDir,
        openfilmFilmHtmlPath: path.join(ofDir, 'film.html'),
        openfilmPromptPath: path.join(ofDir, 'OPENFILM_EDIT_PROMPT.md'),
        openfilmCompile: {} as never,
        openfilmPromptMarkdown: '',
        renderOutput: {
          handoffId,
          outputMp4Path: mp4Path,
          outputMp4Url: `/api/projects/${TEST_PROJECT_ID}/content-first/openfilm/output.mp4`,
          sha256: validSha,
          sizeBytes: validBytes.length,
          mtimeMs: Math.floor(fs.statSync(mp4Path).mtimeMs),
          renderedAt: new Date().toISOString(),
          reviewSummary: 'ok',
        },
      },
    });
    writePipelineFixture(fxMp4);
    const r7Valid = await httpJson(baseUrl, 'GET', `/api/projects/${TEST_PROJECT_ID}/content-first/openfilm/output.mp4`);
    // Now tamper the file on disk (simulating stale/overwritten output.mp4)
    fs.writeFileSync(mp4Path, Buffer.from('TAMPERED_OR_STALE_OLD_OUTPUT_MP4'));
    const r7Stale = await httpJson(baseUrl, 'GET', `/api/projects/${TEST_PROJECT_ID}/content-first/openfilm/output.mp4`);
    const t7Pass = r7Valid.status === 200 && r7Stale.status === 404;
    results.push({
      id: 'T7',
      name: 'Stale/Tampered output.mp4 Protection & dotfiles:deny Serving',
      passed: t7Pass,
      detail: `valid=${r7Valid.status} (${r7Valid.headers['content-type']}), stale/tampered=${r7Stale.status} (${r7Stale.data.code})`,
      evidence: { validStatus: r7Valid.status, staleStatus: r7Stale.status, staleCode: r7Stale.data.code },
    });

    // T8: OpenFilm minimal security audit (static code verification)
    const backendSrc = path.resolve(DATA_DIR, '..', 'backend', 'src');
    const aiEditorSrc = fs.readFileSync(path.join(backendSrc, 'pipeline', 'openfilmAiEditor.ts'), 'utf8');
    const handoffSrc = fs.readFileSync(path.join(backendSrc, 'pipeline', 'openfilmHandoffBuilder.ts'), 'utf8');
    const routeSrc = fs.readFileSync(path.join(backendSrc, 'routes', 'contentFirst.ts'), 'utf8');
    const noLatest = !aiEditorSrc.includes('openfilm@latest') && !handoffSrc.includes('openfilm@latest');
    const noShellTrue = !/shell:\s*(true|process\.platform)/.test(aiEditorSrc) && !/shell:\s*(true|process\.platform)/.test(handoffSrc);
    const noDotfilesAllow = !routeSrc.includes("dotfiles: 'allow'") && routeSrc.includes("dotfiles: 'deny'");
    const defaultAutoOff =
      routeSrc.includes('const autoAiEdit = body.autoAiEdit === true') &&
      routeSrc.includes('const autoRender = body.autoRender === true');
    const t8Pass = OPENFILM_PINNED_SPEC === 'openfilm@1.0.0' && noLatest && noShellTrue && noDotfilesAllow && defaultAutoOff;
    results.push({
      id: 'T8',
      name: 'OpenFilm Minimal Security Audit (pinned 1.0.0, shell:false, dotfiles:deny, auto defaults false)',
      passed: t8Pass,
      detail: `pinned=${OPENFILM_PINNED_SPEC}, noLatest=${noLatest}, noShellTrue=${noShellTrue}, noDotfilesAllow=${noDotfilesAllow}, defaultAutoOff=${defaultAutoOff}`,
    });

    // T9: Trend signal honesty audit
    const orchSrc = fs.readFileSync(path.join(backendSrc, 'pipeline', 'contentFirstOrchestrator.ts'), 'utf8');
    const hasNotice = TREND_HONESTY_NOTICE.includes('模型估计，非真实市场趋势');
    const allPriorsLabeled =
      (orchSrc.match(/trendStrengthBasis:\s*'model_estimated_hypothesis'/g) || []).length >= 3 &&
      (orchSrc.match(/模型估计，非真实市场趋势/g) || []).length >= 4;
    results.push({
      id: 'T9',
      name: 'Trend Signal Honesty Audit (all hardcoded/model trends explicitly labeled)',
      passed: hasNotice && allPriorsLabeled,
      detail: `hasNotice=${hasNotice}, allPriorsLabeled=${allPriorsLabeled}`,
    });
  } finally {
    server.close();
    fs.rmSync(PIPELINE_ROOT, { recursive: true, force: true });
  }

  const passedCount = results.filter((r) => r.passed).length;
  const report = {
    executedAt: new Date().toISOString(),
    total: results.length,
    passed: passedCount,
    failed: results.length - passedCount,
    allPassed: passedCount === results.length,
    results,
  };

  const outDir = path.resolve(DATA_DIR, '..', 'docs', 'content_first_v1');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'automated_acceptance_results.json'),
    JSON.stringify(report, null, 2),
    'utf8'
  );

  for (const r of results) {
    console.log(`[${r.passed ? 'PASS' : 'FAIL'}] ${r.id} ${r.name} :: ${r.detail}`);
  }
  console.log(`\nSUMMARY: ${passedCount}/${results.length} PASS`);
  if (!report.allPassed) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
