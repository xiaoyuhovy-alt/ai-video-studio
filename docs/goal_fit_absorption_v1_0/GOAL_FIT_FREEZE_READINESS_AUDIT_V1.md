# Goal-Fit v1.0 — Freeze Readiness Audit Report

- **基线提交**：`bf309d6`
- **审计日期**：`2026-12-31`
- **Freeze Readiness Audit 结论**：**`BLOCKED`（暂不冻结；发现 2 处真实 Winner Contract 语义变化，已停止自行改写 Winner 规则，提交 Contract 变更说明待 GPT + 小雨审查批准）**
- **工程验收与回归状态**：A–L + P/Q（14/14）、M/N/O（3/3）、Integration Tests 1–3（3/3）、LLM 隐性指令剥离断言（PASS）、Projected 三处保留（PASS）、全仓 `typecheck`（0 errors）。

---

## 一、阻塞项 1：Winner Contract 等价性审计（核心发现）

### 1.1 `selectWinnerFromEvaluations()` 与原冻结 Winner 逻辑的关系
- **诚实结论**：`selectWinnerFromEvaluations()` **不是**「原已冻结 LLM Winner 规则换输入」，而是**新写的确定性程序选择规则**，在启用 Goal-Fit（或传入 `preEvaluatedPaths`）时替代了原 LLM 的 `winnerSelection`；仅在 live-LLM 且 Goal-Fit 关闭时仍保留原 LLM `baselineWinnerSelection`。
- **必须正视**：`Content Direction / Winner Selection v1.1` 本身就是已冻结层，引入确定性程序规则接管 Winner 决策属于真实架构语义变化，不能用「未改其他 Frozen 层」掩盖。

### 1.2 逐条对照原冻结原则与真实语义变化

| 原 Content Direction v1.1 冻结原则 | 新实现 `selectWinnerFromEvaluations()` 对应位置 | 是否等价 / 变化说明 |
| :--- | :--- | :--- |
| 零补拍优先（不强迫补拍） | `contentDirectionSelector.ts` `viableZero` 优先池（`PATH_1/2/3` 且 `effectiveReward >= medium`、`evidenceConfidence === 'high'`） | **基本一致**（Case 1/2/4 均选零补拍，Path 4 退居 `upgradePath`） |
| Strong Atomic > Weak Composite | `viableZero` 按 `rewardRank(effectiveReward)` 降序，同级按 `PATH_1 < PATH_2 < PATH_3` | **Winner 一致，存在细微变化**：Case 4 Winner 同为 `PATH_1_ATOMIC`，但因 `viableZero` 过滤了 `low` 回报的 `PATH_2`，`runnerUp` 由原 `PATH_2_COMPOSITE` 变为 `PATH_4_CONTENT_DESIGN` |
| Honest ABORT（全弱即停） | `viableZero` 为空且 `PATH_4` 不达门槛 → `PATH_5_ABORT` | **Case 5 一致**（均选 `PATH_5_ABORT`） |
| 低价值素材下低成本高确定性 Content Design 胜出（Case 3） | `contentDirectionSelector.ts` 仅允许 `path4.effectiveReward === 'high' && (low_reshoot \| medium_reshoot)` | **存在实质性语义分歧（BLOCKER）**：原冻结基线 `case3_carport_low_value_display_only.json` 中 `PATH_4` 为 `contentReward=medium, evidenceConfidence=high, executionCost=low_reshoot, outcomeUncertainty=low`，旧语义选 **`PATH_4_CONTENT_DESIGN`**；新实现严格要求 `high`，对同输入返回 **`PATH_5_ABORT`**！ |
| 决策权归属 | `runContentDirectionSelectionPoc()` 中 `!goalFitSummary.enabled && baselineWinnerSelection` 走 LLM，其余走程序 Selector | **存在架构双轨（BLOCKER）**：live-LLM 关闭 Goal-Fit 走 LLM Winner，开启 Goal-Fit 走程序 Winner，未实现单一决策引擎 |

### 1.3 真实冻结 Baseline 5 案例逐例对比结果
原始输出文件：`docs/goal_fit_absorption_v1_0/freeze_readiness_audit_results.json`（消费 `scratch/content-director-v1/content_direction_poc_v1_1/case1..case5.json` 原件）：

