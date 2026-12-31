# Goal-Fit v1.0 — Read-Only Decision-Chain Integration Audit

- **基线提交**：`1211af3`
- **审计日期**：`2026-12-31`
- **审计前状态**：`IMPLEMENTED / REGRESSION PASS / DECISION-CHAIN INTEGRATION NOT VERIFIED / NOT FROZEN`

---

## 一、Q1–Q5 只读审计结论（修正前基线 `1211af3`）

### Q1：`runContentDirectionSelectionPoc()` 的正式返回 Winner 是否实际受 Goal-Fit 影响？
- **结论：否（FAIL）。**
- **代码证据**：
  - `backend/src/contentDirector/contentDirectionSelector.ts:310-316` 构造 `userPayload` 时，仅传入 `caseId`、`domainLabel`、`existingFactsSummary`、`humanContext`、`candidatesByPath`，未将 `distributionGoal` 或 `GoalFitResult` 传入 Candidate Selection。
  - `evaluated.winnerSelection` 在第 403–446 行已经由 LLM 独立定稿；随后第 456 行才调用 `buildOptionalGoalFitSummary(input, evaluated.pathEvaluations)`，仅作为附加诊断字段挂到返回值上，完全未影响 `winnerSelection`。

### Q2：`buildOptionalGoalFitSummary()` 是否只生成诊断信息，而没有参与 Winner Selection？
- **结论：是（确认缺陷）。**
- **代码证据**：`contentDirectionSelector.ts:472-506` 定义的 `buildOptionalGoalFitSummary()` 仅在 `runContentDirectionSelectionPoc()` 末尾 return 对象中赋值 `goalFitSummary`，其返回值（`GoalFitSummary`）既未传入 `winnerSelection` 计算，也未触发任何候选适配性调整。

### Q3：A–Q 测试究竟调用了哪个 Selector？（具体调用链与函数名）
- **结论：A–Q 测试未调用正式 `runContentDirectionSelectionPoc()`，而是调用了旁路函数 `selectDirectionWithOptionalGoalFit()`。**
- **完整调用链**：
  `scratch/content-director-v1/run_goal_fit_absorption_v1_regression.ts::main()`
  → `backend/src/contentDirector/contentDirectionSelector.ts::selectDirectionWithOptionalGoalFit()`
  → `backend/src/contentDirector/goalFitEvaluator.ts::evaluateGoalFit()` + `applyGoalFitRewardAdjustment()`
  → `selectDirectionWithOptionalGoalFit()` 内部的独立确定性排序逻辑（`viableZero` / `path4` / `PATH_5_ABORT`）。

### Q4：`selectDirectionWithOptionalGoalFit()` 是否构成第二套 Winner Selection 逻辑？
- **结论：是（构成第二套独立 Winner Selector，违反唯一正式决策入口原则）。**
- **代码证据**：`contentDirectionSelector.ts` 同时导出了两套 Winner 决策入口：
  1. `runContentDirectionSelectionPoc()`（第 232 行）：原正式入口，但 Goal-Fit 未接入决策链。
  2. `selectDirectionWithOptionalGoalFit()`（第 554 行）：新增的独立确定性 Selector，复制了路径优先级与 Winner/Upgrade/Abort 逻辑，却与正式入口完全脱节。

### Q5：目前正式调用方是否真的会传入 `distributionGoal`，还是只有 POC 测试传入？
- **结论：目前仅有 POC / 回归脚本传入 `distributionGoal`，`backend/src/` 中尚无正式业务路由或生产调用方传入 `distributionGoal`。**
- **代码证据**：全仓检索 `backend/src/**/*.ts` 显示，除 `contentDirectionSelector.ts`、`contentDirectionTypes.ts`、`goalFitEvaluator.ts`、`goalFitTypes.ts` 内部定义外，暂无 HTTP 路由或业务服务调用 `runContentDirectionSelectionPoc()`。这与下一阶段路线（先闭环决策链集成，再设计 Distribution Goal 的真实业务输入）一致。

---

## 二、`partial_fit` 语义审计

| 枚举值 | 当前 `rewardAdjustment` | 决策语义 | 是否需要不同 Selector 输入表达 |
| :--- | :--- | :--- | :--- |
| `aligned` | `keep` | 候选的 Audience Value 特征与当前 `targetAudienceStage / primaryObjective` 明确匹配（例如公域强入口+高相关性，或熟客/行业信任的高确定性实证），完整保留基础 `contentReward`。 | 已作为正向适配信号保留在 `GoalFitResult` 中。 |
| `partial_fit` | `keep` | 候选处于中间地带：既无明确结构性错配（不触发 `mismatch`），也未达到强正向对齐（例如缺少 `audienceValidation` 回退、或公域中等相关性但无明显拖沓/纯行业封闭问题）。 | **当前保留 `partial_fit = keep`，标记为「待生产验证（Pending Production Validation）」**。理由：当前缺乏真实线上 A/B 数据证明中间态应强行降级；若人为制造降级，极易误杀可零补拍发布的合理方案并诱发 Path 4 偏见。同时保留 `partial_fit` 作为独立诊断标签供上游/人工复核可解释性使用，不新增数字分数。 |
| `mismatch` | `downgrade_to_low` | 候选与当前发布目标存在明确结构性错配（如 `cold_public` 下的纯行业封闭展示 / 慢铺垫无入口，或 `demand_conversion` 下无实证无问题，或 `low_relevance` 静态空镜），将有效内容回报降为 `low`（`negligible` 保持 `negligible`），并在零补拍可行池中标记为目标错配。 | 已通过 `rewardAdjustment = 'downgrade_to_low'` + `goalFit = 'mismatch'` 传入正式 Selector。 |

