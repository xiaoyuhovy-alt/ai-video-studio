# Distribution Goal Architecture Design v1.1.1 — Final Contract Clarification

- 基线：`ada3011`（v1.1 修订版）
- 来源：GPT 评审 v1.1 后给出。GPT 判断：v1.1 达到提交小雨总批准完整 Contract 的标准，建议 PASS；但先补一轮极小幅文档修订（v1.1.1）修正两个语义问题，之后直接提交小雨总批准，不再反复设计。
- 状态目标：`DESIGN REVISED / PENDING XIAOYU FULL CONTRACT APPROVAL`，**NOT FROZEN**。

## 目标

只修订 `docs/distribution_goal_integration_v1/DESIGN_REPORT.md` 中两个语义问题，不改实现代码，不扩大架构范围。

### 1. goalSource 归因修正

- 当前规则「提交目标与项目草稿深度相等 → `confirmed_project_draft`」不能证明真实来源：用户也可能手动填写了恰好相同的三个字段，字段相等只能证明内容相同。
- 优先改为 `matches_project_draft`，明确它只表示字段内容匹配，不代表用户实际从草稿确认而来。
- 同步更新相关字段说明、T12 测试及 API 返回语义。
- 保持 `null → none_baseline`；其他合法目标 → `explicit_user_input` 或 `matches_project_draft`。

### 2. 重放与版本追溯

- `stage1_model` 只能说明模型标识，不能单独保证未来复现相同结果。
- 明确记录 `prompt_version` / `prompt_hash`、关键模型参数、执行代码版本或 commit。
- 如果暂不支持完整确定性重放，将「精确重放」改为「完整审计与输入追溯」，不得承诺无法保证的结果复现。

## 禁止

- 不改任何实现代码。
- 不改 `DistributionGoal` 三字段及其枚举。
- 不改 Winner Selector、GoalFitEvaluator、`partial_fit` 语义。
- 不改 Phase 6A。
- 不修改任何冻结 Contract。
- 不标记 `FROZEN`；不启动 Backend 实现（实现须等小雨总批准完整 Contract 后另行下发）。

## 验收

- 更新后的字段语义无歧义。
- T12 与 `goalSource` 定义一致。
- 快照字段和重放承诺一致。
- 冻结层 diff = 0，代码 diff = 0。

## 交付

- 更新 `DESIGN_REPORT.md` 和 `PROGRESS.md`，提交 v1.1.1。
- 状态：`DESIGN REVISED / PENDING XIAOYU FULL CONTRACT APPROVAL`。
- 完成后停止，等待评审。
