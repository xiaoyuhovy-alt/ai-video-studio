# Viewer-Facing Copy Layer v1 — Contract

> [!IMPORTANT]
> **设计阶段核心原则**
> `Director decides WHAT` → **`Copy decides HOW TO SAY IT TO VIEWERS`** → `Packaging decides HOW TO SHOW IT` → `OpenFilm executes deterministically`
> **「一条观众文案可以比内部素材描述更自然、更有传播性，但绝不能比证据更大胆。」**

---

## 1. Scope（职责边界）

**Viewer-Facing Copy Layer v1** 是位于 `Content Strategy (6A) / Edit Director (6B)` 与 `OpenFilm Visual Packaging (V1-A.1)` 之间的**信息转译层（Information Translation Layer）**，而非描述生成器（Description Generator）或第二个导演。

- **唯一职责**：在不创造新事实、不升级证据等级、不改变任何导演决策的前提下，将 6A/6B 已经确定的内部信息（Hook / Information / Proof / Payoff / Approved CTA）转译为真正面向观众的精炼自然表达，或诚实决定**「该镜头不配字（`no_copy`）」**。
- **本阶段边界**：纯 Design & Contract 阶段，**零生产代码修改**，所有现有 Phase 1–6B、Calibration Contract v1.1、OpenFilm Integration v1、OpenFilm Visual Packaging v1-A.1 保持 `FROZEN 🔒`。

---

## 2. Architecture Position（架构位置）

```text
Phase 5 Content Intelligence (FROZEN 🔒)
        ↓
Phase 6A Content Strategy (FROZEN 🔒)
        ↓
Phase 6B Edit Director v1 (FROZEN 🔒)
        ↓
Viewer-Facing Copy Layer v1          ← 本契约定义层（只读上游，不反向干预）
        ↓
OpenFilm Visual Packaging v1-A.1 (FROZEN 🔒)
        ↓
OpenFilm Renderer (FROZEN 🔒)
```

- Copy Layer **不得绕过** 6A/6B 直接向 Phase 2 Vision 或原始素材重新选镜/重新构思故事。
- Copy Layer **不得取代** Packaging V1-A.1 的排版、Safe Area、字号与 OpenFilm Overlay 渲染职责。

---

## 3. Input Contract（只读输入契约）

Copy Layer v1 仅消费已冻结的上游只读产物：
1. `strategy`（冻结 Phase 6A `ContentStrategy`）：`communicationArc`（`hook / corePromise / proofPoints / payoff / cta`）、`narrativeBeats`、`factualGovernance`（`inheritedUnsupportedClaims / additionalUnsupportedClaims / forbiddenCopyPhrases`）。
2. `editPlan`（冻结 Phase 6B `EditPlan` / `StrategyBoundEditPlan`）：`selectedShots[]`（`shotId / clipName / sourceStart / sourceEnd / duration / timelineStart / timelineEnd / role / beatIndex / proofPointId / sourceMomentId / informationDeltaServed`）、`hookShotId`、`actualDuration`。
3. `intelligenceReport`（可选只读，冻结 Phase 5 `ContentIntelligenceReport`）：仅用于追溯已绑定 `shotId` 的 `topInterestingMoments[]`（L0/L1 观测证据），严禁从中重新选镜。
4. `manifestContext`（可选只读）：显式批准的 `q1HookQuestion / approvedCtaText` 等人工/项目批准文本。

---

## 4. Output Contract（输出契约）

