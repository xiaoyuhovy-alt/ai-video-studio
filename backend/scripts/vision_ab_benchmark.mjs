import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

const envPath = path.join(ROOT_DIR, '.env');
if (fs.existsSync(envPath)) {
  try {
    process.loadEnvFile(envPath);
  } catch {}
}

const DATA_DIR = path.resolve(ROOT_DIR, process.env.DATA_DIR || './data');
const DB_PATH = path.join(DATA_DIR, 'studio.sqlite');
const STORAGE_DIR = path.join(DATA_DIR, 'storage');
const PROJECT_ID = process.env.BENCHMARK_PROJECT_ID || 'proj_417a832c-422';
const OUT_PATH = path.join(DATA_DIR, 'vision_ab_benchmark_results.json');

const SYSTEM_PROMPT = `你是一位专业的商业宣传片与工程纪录片剪辑素材分析师（AI 导演的视觉理解层）。
你会收到一个视频镜头的：
1) 原始比例的关键帧图像（首帧、中帧、尾帧、以及无黑边三连拼图 Contact Sheet）
2) 该镜头的时长与 Phase 2 媒体层技术数据（4fps 帧间运动特征 motionStats、电焊/瞬时闪光事件 lightingEvents、内部运动分段 segments）

原则：
- 一切以真实画面为准，禁止猜测或虚构画面中不存在的内容。
- 若 lightingEvents 含 welding_flash 且背景结构未明显位移，运镜应判为 static 或 handheld，不可误判为 fast_pan。
- 必须严格输出一个合法 JSON 对象，禁止输出任何 Markdown 代码块或自由文本。

必须包含全部 14 个字段：
{
  "scene": "简洁准确的中文场景描述",
  "subject": "核心拍摄主体",
  "shotType": "wide | medium | close_up | detail | aerial | unknown",
  "composition": "构图特征",
  "cameraMotion": "static | slow_pan | fast_pan | tilt | dolly | tracking | handheld | drone | mixed | unknown",
  "visualFocus": "这个镜头真正应该让观众看什么",
  "visualQuality": 85,
  "visualTags": ["标签1", "标签2", "标签3"],
  "usableStart": 1.0,
  "usableEnd": 5.0,
  "recommendedUse": {
    "suitable": ["开场/环境建立/施工/细节/工艺/转场/高潮/结尾等"],
    "avoid": ["不适合的位置或原因"]
  },
  "continuity": "与前后镜头潜在的视觉连续性与衔接建议",
  "anomalies": ["水印、路人、杂物、遮挡、曝光、抖动、低分辨率等，无则为空数组"],
  "confidence": 0.88
}`;

const ROUNDS = [
  {
    id: 'round1_blind',
    label: 'Round 1 · 无目标纯视觉理解',
    instruction:
      '注意：不要假设任何最终成片主题或行业用途。仅基于真实画面与技术数据回答：这个镜头是什么？有什么视觉价值？哪几秒最好用？有哪些画面异常？输出严格 14 字段 JSON：',
  },
  {
    id: 'round2_steady_pro',
    label: 'Round 2A · 30秒车棚企业宣传片（稳重/专业）',
    instruction:
      '商业目标：制作一条「30 秒车棚企业宣传片」，风格要求「稳重/专业」（节奏稳定、镜头完整、画面干净克制、突出企业实力与工艺可靠性）。请在此目标下重新评估 visualFocus、usableStart/usableEnd、recommendedUse、continuity 与 anomalies，输出严格 14 字段 JSON：',
  },
  {
    id: 'round2_modern_fresh',
    label: 'Round 2B · 30秒车棚企业宣传片（新颖/现代）',
    instruction:
      '商业目标：制作一条「30 秒车棚企业宣传片」，风格要求「新颖/现代」（节奏更快、镜头更短更有张力、强调现代工业质感与动态视觉冲击）。请在此目标下重新评估 visualFocus、usableStart/usableEnd、recommendedUse、continuity 与 anomalies，输出严格 14 字段 JSON：',
  },
];

