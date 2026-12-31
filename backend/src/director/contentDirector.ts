import { callOpenAIChatCompletion, getActiveOpenAIConfig } from '../ai/openaiClient.js';
import type { Asset, EditPlan, Project, ShotRecord } from '../../../shared/types.js';
import type {
  ContentStrategy,
  ContentStrategyValidationCheck,
  ContentStrategyValidationReport,
  InfoPriority,
  NarrativeBeatRole,
} from './contentStrategyTypes.js';

const VALID_BEAT_ROLES = new Set<NarrativeBeatRole>([
  'hook',
  'problem',
  'promise',
  'context',
  'proof',
  'process',
  'detail',
  'comparison',
  'result',
  'payoff',
  'cta',
]);

const VALID_PRIORITIES = new Set<InfoPriority>(['P0', 'P1', 'P2', 'P3']);

const FORBIDDEN_SUPERLATIVE_RE =
  /全国最大|行业第一|全网第一|世界领先|亚洲第一|\d+年经验|100%防水|绝对防水|抗\d+级台风|抗台风|质保终身|全网最低|免费赠送|决定.{0,8}刚度|安装精度|不塌|不抖|不积水|非预制拼装|原位焊接|工业级解决方案|交付无需想象|自有厂房|自己的厂房|非外包|非外协|不是外包|不是拼装|自主焊接|自主.{0,6}能力|同一团队|厂家自己完成|已投入实际使用|交付稳定性|工程可实现性|把钢构焊牢|稳稳落在|不敢拍|普通车棚厂|无法摆拍|无法后期模拟|不可伪造|现场铺装|大跨度|大尺寸|非后期添加|非后期合成|不是效果图或摆拍|非摆拍|非孤立CGI|不可控的?物理光效|全程|全过程|全阶段|施工能力/i;

const FORBIDDEN_THRESHOLD_RE =
  /行业.{0,8}阈值|纪录片阈值|后期稳帧|可稳帧|可接受稳帧|稳帧处理|MAFD.{0,12}(?:可|低于|阈值)/i;

const FORBIDDEN_BPM_IN_AUDIO_RE = /\bBPM\s*[:：]?\s*\d+|\d+\s*BPM\b/i;

const FORBIDDEN_FABRICATED_MEDIA_RE =
  /(?<![不无禁绝免])(?:调色模拟|模拟弧光|特效模拟)|焊渣掉落声|卷材摩擦声|车门声|焊接滋滋声|金属灼烧声|焊接弧光物理声效|物理声效|焊接声效/i;

const UNMEASURED_METRIC_RE = /\d+\s*米以上|超过\s*\d+\s*米|\d+\s*名工人/i;

const FABRICATED_CONTACT_RE =
  /(?:1[3-9]\d{9}|400[-\s]?\d{3,4}[-\s]?\d{3,4}|https?:\/\/\S+|www\.\S+\.[a-z]{2,}|微信号?\s*[:：]\s*[a-zA-Z0-9_-]{4,})/i;

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    throw new Error('Content Director 未返回合法 JSON 对象');
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
}

export interface GenerateContentStrategyInput {
  project: Project;
  assets: Asset[];
  shots: ShotRecord[];
  baselinePlan?: EditPlan | null;
  targetDuration?: number;
  objectiveOverride?: string;
  targetAudienceOverride?: string;
  targetPlatformOverride?: string;
  userGoalNote?: string;
}

/**
 * Phase 5 — Content Director v1:
 * Reads existing Project Context + Phase 2 Media/Vision intelligence (+ optional baseline EditPlan as diagnosis reference only)
 * and produces a strict JSON ContentStrategy.
 * NEVER modifies Phase 3A/3B/4A data and NEVER bypasses Edit Director.
 */
