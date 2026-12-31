# Content Director Intelligence v1 — Framework & Design Document（已合入 3 项架构拍板）

> [!IMPORTANT]
> **已拍板的核心架构边界（Design Locked，零代码修改）**
> 1. **决策 1（单一感知源，禁止“两个大脑”）**：`Phase 2 / Phase 5` 是素材客观事实、事件、变化、关系、时间结构与候选机会的**基础感知层**；`Content Director` 消费其输出，结合 **① 人性 ② 网感 ③ 运营 ④ 内容价值** 做内容决策，不重造第二套 Opportunity Discovery。
> 2. **决策 2（硬门槛 vs Winner 竞争因素分离）**：
>    - **内容成立核心硬门槛（4 项）**：`Evidence` + `Attention` + `Reward` + `Closure`；
>    - **Winner 选择竞争因素（非一票否决）**：`Propagation（传播性）`、`Operational Fit（运营适配）`、`Trend Fit（网感）`——避免系统退化为“流量机器”，保留高治愈/强情绪但低评论欲内容的合法价值。
> 3. **决策 3（网感独立建设，不假装已解决）**：当前 Trend/Culture Schema 仅为**预留插口**；真正的“网感”将在后续作为独立模块 **`Culture / Trend Intelligence`** 建设，不塞进 Content Value Score。
> - **全栈冻结红线**：`Phase 1–6B`、`OpenFilm Compiler v1`、`OpenFilm Visual Packaging v1-A.1`、`Viewer-Facing Copy v1.1` 及全部代码 **0 修改**。

---

## 1. 已拍板的核心决策链（止步于 Winner Selection）

```text
Raw Materials
   ↓
Phase 2 / Phase 5（客观事实 / 事件 / 变化 / 关系 / 候选机会基础感知层 — Frozen 只读）
   ↓
Content Director（决策层：① 人性 × ② 网感插口 × ③ 运营 × ④ 内容价值）
   ├── 内容成立硬门槛：Evidence + Attention + Reward + Closure
   └── Winner 竞争因素：Propagation + Operational Fit + Trend Fit（非一票否决）
   ↓
多个 Content Hypotheses
   ↓
Winner Selection（含诚实拒产 NO_STRONG_CONTENT_OPPORTUNITY）
   ↓
[未来经人工确认后，再进入 6A → 6B → Viewer Copy → OpenFilm]
```

**强制完整溯源链**：
`Winner → Opportunity (Phase 5 感知输入) → Human Motivation → Core Validity Gates + Competition Factors → Evidence → Source Shot / Time Range`

---

## 2. Schema 体系（定义于 [types.ts](file:///C:/Users/zhangpengfei/.gemini/antigravity/scratch/ai-video-studio/backend/src/contentDirector/types.ts)）

1. **`ContentOpportunity`（12 类机会）**：
   - `curiosity / contrast / transformation / capability / emotion / conflict_tension / discovery / relationship / visual_spectacle / utility / social_participation / story_narrative`。
   - 必填 11 项核心字段：`opportunityId`、`type`、`factualBasis`、`evidenceShotIds`、`evidenceTimeRanges`（绑定到真实 `shotId + [startSec, endSec]`）、`trigger`、`audienceQuestion`、`expectedPayoff`、`humanMotivation`、`evidenceStrength`、`risks`，外加 **`evidenceGate`（`PASS | REJECT`）**。
2. **`HumanMotivationAnalysis`（11 类人性）**：
   - `curiosity / surprise / contrast / emotion / identification / desire / utility / status_identity / participation / voyeurism / comparison`。
   - 内置 `mindReadingRiskCheck`，防止把“狗很勇敢 / 狗很黏人 / 工人很敬业”等心理推测伪装成证据。
3. **`TrendCultureSignal` & `TrendRelevanceAssessment`（可插拔外部趋势/文化接口）**：
   - 支持 7 类输入信号：`platform_trend / popular_structure / popular_expression / hot_topic / meme_or_trope / lifecycle_signal / platform_culture`。
   - **铁律**：`Trend` 绝不创造 Opportunity，绝不为了蹭热点扭曲素材事实，只做 `Opportunity × Trend` 的表达增幅或拒绝（`amplifies_naturally / neutral_evergreen / mismatch_do_not_force`）。