---

## 三、Projected Audience Value（`NOT_YET_OCCURRED_PROPOSAL`）安全审计

检查 `goalFitEvaluator.ts` 与 `contentDirectionSelector.ts` 发现两处可进一步加固的边界点：
1. **已满足项**：
   - `getActiveAudiencePayload()` 严格区分 `av.evaluationMode === 'NOT_YET_OCCURRED_PROPOSAL'`，仅读取 `projectedAudienceValuePotential`，不混读 `observedAudienceValue`，并输出 `isProjectedNotYetOccurred: true`。
   - `FORBIDDEN_EVIDENCE_OVERCLAIM_RE` 拦截预写成功结论、扩写未验证宣称与伪总分。
2. **发现需加固项**：
   - 在 `goalFitEvaluator.ts` 中，当 `isProjected === true` 时：
     - `effectiveAudienceValue` 绝不能被映射为已观察标签 `MODERATE`（若原始 `profile === 'WEAK'`，应保持 `'WEAK'` 或 `'POTENTIAL_MODERATE'`，不得升级为已观察 `'MODERATE'`）；
     - `rationale` 应显式标注条件性未发生声明（`【条件性预测/尚未发生，仅用于路径潜力诊断，不构成已实现事实】`），避免下游误读为已实现的观众收益。
   - 在 `contentDirectionSelector.ts` 中，当 Winner 或 Upgrade 涉及 `isProjectedNotYetOccurred === true` 的路径时，`whyWinnerWins` / `whenWorthUpgrading` 必须显式保留“尚未发生、结果取决于实际执行”的条件属性，不得将未来假设写成当前事实。

---

## 四、最小修正方案（进入实现阶段）

1. **移除第二套 Selector**：从 `backend/src/contentDirector/contentDirectionSelector.ts` 删除 `selectDirectionWithOptionalGoalFit` 及其重复类型，全仓只保留唯一正式决策入口 `runContentDirectionSelectionPoc()`。
2. **正式决策链闭环**：在 `runContentDirectionSelectionPoc()` 内部建立严格单链：
   `Candidate Evaluation (LLM 或可选 preEvaluatedPaths)` → `GoalFitEvaluator (仅当 distributionGoal 存在且 goalFitEnabled !== false)` → `内部唯一 selectWinnerFromEvaluations()` → `auditContentDirectionResult()`。
3. **100% Baseline 兼容**：当 `distributionGoal` 省略 / `null` 或 `goalFitEnabled === false` 时，跳过 Goal-Fit 评估与调整，精确恢复原有 Baseline 行为。
4. **加固 `NOT_YET_OCCURRED_PROPOSAL` 条件标签**：在 `goalFitEvaluator.ts` 与 `contentDirectionSelector.ts` 显式保留条件性未发生标记。

---

## 五、修正后验证结果闭环（提交 `bf309d6` 及后续 Freeze Readiness Audit）

- **唯一正式入口验证**：已删除 `selectDirectionWithOptionalGoalFit`，`contentDirectionSelector.ts` 仅导出 `runContentDirectionSelectionPoc`、`auditContentDirectionResult`、`normalizePathEvaluations` 与 `FORBIDDEN_LLM_WINNER_DIRECTIVE_KEYS`；全仓 `backend/src/` 零 Shadow Selector 引用。
- **全量回归（经唯一正式入口 `runContentDirectionSelectionPoc()`）**：
  - A–L + `internal_brand` P/Q：14/14 PASS（每例 8/8 确定性护栏全过）
  - M / N / O：3/3 PASS（注：Case N 证明的是 `preEvaluatedPaths` 规范化输入后的程序决策三次字节级确定性，不代表真实 LLM 全链路）
  - Integration Tests 1–3：3/3 PASS
  - Projected Audience Value 三处保留（Winner / Upgrade / GoalFitResult+Audit）：PASS
  - LLM 隐性 Winner 指令剥离断言：PASS
- **`partial_fit` 定版标注**：`aligned=keep`、`partial_fit=keep`、`mismatch=downgrade_to_low`（**`V1 SEMANTICS / PENDING REAL-WORLD VALIDATION`**）。
- **Freeze Readiness 阻塞项**：真实冻结 Baseline 5 案例对比中命中 4/5（Case 3 存在 `PATH_4_CONTENT_DESIGN` vs `PATH_5_ABORT` 语义分歧），且 live-LLM 关闭分支与程序 Selector 尚存双轨。详见 [GOAL_FIT_FREEZE_READINESS_AUDIT_V1.md](./GOAL_FIT_FREEZE_READINESS_AUDIT_V1.md)，当前状态严格保持 **NOT FROZEN（待 GPT + 小雨审批 Contract 变更）**。
