# Distribution Goal Integration — Architecture Design v1

- **基线提交**：`74cfcd2`
- **设计日期**：`2027-01-01`
- **当前状态**：**`DESIGN COMPLETE / PENDING XIAOYU ARCHITECTURE APPROVAL`**（**NOT FROZEN**）
- **工程边界**：本轮仅做架构调查与设计，**零实现代码改动**，所有冻结层（Phase 1–6B、OpenFilm Integration/Packaging、Viewer-Facing Copy v1.1、Human Context、Opportunity Synthesis、Content Design v1.1、Content Direction v1.2 + GoalFitEvaluator v1.0、Content Plan v1）diff = `0`。

---

## 一、代码库现状调查（附真实文件路径与函数证据）

### 1.1 `DistributionGoal` 现有定义
- **核心类型**：`backend/src/contentDirector/goalFitTypes.ts:11-45`
  - `TargetAudienceStage`：`cold_public | targeted_industry | existing_prospect | existing_customer | internal_brand`
  - `PrimaryObjective`：`cold_acquisition | lead_generation | trust_building | capability_proof | brand_awareness | demand_conversion`
  - `DesiredViewerAction`：`watch_retention | follow | comment | dm | inquiry | lead_form | purchase`
  - `DistributionGoalV0`：严格 3 字段，且契约注释明确 `desiredViewerAction` 仅为 `primaryObjective` 的结果约束，**绝不作为独立加分项**。
- **决策输入挂载点**：`backend/src/contentDirector/contentDirectionTypes.ts:75-78`
  - `ContentDirectionPocInput` 已预留两个可选字段：`distributionGoal?: DistributionGoalV0 | null` 与 `goalFitEnabled?: boolean`。
- **前后端与持久化空白**：
  - `shared/types.ts`、`frontend/src/**`、`backend/src/db/database.ts` 中**尚无任何** `DistributionGoal` 类型、数据库列或 UI 表单。

### 1.2 现有输入来源
- **正式业务路由（0 处接入）**：
  - `backend/src/routes/projects.ts:15-35`（`POST /api/projects`、`PATCH /api/projects/:id`）仅采集 `name`、`purpose: ProjectPurpose`（`'企业宣传' | '产品展示' | '工程展示' | '获客' | '社交媒体' | ''`，定义于 `shared/types.ts:1-7`）、`vibe: ProjectVibe`、`briefNote`。
  - `backend/src/routes/contentDirector.ts:16-55`（`POST /projects/:projectId/director/content-strategy`）调用的是早期 Phase 5 Gate 1 的 `generateContentStrategy()`，未接入 Content Direction v1.2。
  - `backend/src/routes/contentStrategy.ts:13-52`（`POST /projects/:projectId/strategy/generate`）调用 Phase 6A 的 `generateContentStrategyV2()`，仅接受 `userOverrides.conversionGoal`（`'awareness' | 'trust' | 'lead_gen' | 'engagement'`）。
- **唯一现有输入来源**：仅限 POC 与回归验证脚本（如 `run_goal_fit_decision_chain_verification.ts`、`run_content_direction_v1_2_verification.ts`）。

### 1.3 `Goal-Fit` 输入与职责边界
- **输入契约**：`backend/src/contentDirector/goalFitTypes.ts:68-76`（`GoalFitEvaluationInput`），传入单条路径的 `pathId / applicable / baseContentReward / evidenceConfidence / executionCost / outcomeUncertainty / audienceValidation / distributionGoal`。
- **执行函数**：`backend/src/contentDirector/goalFitEvaluator.ts:40`（`evaluateGoalFit()`）。
- **输出边界**：仅返回诊断结果 `GoalFitResult`（`aligned | partial_fit | mismatch | not_applicable`、`reasonCode`、`effectiveAudienceValue`、`rewardAdjustment: 'keep' | 'downgrade_to_low'`、`isProjectedNotYetOccurred`、`desiredViewerActionIgnoredAsBonus: true`、`evidenceSafetyPassed`），**永不选 Winner、永不输出总分或爆款概率**。