4. **`ContentValueEvaluation`（4 项内容成立硬门槛 + 3 项 Winner 竞争因素，拒绝单一黑盒总分）**：
   - **内容成立硬门槛（不通过则不成立/降级）**：
     - `Evidence 硬门槛`：素材能否证明？（不能 → `REJECT`）
     - `Gate 1 Attention`：是否有真实注意力触发因素？（无 → `LOW_VALUE`）
     - `Gate 2 Reward`：观众继续看是否获得新认知/情绪回报/具体结果/实用价值/娱乐价值？（无 → `LOW_VALUE`）
     - `Gate 3 Closure`：能否形成 `Promise → Expectation → Evidence → Payoff` 闭环？（不能 → `DOWNGRADE`）
   - **Winner 选择竞争因素（用于横向比较择优，绝不作为一票否决硬门槛）**：
     - `Propagation（传播性）`：`share / comment / save / follow / imitate / continue_watching`
     - `Operational Fit（运营适配）`：目标账号/受众/平台契合度（无账号上下文时诚实标 `UNKNOWN_EXTERNAL_CONTEXT`）
     - `Trend Fit（网感适配）`：预留接口，后续由独立 `Culture / Trend Intelligence` 模块提供真实能力。
5. **`ContentHypothesis`**：
   - 一个 Opportunity 可发散多个不同角度的 Hypothesis，含 11 项必填字段：`hook / corePromise / storyStructure / keyEvidence / payoff / audience / humanMotivation / trendAngle / propagationMechanism / evidenceRisk / operationalReason`。
6. **`WinnerSelectionResult`**：
   - 多维定性对比（10 维：`attention / humanMotivation / reward / narrativeClosure / propagationPotential / operationalFit / trendFit / evidenceStrength / differentiation / riskLevel`）；
   - 输出 `winner`、`runnerUps`、`rejectedOpportunities`、`whyWinnerWins`、`whyAlternativesLose`、`traceChain`；
   - **允许诚实拒产**：`decisionStatus = "NO_STRONG_CONTENT_OPPORTUNITY"` + `noProductionReason`。

---

## 3. 双样本静态 Dry-Run 摘要

- **Pet 静态 Dry-Run**：[pet_static_dryrun.json](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/scratch/content-director-v1/pet_static_dryrun.json)
  - 发现 3 个真实 Opportunity + 1 个 **Evidence 硬门槛拦截反例**（`opp_pet_first_swim`「第一次下水就敢游」→ **`REJECT`**：素材无法证明是“第一次”，也不能证明“胆子大”）；
  - 生成 3 个 Hypothesis（A 反差/多面能力、B 单镜水岸事件、C 人宠互动片段）；
  - **Winner**：`hyp_pet_A`（`contrast + capability` — 街头拔河 → 户外行进 → 下水上岸 → 室内安静 → 草坪互动回应，4/5 门槛明确 PASS、Gate 5 标 `UNKNOWN_EXTERNAL_CONTEXT`，闭环完整且 0 证据风险）。
- **Carport 静态 Dry-Run**：[carport_static_dryrun.json](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/scratch/content-director-v1/carport_static_dryrun.json)
  - 发现 3 个真实 Opportunity + 1 个 **Evidence 硬门槛拦截反例**（`opp_carport_durability`「抗台风高精度工程承诺」→ **`REJECT`**：无风洞/抗风/精度检测证据）；
  - 生成 3 个 Hypothesis（A 结果倒推溯源过程、B 车间纯工艺实拍、C 成品合集展示）；
  - **Winner**：`hyp_carport_A`（`curiosity + transformation` — 成品车棚先行引发“怎么造出来的”观看问题 → 焊接弧光 → 四人展膜 → 成品尺度落地，所有 5 道门槛 PASS，明显优于无问题驱动的 C 成品相册与缺少落地闭环的 B 纯车间实拍）。

---

## 4. 已拍板修正与 POC 阶段待验证项

1. **已解决：与冻结 Phase 5 的职责边界**：明确 `Phase 2 / Phase 5` 为基础感知层，`Content Director` 为决策层，不再重复建设 Opportunity Discovery。
2. **已解决：硬门槛与竞争因素分离**：`Propagation / Operational Fit / Trend Fit` 从硬门槛降为 Winner 竞争因素，避免系统退化为唯流量论。
3. **明确延期：独立建设 `Culture / Trend Intelligence`**：当前仅保留接口契约，不在本轮假装已具备真实网感能力。
4. **安排在后续 POC 验证阶段**：待正式启动 POC 时，连同真实正样本 + 一组低价值负样本一起验证 `NO_STRONG_CONTENT_OPPORTUNITY` 拒产能力。
