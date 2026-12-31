import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '../..');

const envPath = path.join(ROOT_DIR, '.env');
if (fs.existsSync(envPath)) {
  try {
    process.loadEnvFile(envPath);
  } catch {
    // Ignore if already loaded
  }
}

export const PORT = Number(process.env.PORT || 3001);
export const DATA_DIR = path.resolve(ROOT_DIR, process.env.DATA_DIR || './data');
export const DB_PATH = path.join(DATA_DIR, 'studio.sqlite');
export const STORAGE_DIR = path.join(DATA_DIR, 'storage');
export const UPLOAD_TMP_DIR = path.join(DATA_DIR, 'tmp');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(STORAGE_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });

// Production default priority:
// 1. Explicit AI_API_KEY + AI_BASE_URL
// 2. DashScope Qwen3-VL-Plus (primary production Vision) + Qwen3.5-Plus (AI Director)
// 3. Gemini 3.5 Flash-Lite (high-speed backup)
// 4. MockVisionProvider (offline fallback when no API key is configured)
const hasDashscope = Boolean(process.env.DASHSCOPE_API_KEY || process.env.QWEN_API_KEY);
const hasGemini = Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
const hasExplicitAi = Boolean(process.env.AI_API_KEY);

const resolvedApiKey =
  process.env.AI_API_KEY ||
  process.env.DASHSCOPE_API_KEY ||
  process.env.QWEN_API_KEY ||
  process.env.GEMINI_API_KEY ||
  process.env.GOOGLE_API_KEY ||
  '';

const resolvedBaseUrl =
  process.env.AI_BASE_URL ||
  (hasDashscope
    ? process.env.QWEN_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1'
    : hasGemini
      ? process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai'
      : 'https://dashscope.aliyuncs.com/compatible-mode/v1');

const resolvedVisionModel =
  process.env.AI_VISION_MODEL ||
  (hasDashscope
    ? process.env.QWEN_VISION_MODEL && process.env.QWEN_VISION_MODEL !== 'qwen-vl-max'
      ? process.env.QWEN_VISION_MODEL
      : 'qwen3-vl-plus'
    : hasGemini
      ? 'gemini-3.5-flash-lite'
      : 'qwen3-vl-plus');

const resolvedDirectorModel =
  process.env.AI_DIRECTOR_MODEL ||
  (hasDashscope ? 'qwen-plus-2025-12-01' : hasGemini ? 'gemini-3.5-flash-lite' : 'qwen-plus-2025-12-01');

const resolvedVisionMode: 'mock' | 'api' =
  process.env.AI_VISION_MODE === 'mock'
    ? 'mock'
    : process.env.AI_VISION_MODE === 'api' || hasExplicitAi || hasDashscope || hasGemini
      ? 'api'
      : 'mock';

export const DEFAULT_AI_CONFIG = {
  aiVisionMode: resolvedVisionMode,
  aiBaseUrl: resolvedBaseUrl,
  aiApiKey: resolvedApiKey,
  aiDirectorModel: resolvedDirectorModel,
  aiVisionModel: resolvedVisionModel,
};