export async function generateContentStrategy(
  input: GenerateContentStrategyInput
): Promise<{
  strategy: ContentStrategy;
  validation: ContentStrategyValidationReport;
  model: string;
  tokenUsage: { promptTokens: number; completionTokens: number; totalTokens: number };
}> {
  const cfg = getActiveOpenAIConfig();
  const assetMap = new Map(input.assets.map((a) => [a.id, a]));
  const videoShots = input.shots.filter((s) => s.status === 'completed' && s.clipAnalysis);

  if (videoShots.length === 0) {
    throw new Error('当前项目没有已完成 Phase 2 分析的镜头，无法生成 ContentStrategy');
  }

  const targetDuration = input.targetDuration ?? input.baselinePlan?.targetDuration ?? 30;

  const shotEvidence = videoShots.map((s) => {
    const asset = assetMap.get(s.assetId);
    const ca = s.clipAnalysis!;
    const hasHighShake = (s.segments ?? []).some((seg) => seg.kind === 'high_shake');
    return {
      shotId: s.id,
      clipName: asset?.originalName ?? s.assetId,
      resolution: asset?.width && asset?.height ? `${asset.width}x${asset.height}` : null,
      durationSec: s.durationSec,
      usableRangeSec: [s.usableStart, s.usableEnd],
      hasHighShake,
      motionSummary: s.motionStats?.summary ?? null,
      lightingEvents: s.lightingEvents.map((e) => ({ type: e.type, rangeSec: [e.startSec, e.endSec] })),
      scene: ca.scene,
      subject: ca.subject,
      shotType: ca.shotType,
      cameraMotion: ca.cameraMotion,
      composition: ca.composition,
      lighting: ca.lighting,
      color: ca.color,
      visualFocus: ca.visualFocus,
      visualQuality: ca.visualQuality ?? ca.qualityScore,
      visualTags: ca.visualTags,
      recommendedUse: ca.recommendedUse,
      continuity: ca.continuity,
      anomalies: ca.anomalies ?? [],
    };
  });

  // Baseline EditPlan is provided ONLY as a diagnostic reference (never as a structural constraint)
  const baselineReference = input.baselinePlan
    ? {
        note: '仅作为现状工程相册基线诊断参考，禁止被其镜头顺序或重复结构反向限制！请从项目商业目标与真实素材证据独立推导最佳内容策略。',
        styleKey: input.baselinePlan.styleKey,
        actualDuration: input.baselinePlan.actualDuration,
        sequence: input.baselinePlan.selectedShots.map((sel) => ({
          shotId: sel.shotId,
          clipName: sel.clipName,
          duration: sel.duration,
          role: sel.role,
        })),
      }
    : null;

  const userPayload = {
    projectContext: {
      name: input.project.name,
      purpose: input.objectiveOverride || input.project.purpose || '商业获客短视频',
      vibe: input.project.vibe,
      briefNote: input.userGoalNote || input.project.briefNote || '30秒专业商业获客短视频，用真实工程过程证明施工与加工能力',
      targetDurationSec: targetDuration,
      targetAudience: input.targetAudienceOverride || 'unknown（请依据素材与商业目标合理推断目标受众类型）',
      targetPlatform: input.targetPlatformOverride || '短视频平台（抖音/视频号/小红书等竖屏信息流）',
    },
    availableShotsEvidence: shotEvidence,
    baselineReference,
  };

  const systemPrompt = [
    '你是商业短视频与企业获客内容的 Content Director（内容策略导演）。',
    '你的职责位于 Media/Vision 与 Edit Director 之间：你不直接剪辑时间线，而是基于项目目标与真实素材证据，制定一份严格 JSON 格式的 ContentStrategy，彻底解决“工程相册式镜头循环、缺乏信息递进、没有 Hook/Proof/Payoff/CTA”的问题。',
    '',
    '硬性事实等级系统（L0–L4，违反即校验失败）：',
    '- L0（素材直接可观察事实）：画面中有人在车间焊接、多人展开白色膜材、存在白色膜结构车棚/道路/车位标线/周边建筑。',
    '- L1（基于 L0 的直接视觉关系）：车棚与停车区域形成空间关系、多人协同展开大面积膜材、多镜头展示加工与成品不同阶段。',
    '- L2（用户/项目明确提供的业务事实）：仅当用户输入明确提供时才可使用。',
    '- L3（营销推断/受众假设/行业常识）：例如“采购方想看效果图之外的实际加工过程”，绝不得伪装成素材已证明的事实，对应 narrativeStructure beat 必须标为 status="hypothesis"。',
    '- L4（未经证实的企业/工程/商业事实）：必须放入 unsupportedClaims[]。',
    '★ 只有 L0 / L1 以及用户明确提供的 L2，才能进入 proofPoints / subtitleStrategy / voiceoverStrategy / corePromise / informationHierarchy / payoff！',
    '',
    '硬性红线（违反即失败）：',
    '1. 只输出严格 JSON 对象，禁止任何 Markdown 围栏外文字或自然语言前缀。',
    '2. 严禁将画面推导为企业所有权、归属、竞争对比、素材取证或工程性能事实！绝对禁止出现：自有厂房、自己的厂房、非外包、非外协、不是外包、不是拼装、自主焊接、自主能力、同一团队、厂家自己完成、大尺寸、大跨度（除非用户输入明确提供）、现场铺装、已投入实际使用、交付稳定性、工程可实现性、把钢构焊牢、稳稳落在、普通车棚厂不敢拍、无法摆拍、无法后期模拟、不可伪造、非后期添加、非后期合成、不是效果图或摆拍、非孤立CGI、不可控物理光效、施工能力、决定刚度、安装精度、抗台风、100%防水、交付无需想象；严禁未经测量的具体数字（如“10米以上”“4名工人”“6名工人”）；严禁虚构电话/微信/网址。',
    '3. 严禁使用暗示完整施工全链条的“全程/全过程/全阶段”！当前素材仅覆盖“钢结构焊接 → 膜材展开 → 成品车棚”，统一使用“从钢结构焊接、膜材展开到成品车棚，都有真实影像记录”这类准确表达。',
    '4. CTA 在用户未提供联系方式时，只能输出通用行动引导（如“咨询项目方案”或“了解更多工程方案”）。',
    '5. proofPoints[].claim 与 whatShotProves、informationHierarchy[].rationale 必须全部为纯 L0/L1 可观察事实或内容价值（例：“焊接动作与弧光在画面中同步出现”；“展示柔性膜材从静态材料到展开状态的真实过程，增加过程信息量”；“画面展示完整车棚与停车区域、道路及周边环境的空间关系”），不得升级成“施工能力”或“非后期添加”。',
    '6. Hook 与 hookReason 只需直接写“焊接弧光具有明显瞬时视觉冲击，可在前2秒快速建立真实施工场景，让观众产生继续观看的理由”，严禁使用“不可控物理光效”“确认不是效果图或摆拍”等表述。',
    '7. Problem beat 严禁制造竞争对手比较；若提出受众观看问题（如“除了效果图，实际加工与成品形态是什么样？”），必须标为 status="hypothesis"。',
    '8. 完整 30 秒叙事规划：narrativeStructure 必须包含明确的 role="payoff" 段落，且所有段落 approximateDuration 之和必须精确接近 targetDurationSec（30秒目标时合计须在 29.0–31.0 秒之间）。Payoff 只强调“从钢结构焊接、膜材展开到成品车棚，都有真实影像记录”。',
    '9. Voiceover / Subtitle 同样必须严格遵守 L0/L1/L2，绝不允许出现“全程/全过程/不是外包/自己的厂房/焊牢/稳稳落位”等表述。',
    '10. repetitionAvoidance[] 必须识别重复镜头并明确保留策略；高价值低清/高晃动镜头保留 rescueCandidate=true + rescuePriority="high"，但 rescueReason 只能写内容价值（如“该镜头为当前素材中唯一的 wide 视角多人膜材展开镜头，具有较高内容价值，建议保留为 rescue_candidate；具体画面修复能力留待后续 Shot Rescue 阶段处理”），严禁写“MAFD 可接受稳帧处理/可稳帧”。',
    '11. audioStrategy 严禁写具体 BPM 数字，严禁假设存在“焊接弧光物理声效/焊渣声/卷材声”等具体声音（audioBeats 只写“突出原始现场环境声”，ambientRole 只写“保留原始环境声层，后续按需补充声音设计”）；visualStrategy 只写真实素材构图与色调保持，不写“调色模拟”等字眼。',
    '12. subtitleStrategy 与 voiceoverStrategy 必须显式包含 "expressionLayerStatus": "expression_layer_pending"。不要被 baselineReference 限制，每个字段保持精炼凝练（20–45字），确保完整 JSON 一次性闭合。',
    '',
    '必须输出的严格 JSON Schema：',
    '{',
    '  "audience": string,',
    '  "objective": string,',
    '  "corePromise": string,',
    '  "hook": string,',
    '  "hookType": string,',
    '  "hookReason": string,',
    '  "hookCandidateShotIds": string[],',
    '  "narrativeStructure": [{ "id": string, "role": "hook"|"problem"|"promise"|"context"|"proof"|"process"|"detail"|"comparison"|"result"|"payoff"|"cta", "startIntent": string, "endIntent": string, "viewerQuestion": string, "informationDelivered": string, "requiredProof": string, "preferredShotTypes": string[], "approximateDuration": number, "status": "supported"|"hypothesis"|"unsupported" }],',
    '  "informationHierarchy": [{ "priority": "P0"|"P1"|"P2"|"P3", "information": string, "rationale": string, "supportingShotIds": string[] }],',
    '  "proofPoints": [{ "claim": string, "evidenceShotIds": string[], "evidenceClipNames": string[], "whatShotProves": string, "strength": "strong"|"moderate"|"weak" }],',
    '  "selectedMessage": string,',
    '  "payoff": string,',
    '  "cta": string,',
    '  "visualStrategy": string,',
    '  "audioStrategy": { "bgmRole": string, "ambientRole": string, "voiceoverRequired": boolean, "sfxRequired": boolean, "duckingMoments": string[], "silenceMoments": string[], "audioBeats": [{ "timeRangeSec": string, "bgmAction": string, "ambientAction": string, "purpose": string }] },',
    '  "subtitleStrategy": { "required": boolean, "keyMessages": string[], "timingIntent": [{ "timeRangeSec": string, "message": string, "purpose": string }], "styleIntent": string, "expressionLayerStatus": "expression_layer_pending" },',
    '  "voiceoverStrategy": { "required": boolean, "script": string, "timing": [{ "timeRangeSec": string, "line": string }], "expressionLayerStatus": "expression_layer_pending" },',
    '  "repetitionAvoidance": [{ "groupLabel": string, "shotIds": string[], "clipNames": string[], "redundantInformation": string, "keepShotId": string, "keepClipName": string, "reason": string }],',
    '  "shotRequirements": [{ "id": string, "informationGoal": string, "narrativeRole": string, "proofFor": string, "priority": "P0"|"P1"|"P2"|"P3", "preferredShotType": string, "avoidIf": string[], "candidateShotIds": string[], "rescueCandidate": boolean, "rescuePriority": "none"|"low"|"medium"|"high", "rescueReason": string }],',
    '  "unsupportedClaims": [{ "claim": string, "reason": string, "neededFromUser": string }],',
    '  "baselineImprovements": string[],',
    '  "confidence": number',
    '}',
  ].join('\n');

  let completion = await callOpenAIChatCompletion({
    model: cfg.directorModel,
    expectJson: true,
    temperature: 0.2,
    maxTokens: 6000,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: JSON.stringify(userPayload) },
    ],
  });

  let parsed = extractJsonObject(completion.content);
  let strategy = sanitizeContentStrategy(parsed);
  let validation = validateContentStrategy(
    strategy,
    videoShots,
    input.userGoalNote || input.project.briefNote || '',
    targetDuration
  );

  // Single deterministic self-correction pass if any factual-boundary or 30s-structure check failed
  if (!validation.passed) {
    const failedLines = validation.checks
      .filter((c) => c.status === 'FAIL')
      .map((c) => `- ${c.name}: ${c.detail}`)
      .join('\n');

    const retryCompletion = await callOpenAIChatCompletion({
      model: cfg.directorModel,
      expectJson: true,
      temperature: 0.1,
      maxTokens: 6000,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: JSON.stringify(userPayload) },
        { role: 'assistant', content: JSON.stringify(strategy) },
        {
          role: 'user',
          content: [
            '你刚才输出的 ContentStrategy 未通过 L0–L4 事实等级或 30 秒结构校验，必须逐项修正以下 FAIL 项并输出完整合法 JSON：',
            failedLines,
            '修正要求：',
            '1. 彻底删除所有 L4/越界表述（如全程/全过程/全阶段/非后期添加/不是效果图或摆拍/不可控物理光效/施工能力/自有厂房/非外包/自主焊接/大跨度/大尺寸/已投入实际使用/可接受稳帧处理），全部降级为纯 L0/L1 可观察事实（统一用“从钢结构焊接、膜材展开到成品车棚，都有真实影像记录”）。',
            '2. 确保 narrativeStructure 包含明确的 role="payoff" 段落，且所有段落 approximateDuration 之和在 29.0–31.0 秒之间。',
            '3. audioBeats 改为“突出原始现场环境声”，不假设焊接弧光物理声效；rescueReason 仅写内容价值，具体修复留待后续 Shot Rescue 阶段。',
          ].join('\n'),
        },
      ],
    });

    completion = retryCompletion;
    parsed = extractJsonObject(completion.content);
    strategy = sanitizeContentStrategy(parsed);
    validation = validateContentStrategy(
      strategy,
      videoShots,
      input.userGoalNote || input.project.briefNote || '',
      targetDuration
    );
  }

  return {
    strategy,
    validation,
    model: completion.model,
    tokenUsage: {
      promptTokens: completion.promptTokens,
      completionTokens: completion.completionTokens,
      totalTokens: completion.totalTokens,
    },
  };
}