// Approximate published USD per 1M tokens for reference cost estimation
const PROVIDERS = [
  {
    id: 'gemini',
    name: 'Gemini 3.5 Flash Lite',
    baseUrl: (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/+$/, ''),
    apiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '',
    model:
      process.env.GEMINI_VISION_MODEL && process.env.GEMINI_VISION_MODEL !== 'gemini-2.5-flash'
        ? process.env.GEMINI_VISION_MODEL
        : 'gemini-3.5-flash-lite',
    priceInPer1M: 0.30,
    priceOutPer1M: 2.50,
  },
  {
    id: 'qwen',
    name: 'Qwen-VL',
    baseUrl: (process.env.QWEN_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(/\/+$/, ''),
    apiKey: process.env.DASHSCOPE_API_KEY || process.env.QWEN_API_KEY || '',
    model: process.env.QWEN_VISION_MODEL || 'qwen-vl-max',
    priceInPer1M: 0.42,
    priceOutPer1M: 1.26,
  },
];

function imgToDataUrl(absPath) {
  const buf = fs.readFileSync(absPath);
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

function parseStrictJson(text) {
  const trimmed = text.trim();
  const hadMarkdownFence = /^```/i.test(trimmed);
  const unfenced = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const parsed = JSON.parse(unfenced);
  return { parsed, strictWithoutFence: !hadMarkdownFence };
}

async function callModel(provider, messages) {
  const endpoint = `${provider.baseUrl}/chat/completions`;
  const maxAttempts = 4;

  const send = async (withJsonFormat) => {
    const body = {
      model: provider.model,
      messages,
      temperature: 0.2,
      max_tokens: 1200,
    };
    if (withJsonFormat) body.response_format = { type: 'json_object' };
    return fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${provider.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
  };

  let res;
  let t0 = Date.now();
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    t0 = Date.now();
    res = await send(true);
    if (res.status === 400) {
      const txt = await res.text().catch(() => '');
      if (/response_format|json_object/i.test(txt)) {
        res = await send(false);
      } else {
        throw new Error(`HTTP 400: ${txt.slice(0, 260)}`);
      }
    }
    if ((res.status === 429 || res.status === 503) && attempt < maxAttempts) {
      const waitMs = attempt * 6000;
      console.log(`    [retry ${attempt}/${maxAttempts - 1}] HTTP ${res.status}, waiting ${waitMs / 1000}s...`);
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }
    break;
  }

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${txt.slice(0, 260)}`);
  }

  const data = await res.json();
  const latencyMs = Date.now() - t0;
  const rawContent = data.choices?.[0]?.message?.content;
  const content = typeof rawContent === 'string'
    ? rawContent
    : Array.isArray(rawContent)
      ? rawContent.map((p) => p.text ?? '').join('\n')
      : '';

  const promptTokens = Number(data.usage?.prompt_tokens ?? 0);
  const completionTokens = Number(data.usage?.completion_tokens ?? 0);
  const totalTokens = Number(data.usage?.total_tokens ?? promptTokens + completionTokens);

  const { parsed, strictWithoutFence } = parseStrictJson(content);
  return {
    modelReturned: data.model || provider.model,
    latencyMs,
    promptTokens,
    completionTokens,
    totalTokens,
    strictWithoutFence,
    parsed,
  };
}

const activeProviders = PROVIDERS.filter((p) => Boolean(p.apiKey));
if (activeProviders.length === 0) {
  console.error('ERROR: 未检测到 GEMINI_API_KEY 或 DASHSCOPE_API_KEY。请在项目根目录 .env 中配置后重试。');
  process.exit(1);
}

const db = new DatabaseSync(DB_PATH);
const rows = db
  .prepare(
    `SELECT
       s.*,
       a.original_name, a.width, a.height, a.fps, a.rotation, a.is_hdr, a.has_audio, a.duration_sec AS asset_duration
     FROM shots s
     JOIN assets a ON a.id = s.asset_id
     WHERE s.project_id = ?
     ORDER BY a.original_name ASC, s.shot_index ASC`
  )
  .all(PROJECT_ID);

console.log(`Loaded ${rows.length} shots from project ${PROJECT_ID}`);
console.log(`Active providers: ${activeProviders.map((p) => `${p.name} (${p.model})`).join(', ')}`);

const existingResults = fs.existsSync(OUT_PATH)
  ? JSON.parse(fs.readFileSync(OUT_PATH, 'utf8'))
  : null;

const results = {
  projectId: PROJECT_ID,
  timestamp: new Date().toISOString(),
  shotCount: rows.length,
  providers: existingResults?.providers ? { ...existingResults.providers } : {},
};

