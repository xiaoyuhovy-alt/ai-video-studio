import crypto from 'node:crypto';
import fs from 'node:fs';
import { callOpenAIChatCompletion, getActiveOpenAIConfig } from './openaiClient.js';
import type {
  Asset,
  CameraMotionType,
  ClipAnalysis,
  ShotMotionStats,
  ShotType,
  TokenUsage,
} from '../../../shared/types.js';

export const VISION_PROMPT_VERSION = 'v2.3';

const VALID_SHOT_TYPES = new Set<ShotType>(['wide', 'medium', 'close_up', 'detail', 'aerial', 'unknown']);
const VALID_CAMERA_MOTIONS = new Set<CameraMotionType>([
  'static',
  'slow_pan',
  'fast_pan',
  'tilt',
  'dolly',
  'tracking',
  'handheld',
  'drone',
  'mixed',
  'unknown',
]);

export const VISION_SYSTEM_PROMPT = `你是一位专业的商业宣传片与工程纪录片剪辑素材分析师（AI 导演的视觉理解层）。
你会收到一个视频镜头的：
1) 原始比例的关键帧图像（首帧、中帧、尾帧，以及拼合后的无黑边 Contact Sheet）
2) 该镜头的时长与 Phase 2 媒体层技术数据（4fps 帧间运动特征 motionStats、电焊/瞬时闪光事件 lightingEvents、内部运动分段 segments）

分析原则：
- 严禁猜测或编造画面中看不到的内容，一切以真实画面为准。
- 运镜判断（cameraMotion）必须结合背景建筑/窗户是否位移以及 motionStats 共同判断：若 lightingEvents 包含 welding_flash（电焊弧光闪烁）且背景几乎未动，应判断为 static 或 handheld，而不是 fast_pan。
- 重点关注剪辑价值：visualFocus（观众真正该看什么）、usableStart/usableEnd（该镜头最值得进成片的秒数区间）、recommendedUse（适合与不适合的剪辑位置）、anomalies（水印、路人、杂物、遮挡、过曝、明显抖动、安全隐患、低分辨率等）、continuity（与前后镜头的视觉衔接特征）。
- visualQuality 必须严格拉开梯度（0–100，禁止所有镜头都打 85 分）：
  * 90–100：电影级/商业成片级，画面干净稳定、无水印、无路人杂物、曝光极佳；
  * 75–89：良好可用，构图主体明确，但有轻微瑕疵（如轻微手持晃动或轻微过曝/阴天偏灰）；
  * 60–74：中等需裁剪处理，存在明显瑕疵（参考扣分：手机水印 -10、无关路人/车辆入画 -10、明显手持抖动 -15、地面杂物 -8、低分辨率<540p -15）；
  * 40–59：明显废片风险（严重抖动、主体出画、杂乱且难以裁救），建议淘汰。
- 严格只输出一个合法 JSON 对象，禁止输出任何 Markdown 代码块、解释文字或多余前后缀。

必须严格符合以下 14 字段 JSON 结构：
{
  "scene": "简洁准确的中文场景描述",
  "subject": "核心拍摄主体",
  "shotType": "wide | medium | close_up | detail | aerial | unknown",
  "composition": "构图特征简述",
  "cameraMotion": "static | slow_pan | fast_pan | tilt | dolly | tracking | handheld | drone | mixed | unknown",
  "lighting": "光线条件简述",
  "color": "色调倾向简述",
  "visualFocus": "这个镜头真正应该让观众看什么",
  "visualQuality": 85,
  "visualTags": ["标签1", "标签2", "标签3"],
  "usableStart": 1.0,
  "usableEnd": 5.0,
  "recommendedUse": {
    "suitable": ["开场", "环境建立", "施工过程", "工艺细节", "节奏转场", "结尾定格"],
    "avoid": ["不适合的位置或原因"]
  },
  "continuity": "与前后镜头的视觉衔接建议（色彩/运动方向/景别过渡）",
  "anomalies": ["如：底部手机水印", "如：路人迎面走入画面"],
  "confidence": 0.88
}`;

export function buildVisionCacheKey(params: {
  contentHash: string;
  startSec: number;
  endSec: number;
  motionProfile: string;
  visionModel: string;
}): string {
  const raw = [
    VISION_PROMPT_VERSION,
    params.visionModel,
    params.contentHash,
    params.startSec.toFixed(2),
    params.endSec.toFixed(2),
    params.motionProfile,
  ].join('|');
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function extractStrictJson(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!unfenced.startsWith('{') || !unfenced.endsWith('}')) {
    throw new Error(`Vision 返回非严格 JSON：${trimmed.slice(0, 160)}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(unfenced);
  } catch (err) {
    throw new Error(`Vision JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Vision 返回的 JSON 不是对象');
  }
  return parsed as Record<string, unknown>;
}

function asString(v: unknown, fallback: string): string {
  return typeof v === 'string' && v.trim() ? v.trim() : fallback;
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean)
    .slice(0, 12);
}

