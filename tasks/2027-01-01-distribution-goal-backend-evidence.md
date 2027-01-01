# Distribution Goal 后端验收补证与 P0 边界核查（GPT 评审 8a6e34b 后）

- 基线提交：`8a6e34b`（后端定点修复 F1–F8 + T1–T18 PASS，NOT FROZEN）
- GPT 评审结论：**BLOCKED**。血缘删除保护、素材快照、版本追溯按摘要通过；幂等并发同进程有证据，跨进程行为未证明，为当前阻塞项。
- 本轮目标：只补后端验收证据、核查 P0 边界，不扩展产品功能，不进入前端开发。

## 任务一：幂等并发验证（跨进程）
- 使用两个独立 Node 进程连接同一个 SQLite 数据库。
- 相同幂等键、相同 payload 并发提交：最终只有一个 Run，两个请求得到相同 runId。
- 相同幂等键、不同 payload 并发提交：冲突请求稳定返回 HTTP 409（不是 500/数据库异常）。
- 检查并说明 UNIQUE 冲突后的查询、回放、错误转换实现，不能只证明数据库没有重复记录。
- 若部署边界明确限定单进程，须在报告中明确写出该部署约束及依据。

## 任务二：旧库删除保护验证
- 使用旧版本 SQLite 数据库执行父 Run 删除测试：有子 Run 时返回 409 `RUN_HAS_CHILD_RUNS`。
- 验证并发创建子 Run 与删除父 Run 时不破坏血缘关系（count 检查与删除之间无竞态，或有事务/并发保护并说明）。

## 任务三：追溯字段核对
- 检查实际发送给模型的完整 Prompt 与 `promptHash` 的对应关系（hash 对象须等于实际完整 Prompt，而非仅 systemPrompt 常量，如有动态拼接须纳入）。
- 检查 `modelParams` 与实际模型调用参数一致。
- 验证无 Git 环境时不伪造 revision（保持 `unavailable:...` 诚实记录）。

## 任务四：交付验收材料
- 提交新增测试代码和测试日志，列出每项测试的输入、并发方式、预期结果、实际结果。
- 提供修复前后 diff 说明。
- 明确生产部署进程模型及 `GIT_COMMIT_SHA` 注入要求。

## 严格禁止
- 不开发前端（前端须小雨总单独批准）。
- 不修改冻结核心层（DistributionGoal 三字段/枚举、Content Direction v1.2 Selector、GoalFitEvaluator v1.0、partial_fit=keep、Phase 6A 及冻结 Contract），冻结层 diff 须为 0。
- 不标记 FROZEN（最终冻结须小雨总单独批准）。
- 不擅自扩大本轮范围。

## 完成标准
- 上述补证全部 PASS 后，状态记为 `BACKEND PASS / PAUSED FOR FRONTEND APPROVAL`（仍 NOT FROZEN），等待小雨总单独决定是否批准前端。
