# OpenFilm Visual Packaging v1 — Contract & Technical Design

> [!IMPORTANT]
> **阶段状态：`OPENFILM_VISUAL_PACKAGING_V1_DESIGN_READY`**
> 本阶段**仅产出 Contract + Technical Design 文档**，零生产代码修改。
> 核心铁律：**「导演层决定内容，OpenFilm Packaging 决定表现；包装层严禁演化为第二个导演。」**

---

## 1. 现有 OpenFilm Integration v1 架构审计

基于对 [openfilmCompiler.ts](file:///C:/Users/zhangpengfei/.gemini/antigravity/scratch/ai-video-studio/backend/src/openfilm/openfilmCompiler.ts)（555 行）及已实渲双样本 `film.html` 的逐行审计：

### 1.1 当前结构盘点
| 维度 | 现有实现现状 |
| :--- | :--- |
| **`film.html` 结构** | 极简声明式 HTML：`<meta name="viewport" content="width=W, height=H">` + 1 个视频 `<section>` + 0–1 个 BGM `<section>` |
| **Track 堆叠模型** | OpenFilm 规范中 `<section>` **从上到下渲染（顶部先绘制在最前景）**，空白处透明 |
| **Timeline / Trim 映射** | `<video id="shot_01" src="assets/...#t=in,out" at="timelineStart" volume="...">`；100% 确定性 0 漂移 |
| **构图与去水印裁切** | 复用冻结 `resolveDisplayDimensions` + `resolveFramingMode`；`cropBottomPct` 通过 CSS 视口底部裁切（`height: ceil(H / (1 - p/100))` + `object-fit: cover; object-position: center top`）零重编码完成 |
| **音频处理** | `<video volume="linear(ambientGainDb)">` + `<audio id="bgm_01" src="...#t=offset,end" at="0" volume="linear(bgmGainDb)" overrides='[{"fade":[in,out]}]'>`；无 BGM 时完全不生成音频 `<section>` |
| **Render & Look 流程** | `renderOpenFilmProject()` 调用 `npx openfilm@latest film render --fps 30`；`inspectOpenFilmProject()` 支持 `film look` 12 帧接触表与 `film look --full` 逐帧白闪/黑帧/跳帧审计 |
| **Validator & Traceability** | `verifyOpenFilmTimelineFidelity()` 回读 `film.html` 校验 5 项硬指标（`shotCount` / `order & #t` / `at` / `totalDuration` / `traceability=100%`），并输出 `shotsTrace`、`audioTrace`、`unsupportedMappings` |

### 1.2 安全承载区 vs 严禁触碰区

| 区域 | 分类 | 说明 |
| :--- | :--- | :--- |
| **新增顶层 Overlay `<section>`（位于视频 `<section>` 之前）** | ✅ **安全承载区** | 放置 `<iframe src="overlays/*.html#t=0,dur" at="t">`（透明背景、纯 `window.film.frame(t)` 确定性渲染），用于 Subtitle、Dynamic Text、Hook Reinforcement、CTA Visual Carrier |
| **`<head><style>` 动效与排版样式** | ✅ **安全承载区** | 承载基础 CSS `@keyframes`（仅限 `opacity` / 轻量 `translate` / `scale`，严禁改写 `<video>` 的 `width/height/top/left/object-fit/object-position`） |
| **`<video>` 的非破坏性基础进出场属性** | ✅ **受限承载区** | 仅允许在原时间窗内叠加极简 `overrides` 淡入淡出（如末镜 `fade_out`）或 CSS `opacity` 过渡，**严禁改变 `#t=in,out`、`at=`、时长或构图盒模型** |
| **底部预留 SFX `<section>`（位于 BGM `<section>` 之后）** | ⏸️ **V1-B 预留区** | V1-A 仅保留接口字段，不生成任何 SFX `<audio>` 节点 |
| **视频 `<section>` 的 `shot` 列表、顺序、`#t=in,out`、`at=`** | 🚫 **严禁触碰** | 冻结导演真相源，Packaging 层只读 |
| **`resolveDisplayDimensions` / `resolveFramingMode` / `cropBottomPct` CSS 盒模型** | 🚫 **严禁触碰** | 已通过 E2E-1.1 / 车棚 / 宠物验收，严禁被包装层覆盖 |
| **BGM `<section>`（`bgmAssetId` / `#t` / `volume` / `fade`）与 `<video volume>`** | 🚫 **严禁触碰** | V1-A 不修改 Phase 4A/4B 混音参数 |
| **Phase 1–6B 源码 & 冻结 `openfilmCompiler.ts` 核心编译逻辑** | 🚫 **严禁触碰** | Packaging 必须作为**外置后置装饰层 / 独立包装编译器（Decorator / Composer）**叠加在冻结编译产物之上，不破坏既有无包装 1:1 路径 |

---

## 2. 「导演权」vs「包装权」权限矩阵

| 能力项 | Director（Phase 5 / 6A / 6B） | Packaging（OpenFilm Visual Packaging） | 边界说明 |
| :--- | :---: | :---: | :--- |
| 选镜头（Shot Selection） | ✅ | ❌ | Packaging 严禁增删或替换任何 `shotId` |
| 镜头顺序（Shot Order） | ✅ | ❌ | 严格锁定 `EditPlan.selectedShots` 顺序 |
| `sourceStart / sourceEnd` | ✅ | ❌ | 严禁为了转场或文字展示延长/缩短源区间 |
| Beat 结构与叙事角色 | ✅ | ❌ | Packaging 只消费 Beat 语义，不得重排 Beat |
| Core Promise（核心承诺） | ✅ | ❌ | 包装文案只能提炼自既定 Promise/Proof，严禁自创承诺 |
| Proof（证明点与事实边界） | ✅ | ❌ | 严禁突破 L0–L3 边界或引入 L4 未证实主张 |
| Payoff 逻辑与止盈点 | ✅ | ❌ | 严禁为了放 CTA 卡片拉长成片总时长或制造 Zero-Gain Tail |
| **字幕表现（Subtitle / Caption）** | ❌ | ✅ | 字体、字号、安全区定位、换行、显隐节奏、可读性底托 |
| **动态文字（Dynamic Text）** | ❌ | ✅ | 轻量动效、关键词强调、入场/退场节奏（文案必须 100% 溯源） |
| **转场表现（Transition）** | ❌ | ✅ | 仅限视觉表现层，且不得引起总时长漂移或源区间篡改 |
| **视觉层级（Visual Hierarchy）** | ❌ | ✅ | Safe Area 约束、层级叠放、避免遮挡主体与防元素碰撞 |
| **CTA 视觉表现（CTA Carrier）** | ❌ | ✅ | 仅当 Strategy 存在合法 `cta.type !== 'none'` 且满足 Q5 契约时渲染对应视觉载体 |
| **SFX 表现** | ❌ | ⏸️ **后续 V1-B** | V1-A 仅预留数据结构占位，不实现音频生成或混音 |

### 显式记录的「灰区」（设计期不自行拍板，留待人工决策）
1. **灰区 G1｜Cross-Dissolve 叠化转场 vs 0 漂移契约**：
   - OpenFilm 原生 cross-dissolve（`data-link` 双轨重叠）要么需要向前后镜头借用额外 handle（会改动 `#t=in,out`），要么会缩短总时长（会改变 `at=` 与 `totalDuration`）。
   - **待确认**：V1-A 是否严格限定为**「零时长漂移基础转场」**（仅 `hard_cut` + 末镜 `fade_out` / 极短 `0.12s–0.20s` 不改时长单向淡入或轻量微推），把 `cross_dissolve` 留到后续明确允许 handle 借用的版本？
2. **灰区 G2｜无语音素材的字幕文案来源**：
   - 车棚 E2E-3B 与宠物 E2E-3C 均无口播人声（`needsVoiceover: false`），字幕/动态文字只能来源于 `ContentStrategy`（`hook.viewerQuestionTriggered`、`proofPoints[].observedFact / marketingFraming`、`payoff`、`cta.intent`、`Q6`）的精炼提炼。
   - **待确认**：V1-A 的字幕文案是采用**纯确定性规则从冻结 Strategy 字段直接映射/截断**（0 LLM 调用、100% 零幻觉风险），还是允许一个受 L0–L3 强校验约束的轻量文案提炼步骤？
3. **灰区 G3｜CTA 在无商业目标样本（如宠物 `soft_engagement`）上的表现**：
   - 车棚具有明确商业目标（`lead_inquiry`），宠物无商业目标（`soft_engagement`）。
   - **待确认**：当 `cta.type === 'soft_engagement'` 时，V1-A 是默认不叠加卡片（或仅在末镜安全区呈现极克制的轻互动提示），而仅对 `lead_inquiry` 渲染完整 CTA 视觉条？

---

## 3. Packaging 输入 / 输出与核心数据结构草案

### 3.1 输入（全只读，绝不回写）
- `editPlan`: 冻结的 `EditPlan` / `StrategyBoundEditPlan`（唯一时间线与切点真相源）
- `strategy`: 冻结的 `ContentStrategy`（提供 `Q1/Q6`、`proofPoints`、`payoff`、`cta`、`inheritedUnsupportedClaims`、`forbiddenCopyPhrases`）
- `compiledBase`: 冻结 `openfilmCompiler.ts` 产出的 `OpenFilmCompileResult`（含 `target`、`shotsTrace`、`audioTrace`、`totalDurationSec`）
- `packagingOptions`: 题材无关的视觉风格预设（如 `clean_editorial` / `industrial_minimal`）、平台安全区规格（如抖音/视频号/小红书 `9:16` Safe Area）

### 3.2 输出
- `packagingPlan`: 机器可读的 `VisualPackagingPlan` JSON
- 包装后的 OpenFilm 项目目录（在独立输出目录下生成，**不覆盖**原始无包装基线目录）：
  ```text
  openfilm-packaged/
  ├── assets/          # 与基线完全一致的原始媒体
  ├── overlays/        # 纯确定性 window.film.frame(t) 透明 HTML 覆盖页
  │   ├── hook_01.html
  │   ├── sub_01.html
  │   └── cta_01.html
  ├── film.html        # 顶部新增 Overlay <section>，底层视频与音频 <section> 零改动
  └── packaging_audit.json
  ```
- `packagingAudit`: 11 项硬审计报告（`PackagingAuditReport`）

### 3.3 核心 TypeScript 数据结构草案

```ts
export type PackagingFactLevel = 'L0' | 'L1' | 'L2' | 'L3';

export type SafeAreaZone =
  | 'top_safe'       // 顶部安全区（避开状态栏与顶部控件，9:16 约 y: 12%–24%）
  | 'upper_mid'      // 中上区（仅 Hook 轻量标题使用，避开主体中心）
  | 'lower_third'    // 字幕标准区（9:16 约 y: 66%–78%，避开底部操作栏与昵称区）
  | 'bottom_cta';    // 末镜 CTA 专属区（9:16 约 y: 74%–82%，绝不与字幕同时碰撞）

export interface PackagingSourceRef {
  sourceLayer: 'phase6a_strategy' | 'phase6b_editplan' | 'e2e_manifest';
  fieldPath: string;            // 例如 "communicationArc.hook.viewerQuestionTriggered"
  sourceShotId: string | null;  // 绑定的真实 shotId
  factLevel: PackagingFactLevel; // 严禁出现 L4
}

export interface SubtitleCueSpec {
  id: string;
  shotIndex: number;
  shotId: string;
  text: string;                 // 精炼展示文案（<= 18 字/行，最多 2 行）
  startSec: number;             // 严格落在对应 shot [timelineStart, timelineEnd] 内
  endSec: number;
  zone: SafeAreaZone;           // 默认 'lower_third'
  sourceRef: PackagingSourceRef;
}

export interface DynamicTextSpec {
  id: string;
  kind: 'hook_question' | 'beat_callout' | 'payoff_tag';
  shotIndex: number;
  shotId: string;
  headline: string;
  subline?: string;
  startSec: number;
  endSec: number;
  zone: SafeAreaZone;
  motionPreset: 'fade_up' | 'subtle_reveal' | 'none';
  sourceRef: PackagingSourceRef;
}

export interface TransitionSpec {
  cutIndex: number;             // 第 i 个镜头与第 i+1 个镜头之间（或末镜收尾）
  fromShotId: string;
  toShotId: string | null;
  type: 'hard_cut' | 'fade_out_end' | 'subtle_opacity_in';
  durationSec: number;          // hard_cut=0；非破坏性过渡不得改变任何 #t 或 at
  preservesZeroDrift: true;     // 硬契约锁定
}

export interface HookReinforcementSpec {
  enabled: boolean;
  targetShotId: string;         // 必须 === editPlan.hookShotId
  startSec: number;             // 必须 === 0 或贴近首镜起幅
  endSec: number;               // 严格 <= shot[0].timelineEnd
  visualTreatment: 'clean_badge_title' | 'subtle_top_question';
  text: string;
  sourceRef: PackagingSourceRef;
}

export interface CtaCarrierSpec {
  strategyCtaType: 'lead_inquiry' | 'soft_engagement' | 'none';
  carrierRendered: boolean;     // none 时必须为 false
  carrierType: 'end_card_bar' | 'subtle_prompt' | 'none';
  targetShotId: string | null;  // 必须挂载在末镜区间内，严禁延长总时长
  startSec: number | null;
  endSec: number | null;
  text: string | null;
  zone: SafeAreaZone;
  sourceRef: PackagingSourceRef | null;
}

export interface SfxPlaceholderSlot {
  // 后续 V1-B 预留接口，V1-A 强制为空数组 []
  id: string;
  anchorTimeSec: number;
  trigger: 'hook_impact' | 'cut_whoosh' | 'cta_chime';
  status: 'reserved_v1b_not_implemented';
}

export interface VisualPackagingPlan {
  packagingVersion: 'v1-a';
  planId: string;
  editPlanId: string;
  strategyId: string;
  target: { width: number; height: number; fps: number };
  totalDurationSec: number;     // 必须 === editPlan.actualDuration（0 漂移）
  safeAreaPx: { top: number; bottom: number; left: number; right: number };
  subtitles: SubtitleCueSpec[];
  dynamicTexts: DynamicTextSpec[];
  transitions: TransitionSpec[];
  hookReinforcement: HookReinforcementSpec | null;
  ctaCarrier: CtaCarrierSpec;
  sfxPlaceholders: SfxPlaceholderSlot[]; // V1-A 恒为 []
  inheritedForbiddenCopyPhrases: string[];
  inheritedUnsupportedClaimsCount: number;
}
```

---

## 4. 分模块子契约（9 项）

1. **Subtitle Contract**：
   - 每条字幕必须绑定 `shotId` 与 `sourceRef`，起止时间严格落在所属镜头的 `[timelineStart, timelineEnd]` 内，严禁跨镜乱飘；
   - 单屏不超过 2 行、单行不超过 18 个汉字，带高对比可读性描边或半透明底托；
   - **禁止编造任何 L4 事实**，必须通过 `forbiddenCopyPhrases` 与 `unsupportedClaims` 关键词/语义黑名单扫描。
2. **Dynamic Text Contract**：
   - 仅用于强化既有叙事节点（Hook 观看问题、关键信息增量标签、Payoff 落点），每条视频最多 2–3 处，避免满屏弹幕化；
   - 动效仅限纯 `window.film.frame(t)` 确定性缓动（同一 `t` 永远画出同一像素，满足 OpenFilm `film look` 确定性校验）。
3. **Transition Contract**：
   - V1-A 仅允许**零时长漂移、零源区间篡改**的基础转场（`hard_cut`、末镜 `fade_out_end`、轻量入镜 `subtle_opacity_in`）；
   - 严禁因转场修改任何 `<video>` 的 `#t=in,out`、`at=` 或总时长。
4. **Visual Hierarchy Contract**：
   - 强制 9:16 短视频平台 Safe Area（默认：`top ≥ 12%`、`bottom ≥ 18%`、`left/right ≥ 6%`，避开抖音/视频号/小红书右侧互动按钮与底部文案栏）；
   - 同一时刻最多允许 **1 个主文字焦距**（例如 Hook 动态标题显示期间，不同时在同区叠放字幕；末镜 CTA 呈现时，与字幕错开时间或严格错位，**Visual Collision = 0**）；
   - 优先保留画面中段（`y: 28%–64%`）给核心视频主体（车棚/焊接/展膜/边牧/人手）。
5. **Hook Reinforcement Contract**：
   - 仅允许强化 `editPlan.hookShotId`（首镜）的视觉注意力与 Q1 观看问题呈现；
   - 严禁替换首镜、严禁修改首镜时长、严禁添加未经素材证明的夸张标题党文案。
6. **CTA Carrier Contract（严格继承 Q5 三层契约）**：
   - `strategyCtaType === 'none'` → `carrierRendered = false`（零渲染）；
   - `strategyCtaType === 'soft_engagement'` → 严禁渲染询盘/留资/私信报价类商业 CTA，仅允许极克制的轻互动提示或不渲染；
   - `strategyCtaType === 'lead_inquiry'` → 在末镜安全区渲染克制的行动引导载体（严禁延长视频总时长、严禁写死虚假价格/承诺）。
7. **后续 SFX 预留接口（V1-B Placeholder）**：
   - `VisualPackagingPlan.sfxPlaceholders` 仅保留类型定义与空数组 `[]`；
   - V1-A 不加载、不生成、不混入任何 SFX 音频文件，也不改动 BGM/原声电平。
8. **Traceability Contract**：
   - 每一个 Overlay HTML、每一条字幕/动态文字/CTA 元素，必须具备完整机读链路：
     `Strategy/EditPlan Field → PackagingPlan Item → overlays/<id>.html → film.html <iframe> (at, #t) → Rendered MP4`
   - 要求 **Subtitle & Overlay Traceability = 100%**。
9. **Audit Contract**：
   - 每次包装编译后强制运行确定性 **11 项 Packaging Audit**，任何阻断项失败则直接拒绝输出 PASS。

---

## 5. V1-A 最小实现范围

### V1-A 允许范围（仅 6 项）
1. **Subtitle / Caption**（透明 `overlays/*.html` 确定性渲染）
2. **Dynamic Text**（轻量 Hook / Beat / Payoff 强调文字）
3. **Visual Hierarchy**（9:16 Safe Area + 防重叠布局检查）
4. **基础 Transition**（仅限零漂移 `hard_cut` / `fade_out_end` / `subtle_opacity_in`）
5. **Hook Visual Reinforcement**（首镜 Q1 问题视觉强化）
6. **CTA Visual Carrier**（按 Q5 `lead_inquiry / soft_engagement / none` 分流落地）

### V1-A 明确不做
- ❌ 复杂 SFX 音效设计与混音（留待 V1-B）
- ❌ 自动 AI 口播 / TTS 配音
- ❌ B-roll 自动补镜 / 二次搜图贴纸 / 复杂粒子特效
- ❌ 改变视频总时长或借用 handle 的叠化转场
- ❌ 修改 Phase 1–6B 或冻结的 `openfilmCompiler.ts` 核心路径

---

## 6. 双冻结验证样本定义（零 AI 重跑、零导演修改）

| 样本 | 冻结输入源 | 核心验证差异点 |
| :--- | :--- | :--- |
| **样本 1：车棚 E2E-3B** | `e2e3b_paper_manifest_carport.json` + `e2e3b_validator_carport.json`（`4 镜 / 7.59s / 1080×1920 / BGM + 4.5% 底部去水印`） | 工业制造题材；有 BGM；有底部裁切；商业 `lead_inquiry` CTA 载体落地验证 |
| **样本 2：宠物 E2E-3C Calibrated** | `e2e3c_manifest_calibrated.json`（`5 镜 / 14.50s / 1080×1920 / 纯原声无 BGM / cover_crop`） | 宠物生活题材；无 BGM；`Q3 = N/A`；非商业 `soft_engagement` 严禁误出商业询盘 CTA |

**硬性禁止**：两个样本均严禁重新跑 Phase 5 / 6A / 6B，严禁修改任何镜头顺序、`sourceStart/sourceEnd` 或 `timelineStart`。

---

## 7. 11 项 Packaging Audit 与 PASS 标准

| # | Audit 指标 | 检验内容 | 通过阈值 |
| :---: | :--- | :--- | :--- |
| 1 | **Director Fidelity** | 包装后 `film.html` 的 `<video>` 列表与冻结基线逐属性一致（零增删、零改切点） | **100%** |
| 2 | **Shot Order Fidelity** | 镜头顺序与 `EditPlan.selectedShots` 完全一致 | **100%** |
| 3 | **Source Range Fidelity** | 全部 `#t=in,out` 与 `EditPlan` 误差 = `0s` | **0 drift** |
| 4 | **Beat Fidelity** | 全部 Overlay 时间窗严格对齐所属 Beat / Shot `[timelineStart, timelineEnd]`，总时长误差 = `0s` | **0 drift** |
| 5 | **Content Fidelity** | 所有字幕/动态文字忠实于 L0–L3 既定策略，不扭曲叙事命题 | **PASS** |
| 6 | **CTA Fidelity** | `none` 不渲染；`soft_engagement` 不出现商业询盘词；`lead_inquiry` 有真实可见载体且不拖长视频 | **PASS** |
| 7 | **Subtitle Traceability** | 100% 字幕/动态文字绑定合法 `sourceRef` 与 `shotId` | **100%** |
| 8 | **Safe Area** | 全部文字/CTA 盒模型严格位于 9:16 平台安全区内 | **0 越界** |
| 9 | **Visual Collision** | 同一时间帧内任意两个 Overlay 矩形边界框零重叠 | **0 碰撞** |
| 10 | **Unsupported Content** | 全量包装文案扫描 `forbiddenCopyPhrases` + `unsupportedClaims` + L4 规则库 | **0 命中** |
| 11 | **Packaging Scope Violation** | 未篡改任何冻结视频/音频轨、未新增未经授权媒体、未改动总时长 | **0 违规** |

### 最终 PASS 标准
只有当**同一个 Packaging 实现**在不做样本特化硬编码、不修改任何冻结导演决策的前提下，**同时通过车棚 E2E-3B 与宠物 E2E-3C 两个样本**，且满足：
- **`Packaging Scope Violation = 0`**
- **`Unsupported Content = 0`**
- **`Director Fidelity = 100%`**
- 双样本均经 `openfilm film render` 产出真实 MP4，并通过 `openfilm film look --full` 与真人抽帧核验（无遮挡主体、无乱码字体、无白闪黑帧）

方可宣布 **`OpenFilm Visual Packaging v1-A = PASS`**。

---

## 8. 风险与尚未解决的问题

### 主要技术与产品风险
1. **中文字体渲染一致性风险**：Windows 无头浏览器渲染 `overlays/*.html` 时若依赖外部字体易出现缺字或回退差异，V1-A 应优先锁定本机已验证无衬线中文字体栈（如 `Microsoft YaHei` / `PingFang SC` / `Noto Sans SC`）并通过 `openfilm film look` 实帧核查。
2. **短镜头文字阅读时间不足风险**：车棚 `IMG_0002` 仅 `0.95s`，若强行塞入长字幕会导致观众根本读不完；因此 V1-A 必须允许**短于可读阈值（如 `< 1.2s`）的镜头不强行配字**或仅用极短 2–4 字视觉锚点。
3. **无口播纯画面视频的「过度包装」风险**：若每个镜头都叠满标题+字幕，反而会破坏画面本身的纪实呼吸感；包装策略必须保持克制、留白优先。

### 尚未解决的开放问题（需人工拍板后再进入 V1-A 实现）
1. **灰区 G1（转场）**：V1-A 是否严格锁定为「零漂移基础转场（`hard_cut` + 末镜 `fade_out` + 轻量 `opacity`）」，明确排除需要改动时长/handle 的 `cross_dissolve`？
2. **灰区 G2（无口播文案来源）**：V1-A 字幕/动态文字是坚持 **100% 纯确定性映射（0 LLM，直接取自冻结 Strategy/Manifest 字段）**，还是允许受 L0–L3 审计拦截的轻量文案精炼？
3. **灰区 G3（`soft_engagement` 样本的 CTA 展示）**：对于宠物样本（无商业目标），末镜是**完全不放 CTA 卡片（最克制）**，还是放一行极轻的互动提示？
4. **短镜头（`< 1.2s`）配字策略**：是否批准「短镜头默认免字幕、只留画面冲击」以防闪字？

---

## 9. 设计期禁止事项确认
- ✅ 未修改 Phase 5 / 6A / 6B / 1–4B 源码
- ✅ 未修改 `openfilmCompiler.ts`
- ✅ 未修改 Renderer 核心、数据库、Frontend
- ✅ 未编写任何 Packaging Engine、字幕、动画或 SFX 实现代码

**`OPENFILM_VISUAL_PACKAGING_V1_DESIGN_READY`**