### 1.4 `Selector` 影响路径
- **唯一正式入口**：`backend/src/contentDirector/contentDirectionSelector.ts:292`（`runContentDirectionSelectionPoc()`）。
- **完整决策链**：
  `Stage 1 normalizePathEvaluations()` → `Stage 2 buildOptionalGoalFitSummary()`（调用 `evaluateGoalFit()`）→ `Stage 3 selectWinnerFromEvaluations()`（调用 `applyGoalFitRewardAdjustment()`）→ `Stage 4 auditContentDirectionResult()`。
- **影响机制**：仅当 `goalFitSummary.enabled === true` 时，`mismatch` 路径的 `effectiveReward` 降为 `low`（`negligible` 保持不变）并被排除出 `viableZero` 与 `isViablePath4`；`aligned` 与 `partial_fit` 均保持 `keep`；`desiredViewerAction` 零评分权重。

### 1.5 `Baseline` 区分机制
- `backend/src/contentDirector/contentDirectionSelector.ts` `buildOptionalGoalFitSummary()`：
  `const enabled = Boolean(goal) && input.goalFitEnabled !== false;`
- 当 `distributionGoal` 省略、`null`，或显式 `goalFitEnabled === false` 时，`goalFitSummary = { enabled: false, goal: null, evaluationsByPath: {} }`，程序 Selector 直接按原始 `contentReward` 执行 Baseline 决策（已在 v1.2 验证三态输出字节级一致）。

### 1.6 隐式推断现状检查
- **Content Direction v1.2 + GoalFitEvaluator v1.0**：**0 隐式推断**。不传 `distributionGoal` 即严格回退 Baseline，不会从 `Project.purpose`、素材行业或 LLM 猜测发布目标。
- **跨层警示（不得效仿）**：`backend/src/strategy/contentStrategyEngine.ts:105-110` 的 `inferDefaultConversionGoal()` 会对 `report.targetAudience` 做正则匹配（`/采购|企业|决策者|B端|客户/`）隐式推断 `'trust'` 或 `'engagement'`。**本设计硬性禁止将此类隐式推断引入 `DistributionGoal` 输入层**——`Project.purpose`（如 `'工程展示'`）也严禁自动映射为 `DistributionGoalV0`，因为它无法区分「给已有潜客建信任」还是「公域冷流量获客」。

---

## 二、字段规范与校验契约（Field Specification）

保持冻结版 `DistributionGoalV0` 严格 3 字段结构，不扩展营销漏斗字段，不新增数值权重：

### 2.1 `targetAudienceStage`（受众关系阶段 — 必填）
| 枚举值 | 面向用户业务含义 | 典型业务场景 |
| :--- | :--- | :--- |
| `cold_public` | 公域陌生观众 | 抖音/小红书/视频号公域推荐流拉新、泛受众曝光 |
| `targeted_industry` | 垂直行业/专业同行 | 行业垂直号、精准 B2B 行业圈层能力展示 |
| `existing_prospect` | 已有意向潜客 | 销售跟进转发、留资后二次触达、方案评估期建立信任 |
| `existing_customer` | 已购老客户 | 老客复购、二期扩建、售后维护与口碑转介绍 |
| `internal_brand` | 内部团队/企业文化 | 内部宣贯、招聘雇主品牌、团队工艺与文化留档 |

### 2.2 `primaryObjective`（核心发布目标 — 必填）
| 枚举值 | 面向用户业务含义 | 核心判断导向 |
| :--- | :--- | :--- |
| `cold_acquisition` | 公域拉新获客 | 需强入口与陌生人可理解价值，容忍度低 |
| `lead_generation` | 获取线索/询盘 | 需可验证实证或明确痛点入口，驱动进一步联系 |
| `trust_building` | 建立信任背书 | 看重真实证据确定性与案例互证，不苛求公域爆点 |
| `capability_proof` | 证明专业/交付能力 | 看重工艺/过程/实证链条，适合行业与潜客 |
| `brand_awareness` | 品牌曝光与认知 | 看重广泛相关性与情绪/记忆点，不强求转化钩子 |
| `demand_conversion` | 促进成交/复购转化 | 看重实用验证与消除决策顾虑 |