function asStr(v: unknown, fallback = ''): string {
  if (typeof v !== 'string' || !v.trim()) return fallback;
  return v
    .trim()
    .replace(/不可伪造的?/g, '直观可观察的')
    .replace(/不可控的?物理光效/g, '瞬时焊接弧光');
}

function asStrArr(v: unknown): string[] {
  return Array.isArray(v) ? v.map((x) => String(x || '').trim()).filter(Boolean) : [];
}

function sanitizeContentStrategy(raw: Record<string, unknown>): ContentStrategy {
  const rawBeats = Array.isArray(raw.narrativeStructure) ? raw.narrativeStructure : [];
  const narrativeStructure = rawBeats.map((b, i) => {
    const obj = (b || {}) as Record<string, unknown>;
    const roleRaw = String(obj.role || 'context').toLowerCase() as NarrativeBeatRole;
    const role: NarrativeBeatRole = VALID_BEAT_ROLES.has(roleRaw) ? roleRaw : 'context';
    return {
      id: asStr(obj.id, `beat_${i + 1}`),
      role,
      startIntent: asStr(obj.startIntent),
      endIntent: asStr(obj.endIntent),
      viewerQuestion: asStr(obj.viewerQuestion),
      informationDelivered: asStr(obj.informationDelivered),
      requiredProof: asStr(obj.requiredProof),
      preferredShotTypes: asStrArr(obj.preferredShotTypes),
      approximateDuration: Math.max(1, Math.round(Number(obj.approximateDuration || 4) * 10) / 10),
      status:
        obj.status === 'unsupported'
          ? ('unsupported' as const)
          : obj.status === 'hypothesis'
            ? ('hypothesis' as const)
            : ('supported' as const),
    };
  });

  const rawHierarchy = Array.isArray(raw.informationHierarchy) ? raw.informationHierarchy : [];
  const informationHierarchy = rawHierarchy.map((h) => {
    const obj = (h || {}) as Record<string, unknown>;
    const pRaw = String(obj.priority || 'P2').toUpperCase() as InfoPriority;
    return {
      priority: VALID_PRIORITIES.has(pRaw) ? pRaw : ('P2' as InfoPriority),
      information: asStr(obj.information),
      rationale: asStr(obj.rationale),
      supportingShotIds: asStrArr(obj.supportingShotIds),
    };
  });

  const rawProofs = Array.isArray(raw.proofPoints) ? raw.proofPoints : [];
  const proofPoints = rawProofs.map((p) => {
    const obj = (p || {}) as Record<string, unknown>;
    const st = String(obj.strength || 'moderate').toLowerCase();
    return {
      claim: asStr(obj.claim),
      evidenceShotIds: asStrArr(obj.evidenceShotIds),
      evidenceClipNames: asStrArr(obj.evidenceClipNames),
      whatShotProves: asStr(obj.whatShotProves),
      strength: st === 'strong' || st === 'weak' ? (st as 'strong' | 'weak') : ('moderate' as const),
    };
  });

  const rawRep = Array.isArray(raw.repetitionAvoidance) ? raw.repetitionAvoidance : [];
  const repetitionAvoidance = rawRep.map((r) => {
    const obj = (r || {}) as Record<string, unknown>;
    return {
      groupLabel: asStr(obj.groupLabel),
      shotIds: asStrArr(obj.shotIds),
      clipNames: asStrArr(obj.clipNames),
      redundantInformation: asStr(obj.redundantInformation),
      keepShotId: asStr(obj.keepShotId),
      keepClipName: asStr(obj.keepClipName),
      reason: asStr(obj.reason),
    };
  });

  const rawReqs = Array.isArray(raw.shotRequirements) ? raw.shotRequirements : [];
  const shotRequirements = rawReqs.map((q, i) => {
    const obj = (q || {}) as Record<string, unknown>;
    const rRaw = String(obj.narrativeRole || 'proof').toLowerCase() as NarrativeBeatRole;
    const pRaw = String(obj.priority || 'P1').toUpperCase() as InfoPriority;
    const rpRaw = String(obj.rescuePriority || 'none').toLowerCase();
    return {
      id: asStr(obj.id, `req_${i + 1}`),
      informationGoal: asStr(obj.informationGoal),
      narrativeRole: VALID_BEAT_ROLES.has(rRaw) ? rRaw : ('proof' as NarrativeBeatRole),
      proofFor: asStr(obj.proofFor),
      priority: VALID_PRIORITIES.has(pRaw) ? pRaw : ('P1' as InfoPriority),
      preferredShotType: asStr(obj.preferredShotType),
      avoidIf: asStrArr(obj.avoidIf),
      candidateShotIds: asStrArr(obj.candidateShotIds),
      rescueCandidate: Boolean(obj.rescueCandidate),
      rescuePriority:
        rpRaw === 'high' || rpRaw === 'medium' || rpRaw === 'low'
          ? (rpRaw as 'high' | 'medium' | 'low')
          : ('none' as const),
      ...(obj.rescueReason ? { rescueReason: asStr(obj.rescueReason) } : {}),
    };
  });

  const rawUnsupported = Array.isArray(raw.unsupportedClaims) ? raw.unsupportedClaims : [];
  const unsupportedClaims = rawUnsupported.map((u) => {
    const obj = (u || {}) as Record<string, unknown>;
    return {
      claim: asStr(obj.claim),
      reason: asStr(obj.reason),
      neededFromUser: asStr(obj.neededFromUser),
    };
  });

  const audioRaw = (raw.audioStrategy || {}) as Record<string, unknown>;
  const audioBeatsRaw = Array.isArray(audioRaw.audioBeats) ? audioRaw.audioBeats : [];
  const audioStrategy = {
    bgmRole: asStr(audioRaw.bgmRole),
    ambientRole: asStr(audioRaw.ambientRole),
    voiceoverRequired: Boolean(audioRaw.voiceoverRequired),
    sfxRequired: Boolean(audioRaw.sfxRequired),
    duckingMoments: asStrArr(audioRaw.duckingMoments),
    silenceMoments: asStrArr(audioRaw.silenceMoments),
    audioBeats: audioBeatsRaw.map((ab) => {
      const o = (ab || {}) as Record<string, unknown>;
      return {
        timeRangeSec: asStr(o.timeRangeSec),
        bgmAction: asStr(o.bgmAction),
        ambientAction: asStr(o.ambientAction),
        purpose: asStr(o.purpose),
      };
    }),
  };

  const subRaw = (raw.subtitleStrategy || {}) as Record<string, unknown>;
  const subTimingRaw = Array.isArray(subRaw.timingIntent) ? subRaw.timingIntent : [];
  const subtitleStrategy = {
    required: Boolean(subRaw.required),
    keyMessages: asStrArr(subRaw.keyMessages),
    timingIntent: subTimingRaw.map((t) => {
      const o = (t || {}) as Record<string, unknown>;
      return {
        timeRangeSec: asStr(o.timeRangeSec),
        message: asStr(o.message),
        purpose: asStr(o.purpose),
      };
    }),
    styleIntent: asStr(subRaw.styleIntent),
    expressionLayerStatus: 'expression_layer_pending' as const,
  };

  const voRaw = (raw.voiceoverStrategy || {}) as Record<string, unknown>;
  const voTimingRaw = Array.isArray(voRaw.timing) ? voRaw.timing : [];
  const voiceoverStrategy = {
    required: Boolean(voRaw.required),
    script: asStr(voRaw.script),
    timing: voTimingRaw.map((t) => {
      const o = (t || {}) as Record<string, unknown>;
      return {
        timeRangeSec: asStr(o.timeRangeSec),
        line: asStr(o.line),
      };
    }),
    expressionLayerStatus: 'expression_layer_pending' as const,
  };

  const confRaw = Number(raw.confidence);
  const confidence = Number.isFinite(confRaw)
    ? Math.round(Math.min(1, Math.max(0, confRaw)) * 100) / 100
    : 0.8;

  return {
    audience: asStr(raw.audience, 'unknown'),
    objective: asStr(raw.objective),
    corePromise: asStr(raw.corePromise),
    hook: asStr(raw.hook),
    hookType: asStr(raw.hookType),
    hookReason: asStr(raw.hookReason),
    hookCandidateShotIds: asStrArr(raw.hookCandidateShotIds),
    narrativeStructure,
    informationHierarchy,
    proofPoints,
    selectedMessage: asStr(raw.selectedMessage),
    payoff: asStr(raw.payoff),
    cta: asStr(raw.cta),
    visualStrategy: asStr(raw.visualStrategy),
    audioStrategy,
    subtitleStrategy,
    voiceoverStrategy,
    repetitionAvoidance,
    shotRequirements,
    unsupportedClaims,
    baselineImprovements: asStrArr(raw.baselineImprovements),
    confidence,
  };
}

