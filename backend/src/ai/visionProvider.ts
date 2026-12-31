import type {
  Asset,
  ClipAnalysis,
  ShotMotionStats,
  TokenUsage,
  VisionMode,
  VisionProviderType,
} from '../../../shared/types.js';
import { DEFAULT_AI_CONFIG } from '../config.js';
import { getSetting } from '../db/database.js';
import { MockVisionProvider } from './mockVisionProvider.js';
import { OpenAICompatibleVisionProvider } from './openaiVisionProvider.js';

export interface VisionAnalyzeInput {
  asset: Asset;
  shotIndex: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  contactSheetPath: string;
  motionStats: ShotMotionStats | null;
}

export interface VisionAnalyzeOutput {
  provider: VisionProviderType;
  visionModel: string;
  visionRawJson: Record<string, unknown>;
  clipAnalysis: ClipAnalysis;
  tokenUsage: TokenUsage;
  durationMs: number;
}

/**
 * VisionProvider abstraction:
 *   VisionProvider
 *   ├── MockVisionProvider (default, zero API key, local FFmpeg visual + motion heuristics)
 *   └── OpenAICompatibleVisionProvider (reserved, OpenAI / Gemini / Qwen-VL compatible API)
 */
export interface VisionProvider {
  readonly providerType: VisionProviderType;
  getModelId(): string;
  analyzeShot(input: VisionAnalyzeInput): Promise<VisionAnalyzeOutput>;
}

export function getActiveVisionMode(): VisionMode {
  const saved = getSetting('aiVisionMode');
  if (saved === 'api' || saved === 'mock') return saved;
  return DEFAULT_AI_CONFIG.aiVisionMode;
}

export function getActiveVisionProvider(): VisionProvider {
  const mode = getActiveVisionMode();
  if (mode === 'api') {
    return new OpenAICompatibleVisionProvider();
  }
  return new MockVisionProvider();
}
