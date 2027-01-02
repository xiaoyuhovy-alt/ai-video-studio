/**
 * OpenFilm AI Editing Executor
 *
 * Consumes the approved OPENFILM_EDIT_PROMPT.md + real asset inventory and invokes the LLM
 * to author a complete, OpenFilm-native edit (`film.html`, `pages/*.html` with deterministic
 * `window.film.frame(t)`, and `captions/zh.vtt`), then verifies it with
 * `npx -y openfilm@1.0.0 film look --check` (with 1 auto-repair pass and safe fallback
 * to the deterministic baseline if check fails).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { callOpenAIChatCompletion, getActiveOpenAIConfig } from '../ai/openaiClient.js';
import { extractJsonObject } from '../intelligence/materialIntelligence.js';
import type { RenderTargetSpec } from '../render/renderCompiler.js';
import type { OpenFilmCompileResult } from '../openfilm/openfilmCompiler.js';

const execFileAsync = promisify(execFile);

/** Pinned reproducible OpenFilm version (never `@latest`). */
export const OPENFILM_PINNED_SPEC = 'openfilm@1.0.0';

function resolveNpxInvocation(args: string[]): { command: string; argv: string[] } {
  const npxCliJs = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');
  if (fs.existsSync(npxCliJs)) {
    return { command: process.execPath, argv: [npxCliJs, ...args] };
  }
  return { command: 'npx', argv: args };
}

export interface OpenFilmAiEditResult {
  status: 'AI_EDITED_VERIFIED' | 'FALLBACK_BASELINE';
  editSummary: string;
  filesWritten: string[];
  checkOutput: string;
  model: string;
  repaired: boolean;
  fallbackReason: string | null;
}

interface AiEditBundle {
  editSummary: string;
  filmHtml: string;
  pages: Array<{ filename: string; html: string }>;
  captionsVtt: string | null;
}

function sanitizePageFilename(raw: string): string | null {
  const base = path.basename(String(raw || '').trim());
  if (!base || !/^[a-zA-Z0-9._-]+\.html$/.test(base)) return null;
  return base;
}

function parseBundle(rawText: string): AiEditBundle {
  const obj = extractJsonObject(rawText);
  const editSummary = typeof obj.editSummary === 'string' ? obj.editSummary.trim() : 'AI 已按 OpenFilm 规范完成剪辑编排';
  const filmHtml = typeof obj.filmHtml === 'string' ? obj.filmHtml.trim() : '';
  if (!filmHtml || !filmHtml.includes('<section') || !filmHtml.includes('<video')) {
    throw new Error('LLM 返回的 filmHtml 缺少必需的 <section> 或 <video> 标签');
  }
  const pagesRaw = Array.isArray(obj.pages) ? obj.pages : [];
  const pages: Array<{ filename: string; html: string }> = [];
  for (const p of pagesRaw) {
    if (!p || typeof p !== 'object') continue;
    const rec = p as Record<string, unknown>;
    const filename = sanitizePageFilename(String(rec.filename || ''));
    const html = typeof rec.html === 'string' ? rec.html.trim() : '';
    if (filename && html) {
      pages.push({ filename, html });
    }
  }
  const captionsVtt =
    typeof obj.captionsVtt === 'string' && obj.captionsVtt.trim().startsWith('WEBVTT')
      ? obj.captionsVtt.trim()
      : null;
  return { editSummary, filmHtml, pages, captionsVtt };
}

function validateAssetReferences(filmHtml: string, allowedAssetRelPaths: Set<string>): string | null {
  if (/https?:\/\//i.test(filmHtml)) {
    return 'film.html 禁止引用外部 HTTP/HTTPS URL（必须全部使用本地相对路径）';
  }
  if (/\.\.\//.test(filmHtml)) {
    return 'film.html 禁止使用 ../ 路径穿越';
  }
  const videoSrcs = Array.from(filmHtml.matchAll(/<video\b[^>]*\bsrc="([^"]+)"/gi)).map((m) => m[1]);
  if (videoSrcs.length === 0) {
    return 'film.html 中没有有效的 <video src="..."> 片段';
  }
  for (const src of videoSrcs) {
    const filePart = src.split('#')[0];
    if (!allowedAssetRelPaths.has(filePart)) {
      return `film.html 引用了不存在的素材路径: ${filePart}（仅允许: ${Array.from(allowedAssetRelPaths).join(', ')}）`;
    }
  }
  return null;
}

