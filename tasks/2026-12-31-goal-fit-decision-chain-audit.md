# Goal-Fit v1.0 — Decision-Chain Integration Audit & Correction

**来源：** GPT 评审（2026-12-31，针对提交 1211af3）
**评审结论：** Evaluator 模块有条件通过；完整架构吸收暂不冻结。先纠正冻结状态，再做决策链集成审计。不要开始下一个内容功能，也不要把这次工作全部推翻。本轮不需要小雨重新拍板。

**任务类型：架构集成审计 / 必要时最小修正**

**当前基线提交：** 1211af3

**当前状态：**
IMPLEMENTED / REGRESSION PASS / DECISION-CHAIN INTEGRATION NOT VERIFIED / NOT FROZEN

## 零、先纠正状态口径

- `PROGRESS.md` 改为：`PASS / IMPLEMENTED / PENDING DECISION-CHAIN INTEGRATION AUDIT`，注明 GoalFitEvaluator 类型与独立诊断模块已实现、可选输入/关闭回退/A-Q 回归已通过，但 Goal-Fit 是否真正进入正式 Content Direction Winner 决策链仍需集成审计，当前不标记 FROZEN。
- 验收报告结论改为：`ALL IMPLEMENTATION GATES PASS / DECISION-CHAIN INTEGRATION NOT YET VERIFIED / NOT FROZEN`。

## 一、任务目标

验证并确保：

1. GoalFitEvaluator 的结果真正进入正式 Content Direction 决策链。
2. Goal-Fit 影响候选适配性，但不直接指定 Winner。
3. 原有 Content Direction Selector 仍然是唯一正式 Winner 决策者。
4. 不提供 DistributionGoal 或关闭 Goal-Fit 时，原有 Baseline 行为完全不变。
5. 独立 Shadow Selector 不再被误认为正式生产决策链。

本轮不是新增功能，也不是重做 Goal-Fit。

## 二、首先执行：只读审计

先检查：

- backend/src/contentDirector/contentDirectionSelector.ts
- backend/src/contentDirector/contentDirectionTypes.ts
- backend/src/contentDirector/goalFitEvaluator.ts
- backend/src/contentDirector/goalFitTypes.ts
- A–Q 回归脚本及 JSON 结果
- 原有 Content Direction Winner Selection 实现

必须明确回答：

### Q1
runContentDirectionSelectionPoc() 的正式返回 Winner 是否实际受 Goal-Fit 影响？

### Q2
buildOptionalGoalFitSummary() 是否只生成诊断信息，而没有参与 Winner Selection？

### Q3
A–Q 测试究竟调用了哪个 Selector？必须提供调用链和具体函数名，不能只写 PASS。

### Q4
selectDirectionWithOptionalGoalFit() 是否构成第二套 Winner Selection 逻辑？

### Q5
目前正式调用方是否真的会传入 distributionGoal，还是只有 POC 测试传入？

先输出审计报告，再开始任何代码修改。

## 三、正式架构边界

必须保持：

```Plain text
Existing Candidate Evaluation
          ↓
Content Value
          ↓
Audience Value
          ↓
GoalFitEvaluator
          ↓
GoalFitResult
          ↓
Existing Candidate Selection
          ↓
Winner / Upgrade / Abort
```

职责：

- GoalFitEvaluator：只负责评价候选与目标的适配关系。
- Existing Selector：唯一负责 Winner、Upgrade、Abort。
- DistributionGoal：可选上下文输入。
- Goal-Fit Disabled：完整恢复 Baseline。

禁止：

- 在 GoalFitEvaluator 内决定 Winner。
- 新建第二套正式 Winner Selector。
- 将 Shadow Selector 直接当作生产 Selector。
- 把 cold_public、lead_generation 等字段硬编码成 Winner 路由。
- 新增 totalScore、viralProbability 或伪精确概率。
- 为通过测试而修改既有 Frozen Selector 的无关规则。

## 四、必要修正原则

如果审计确认 Goal-Fit 只作为诊断输出，而没有影响正式 Winner：只做最小必要修正。

优先考虑：

- 保留现有 Selector 的唯一决策权。
- 在既有候选比较接口中接入 Goal-Fit 的有效适配信号。
- 不复制既有 Selector 的候选排序和 Winner 逻辑。
- 不改变 Goal-Fit 关闭时的旧行为。
- 不修改 Content Plan、6A、6B 和 Production。

如果现有 Selector 无法安全接收 Goal-Fit：**先提交接口设计和影响分析，不要自行重写 Frozen Selector。**

## 五、partial_fit 语义审计