```ts
export type ViewerCopyRole = 'hook' | 'information' | 'proof' | 'payoff' | 'cta';

export type CopyFactLevel = 'L0' | 'L1' | 'L2' | 'L3';

export type CopyStatus = 'approved' | 'skipped' | 'blocked';

export type CopyDensityMode = 'no_copy' | 'single_cue' | 'multiple_cues';

export type CopySkipReason =
  | 'NO_VALID_SHOT_BINDING'
  | 'NO_APPROVED_SOURCE'
  | 'NO_INFORMATION_GAIN'
  | 'EVIDENCE_LEVEL_TOO_LOW'
  | 'SEMANTIC_DRIFT_RISK'
  | 'COPY_LAYOUT_UNSAFE'
  | 'DUPLICATE_INFORMATION'
  | 'CTA_NOT_APPROVED';

export interface ViewerCopySourceRef {
  sourceLayer: 'phase5_intelligence' | 'phase6a_strategy' | 'phase6b_editplan' | 'e2e_manifest';
  fieldPath: string;
  sourceShotId: string;           // 强约束：非跨镜显式契约时必须 === targetShotId
  sourceMomentId?: string | null;
  proofPointId?: string | null;
  strategyRef?: string | null;
  bindingKind:
    | 'proof_point_shot_id'
    | 'moment_shot_id'
    | 'hook_shot_id'
    | 'manifest_q1_hook'
    | 'manifest_q6_hook'
    | 'approved_cta_carrier';
  verbatimSourceText: string;     // 上游原始内部文本（用于语义保真审计）
}

export interface ViewerCopyCue {
  copyId: string;
  role: ViewerCopyRole;
  targetShotId: string;           // Carrier：显示在哪个真实 Shot 上
  targetClipName: string;
  beatIndex?: number;
  shotDurationSec: number;
  text: string | null;            // skipped/blocked 时为 null
  sourceRef: ViewerCopySourceRef | null;
  factLevel: CopyFactLevel | null;
  evidenceSources: string[];
  purpose: string;                // 对观众的传播功能（非画面复述）
  informationGainRationale: string; // 删除这句话观众会失去什么？
  copyStatus: CopyStatus;
  approved: boolean;              // 仅当 copyStatus === 'approved' 且全审计通过时为 true
  rendered?: boolean;             // 由下游 Packaging v1-A.1 最终回填，Copy 层不伪造渲染态
  skipReason?: CopySkipReason | null;
}

export interface ViewerCopyPlan {
  copyVersion: 'v1';
  copyPlanId: string;
  editPlanId: string;
  strategyId: string | null;
  copyDensity: CopyDensityMode;
  totalShots: number;
  approvedCueCount: number;
  skippedCueCount: number;
  blockedCueCount: number;
  cues: ViewerCopyCue[];          // 覆盖全部 Shot + 独立 CTA 决策项（零静默遗漏）
  ctaDecision: {
    ctaIntent: 'lead_inquiry' | 'soft_engagement' | 'none';
    ctaApprovedText: string | null;
    ctaCarrierShotId: string | null;
    copyStatus: CopyStatus;
    skipReason?: CopySkipReason | null;
  };
  inheritedForbiddenCopyPhrases: string[];
  inheritedUnsupportedClaimsCount: number;
}
```

---

## 5. Evidence Governance（L0–L4 证据治理）

完整继承冻结的 L0–L4 分级：
- **`L0`（直接可见事实）**：允许。
- **`L1`（可直接观察的视觉关系）**：允许。
- **`L2`（项目明确提供的业务事实）**：允许。
- **`L3`（营销 framing / 受众假设）**：**仅在 6A 已批准 framing 范围内允许**，不得将 L3 改写成 L0/L1 确定性事实。
- **`L4`（Unsupported Claim）**：**绝对禁止**。

**允许的观众化重写（Semantic-Preserving Translation）**：
- ✅ 删除内部分析术语（如「逆光轮廓」「浅灰地砖」「三阶段」「MAFD」）；
- ✅ 缩短长句、改为自然口语、调整语序；
- ✅ 将已批准信息转为更易理解的观众表达或观看问题。

**绝对禁止的越界重写**：
- ❌ 添加新事实、新因果、新时间先后顺序（如把跨场景剪辑写成「一进室内就…」或「回到室内」）；
- ❌ 添加新数字、新产品性能/资质、不存在的结果；
- ❌ 为了“更抓人”夸张煽动（如「你绝对想不到」「全网最…」）。

---

## 6. Shot-Scoped Binding（镜头级载体绑定）

完整继承 Packaging v1-A.1 铁律：**Content Source（这句话来自哪里）** 与 **Carrier（这句话显示在哪个 Shot）** 必须同时成立：
- 必须满足：`content source valid` AND `carrier shot valid` AND `sourceRef.sourceShotId === targetShotId`（除非存在明确、可验证的跨-shot binding contract）。
- **绝对禁止**：
  - `strategy.payoff` 无 `shotId` 归属时自动挂到末镜；
  - 某段文字没有 `shotId` 时猜测绑定当前镜头；
  - 仅因“同主题”就认定为同一 carrier。