async function runOpenFilmCheck(cwd: string): Promise<{ ok: boolean; output: string }> {
  try {
    const inv = resolveNpxInvocation(['-y', OPENFILM_PINNED_SPEC, 'film', 'look', '--check']);
    const { stdout, stderr } = await execFileAsync(inv.command, inv.argv, {
      cwd,
      shell: false,
      windowsHide: true,
      timeout: 60_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const out = `${stdout}\n${stderr}`.trim();
    return { ok: true, output: out };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    const out = `${e.stdout || ''}\n${e.stderr || ''}\n${e.message || ''}`.trim();
    return { ok: false, output: out };
  }
}

function writeBundleToDir(cwd: string, bundle: AiEditBundle): string[] {
  const written: string[] = [];
  if (bundle.pages.length > 0) {
    const pagesDir = path.join(cwd, 'pages');
    fs.mkdirSync(pagesDir, { recursive: true });
    for (const p of bundle.pages) {
      fs.writeFileSync(path.join(pagesDir, p.filename), p.html, 'utf8');
      written.push(`pages/${p.filename}`);
    }
  }
  if (bundle.captionsVtt) {
    const capDir = path.join(cwd, 'captions');
    fs.mkdirSync(capDir, { recursive: true });
    fs.writeFileSync(path.join(capDir, 'zh.vtt'), `${bundle.captionsVtt}\n`, 'utf8');
    written.push('captions/zh.vtt');
  }
  fs.writeFileSync(path.join(cwd, 'film.html'), `${bundle.filmHtml}\n`, 'utf8');
  written.push('film.html');
  return written;
}

export async function runOpenFilmAiEditor(params: {
  openfilmProjectDir: string;
  openfilmPromptMarkdown: string;
  compileResult: OpenFilmCompileResult;
  target: RenderTargetSpec;
  assetDurationsByRelPath: Record<string, number>;
}): Promise<OpenFilmAiEditResult> {
  const { openfilmProjectDir, openfilmPromptMarkdown, compileResult, target, assetDurationsByRelPath } = params;
  const cfg = getActiveOpenAIConfig();
  const filmHtmlPath = path.join(openfilmProjectDir, 'film.html');
  const baselineHtml = fs.existsSync(filmHtmlPath) ? fs.readFileSync(filmHtmlPath, 'utf8') : '';
  fs.writeFileSync(path.join(openfilmProjectDir, 'film.baseline.html'), baselineHtml, 'utf8');

  const allowedAssets = new Set(Object.keys(assetDurationsByRelPath));
  const assetInventoryLines = Object.entries(assetDurationsByRelPath).map(
    ([rel, dur]) => `- ${rel} (总时长 ${dur.toFixed(2)}s)`
  );

  const systemPrompt = [
    '你是一位精通 OpenFilm (`openfilm/film`) 的专业短视频剪辑师与视觉包装师。',
    '你的任务是严格根据用户已批准的「OpenFilm 剪辑执行提示词」，输出可直接被 OpenFilm Studio 打开和 `openfilm film render` 渲染的完整剪辑工程（JSON 格式）。',
    '',
    '【OpenFilm 硬性语法铁律（违反会导致 film look --check 报错）】',
    '1. `film.html` 必须包含 `<meta name="viewport" content="width=W, height=H">` 与多层 `<section>`；第一个 `<section>` 在最顶层，同 `<section>` 内片段严禁重叠。',
    '2. 顶层 `<section>` 放 `<iframe>` 标题/Hook/收尾卡片（如 `src="pages/hook_title.html#t=0,3.3" at="0"`）；中间 `<section>` 放字幕 `<track kind="captions" src="captions/zh.vtt" label="中文">`；底层 `<section>` 放 `<video>` 主画面。',
    '3. 每个 `<video>` 必须有唯一 `id`，`src` 必须是资产清单中的相对路径加 `#t=in,out`（且 `0 <= in < out <= 素材总时长`），`at` 精确等于上一镜的结束时间（零缝隙、零重叠）；`style` 必须使用像素盒模型（如 `left: 0px; top: 0px; width: 1080px; height: 1920px; object-fit: cover; object-position: center center`）。',
    '4. 可以在合法素材区间内进行真实的节奏剪辑（例如：用开场微推进/轻缩放构图区分情绪节奏、合理划分多段不重叠的高光切点、在末镜添加 `overrides=\'[{"fade":[0,0.4]}]\'` 平滑收口、在需要时加轻度 `audio` 增强），但严禁捏造不存在的素材、严禁越过 `whatWeAreNotClaiming` 证据红线、严禁重复同一段画面来硬凑时长。',
    '5. 每个 `pages/*.html` 必须设置 `background: transparent`，并且必须定义 `<script>window.film = { duration: <秒数>, frame(t) { ... } };</script>`；画面状态必须 100% 仅由 `t` 决定，严禁 CSS animation 自由播放或 setInterval。严禁在 `pages/*.html` 中画字幕（字幕只在 `captions/zh.vtt`）。',
    '6. `captionsVtt` 若非 null，必须以 `WEBVTT` 开头，后接空行、`STYLE` 块（`::cue { ... }`）、空行，再写时间轴 cue（格式 `00:00:00.150 --> 00:00:03.000 line:74% align:center`），且只使用已批准的观众向文案，严禁编造未授权事实。',
    '7. 严禁出现任何 `http://`、`https://` 外部字体/图片/CDN 链接，全部使用系统字体与纯 CSS/HTML。',
    '',
    '请只输出一个合法 JSON 对象（不要输出多余解释），结构如下：',
    '{',
    '  "editSummary": "用中文简明说明你具体做了哪些剪辑切点、节奏设计、Hook 视觉包装、字幕时机与片尾收口",',
    '  "filmHtml": "<!doctype html>...",',
    '  "pages": [{ "filename": "hook_title.html", "html": "<!doctype html>..." }],',
    '  "captionsVtt": "WEBVTT\\n\\nSTYLE\\n..." (或 null)',
    '}',
  ].join('\n');

  const userPrompt = [
    `画布规格：${target.width}x${target.height} @ ${target.fps}fps`,
    '可用本地素材清单（仅允许引用以下相对路径）：',
    ...assetInventoryLines,
    '',
    '当前确定性基线 film.html（供参考路径与基准区间）：',
    baselineHtml,
    '',
    '=== 已批准的 OpenFilm 剪辑执行提示词 ===',
    openfilmPromptMarkdown,
  ].join('\n');

  const attemptEdit = async (repairError?: string): Promise<AiEditBundle> => {
    const messages: Array<{ role: 'system' | 'user'; content: string }> = [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: repairError
          ? `${userPrompt}\n\n【上一次生成的工程未通过 OpenFilm 校验，请严格修复以下错误后重新输出完整 JSON】：\n${repairError}`
          : userPrompt,
      },
    ];
    const resp = await callOpenAIChatCompletion({
      model: cfg.directorModel,
      messages,
      temperature: 0.25,
      maxTokens: 4000,
      expectJson: true,
    });
    return parseBundle(resp.content);
  };

  let repaired = false;
  let lastError = '';

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const bundle = await attemptEdit(attempt === 0 ? undefined : lastError);
      const refErr = validateAssetReferences(bundle.filmHtml, allowedAssets);
      if (refErr) {
        lastError = refErr;
        repaired = true;
        continue;
      }
      const written = writeBundleToDir(openfilmProjectDir, bundle);
      const check = await runOpenFilmCheck(openfilmProjectDir);
      if (check.ok) {
        return {
          status: 'AI_EDITED_VERIFIED',
          editSummary: bundle.editSummary,
          filesWritten: written,
          checkOutput: check.output,
          model: cfg.directorModel,
          repaired: attempt > 0,
          fallbackReason: null,
        };
      }
      lastError = check.output;
      repaired = true;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      repaired = true;
    }
  }

  // Safe rollback to deterministic baseline film.html
  fs.writeFileSync(filmHtmlPath, baselineHtml, 'utf8');
  const fallbackCheck = await runOpenFilmCheck(openfilmProjectDir);
  return {
    status: 'FALLBACK_BASELINE',
    editSummary: `AI 剪辑未通过 OpenFilm 格式校验，已自动回退到确定性基线时间轴（${compileResult.shotsTrace.length} 镜，${compileResult.totalDurationSec.toFixed(2)}s）。`,
    filesWritten: ['film.html'],
    checkOutput: fallbackCheck.output,
    model: cfg.directorModel,
    repaired,
    fallbackReason: lastError.slice(0, 600),
  };
}