export function normalizeClipAnalysis(
  raw: Record<string, unknown>,
  bounds?: { startSec: number; endSec: number }
): ClipAnalysis {
  const rawShotType = String(raw.shotType ?? raw.shot_type ?? 'unknown').toLowerCase() as ShotType;
  const shotType: ShotType = VALID_SHOT_TYPES.has(rawShotType) ? rawShotType : 'unknown';

  const rawMotion = String(raw.cameraMotion ?? raw.camera_motion ?? 'unknown').toLowerCase() as CameraMotionType;
  const cameraMotion: CameraMotionType = VALID_CAMERA_MOTIONS.has(rawMotion) ? rawMotion : 'unknown';

  let qualityScore = Number(raw.visualQuality ?? raw.qualityScore ?? raw.quality_score ?? 70);
  if (!Number.isFinite(qualityScore)) qualityScore = 70;
  if (qualityScore > 0 && qualityScore <= 1) {
    qualityScore = Math.round(qualityScore * 100);
  }
  qualityScore = Math.max(0, Math.min(100, Math.round(qualityScore)));

  let confidence = Number(raw.confidence ?? 0.75);
  if (!Number.isFinite(confidence)) confidence = 0.75;
  if (confidence > 1 && confidence <= 100) {
    confidence = confidence / 100;
  }
  confidence = Math.round(Math.max(0, Math.min(1, confidence)) * 100) / 100;

  const recRaw = (raw.recommendedUse ?? raw.recommended_use ?? {}) as Record<string, unknown>;
  const suitable = Array.isArray(recRaw)
    ? asStringArray(recRaw)
    : asStringArray(recRaw.suitable ?? recRaw.recommended ?? []);
  const avoid = Array.isArray(recRaw) ? [] : asStringArray(recRaw.avoid ?? recRaw.notRecommended ?? []);

  const rawUsableStart = Number(raw.usableStart ?? raw.usable_start ?? bounds?.startSec ?? 0);
  const rawUsableEnd = Number(raw.usableEnd ?? raw.usable_end ?? bounds?.endSec ?? 0);
  const minS = bounds?.startSec ?? 0;
  const maxE = bounds?.endSec ?? Math.max(rawUsableEnd, minS);
  const usableStart = Number.isFinite(rawUsableStart)
    ? Math.round(Math.max(minS, Math.min(maxE, rawUsableStart)) * 100) / 100
    : minS;
  const usableEnd = Number.isFinite(rawUsableEnd)
    ? Math.round(Math.max(usableStart, Math.min(maxE, rawUsableEnd)) * 100) / 100
    : maxE;

  return {
    scene: asString(raw.scene, '未识别场景'),
    subject: asString(raw.subject, '未识别主体'),
    shotType,
    cameraMotion,
    composition: asString(raw.composition, '常规构图'),
    lighting: asString(raw.lighting, '自然光'),
    color: asString(raw.color, '中性'),
    qualityScore,
    visualQuality: qualityScore,
    visualFocus: asString(raw.visualFocus ?? raw.visual_focus, ''),
    usableStart,
    usableEnd,
    continuity: asString(raw.continuity, ''),
    anomalies: asStringArray(raw.anomalies),
    visualTags: asStringArray(raw.visualTags ?? raw.visual_tags ?? raw.tags),
    recommendedUse: { suitable, avoid },
    confidence,
  };
}

export async function analyzeShotWithVision(params: {
  asset: Asset;
  shotIndex: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  contactSheetPath: string;
  motionStats: ShotMotionStats | null;
}): Promise<{
  visionModel: string;
  visionRawJson: Record<string, unknown>;
  clipAnalysis: ClipAnalysis;
  tokenUsage: TokenUsage;
}> {
  const cfg = getActiveOpenAIConfig();
  const imageBuffer = await fs.promises.readFile(params.contactSheetPath);
  const base64Image = imageBuffer.toString('base64');

  const userMetadataPayload = {
    shotIndex: params.shotIndex,
    timeRangeSec: {
      start: params.startSec,
      end: params.endSec,
      duration: params.durationSec,
    },
    mediaInfo: {
      width: params.asset.width,
      height: params.asset.height,
      aspectRatio: params.asset.aspectRatio,
      fps: params.asset.fps,
      rotation: params.asset.rotation,
      isHdr: params.asset.isHdr,
      hasAudio: params.asset.hasAudio,
    },
    motionStats: params.motionStats,
  };

  const result = await callOpenAIChatCompletion({
    model: cfg.visionModel,
    expectJson: true,
    temperature: 0.2,
    maxTokens: 1100,
    messages: [
      { role: 'system', content: VISION_SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: `请结合以下镜头技术元数据（无项目目标预设，仅做纯视觉与剪辑潜力分析）以及附带的无黑边三帧 Contact Sheet，输出严格 14 字段 JSON：\n${JSON.stringify(userMetadataPayload, null, 2)}`,
          },
          {
            type: 'image_url',
            image_url: {
              url: `data:image/jpeg;base64,${base64Image}`,
              detail: 'auto',
            },
          },
        ],
      },
    ],
  });

  const visionRawJson = extractStrictJson(result.content);
  const clipAnalysis = normalizeClipAnalysis(visionRawJson, {
    startSec: params.startSec,
    endSec: params.endSec,
  });

  return {
    visionModel: result.model,
    visionRawJson,
    clipAnalysis,
    tokenUsage: {
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
      totalTokens: result.totalTokens,
      imageCount: 1,
      cacheHit: false,
    },
  };
}