### 2.3 `desiredViewerAction`（期望观众动作 — 必填但严格受限）
- **合法枚举**：`watch_retention | follow | comment | dm | inquiry | lead_form | purchase`。
- **不可突破的架构红线**：
  1. 严格作为 `primaryObjective` 的**结果约束 / 下游运营提示**，**绝对不得**在 `GoalFitEvaluator` 或 `Selector` 中作为独立加分项或改变 `goalFit` 判定（已由 Case M 回归锁死）；
  2. UI 层可根据 `primaryObjective` 提供合理的推荐选项排序（例如 `trust_building` 推荐 `inquiry/dm`、`brand_awareness` 推荐 `follow/watch_retention`），仅用于降低填写成本，不强制锁死枚举组合，也不参与打分。

---

## 三、缺失 / 未知 / 部分填写处理规则

| 输入形态 | API 校验行为 | 决策执行模式 | 明确禁止行为 |
| :--- | :--- | :--- | :--- |
| **`distributionGoal` 省略或 `null`** | 合法（200） | **Baseline 模式**（`goalFitEnabled=false`），返回体显式标记 `goalSource: 'none_baseline'` | 禁止从 `Project.purpose`、行业标签或 AI 自动猜目标 |
| **用户选择「暂不确定 / 先看客观基线」** | 前端序列化为 `distributionGoal: null` | **Baseline 模式**，UI 明确展示「未设定发布目标，当前基于素材客观价值评估」 | 禁止静默填入 `cold_public` 或 `trust_building` 默认值 |
| **显式 `goalFitEnabled: false`（即使携带目标）** | 合法（200） | **Baseline 模式**（强制回退，保留目标草稿但不参与本次决策） | 禁止在 `goalFitEnabled=false` 时仍跑 Goal-Fit |
| **部分填写**（如仅传 `targetAudienceStage`、缺 `primaryObjective` 或 `desiredViewerAction`） | **严格拒绝（HTTP 400 `INVALID_DISTRIBUTION_GOAL`）**，返回缺失字段列表 | 不执行决策 | 禁止静默补齐缺失字段或退化成隐式推断 |
| **非法枚举值**（非白名单字符串、非字符串类型） | **严格拒绝（HTTP 400 `INVALID_DISTRIBUTION_GOAL`）** | 不执行决策 | 禁止 fallback 到任意默认枚举 |

---

## 四、三种架构集成方案对比与推荐

### 方案 A：仅显式传入 Content Direction（无状态传参）
- **做法**：不改数据库；每次调用 Content Direction API 时在请求体显式传 `distributionGoal` + `goalFitEnabled`，不持久化。
- **优点**：实现最轻、零 DB 迁移、零旧状态污染。
- **缺点**：决策结果与当时的 `distributionGoal` 无持久化绑定，刷新页面或跨天回看 Content Plan 时无法追溯「当初是因为什么目标才选了 Path 3 还是 Path 4」；同一项目连续调试需反复重填。

### 方案 B：项目级上下文（挂在 `projects` 表，全局唯一）
- **做法**：在 `projects` 表新增 `distribution_goal_json` 列，项目内所有 Content Direction 决策默认读取该列。
- **优点**：用户只需填一次，前端配置入口直觉。
- **缺点（致命缺陷）**：
  1. **破坏“同素材多目标复用”核心场景**：同一批 Carport 素材，用户上午要发 B2B 潜客建信任（`existing_prospect/trust_building → PATH_3`），下午要发抖音公域获客（`cold_public/cold_acquisition → PATH_4`）。项目级唯一目标迫使用户不断覆写；
  2. **污染历史决策审计**：一旦用户修改项目级目标，之前生成的决策记录与 Content Plan 在回看时就会出现「目标与 Winner 逻辑矛盾」的漂移；
  3. **极易滑向隐式生效**：后续新路由读取 `project.distributionGoal` 时容易忘记让用户确认，违背显式输入原则。

