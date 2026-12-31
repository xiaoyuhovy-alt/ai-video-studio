import { DEFAULT_AI_CONFIG } from '../config.js';
import { getSetting } from '../db/database.js';

export interface OpenAIConfig {
  baseUrl: string;
  apiKey: string;
  visionModel: string;
  directorModel: string;
}

export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'low' | 'high' | 'auto' } };

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ChatContentPart[];
}

export interface ChatCompletionResult {
  content: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export function getActiveOpenAIConfig(): OpenAIConfig {
  return {
    baseUrl: (getSetting('aiBaseUrl') ?? DEFAULT_AI_CONFIG.aiBaseUrl).replace(/\/+$/, ''),
    apiKey: getSetting('aiApiKey') ?? DEFAULT_AI_CONFIG.aiApiKey,
    visionModel: getSetting('aiVisionModel') ?? DEFAULT_AI_CONFIG.aiVisionModel,
    directorModel: getSetting('aiDirectorModel') ?? DEFAULT_AI_CONFIG.aiDirectorModel,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function callOpenAIChatCompletion(params: {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  expectJson?: boolean;
  maxRetries?: number;
}): Promise<ChatCompletionResult> {
  const cfg = getActiveOpenAIConfig();
  if (!cfg.apiKey) {
    throw new Error('未配置 AI API Key，请先在右上角「设置」页面或 .env 文件中填写 OpenAI 兼容接口密钥');
  }

  const endpoint = `${cfg.baseUrl}/chat/completions`;
  const maxAttempts = Math.max(1, (params.maxRetries ?? 3) + 1);

  const doRequest = async (useJsonFormat: boolean): Promise<Response> => {
    const body: Record<string, unknown> = {
      model: params.model,
      messages: params.messages,
      temperature: params.temperature ?? 0.2,
      max_tokens: params.maxTokens ?? 1200,
    };
    if (useJsonFormat) {
      body.response_format = { type: 'json_object' };
    }

    return fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
  };

  let response: Response | null = null;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      response = await doRequest(Boolean(params.expectJson));

      // Fallback if gateway rejects response_format
      if (response.status === 400 && params.expectJson) {
        const errText = await response.text().catch(() => '');
        if (/response_format|json_object/i.test(errText)) {
          response = await doRequest(false);
        } else {
          throw new Error(`AI API 返回 400: ${errText.slice(0, 300)}`);
        }
      }

      // Exponential backoff + jitter for 429 / 503 transient errors
      if ((response.status === 429 || response.status === 503) && attempt < maxAttempts) {
        const baseMs = 2000 * Math.pow(2, attempt - 1); // 2s, 4s, 8s
        const jitterMs = Math.floor(Math.random() * 1200);
        await sleep(baseMs + jitterMs);
        continue;
      }

      break;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxAttempts) {
        const baseMs = 1500 * Math.pow(2, attempt - 1);
        const jitterMs = Math.floor(Math.random() * 800);
        await sleep(baseMs + jitterMs);
        continue;
      }
      throw lastError;
    }
  }

  if (!response) {
    throw lastError ?? new Error('AI API 请求无响应');
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`AI API 请求失败 (${response.status}): ${errText.slice(0, 300)}`);
  }

  const data = (await response.json()) as {
    model?: string;
    choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };

  const rawContent = data.choices?.[0]?.message?.content;
  let content = '';
  if (typeof rawContent === 'string') {
    content = rawContent;
  } else if (Array.isArray(rawContent)) {
    content = rawContent.map((p) => p.text ?? '').join('\n');
  }

  if (!content.trim()) {
    throw new Error('AI API 返回了空内容');
  }

  const promptTokens = Number(data.usage?.prompt_tokens ?? 0);
  const completionTokens = Number(data.usage?.completion_tokens ?? 0);
  const totalTokens = Number(data.usage?.total_tokens ?? promptTokens + completionTokens);

  return {
    content,
    model: data.model || params.model,
    promptTokens,
    completionTokens,
    totalTokens,
  };
}