当前 partial_fit 与 aligned 都使用 keep，需要明确其决策含义。请输出：

- aligned 的语义
- partial_fit 的语义
- mismatch 的语义
- 三者是否需要不同的 Selector 输入表达
- 是否存在没有必要区分的情况

禁止直接增加数字分数。禁止为了让三态都有不同效果而制造人为降级。如果当前证据不足以支持更细的处理，保留 partial_fit = keep，并明确标记为待生产验证，而不是强行修改。

## 六、Projected Audience Value 安全审计

重点检查 **NOT_YET_OCCURRED_PROPOSAL**，必须保证：

- projected Audience Value 不会被写成 observed Audience Value。
- isProjectedNotYetOccurred 不会在下游丢失。
- 未执行的 Content Design 不会因为 POTENTIAL_STRONG 被误认为已实现的观众收益。
- 未来假设不能被用于证明当前事实。

如果 projected value 参与 Goal-Fit，必须明确说明它只影响哪一类诊断，不得抹掉其条件属性。

## 七、回归测试

必须保留并重跑 A–L、P、Q、M、N、O。重点预期：

- A → PATH_3；B → PATH_4；C → PATH_3；D → PATH_1；E → PATH_5_ABORT；F → PATH_3；G → PATH_3；H → PATH_2；I → PATH_4；J → PATH_5_ABORT；K → PATH_4；L → PATH_1；P → PATH_3；Q → PATH_5_ABORT
- M：desiredViewerAction 不产生独立加分。
- N：三次字节级确定性一致。
- O：Goal-Fit 关闭恢复 Baseline。

重要：这些结果必须通过正式调用链验证，不能只通过独立实验 Selector 验证。

## 八、增加三组关键集成测试

### Integration Test 1：正式调用链
同一组候选输入：1) Baseline，不提供 DistributionGoal；2) Goal-Fit Enabled，提供 DistributionGoal。对比正式 runContentDirectionSelectionPoc() 的 Winner，必须证明 Goal-Fit 的影响实际到达 Winner Selection。

### Integration Test 2：唯一 Selector
断言：只有一个正式 Winner 决策入口；GoalFitEvaluator 不返回 Winner；Shadow Selector 不被正式生产调用路径使用；不存在另一套重复的 Path 优先级规则。

### Integration Test 3：关闭回退
分别测试 distributionGoal omitted、distributionGoal = null、goalFitEnabled = false，全部必须恢复 Baseline。

## 九、工程边界

允许：修改 GoalFitEvaluator 接口；修改 Content Direction 的最小必要接入点；增加测试；更新相关文档。

禁止：修改 Human Context 冻结层；修改 Opportunity Synthesis 冻结层；修改 Content Design 冻结层；修改 Content Plan / Handoff；修改 6A / 6B / Production；扩展为新的视频生产功能。不要在本轮顺手重构无关代码。

## 十、最终验收标准

全部满足才 PASS：

- Goal-Fit 确实进入正式 Winner 决策链。
- 正式 Winner 只有一个决策入口。
- GoalFitEvaluator 不越权。
- A–Q 全部回归通过。
- M/N/O 全部通过。
- 无 DistributionGoal 时 Baseline 完全一致。
- Goal-Fit Disabled 时 Baseline 完全一致。
- projected Audience Value 不发生事实泄漏。
- partial_fit 语义有明确说明。
- 不修改无关 Frozen 层。
- 全仓 typecheck 0 errors。
- Determinism 通过。

如果发现现有架构无法安全集成：**INTEGRATION = BLOCKED**，提交方案，不要自行重写决策架构。

## 十一、最终汇报格式

必须输出：

1. Decision-chain audit：PASS / FAIL
2. 正式 Winner 调用链
3. A–Q 测试实际调用的 Selector
4. 是否存在第二套 Selector
5. Goal-Fit 对正式 Winner 的真实影响
6. partial_fit 最终语义
7. projected Audience Value 安全审计
8. A–Q 回归结果
9. M/N/O 回归结果
10. 三组集成测试
11. Baseline 兼容结果
12. Goal-Fit Disabled 回退结果
13. typecheck
14. git diff --stat
15. Frozen layer diff
16. 是否具备正式冻结条件

本轮结束后：**不要自行标记 FROZEN。等待架构审查。**

## 十二、之后路线（GPT）

当前：Goal-Fit Decision-Chain Audit → 通过后：Goal-Fit Architecture v1.0 Freeze → 再下一步：Distribution Goal 的真实业务输入设计。现在不继续扩展 Goal-Fit 规则数量，先确保它在真实系统里拥有正确的位置。