- 无法证明绑定时，必须诚实输出：`copyStatus: "skipped"`, `approved: false`, `skipReason: "NO_VALID_SHOT_BINDING"`。

---

## 7. Copy Roles（五类传播任务）

| Role | 传播目标 | 硬约束 |
| :--- | :--- | :--- |
| **`hook`** | 让开场形成明确观看问题 / curiosity gap | 必须绑定 `editPlan.hookShotId`；前 1–2s 仅为主要观察窗口而非硬时限；不强制问句；允许 `visual_only`（无文字） |
| **`information`** | 告诉观众当前镜头为何值得继续看（行为/场景/反差/叙事推进） | 严禁沦为纯画面描述；必须通过 Information Gain Guard |
| **`proof`** | 把 6A 已确定的 Proof Point 转译为观众易懂短句 | 必须显式绑定 `proofPointId` + `carrier shotId`；保持原 `factLevel`，禁止把视觉相关升级成因果事实 |
| **`payoff`** | 让观众明确感知 Hook 兑现 | 必须绑定真实 payoff carrier；不得重新设计 payoff；不得为了字幕拉长尾段 |
| **`cta`** | 严格按 4 层拆解：`ctaIntent / ctaApprovedText / ctaCarrier / ctaExecution` | 仅当存在 `ctaApprovedText` 时生成；仅有 `ctaIntent` → `skipReason: "CTA_NOT_APPROVED"`；无 CTA → `none`；严禁自创“联系我们/私信/购买” |

---

## 8. Information Gain Guard & Copy Density

### 8.1 画面描述 vs 观众信息分离
- **Visual Description**（内部观察）：*「边牧坐于浅灰地砖上，缓慢转头，视线朝向画面左上方。」*
- **Viewer-Facing Information**（观众信息）：回答「观众此刻为什么需要知道这个？」——例如仅在证据允许且有反差增量时说 *「换到室内，安静坐着看你」*；若画面本身已完全说明一切（如边牧沿路奔跑），则**不配字**。

### 8.2 Information Gain Guard
每一条非 Hook 文案必须回答：**「如果删掉这句话，观众是否失去某个重要信息？」**
- 若答案为「否」（画面已明确显示，字幕只是重复描述），必须诚实跳过：`skipReason = "NO_INFORMATION_GAIN"`。

### 8.3 Copy Density（`no_copy / single_cue / multiple_cues`）
- **不写死密度阈值**；明确允许整条视频 `no_copy`（纯画面成立）或仅 2–3 条关键句；
- 对高视觉冲击镜头、极短镜头（`< 1.2s`）、纯情绪/原声重要镜头、画面自足的 Payoff 镜头，优先允许留白。

---

## 9. Failure States（诚实失败态）

Copy Layer 必须显式输出 `copyStatus: approved | skipped | blocked` 与 8 类规范原因码：
`NO_VALID_SHOT_BINDING` / `NO_APPROVED_SOURCE` / `NO_INFORMATION_GAIN` / `EVIDENCE_LEVEL_TOO_LOW` / `SEMANTIC_DRIFT_RISK` / `COPY_LAYOUT_UNSAFE` / `DUPLICATE_INFORMATION` / `CTA_NOT_APPROVED`。

> **核心原则**：`sufficient EditPlan + no useful copy = valid video`。Copy Layer 跳过或无文案，绝不等于视频失败。

---

## 10. Forbidden Behaviors（禁止事项与反硬编码红线）

### 10.1 禁止写死的伪规则（10 条红线）
1. ❌ 所有 Hook 必须是问题句
2. ❌ 所有视频必须有 CTA
3. ❌ 所有 Beat 都必须有字幕
4. ❌ 每个 Shot 必须有 Copy
5. ❌ 每个 Copy 必须 ≤ 固定 X 字
6. ❌ 所有文案必须口语化
7. ❌ 所有视频必须凑齐 Hook + Proof + Payoff + CTA 四件套
8. ❌ 所有视频都必须有 Transformation
9. ❌ 每个 Beat 只能有一句
10. ❌ 每句必须强制两行

### 10.2 本阶段与 V1 实现明确禁止扩张的能力
❌ TTS / AI Voiceover / 自动口播脚本 / 自动 B-roll / 自动重新剪辑 / 自动重新选镜 / 自动 CTA 策略 / 自动营销事实生成 / Trend chasing / SEO copy / Hashtag generation / 平台标题生成 / 评论区文案 / 复杂字幕动画。