| 真实冻结 Baseline 案例 | 旧冻结基线 Winner | 新 Selector（Baseline 模式）Winner | Winner 一致？ | 差异说明 |
| :--- | :--- | :--- | :---: | :--- |
| `case1_pet_complete_5shots` | `PATH_2_COMPOSITE` | `PATH_2_COMPOSITE` | ✅ | Winner / runnerUp / upgradePath 全一致 |
| `case2_carport_complete_with_hc` | `PATH_3_HUMAN_CONTEXT_COMPOSITE` | `PATH_3_HUMAN_CONTEXT_COMPOSITE` | ✅ | Winner / runnerUp / upgradePath 全一致 |
| `case3_carport_low_value_display_only` | **`PATH_4_CONTENT_DESIGN`** | **`PATH_5_ABORT`** | ❌ | `PATH_4` 为 `medium + high confidence + low_reshoot + low uncertainty`，被新规则 `effectiveReward === 'high'` 拦截 |
| `case4_strong_atomic_vs_weak_composite` | `PATH_1_ATOMIC` | `PATH_1_ATOMIC` | ✅ | Winner / upgradePath 一致；`runnerUp` 由 `PATH_2` 变为 `PATH_4` |
| `case5_all_paths_weak_abort` | `PATH_5_ABORT` | `PATH_5_ABORT` | ✅ | Winner / runnerUp / upgradePath 全一致 |

**真实 Baseline 匹配率：4/5（Case 3 存在明确 Winner 分歧）。**

### 1.4 H→PATH_2、J→ABORT、L→PATH_1 实际候选评价到 Winner 推导链
- **Case H (`cold_public / brand_awareness`) → `PATH_2_COMPOSITE`**：
  - 候选评价：`PATH_1` (`medium/high/zero_reshoot`)、`PATH_2` (`high/high/zero_reshoot`, `petAvP2`: `rel=broad, emo=strong, profile=STRONG`)、`PATH_4` (`medium/low/medium_reshoot/high`)。
  - GoalFitEvaluator：`PATH_2` 命中 `COLD_PUBLIC_BRAND_AWARENESS_ALIGNED` → `goalFit=aligned, rewardAdjustment=keep`。
  - Selector：`viableZero` 中 `PATH_2 (effectiveReward=high)` > `PATH_1 (medium)` → Winner = `PATH_2_COMPOSITE`（符合原有「零补拍高回报 Composite 胜出」原则，且未因实用/稀缺弱而误杀公域情绪曝光）。
- **Case J (`targeted_industry / lead_generation`) → `PATH_5_ABORT`**：
  - 候选评价：`PATH_1/PATH_3` 均为静态外观（`low/high/zero_reshoot`, `makeStaticCarportAv()`: `rel=low_relevance`）；`PATH_4` 为 `low/low/high_reshoot/high`。
  - GoalFitEvaluator：`PATH_1/PATH_3` 命中 `LOW_RELEVANCE_STATIC_MISMATCH` → `goalFit=mismatch, rewardAdjustment=downgrade_to_low`。
  - Selector：`viableZero` 为空；`PATH_4` 不满足有效回报与成本门槛 → Winner = `PATH_5_ABORT`（符合原有 Honest ABORT 原则）。
- **Case L (`cold_public / lead_generation`) → `PATH_1_ATOMIC`**：
  - 候选评价：`PATH_1` (`high/high/zero_reshoot`, `workerFixAvP1`: `rel=target_audience, prac=strong, emo=strong, profile=STRONG`)、`PATH_2` (`medium/high/zero_reshoot`)、`PATH_4` (`high/low/medium_reshoot/high`)。
  - GoalFitEvaluator：`PATH_1` 命中 `COLD_PUBLIC_ACQUISITION_ALIGNED` → `goalFit=aligned, rewardAdjustment=keep`。
  - Selector：`viableZero` 中 `PATH_1 (effectiveReward=high)` > `PATH_2 (medium)`，且零补拍高确定性无需强迫补拍 `PATH_4` → Winner = `PATH_1_ATOMIC`（符合原有 Strong Atomic > Weak Composite 与零补拍优先原则）。

### 1.5 Contract 变更说明（提交 GPT + 小雨审批，本轮不自行改写 Winner 规则）
- **旧语义（Content Direction v1.1）**：LLM 在单次调用中同时产出 `pathEvaluations` 与 `winnerSelection`；在零补拍全弱时允许 `PATH_4 (medium + high confidence + low_reshoot + low uncertainty)` 胜出。
- **拟升级新语义（Content Direction v1.2 提案）**：
  1. **彻底隔离 LLM 与程序决策权**：LLM 仅输出规范化后的 `pathEvaluations`（移除 Prompt 中的 `winnerSelection` 指令），由唯一程序 Selector `selectWinnerFromEvaluations()` 统一决定 Baseline 与 Goal-Fit Enabled 的 Winner / Upgrade / Abort。
  2. **对齐 Case 3 边界**：在零补拍池为空时，允许 `PATH_4_CONTENT_DESIGN` 满足原冻结 Case 3 条件（`effectiveReward === 'medium' && evidenceConfidence === 'high' && executionCost === 'low_reshoot' && outcomeUncertainty === 'low' && goalFit !== 'mismatch'`），实现 5/5 真实冻结 Baseline Winner 100% 等价。
