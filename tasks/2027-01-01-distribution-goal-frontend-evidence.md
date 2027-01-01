# Distribution Goal Frontend Final Acceptance Evidence

基准提交：92da556。GPT 评审结论：FRONTEND PASS WITH EVIDENCE GAP / PENDING FINAL REVIEW / NOT FROZEN。前端设计符合方案 C，typecheck 与 Vite build PASS、冻结层 diff=0 已确认；缺真实浏览器交互与真实后端联调证据。本轮只补证，不开发新功能。

## 任务范围（E1–E5）
- E1 真实浏览器基本流程：打开真实项目页，进入「发布目标」抽屉，分别完成三种模式提交，刷新确认草稿与目标状态，截图记录关键页面。
- E2 真实后端联调：GET/PUT distribution-goal-draft、GET/POST content-direction/runs、POST archive、DELETE run、POST content-plans，验证请求/响应与数据库实际状态一致，禁止只用 Mock API。
- E3 关键业务边界：暂不确定模式确实提交 {distributionGoal:null, goalFitEnabled:false}；三字段缺失前端阻止提交、后端有保护；desiredViewerAction 不独立加分；删除有子 Run 的父 Run 显示 409 保护提示且列表不先移除记录；归档与删除不混淆；基于历史 Run 修正 parentRunId 正确；Content Plan 绑定使用当前选中历史 Run 的 sourceRunId，刷新后绑定关系正确；改草稿不提交不影响历史决策，提交 Run 时后端读取的是显式提交目标而非前端缓存旧数据。
- E4 浏览器异常：连续双击提交、请求超时/网络中断、刷新页面、后端返回 400/409、重复提交相同 Idempotency-Key，均有正确处理与提示。
- E5 交付证据：浏览器截图、E1–E4 执行记录、脱敏的真实 API 请求/响应记录、测试环境与版本信息，汇总为最终前端验收报告。

## 验收标准
- E1–E5 全部 PASS；无 Contract 语义偏差；不产生错误历史决策、重复 Run 或错误 Content Plan 来源。
- 全仓 typecheck 0 errors、前端 Vite build 继续 PASS。
- 后端与所有冻结核心层 diff=0。
- 补证通过后状态写为 FRONTEND PASS / PENDING FINAL FREEZE APPROVAL / NOT FROZEN，并暂停等待小雨单独批准最终冻结。

## 禁止
- 不新增产品功能，不重构已通过的业务逻辑。
- 不修改后端与冻结核心层。
- 不标记 FROZEN，不代替小雨作最终冻结决定；最终冻结必须由小雨单独批准。