---

## 11. Audit Contract（11 项硬审计门禁）

| # | Audit Gate | 检验目标 |
| :---: | :--- | :--- |
| 1 | `strategy_fidelity` | 0 偏离 6A Core Promise / Hook Intent / Payoff / CTA Intent |
| 2 | `shot_binding_integrity` | 100% `approved` cue 满足 `sourceShotId === targetShotId` 且 `bindingKind` 合法 |
| 3 | `evidence_traceability` | 100% cue 绑定 `sourceRef` + `evidenceSources[]` + `factLevel` |
| 4 | `unsupported_claims` | 全文扫描 `forbiddenCopyPhrases` + `unsupportedClaims` + L4 规则库 = **0 命中** |
| 5 | `semantic_drift` | 观众化重写未引入新实体、新因果、新时间线或证据升级 |
| 6 | `information_gain` | 每条非 Hook `approved` cue 均具非空 `informationGainRationale`，且非纯画面机械复述 |
| 7 | `copy_source_integrity` | 严禁无上游 `verbatimSourceText` 凭空造句 |
| 8 | `cta_integrity` | 无 `ctaApprovedText` 时绝不生成 CTA 文案（`CTA_NOT_APPROVED`） |
| 9 | `director_scope_violation` | 0 修改 `selectedShots` / 顺序 / `#t` / `at` / Beat / `targetDuration` |
| 10 | `packaging_scope_violation` | 0 输出字号 / 像素坐标 / CSS / 动效 / Overlay HTML（归 Packaging V1-A.1） |
| 11 | `honest_skip_behavior` | 短镜、无增量镜、无绑定镜、无批准 CTA 均诚实输出 `skipped` + 规范 `skipReason` |

---

## 12. Sample Dry Runs（双冻结样本纸面演练与 Q1–Q8 审计）

完整纸面 JSON 已存于：`scratch/viewer-copy-v1/carport_e2e3b_dryrun_copy_plan.json` 与 `scratch/viewer-copy-v1/pet_e2e3c_dryrun_copy_plan.json`（零重跑 Phase 5/6A/6B，零改动导演结果）。

### 样本 A：车棚 E2E-3B（`4 镜 / 7.59s / BGM / lead_inquiry`）
| Shot | 角色 / 时长 | V1-A.1 原内部文本 | Viewer Copy v1 纸面输出 | 状态 / 原因 |
| :--- | :--- | :--- | :--- | :--- |
| `#1 IMG_0007` | `hook` (`2.07s`) | 从车间加工、膜材展开，到最终成品，这座膜结构车棚经历了哪些关键画面？ | **「这座膜结构车棚，是怎么从车间造出来的？」**（`L1`，绑定 `manifest_q6_hook`） | `approved` |
| `#2 IMG_0002` | `proof` (`0.95s`) | *(跳过)* | `null` | `skipped`（`COPY_LAYOUT_UNSAFE`：`<1.2s` 强焊花画面自足） |
| `#3 IMG_0003` | `proof` (`2.07s`) | 四名工人分列卷材四角同步展开，白色柔性材料中部绷紧，表面可见连续细密反光条纹 | **「四人四角同步拉展，把膜材绷平」**（`L1`，绑定 `p1`） | `approved` |
| `#4 IMG_0004` | `payoff` (`2.50s`) | 张拉膜顶棚与中式屋顶并置，灰白棚体框住青瓦屋脊一角 | `null`（成品与人物尺度画面已直接兑现 Hook，无需复述屋脊构图） | `skipped`（`NO_INFORMATION_GAIN`） |
| `CTA` | `cta` | *(无批准文案)* | `null`（仅有 `lead_inquiry` intent，无 `approvedCtaText`） | `skipped`（`CTA_NOT_APPROVED`） |