- **影响范围**：仅限 `backend/src/contentDirector/contentDirectionSelector.ts`（显式升级 Content Direction v1.1 → v1.2），零影响 Phase 1–6B、Human Context、Opportunity Synthesis、Content Design、Content Plan。
- **是否值得升级**：**值得且必要**——消除双轨决策、落实 Blocker 2 权限隔离、并补齐 Case 3 等价性后，才真正具备冻结条件。

---

## 二、阻塞项 2：LLM 与程序决策权限隔离审计

1. **当前代码检查结果**：
   - `contentDirectionSelector.ts` 的 LLM `systemPrompt` 目前仍包含 `winnerSelection` 输出格式要求，且在 live-LLM + Goal-Fit 关闭分支直接使用 `baselineWinnerSelection`（需待上述 Contract v1.2 获批后一并移除 Prompt 中的 `winnerSelection`）。
   - 对于候选评价输入 `pathEvaluations`，本轮已做**最小必要隔离**：新增 `normalizePathEvaluations()` 与 `FORBIDDEN_LLM_WINNER_DIRECTIVE_KEYS` 白名单规范化，强制剥离 `recommendedWinner` / `winnerPath` / `selectedWinner` / `priority` / `rank` / `selectionOrder` / `totalScore` / `audienceScore` / `viralProbability`，并将数组强制规范为 `ALL_PATHS` 固定顺序，消除 LLM 输出排序或隐藏字段对程序 Selector 的隐性干预。
   - 隔离断言测试 `llmIsolationTest`：**PASS**（向 `PATH_4` 注入 `recommendedWinner`、`priority=1`、`rank=1` 并置于数组首位，规范化剥离后程序 Selector 仍正确选出 `PATH_1_ATOMIC`）。
2. **确定性边界明确声明**：
   - **确定性定义**：相同的规范化 `PathEvaluation[] + AudienceValueValidationResult + DistributionGoalV0` 输入，产生字节级一致的 `GoalFitResult` 与 `winnerSelection`；**不承诺**多次真实 LLM 调用产出完全相同的 `PathEvaluation[]`。
   - **Case N 证明范围**：Case N 三次字节级一致**仅证明 `preEvaluatedPaths` 规范化输入进入正式 `runContentDirectionSelectionPoc()` 后的程序决策确定性**，不得表述为真实 LLM 全链路三次一致。

---

## 三、阻塞项 3：证据链闭环与 `partial_fit` 定版

1. **A–Q 正式入口证据**：全部 14 组 A–L + P/Q、M/N/O、Integration Tests 1–3 均经 `runContentDirectionSelectionPoc()` 执行，结果持久化于 `docs/goal_fit_absorption_v1_0/absorption_regression_results.json`。
2. **Integration Test 1**：使用正式 `ContentDirectionPocInput`（同组 Carport 候选），Baseline（无 Goal）→ `PATH_3_HUMAN_CONTEXT_COMPOSITE`，Goal-Fit Enabled（`cold_public / cold_acquisition`）→ `PATH_4_CONTENT_DESIGN`（PASS）。
3. **Projected Audience Value（`NOT_YET_OCCURRED_PROPOSAL`）三处保留检查**：**PASS**
   - Winner 说明（`Case B`）：显式保留「尚未发生、结果取决于实际执行」；
   - Upgrade 说明（`Case A`）：显式保留「属于尚未发生的条件性提案，实际结果取决于现场执行」；
   - GoalFitResult & 审计输出：`isProjectedNotYetOccurred: true`、`effectiveAudienceValue: POTENTIAL_STRONG`（永不转已观察 `STRONG`/`MODERATE`）、`rationale` 含条件性前缀，且 `allAuditChecksPassed: true`。
4. **`partial_fit` v1.0 语义定版**：
   - `aligned` = `keep`
   - `partial_fit` = `keep` — **`V1 SEMANTICS / PENDING REAL-WORLD VALIDATION`**（不新增数字分数、不制造人为降级档位、不宣称为已被真实业务证明的最优规则）
   - `mismatch` = `downgrade_to_low`