### 方案 C：每次决策不可变快照（Decision-Scoped Immutable Snapshot + 可选项目级非自动生效草稿）
- **做法**：
  1. **决策级不可变快照（真相源）**：新增 `content_direction_runs` 表，每次执行 Content Direction 决策生成独立 `runId`，将本次显式提交的 `distribution_goal_snapshot_json`（可为 `NULL` 表示 Baseline）、`goal_fit_enabled`（`0|1`）、`goal_source`（`'explicit_user_input' | 'confirmed_project_draft' | 'none_baseline'`）与 `result_json` 一并**不可变固化**；
  2. **项目级默认草稿（仅辅助填写，不自动生效）**：`projects` 表可选新增 `default_distribution_goal_json`（默认 `NULL`），仅用于前端弹窗/表单预填；API 绝不自动从 `projects.default_distribution_goal_json` 隐式读取并执行，必须由前端/调用方在本次请求体中**显式提交**（确认使用草稿或修改为新目标，或显式选择 `null` 走 Baseline）。

### 三方案对比矩阵

| 对比维度 | 方案 A（纯无状态传参） | 方案 B（项目级全局目标） | **方案 C（每次决策不可变快照 + 可选草稿）** |
| :--- | :---: | :---: | :---: |
| 同批素材多目标复用（Carport A/B） | 支持，但需重复填 | ❌ 差（互相覆写） | ✅ **极佳**（每次 Run 独立快照） |
| 历史决策可复核 / 防篡改 | ❌ 无持久化追溯 | ❌ 改目标污染历史 | ✅ **100% 不可变可追溯** |
| 防隐式推断安全性 | ✅ 高 | ⚠️ 易演变为隐式读取 | ✅ **高**（API 只认显式提交） |
| 用户重复填写成本 | ⚠️ 略高 | ✅ 低 | ✅ **低**（前端可一键确认草稿） |
| 与冻结层（v1.2 / Content Plan v1）兼容性 | ✅ 零侵入 | ⚠️ 需改多处读取 | ✅ **零侵入**（冻结核心代码 0 修改） |
| 数据模型与迁移复杂度 | 最低 | 低 | 低–中（1 张新增增量表 + 1 个可选 NULL 列） |

### 架构推荐：**强烈推荐方案 C（每次决策不可变快照 + 可选项目级非自动生效草稿）**
- **核心理由**：
  1. 完美承接我们前期已验证的核心事实——**“同一份素材在不同发布目标下，合理 Winner 可以不同”**，必须允许一个项目并存多条不同目标的不可变决策快照；
  2. 严格守住 **“历史决策不可变 + 零隐式推断”** 两条工程红线，避免修改目标后导致旧 Content Plan 与 Goal-Fit 证据链失真；
  3. 对已冻结的 `Content Direction v1.2`、`GoalFitEvaluator v1.0`、`Content Plan v1` **零代码侵入**，仅需在新的业务接入层（API Route + Persistence + UI）做外围编排。

---

## 五、目标修改与历史决策治理

1. **只增不改（Append-Only Decision Runs）**：
   - 修改发布目标不会 `UPDATE` 任何已存在的 `content_direction_runs` 记录；
   - 每次修改目标并重新决策都会创建新的 `runId`，记录 `parentRunId`（可选）与新的 `distributionGoalSnapshot`；
   - `Content Plan` 强绑定其来源 `runId`，确保任何时间点回看某份 Content Plan 都能精确还原当时使用的 `DistributionGoal`、`GoalFitSummary` 与 `WinnerSelection`。