### 样本 B：宠物 E2E-3C Calibrated（`5 镜 / 14.50s / 原声 / soft_engagement`）
| Shot | 角色 / 时长 | V1-A.1 原内部文本 | Viewer Copy v1 纸面输出 | 状态 / 原因 |
| :--- | :--- | :--- | :--- | :--- |
| `#1 CCLIP_02` | `hook` (`2.50s`) | 这只边牧除了拔河，还会做些什么？ | **「这只边牧除了拔河，还会做些什么？」**（`L1`，绑定 `manifest_q1_hook`） | `approved` |
| `#2 CCLIP_05` | `process` (`2.50s`) | 边牧沿厂区道路行走，逆光轮廓与岗亭/白栅栏构成工业与生命的静默对话 | `null`（画面已直接展示路边奔跑，删掉“工业与生命的静默对话”消除报告味） | `skipped`（`NO_INFORMATION_GAIN`） |
| `#3 CCLIP_03` | `peak` (`4.00s`) | 犬头部破开青灰色水面，水花飞溅，波纹向四周扩散 | **「下河游泳，自己游回岸边」**（`L1`，绑定 `CCLIP_03` `m01`） | `approved` |
| `#4 CCLIP_01` | `contrast` (`3.00s`) | 边牧坐于浅灰地砖上，缓慢转头，视线朝向画面左上方 | **「换到室内，安静坐着看你」**（`L1`，无虚假时间线，精准传递动→静反差） | `approved` |
| `#5 CCLIP_04` | `payoff` (`2.50s`) | 边牧在公园草坪上由蜷缩→坐姿→张嘴回应手势的互动三阶段 | **「伸出手，它会张嘴回应你」**（`L1`，绑定 `CCLIP_04` `m05`，零河岸错配） | `approved` |
| `CTA` | `cta` | *(无批准文案)* | `null`（仅有 `soft_engagement` intent，无 `approvedCtaText`） | `skipped`（`CTA_NOT_APPROVED`） |

### 双样本 Q1–Q8 纸面自检
- **Q1（Hook 更面向观众？）**：✅ 车棚更紧凑、宠物保持干净观看问题。
- **Q2（每句有真实信息增量？）**：✅ 车棚从 3 句收敛为 2 句，宠物从 5 句收敛为 4 句，明确跳过纯视觉自足镜头（`IMG_0002`、`IMG_0004`、`CCLIP_05`）。
- **Q3（全部合法 Shot Carrier？）**：✅ 100% `sourceShotId === targetShotId`。
- **Q4（有无事实升级？）**：✅ 0 升级（无“勇敢/训练/高精度/回到室内”等 L4 或虚假时间线）。
- **Q5（消除分析报告搬运？）**：✅ 彻底去除「工业与生命的静默对话」「浅灰地砖」「互动三阶段」「青瓦屋脊一角」等内部术语。
- **Q6（有无强行写字？）**：✅ 诚实跳过无信息增量镜头。
- **Q7（有无 CTA 自创？）**：✅ 0 自创（双样本均 `CTA_NOT_APPROVED`）。
- **Q8（是否改变 6A 导演意图？）**：✅ 0 改变。

---

## 13. Known Unknowns（明确标记 `UNKNOWN / NOT VALIDATED`）

以下能力在 Design Phase 尚未经过真实自动化实现验证，严禁提前宣称 PASS：
1. **`semantic_drift` 自动化判定可靠性**：`UNKNOWN / NOT VALIDATED` — 规则正则可拦住 L4 禁用词，但细微语义漂移（如隐含时间先后、轻微情绪夸大）如何用确定性+轻量审计稳定拦截，需在 Implementation 阶段实测验证。
2. **`NO_INFORMATION_GAIN` 自动判定准确率**：`UNKNOWN / NOT VALIDATED` — 自动区分“有反差价值的短句”与“纯复述画面的废话”尚未经多题材实跑验证。
3. **LLM 翻译稳定性 vs 纯规则边界**：`UNKNOWN / NOT VALIDATED` — 观众化重写若引入单一受控 LLM 调用，其跨题材不越界率（0 L4、0 语义漂移）尚未实测。
4. **多句字幕节奏拆分（`multiple_cues` on long shots）**：`UNKNOWN / NOT VALIDATED` — 长镜头（如 >6s）内何时拆为多句尚未验证。

---

## 14. Future Extensions（后续版本保留，V1 不实现）
- 面向 `6A` 的结构化 `approvedCtaText` 供给契约（仅在未来明确解冻 6A 时讨论）；
- `OpenFilm Visual Packaging v1-B`（Sound Design / SFX 表现层）；
- 多语言本地化观众文案层（EN/ZH）。
