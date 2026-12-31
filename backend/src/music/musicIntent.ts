import { callOpenAIChatCompletion, getActiveOpenAIConfig } from '../ai/openaiClient.js';
import type { EditPlan, MusicIntent, ShotRecord } from '../../../shared/types.js';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    throw new Error('MusicIntent LLM 未返回合法 JSON 对象');
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
}

function normalizeStringArray(raw: unknown, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return fallback;
  const cleaned = raw
    .map((x) => String(x || '').trim().toLowerCase())
    .filter((x) => x.length > 0);
  return cleaned.length > 0 ? Array.from(new Set(cleaned)).slice(0, 8) : fallback;
}

/**
 * Generates a strict JSON MusicIntent from existing EditPlan + ClipAnalysis.
 * Zero video re-analysis, zero Vision calls, never selects a specific track.
 */
export async function generateMusicIntent(params: {
  plan: EditPlan;
  shots: ShotRecord[];
}): Promise<{
  musicIntent: MusicIntent;
  model: string;
  tokenUsage: { promptTokens: number; completionTokens: number; totalTokens: number };
}> {
  const cfg = getActiveOpenAIConfig();
  const shotMap = new Map(params.shots.map((s) => [s.id, s]));

  // Compact factual summary from existing EditPlan + ClipAnalysis
  const clipSummaries = params.plan.selectedShots.map((sel) => {
    const rec = shotMap.get(sel.shotId);
    const ca = rec?.clipAnalysis;
    return {
      clipName: sel.clipName,
      role: sel.role,
      durationSec: sel.duration,
      scene: ca?.scene ?? null,
      subject: ca?.subject ?? null,
      shotType: ca?.shotType ?? null,
      lighting: ca?.lighting ?? null,
      color: ca?.color ?? null,
      visualTags: ca?.visualTags ?? [],
    };
  });

  const payload = {
    projectGoal: params.plan.projectGoal,
    styleKey: params.plan.styleKey,
    styleLabel: params.plan.styleLabel,
    styleDescription: params.plan.style,
    targetDurationSec: params.plan.targetDuration,
    actualDurationSec: params.plan.actualDuration,
    pacing: params.plan.pacing,
    emotionalCurve: params.plan.emotionalCurve,
    selectedClips: clipSummaries,
  };

  const systemPrompt = [
    '你是商业广告与企业宣传片的音乐总监（Music Supervisor）。',
    '根据输入的 EditPlan、镜头 ClipAnalysis、节奏（pacing）与情绪曲线（emotionalCurve），输出一份严格 JSON 格式的 MusicIntent，描述这条视频需要什么样的配乐。',
    '规则：',
    '1. 只输出严格 JSON 对象，禁止输出任何 Markdown 解释或自然语言前缀。',
    '2. 绝对不要挑选具体曲目，只描述音乐需求特征。',
    '3. 关于 BPM 与剪辑节奏的音乐配乐原则：',
    '   - 镜头平均时长（如 5–7 秒/镜）代表“视觉切镜频率”，不等于慢速抒情歌 BPM。',
    '   - 商业企业宣传片、工业制造/工程建设展示片即使镜头舒展，通常仍需要具备稳定推进感的中速/中高速节拍（常见约 95–125 BPM，使每个 5–7 秒镜头自然跨过 2–3 个小节，呈现专业秩序与前行动能），除非内容明确是悲伤/极慢抒情/纯冥想氛围才使用 <90 BPM。',
    '   - 请结合 projectGoal、style、emotionalCurve 独立给出合理的 bpmMin 和 bpmMax（宽度 12–20 BPM）。',
    '4. structure 请尽量使用标准结构词：intro, build, mid, climax, outro。',
    '5. JSON 必须包含以下字段：',
    '   - genre: string (如 "modern-industrial", "corporate-premium", "cinematic-emotional", "upbeat-commercial", "ambient-technology")',
    '   - mood: string[] (3-5 个英文小写情绪词，如 ["professional", "powerful", "premium", "modern", "steady"])',
    '   - energy: number (0.0 - 1.0)',
    '   - bpmMin: number (60 - 160)',
    '   - bpmMax: number (bpmMin - 180)',
    '   - vocalPreference: "instrumental" | "vocal_ok" | "vocal_preferred"',
    '   - structure: string[] (标准词: ["intro", "build", "mid", "climax", "outro"])',
    '   - instrumentation: string[] (英文小写配器词，如 ["electronic", "percussion", "bass", "synth-pad"])',
    '   - reasoning: string (简明中文说明为什么该视频需要这种配乐与 BPM 区间)',
  ].join('\n');

  const completion = await callOpenAIChatCompletion({
    model: cfg.directorModel,
    expectJson: true,
    temperature: 0.1,
    maxTokens: 700,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: JSON.stringify(payload) },
    ],
  });

  const parsed = extractJsonObject(completion.content);

  const rawBpmMin = Number(parsed.bpmMin);
  const rawBpmMax = Number(parsed.bpmMax);
  const bpmMin = Number.isFinite(rawBpmMin) ? Math.round(Math.min(160, Math.max(60, rawBpmMin))) : 108;
  const bpmMax = Number.isFinite(rawBpmMax)
    ? Math.round(Math.min(180, Math.max(bpmMin + 5, rawBpmMax)))
    : Math.max(bpmMin + 12, 124);

  const rawEnergy = Number(parsed.energy);
  const energy = Number.isFinite(rawEnergy) ? round2(Math.min(1, Math.max(0.05, rawEnergy))) : 0.7;

  const rawVocal = String(parsed.vocalPreference ?? 'instrumental').toLowerCase();
  const vocalPreference: MusicIntent['vocalPreference'] =
    rawVocal === 'vocal_ok' || rawVocal === 'vocal_preferred' ? rawVocal : 'instrumental';

  const musicIntent: MusicIntent = {
    genre: String(parsed.genre ?? 'modern-industrial').trim().toLowerCase() || 'modern-industrial',
    mood: normalizeStringArray(parsed.mood, ['professional', 'modern', 'powerful']),
    energy,
    bpmMin,
    bpmMax,
    vocalPreference,
    structure: normalizeStringArray(parsed.structure, ['intro', 'build', 'climax', 'outro']),
    instrumentation: normalizeStringArray(parsed.instrumentation, ['electronic', 'percussion', 'bass']),
    reasoning: String(parsed.reasoning ?? '匹配工程宣传片的专业感与推进节奏').trim(),
  };

  return {
    musicIntent,
    model: completion.model,
    tokenUsage: {
      promptTokens: completion.promptTokens,
      completionTokens: completion.completionTokens,
      totalTokens: completion.totalTokens,
    },
  };
}