/**
 * Deterministic Anti-Fabrication & Contract Validator for ContentStrategy.
 */
export function validateContentStrategy(
  strategy: ContentStrategy,
  shots: ShotRecord[],
  userProvidedText: string,
  targetDurationSec = 30
): ContentStrategyValidationReport {
  const validShotIds = new Set(shots.map((s) => s.id));
  const checks: ContentStrategyValidationCheck[] = [];

  // 1. Required fields completeness
  const missing: string[] = [];
  if (!strategy.audience) missing.push('audience');
  if (!strategy.objective) missing.push('objective');
  if (!strategy.corePromise) missing.push('corePromise');
  if (!strategy.hook) missing.push('hook');
  if (!strategy.hookReason) missing.push('hookReason');
  if (strategy.narrativeStructure.length < 3) missing.push('narrativeStructure(<3)');
  if (strategy.informationHierarchy.length < 2) missing.push('informationHierarchy(<2)');
  if (strategy.proofPoints.length < 2) missing.push('proofPoints(<2)');
  if (!strategy.selectedMessage) missing.push('selectedMessage');
  if (!strategy.payoff) missing.push('payoff');
  if (!strategy.cta) missing.push('cta');
  if (!strategy.visualStrategy) missing.push('visualStrategy');
  if (strategy.shotRequirements.length < 2) missing.push('shotRequirements(<2)');

  checks.push({
    name: 'schema_fields_complete',
    status: missing.length === 0 ? 'PASS' : 'FAIL',
    detail: missing.length === 0 ? '全部核心战略字段完整' : `缺失或不足: ${missing.join(', ')}`,
  });

  // 2. Anti-fabrication: L0-L4 fact level check across all user-facing & strategic text
  const copyToAudit = [
    strategy.corePromise,
    strategy.hook,
    strategy.hookReason,
    strategy.selectedMessage,
    strategy.payoff,
    strategy.cta,
    strategy.visualStrategy,
    strategy.voiceoverStrategy.script,
    ...strategy.subtitleStrategy.keyMessages,
    ...strategy.informationHierarchy.map((h) => `${h.information} ${h.rationale}`),
    ...strategy.proofPoints.map((p) => `${p.claim} ${p.whatShotProves}`),
    ...strategy.narrativeStructure.map((n) => `${n.viewerQuestion} ${n.informationDelivered} ${n.requiredProof}`),
  ].join('\n');

  const superlativeHit = FORBIDDEN_SUPERLATIVE_RE.exec(copyToAudit);
  const superlativeAllowed = superlativeHit ? userProvidedText.includes(superlativeHit[0]) : true;
  checks.push({
    name: 'l0_l4_fact_level_boundary',
    status: !superlativeHit || superlativeAllowed ? 'PASS' : 'FAIL',
    detail: !superlativeHit
      ? '通过 L0–L4 事实等级审查，无未证实商业所有权/工程性能/竞争对比/夸大断言'
      : `检测到越界 L4/禁止表述: "${superlativeHit[0]}"`,
  });

  // 2b. No invented industry thresholds or stabilization claims
  const allStrategyJson = JSON.stringify(strategy);
  const thresholdHit = FORBIDDEN_THRESHOLD_RE.exec(allStrategyJson);
  checks.push({
    name: 'no_invented_industry_thresholds',
    status: !thresholdHit ? 'PASS' : 'FAIL',
    detail: !thresholdHit ? '未发明外部行业阈值或自行判定可稳帧' : `检测到编造阈值/稳帧结论: "${thresholdHit[0]}"`,
  });

  // 2c. No hardcoded BPM override in audioStrategy (belongs to Phase 4B-1.1 MusicIntent)
  const audioJson = JSON.stringify(strategy.audioStrategy);
  const bpmHit = FORBIDDEN_BPM_IN_AUDIO_RE.exec(audioJson);
  checks.push({
    name: 'no_bpm_override_in_audio_strategy',
    status: !bpmHit ? 'PASS' : 'FAIL',
    detail: !bpmHit ? 'audioStrategy 仅描述声音内容意图，未写死具体 BPM' : `audioStrategy 越界指定了 BPM: "${bpmHit[0]}"`,
  });

  // 2d. No fabricated visual effects or unverified source sound claims (ignores explicit negations like "不添加调色模拟")
  const visualAndAudio = `${strategy.visualStrategy}\n${audioJson}`;
  const cleanedNegations = visualAndAudio.replace(/(?:不添加|禁止|杜绝|不做|不采用)[^，。；\n]{0,12}(?:调色模拟|模拟弧光|特效模拟)/g, '');
  const mediaHit = FORBIDDEN_FABRICATED_MEDIA_RE.exec(cleanedNegations);
  checks.push({
    name: 'no_fabricated_visual_or_audio_evidence',
    status: !mediaHit ? 'PASS' : 'FAIL',
    detail: !mediaHit ? '未伪造视觉模拟证据或未经证实的源音频声音' : `检测到伪造视听证据: "${mediaHit[0]}"`,
  });

  // 2e. No unmeasured specific counts/dimensions in proofPoints
  const proofText = strategy.proofPoints.map((p) => `${p.claim} ${p.whatShotProves}`).join('\n');
  const metricHit = UNMEASURED_METRIC_RE.exec(proofText);
  const metricAllowed = metricHit ? userProvidedText.includes(metricHit[0]) : true;
  checks.push({
    name: 'no_unmeasured_numbers_in_proofs',
    status: !metricHit || metricAllowed ? 'PASS' : 'FAIL',
    detail: !metricHit ? 'proofPoints 无未经测量的具体米数/人数臆测' : `检测到未实测数字: "${metricHit[0]}"`,
  });

  // 3. Anti-fabrication: no fake contact info in CTA / script / subtitles
  const contactHit = FABRICATED_CONTACT_RE.exec(
    [strategy.cta, strategy.voiceoverStrategy.script, ...strategy.subtitleStrategy.keyMessages].join('\n')
  );
  const contactAllowed = contactHit ? userProvidedText.includes(contactHit[0]) : true;
  checks.push({
    name: 'no_fabricated_contact_info',
    status: !contactHit || contactAllowed ? 'PASS' : 'FAIL',
    detail: !contactHit
      ? `CTA 安全无虚构联系方式（cta="${strategy.cta}"）`
      : `检测到疑似虚构联系方式: "${contactHit[0]}"`,
  });

  // 4. Proof points grounded in real shots with concrete "whatShotProves"
  const badProofs: string[] = [];
  for (const p of strategy.proofPoints) {
    if (p.evidenceShotIds.length === 0) badProofs.push(`${p.claim}: 无证据 shotId`);
    const invalidIds = p.evidenceShotIds.filter((id) => !validShotIds.has(id));
    if (invalidIds.length > 0) badProofs.push(`${p.claim}: 不存在的 shotId(${invalidIds.join(',')})`);
    if (p.whatShotProves.length < 10) badProofs.push(`${p.claim}: whatShotProves 过于空洞`);
  }
  checks.push({
    name: 'proof_points_grounded_in_real_shots',
    status: strategy.proofPoints.length >= 2 && badProofs.length === 0 ? 'PASS' : 'FAIL',
    detail:
      badProofs.length === 0
        ? `全部 ${strategy.proofPoints.length} 项 Proof 均绑定真实 Shot 且具体说明证明内容`
        : badProofs.join('; '),
  });

  // 5. Repetition avoidance grounded in real shots
  const badRep: string[] = [];
  for (const r of strategy.repetitionAvoidance) {
    const invalidIds = r.shotIds.filter((id) => !validShotIds.has(id));
    if (invalidIds.length > 0) badRep.push(`${r.groupLabel}: 不存在的 shotId(${invalidIds.join(',')})`);
    if (r.keepShotId && !validShotIds.has(r.keepShotId)) badRep.push(`${r.groupLabel}: keepShotId 不存在`);
  }
  checks.push({
    name: 'repetition_avoidance_grounded',
    status: strategy.repetitionAvoidance.length >= 1 && badRep.length === 0 ? 'PASS' : 'FAIL',
    detail:
      strategy.repetitionAvoidance.length >= 1 && badRep.length === 0
        ? `识别 ${strategy.repetitionAvoidance.length} 组信息重复镜头并明确保留策略`
        : badRep.join('; ') || '未输出 repetitionAvoidance',
  });

  // 6. Information hierarchy has P0 & P1
  const hasP0 = strategy.informationHierarchy.some((h) => h.priority === 'P0');
  const hasP1 = strategy.informationHierarchy.some((h) => h.priority === 'P1');
  checks.push({
    name: 'information_hierarchy_p0_p1_present',
    status: hasP0 && hasP1 ? 'PASS' : 'FAIL',
    detail: `P0=${strategy.informationHierarchy.filter((h) => h.priority === 'P0').length}, P1=${strategy.informationHierarchy.filter((h) => h.priority === 'P1').length}, P2=${strategy.informationHierarchy.filter((h) => h.priority === 'P2').length}, P3=${strategy.informationHierarchy.filter((h) => h.priority === 'P3').length}`,
  });

  // 7. Expression layer explicitly marked pending (no hidden TTS/Subtitle renderer scope creep)
  const exprMarked =
    strategy.subtitleStrategy.expressionLayerStatus === 'expression_layer_pending' &&
    strategy.voiceoverStrategy.expressionLayerStatus === 'expression_layer_pending';
  checks.push({
    name: 'expression_layer_pending_marked',
    status: exprMarked ? 'PASS' : 'FAIL',
    detail: exprMarked ? 'subtitleStrategy / voiceoverStrategy 均明确标记 expression_layer_pending' : '未标记 expression_layer_pending',
  });

  // 8. Audio strategy has narrative beats
  checks.push({
    name: 'audio_strategy_narrative_defined',
    status: Boolean(strategy.audioStrategy.bgmRole && strategy.audioStrategy.audioBeats.length >= 2) ? 'PASS' : 'FAIL',
    detail: `audioBeats=${strategy.audioStrategy.audioBeats.length}, ambientRole="${strategy.audioStrategy.ambientRole.slice(0, 40)}"`,
  });

  // 9. Narrative includes explicit Payoff beat
  const hasPayoffBeat = strategy.narrativeStructure.some((b) => b.role === 'payoff');
  checks.push({
    name: 'narrative_has_payoff_beat',
    status: hasPayoffBeat ? 'PASS' : 'FAIL',
    detail: hasPayoffBeat
      ? `包含明确 payoff 段落（结构: ${strategy.narrativeStructure.map((b) => b.role).join('→')}）`
      : `narrativeStructure 缺少 role="payoff" 段落（当前: ${strategy.narrativeStructure.map((b) => b.role).join('→')}）`,
  });

  // 10. Narrative total approximateDuration covers targetDuration cleanly (±1.5s)
  const narrativeTotalDur =
    Math.round(strategy.narrativeStructure.reduce((acc, b) => acc + b.approximateDuration, 0) * 10) / 10;
  const durOk = Math.abs(narrativeTotalDur - targetDurationSec) <= 1.5;
  checks.push({
    name: 'narrative_duration_matches_target',
    status: durOk ? 'PASS' : 'FAIL',
    detail: `narrative合计=${narrativeTotalDur}s vs target=${targetDurationSec}s (允许 ±1.5s)`,
  });

  return {
    passed: checks.every((c) => c.status === 'PASS'),
    checks,
  };
}
