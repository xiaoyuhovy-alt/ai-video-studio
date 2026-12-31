import { getActiveOpenAIConfig } from './openaiClient.js';
import { analyzeShotWithVision } from './visionAnalyzer.js';
import type { VisionAnalyzeInput, VisionAnalyzeOutput, VisionProvider } from './visionProvider.js';

export class OpenAICompatibleVisionProvider implements VisionProvider {
  readonly providerType = 'openai_compatible' as const;

  getModelId(): string {
    return getActiveOpenAIConfig().visionModel;
  }

  async analyzeShot(input: VisionAnalyzeInput): Promise<VisionAnalyzeOutput> {
    const startedAt = Date.now();
    const res = await analyzeShotWithVision(input);
    const durationMs = Math.max(1, Date.now() - startedAt);
    return {
      provider: 'openai_compatible',
      visionModel: res.visionModel,
      visionRawJson: res.visionRawJson,
      clipAnalysis: res.clipAnalysis,
      tokenUsage: res.tokenUsage,
      durationMs,
    };
  }
}
