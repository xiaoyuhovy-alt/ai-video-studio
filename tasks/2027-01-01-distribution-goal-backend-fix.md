# Distribution Goal Integration v1 — Backend Acceptance Fix

- 基线：505a561（后端实现，T1–T18 18/18 PASS）
- 依据：GPT 评审 BLOCKED — Backend Acceptance（2027-01-01），四项定点修复，不扩大范围
- 状态约束：不启动前端开发，不标记 FROZEN；前端与最终 FROZEN 由小雨总单独批准

## 一、幂等并发（P0）
- 修复相同 Idempotency-Key 并发请求的竞争条件（当前先查后插，存在竞态）。
- 相同键、相同完整规范化输入必须返回同一个 Run（并发与重试一致）。
- 相同键、不同完整规范化输入必须返回 409 IDEMPOTENCY_KEY_CONFLICT。
- requestPayloadHash 必须包含所有影响决策的输入，包括 sourceKind、syntheticNote 等。
- 增加真实并发测试，不得只用顺序重试代替。

## 二、Run 血缘与删除（P0）
- 修复 parent_run_id ON DELETE SET NULL 与不可变触发器之间的冲突。
- 存在子 Run 引用时，单独硬删除父 Run 必须明确拒绝，建议返回 409 RUN_HAS_CHILD_RUNS。
- 不允许删除时静默清空历史 parentRunId。
- 保留整个项目删除的既有清理能力。
- 增加父 Run 被子 Run 引用时的删除测试。

## 三、素材版本快照（P1）
- assetSetHash 按 Contract 使用 assetId + contentHash + updatedAt（当前误用 createdAt）。
- 分析开始时固定素材集合及版本快照；分析、Hash、Run 持久化必须使用同一份快照。
- 增加分析期间素材发生变化的测试。

## 四、版本追溯（P1）
- codeRevision 必须对应实际代码版本，不允许使用伪造 commit 回退值（如 74cfcd2+dg-v1-backend）；无法取得时明确记录不可用状态。
- promptHash 必须来自实际使用的 Prompt 内容，不得对版本字符串计算。
- modelParams 必须来自真实执行配置，不得独立维护可能过期的常量。
- 增加追溯字段与真实执行配置一致的测试。

## 五、补充测试
- 并发相同请求；并发不同请求共用幂等键。
- sourceKind / syntheticNote 不同导致 Hash 不同。
- 父 Run 存在子 Run 时拒绝硬删除。
- 素材分析期间发生更新。
- Prompt Hash 与实际 Prompt 内容一致；Code Revision 与实际运行版本一致；Model Params 与实际模型调用配置一致。
- 建议（非阻塞）：Content Plan 增加数据库层同项目约束，避免跨项目 project_id/source_run_id 组合。

## 禁止
- 不修改 DistributionGoal 三字段及枚举；不修改 Content Direction v1.2 Winner Selector；不修改 GoalFitEvaluator v1.0；不修改 partial_fit=keep；不修改 Phase 6A；不改动任何冻结 Contract。
- 不启动前端开发；不标记 FROZEN。

## 验收
- 原 T1–T18 全部通过；新增测试全部通过。
- 原 Content Direction v1.2、Goal-Fit 回归全部通过。
- 全仓 typecheck 通过；冻结核心层 diff = 0。
- 提交修复报告、测试原始结果及明确的未解决问题清单。
- 完成后停止，状态保持 PAUSED FOR REVIEW / NOT FROZEN，等待小雨总下一步审批。