2. **Baseline 与 Goal-Fit 对照能力**：
   - 同一项目下可同时保留 Baseline Run（`distributionGoalSnapshot = null, goalFitEnabled = false`）与多个 Goal-Fit Runs，前端可直接并排展示「未设目标（客观基线）」与「特定发布目标」下的 Winner 差异与 `reasonCode` 解释。

---

## 六、Baseline 行为与向后兼容迁移

1. **旧项目兼容**：现有 SQLite `projects` 表中所有历史项目新增列 `default_distribution_goal_json` 默认 `NULL`，无需数据回填，打开旧项目默认进入 Baseline 模式。
2. **旧 API / 内部调用兼容**：`runContentDirectionSelectionPoc(input)` 签名保持 `distributionGoal?: DistributionGoalV0 | null` 与 `goalFitEnabled?: boolean` 可选，不传即 100% 走 Baseline。
3. **与 `Project.purpose` 解耦**：保留现有 `projects.purpose` 作为项目展示/分类元数据，**严禁编写 `purpose → DistributionGoalV0` 的自动映射函数**。
4. **与 Phase 6A `conversionGoal` 解耦**：Phase 6A 处于冻结状态，本阶段不修改 6A 代码；未来若需联动，须作为独立下游交接任务显式设计映射，不在本轮混改。

---

## 七、后续实现阶段的测试矩阵（Implementation Verification Blueprint）

| 类别 | 用例编号 | 验证点 | 预期结果 |
| :--- | :--- | :--- | :--- |
| **字段校验** | `T1` | 合法 3 字段枚举组合 | 200 通过，精确透传至 `runContentDirectionSelectionPoc` |
| **字段校验** | `T2` | 非法 `targetAudienceStage` / `primaryObjective` / `desiredViewerAction` | 400 `INVALID_DISTRIBUTION_GOAL`，不调用 Selector |
| **字段校验** | `T3` | 部分填写（缺任一字段） | 400 `INVALID_DISTRIBUTION_GOAL`，绝不补默认值 |
| **缺失与 Baseline** | `T4` | `distributionGoal` 省略 / `null` / `goalFitEnabled: false` 三态 | 均走 Baseline，`goalFitSummary.enabled=false`，Winner 三态字节一致 |
| **防隐式推断** | `T5` | 项目设置了 `purpose='获客'` 且 `default_distribution_goal_json` 非空，但请求体传 `distributionGoal: null` | **必须走 Baseline**，严禁读取 `purpose` 或自动套用草稿 |
| **不可变快照（方案 C）** | `T6` | 同项目先用 `existing_prospect/trust_building` 跑 Run 1，再改用 `cold_public/cold_acquisition` 跑 Run 2 | Run 1 快照与 Winner（`PATH_3`）完全不变；Run 2 独立固化新快照与 Winner（`PATH_4`） |
| **防越权与约束** | `T7` | 仅修改 `desiredViewerAction`（`watch_retention / dm / inquiry / purchase`） | `GoalFitResult` 与 `WinnerSelection` 完全不变 |
| **旧项目迁移兼容** | `T8` | 模拟旧库无新增列迁移后读取历史项目并执行决策 | 迁移无报错，旧项目默认 Baseline 运行正常 |
| **冻结层零回归** | `T9` | 重跑 v1.2 5 案例迁移 + Case 3 8/8 + 严格校验 7/7 + A–Q 14/14 + M/N/O + Integration 1–3 + `typecheck` | 全部 PASS，核心冻结文件 diff = `0` |

---

## 八、待小雨总审批的决策项

1. **是否批准采用「方案 C（每次决策不可变快照 + 可选项目级非自动生效草稿）」**作为 Distribution Goal 真实业务接入架构？
2. **是否确认「严格禁止从 `Project.purpose` 或项目草稿隐式自动生效」**（即 API 必须收到显式提交的 `distributionGoal` 或显式 `null`）？
3. 批准后是否进入下一阶段 **Distribution Goal Integration v1 — Backend API & Persistence Implementation**（先后端与测试，再前端表单，仍保持冻结核心层零修改）？
