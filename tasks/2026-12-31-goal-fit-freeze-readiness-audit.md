# Goal-Fit v1.0 — Freeze Readiness Audit

**来源：** GPT 评审（2026-12-31，针对提交 bf309d6 的决策链审计+修正结果）
**评审结论：** 决策链修正报告 PASS（删除第二套 Selector、Goal-Fit 接入唯一正式入口、关闭回退、Projected 条件标签、partial_fit=keep 均认可）；架构冻结暂不批准。先做 Freeze Readiness Audit，证明新 Selector 忠实执行原有 Winner 原则，再谈冻结。本轮不需要小雨预先拍板；最终 FROZEN 须小雨批准，反重力不得自行标记。

**任务类型：冻结就绪审计 / 允许最小必要修正，禁止自行重写 Winner 规则**

**当前基线提交：** bf309d6

**当前状态：**
PASS / DECISION-CHAIN VERIFIED / PENDING ARCHITECTURE REVIEW (NOT FROZEN)

## 一、任务目标

回答一个最终问题：Goal-Fit 是否已经成为一条符合原有架构原则、可复核、可回退的正式决策链？

本轮不写新功能，不扩展 Goal-Fit 规则，不启动 Distribution Goal 真实业务输入设计。

## 二、阻塞项 1：Winner Contract 等价性审计（最重要）

正式入口现为：Candidate Evaluation → GoalFitEvaluator → selectWinnerFromEvaluations() → auditContentDirectionResult()；基线中 Winner 由 LLM 独立定稿。必须明确回答并给出代码证据：

1. selectWinnerFromEvaluations() 是原已冻结 Winner 规则换输入，还是新写的确定性排序规则替代了原 LLM Winner 判断？
2. 若是新规则：逐条对照原 Content Direction / Winner Selection 冻结原则（Path 1–5 权衡、Composite / HC+Composite / Content Design / Strong Atomic / ABORT 无偏见等），列出每条原则在新实现中的对应位置；凡语义有变化的，逐条列明变化内容和理由，不得宣称「未改 Frozen 层」掩盖决策语义变化——Content Direction / Winner Selection 本身就是冻结层。
3. H→PATH_2、J→ABORT、L→PATH_1 的原因能否由原有规则解释？给出实际候选评价到 Winner 的推导链，不得是测试预设的解释文本。
4. 若发现 Winner Contract 实际已变化：停止自行修正，提交 Contract 变更说明（旧语义 / 新语义 / 影响范围 / 是否值得升级），等 GPT+小雨审查批准，不得为通过审计自行决定。

## 三、阻塞项 2：LLM 与程序决策权限隔离

正式 Contract 须明确并验证：

1. LLM 只提供候选事实、价值评价、风险和证据；不得提供最终 Winner 指令。
2. 检查 LLM 输出中是否存在 recommendedWinner、隐藏优先级、候选排序等可间接决定 Winner 的字段；如有，列明并做最小必要隔离（校验/规范化时剥离或忽略，并加断言测试）。
3. 程序对评价结果校验、规范化后，由唯一 Selector 决定 Winner。
4. 确定性定义写清：相同规范化输入产生相同决策结果；不承诺每次 LLM 调用产生相同输入。Case N 三次字节级一致若只测 preEvaluatedPaths，必须如实注明其证明范围，不得表述为真实 LLM 全链路三次一致。

## 四、阻塞项 3：证据链完整闭环

提供可独立复核的原始证据（输入、输出、调用路径、可重复运行方式），逐项确认：

1. A–L + P/Q 确实经 runContentDirectionSelectionPoc() 正式入口运行（附调用链与函数名）。
2. Integration Test 1 使用正式输入结构（同候选 Baseline vs Goal-Fit Enabled，PATH_3 → PATH_4）。
3. goalFitEnabled=false / 缺省 / null 的回退，是与旧版本 Baseline 真实结果对比（基线提交的实际输出），而不仅是与新代码内部关闭分支对比；如只能做后者，如实说明并补前者。
4. Projected Audience Value（NOT_YET_OCCURRED_PROPOSAL）的条件属性在 Winner 说明、Upgrade 说明、审计输出三处都保留，未被写成已观察事实。
5. 审计报告正文补齐修正后结果一节（此前 GOAL_FIT_DECISION_CHAIN_AUDIT_V1.md 只写到修正方案），使报告自成闭环。

## 五、partial_fit 语义定版

- v1.0 语义定版：aligned=keep、partial_fit=keep、mismatch=downgrade_to_low。
- 文档中明确标注：`V1 SEMANTICS / PENDING REAL-WORLD VALIDATION`，不得表述为已被真实业务效果证明的最优规则。
- 不新增数字分数，不制造人为降级档位。

## 六、回归与工程验收

- 重跑 A–L、P、Q、M、N、O 与 Integration Test 1–3，全部经正式入口；预期结果与上一轮一致。
- Evidence Governance、Evaluator 越权断言（禁 winnerPath/totalScore/viralProbability）保持 PASS。
- 全仓 typecheck 0 errors；给出 git diff --stat 与 Frozen layer diff。
- 允许：最小必要修正、加测试、更新文档。禁止：重写 Winner 规则、改无关 Frozen 层、顺手重构、新增功能、自行标记 FROZEN。

## 七、最终汇报格式

必须输出：

1. Freeze Readiness Audit：PASS / FAIL / BLOCKED（附理由）
2. selectWinnerFromEvaluations() 与原冻结 Winner 逻辑的关系（等价 / 有变化逐条列明）
3. LLM 隐性 Winner 指令检查结果与隔离措施
4. 确定性证明范围（preEvaluatedPaths 还是真实 LLM 全链路）
5. A–Q 正式入口证据（调用链）
6. Baseline 真实回退对比结果（对旧版本输出）
7. Projected 条件属性三处保留检查
8. partial_fit 定版标注
9. 回归 / 集成测试 / typecheck 结果
10. git diff --stat 与 Frozen layer diff
11. 是否具备冻结条件；如具备，明确写「待小雨批准 FROZEN」，不得自行标记

## 八、之后路线（GPT）

bf309d6 决策链修正（已报告通过）→ Freeze Readiness Audit（本轮）→ Goal-Fit Architecture v1.0 Freeze（小雨最后批准）→ Distribution Goal 真实业务输入设计（暂不启动）。