for (const provider of activeProviders) {
  const prevRounds = results.providers[provider.id]?.rounds ?? {};
  results.providers[provider.id] = {
    name: provider.name,
    model: provider.model,
    baseUrl: provider.baseUrl,
    rounds: {},
  };

  for (const round of ROUNDS) {
    console.log(`\n=== [${provider.name} / ${provider.model}] ${round.label} ===`);
    const prevItems = prevRounds[round.id]?.items ?? [];
    const roundItems = [];
    let okCount = 0;
    let strictJsonCount = 0;
    let totalPromptTokens = 0;
    let totalCompletionTokens = 0;
    let totalLatencyMs = 0;

    for (const row of rows) {
      const prevOk = prevItems.find((it) => it.shotId === row.id && it.ok);
      if (prevOk) {
        okCount++;
        if (prevOk.strictWithoutFence) strictJsonCount++;
        totalPromptTokens += prevOk.promptTokens || 0;
        totalCompletionTokens += prevOk.completionTokens || 0;
        totalLatencyMs += prevOk.latencyMs || 0;
        roundItems.push(prevOk);
        console.log(`  CACHED ${row.original_name} (reused prior ok result)`);
        continue;
      }
      const kf = row.keyframe_keys_json ? JSON.parse(String(row.keyframe_keys_json)) : {};
      const sheetPath = row.contact_sheet_key ? path.join(STORAGE_DIR, String(row.contact_sheet_key)) : null;
      const startPath = kf.start ? path.join(STORAGE_DIR, kf.start) : null;
      const midPath = kf.mid ? path.join(STORAGE_DIR, kf.mid) : null;
      const endPath = kf.end ? path.join(STORAGE_DIR, kf.end) : null;

      const techPayload = {
        clipId: row.original_name,
        shotIndex: row.shot_index,
        durationSec: row.duration_sec,
        visualRangeSec: [row.start_sec, row.end_sec],
        mediaInfo: {
          width: row.width,
          height: row.height,
          aspectRatio: row.width && row.height ? Number((row.width / row.height).toFixed(3)) : null,
          fps: row.fps,
          rotation: row.rotation,
          isHdr: Boolean(row.is_hdr),
          hasAudio: Boolean(row.has_audio),
        },
        motionStats: row.motion_stats_json ? JSON.parse(String(row.motion_stats_json)) : null,
        lightingEvents: row.lighting_events_json ? JSON.parse(String(row.lighting_events_json)) : [],
        segments: row.segments_json ? JSON.parse(String(row.segments_json)) : [],
      };

      const contentParts = [
        {
          type: 'text',
          text: `${round.instruction}\n\n技术元数据：\n${JSON.stringify(techPayload, null, 2)}\n\n附带图像顺序：1) 首帧 2) 中帧 3) 尾帧 4) 无黑边三连 Contact Sheet`,
        },
      ];

      for (const p of [startPath, midPath, endPath, sheetPath]) {
        if (p && fs.existsSync(p)) {
          contentParts.push({
            type: 'image_url',
            image_url: { url: imgToDataUrl(p), detail: 'auto' },
          });
        }
      }

      const messages = [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: contentParts },
      ];

      try {
        const resp = await callModel(provider, messages);
        okCount++;
        if (resp.strictWithoutFence) strictJsonCount++;
        totalPromptTokens += resp.promptTokens;
        totalCompletionTokens += resp.completionTokens;
        totalLatencyMs += resp.latencyMs;

        console.log(
          `  OK ${row.original_name} (${resp.latencyMs}ms, ${resp.totalTokens} tok) -> ${resp.parsed.scene} | ${resp.parsed.subject} | usable=[${resp.parsed.usableStart}-${resp.parsed.usableEnd}] | anomalies=${JSON.stringify(resp.parsed.anomalies)}`
        );
        roundItems.push({
          shotId: row.id,
          clipName: row.original_name,
          durationSec: row.duration_sec,
          ok: true,
          ...resp,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.log(`  FAIL ${row.original_name}: ${msg}`);
        roundItems.push({
          shotId: row.id,
          clipName: row.original_name,
          durationSec: row.duration_sec,
          ok: false,
          error: msg,
        });
      }
    }

    const estCostUsd = Number(
      (
        (totalPromptTokens / 1_000_000) * provider.priceInPer1M +
        (totalCompletionTokens / 1_000_000) * provider.priceOutPer1M
      ).toFixed(5)
    );

    results.providers[provider.id].rounds[round.id] = {
      label: round.label,
      summary: {
        total: rows.length,
        okCount,
        strictJsonCount,
        totalPromptTokens,
        totalCompletionTokens,
        totalTokens: totalPromptTokens + totalCompletionTokens,
        avgLatencyMs: okCount > 0 ? Math.round(totalLatencyMs / okCount) : 0,
        estCostUsd,
      },
      items: roundItems,
    };
  }
}

fs.writeFileSync(OUT_PATH, JSON.stringify(results, null, 2), 'utf8');
console.log(`\nSaved A/B benchmark results to ${OUT_PATH}`);
