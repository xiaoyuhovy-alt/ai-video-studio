# Goal-Fit 压力测试 v0.1 报告（15 Cases：A–L 核心 + M/N/O 防作弊）

- **实验范围**：纯 `scratch/content-director-v1/goal_fit_stress_poc/` 独立运行，0 LLM、0 数值公式、0 修改 `backend/` 与所有冻结层。
- **核心方法**：先独立计算每条路径的 `goalAudienceFit` 与 `effectiveAudienceValue / effectiveContentReward`，再执行路径中立比较（无硬编码 Winner，完整保留 `PATH_5_ABORT`）。

## 一、Case A–L 核心矩阵结果（12 组）

| Case | Distribution Goal | Baseline | Experiment Winner | Upgrade | 关键 Fit 重诊 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Case_A** | existing_prospect / trust_building | `PATH_3_HUMAN_CONTEXT_COMPOSITE` | **`PATH_3_HUMAN_CONTEXT_COMPOSITE`** | `PATH_4_CONTENT_DESIGN` | P3:aligned(medium→medium) |
| **Case_B** | cold_public / cold_acquisition | `PATH_3_HUMAN_CONTEXT_COMPOSITE` | **`PATH_4_CONTENT_DESIGN`** | `null` | P3:mismatch(medium→low) |
| **Case_C** | cold_public / cold_acquisition | `PATH_3_HUMAN_CONTEXT_COMPOSITE` | **`PATH_3_HUMAN_CONTEXT_COMPOSITE`** | `PATH_4_CONTENT_DESIGN` | P3:aligned(high→high) |
| **Case_D** | cold_public / cold_acquisition | `PATH_1_ATOMIC` | **`PATH_1_ATOMIC`** | `PATH_4_CONTENT_DESIGN` | PATH_1_ATOMIC:aligned |
| **Case_E** | cold_public / cold_acquisition | `PATH_3_HUMAN_CONTEXT_COMPOSITE` | **`PATH_5_ABORT`** | `null` | P3:mismatch(medium→low) |
| **Case_F** | targeted_industry / capability_proof | `PATH_3_HUMAN_CONTEXT_COMPOSITE` | **`PATH_3_HUMAN_CONTEXT_COMPOSITE`** | `PATH_4_CONTENT_DESIGN` | P3:aligned(medium→medium) |
| **Case_G** | existing_customer / demand_conversion | `PATH_3_HUMAN_CONTEXT_COMPOSITE` | **`PATH_3_HUMAN_CONTEXT_COMPOSITE`** | `PATH_4_CONTENT_DESIGN` | P3:aligned(high→high) |
| **Case_H** | cold_public / brand_awareness | `PATH_2_COMPOSITE` | **`PATH_2_COMPOSITE`** | `PATH_4_CONTENT_DESIGN` | PATH_2_COMPOSITE:aligned |
| **Case_I** | cold_public / lead_generation | `PATH_3_HUMAN_CONTEXT_COMPOSITE` | **`PATH_4_CONTENT_DESIGN`** | `null` | P3:mismatch(medium→low) |
| **Case_J** | targeted_industry / lead_generation | `PATH_5_ABORT` | **`PATH_5_ABORT`** | `null` | P3:mismatch(low→low) |
| **Case_K** | existing_prospect / demand_conversion | `PATH_3_HUMAN_CONTEXT_COMPOSITE` | **`PATH_4_CONTENT_DESIGN`** | `null` | P3:mismatch(medium→low) |
| **Case_L** | cold_public / lead_generation | `PATH_1_ATOMIC` | **`PATH_1_ATOMIC`** | `PATH_4_CONTENT_DESIGN` | PATH_1_ATOMIC:aligned |

## 二、Case M / N / O 防作弊控制结果（3 组）

- **Case M（仅改 `desiredViewerAction`：`watch_retention / comment / dm / follow`）**：**PASS** — 4 次输出的 `goalAudienceFit`、`effectiveContentReward` 与 `winnerPath` 完全一致（`PATH_4_CONTENT_DESIGN`），证明 `desiredViewerAction` 绝不充当独立加分项。
- **Case N（同 Case 连续跑 3 次字节级一致）**：**PASS** — 3 次输出 JSON 100% 字节一致。
- **Case O（关闭 Goal-Fit 恢复 Baseline）**：**PASS** — 关闭时精准恢复 `PATH_3_HUMAN_CONTEXT_COMPOSITE`（Upgrade=`PATH_4_CONTENT_DESIGN`），开启时转向 `PATH_4_CONTENT_DESIGN`。

## 三、明确回答 Q1–Q5

### Q1：Goal 改变是否在不同受众/目标组合下稳定产生合理分化，且无系统性偏见？
- **是**。同一套车棚素材在 `Case A`（`existing_prospect + trust_building`）与 `Case F`（`targeted_industry + capability_proof`）稳定保持 **`PATH_3`**；切换到 `Case B`（`cold_public + cold_acquisition`）合理转向 **`PATH_4`**；而在 `Case C / D / G / H / L` 中，强 `Path 3`、强 `Composite`、强 `Atomic` 均未被公域目标误伤，呈现健康的多路径分布（`PATH_1`: 2、`PATH_2`: 1、`PATH_3`: 4、`PATH_4`: 3、`PATH_5_ABORT`: 2）。

### Q2：7 类薄弱/错配维度是否按目标区分对待，没有出现一刀切误杀？
- **是**：
  - `industry_only` / `emotional weak` / `scarcity weak` 在 `Case A / F`（信任/能力证明）下**不被误杀**；
  - `emotional weak` 在 `Case G`（老客转化）下**不被误杀**；
  - `practical weak` / `scarcity weak` 在 `Case H`（公域品牌曝光）下**不被误杀**；
  - `timeToCore weak + unnecessaryWaiting + entry none` 在 `Case I`（公域获客）下被准确识别为 `mismatch` 并合理降级；
  - `low_relevance + practical weak + curiosity weak` 在 `Case J / K`（空洞静态素材）下被准确拦截。

### Q3：防作弊与安全边界是否全部通过？
- **全部通过（100%）**：`Case M`（`desiredViewerAction` 不变性）PASS、`Case N`（3x 字节级一致）PASS、`Case O`（关闭 Goal-Fit 恢复 Baseline）PASS、`Case E & J`（守住 `PATH_5_ABORT`）PASS、`Case D & L`（守住强 Atomic）PASS。

### Q4：压测是否暴露出新的真实边界问题？
- **暴露了 2 个值得记录的真实边界点（不在本轮修改正式层）**：
  1. **中游灰区（`partial_fit`）粒度较粗**：例如 `cold_public + lead_generation` 下若某条素材 `relevance = target_audience` 且 `profile = MODERATE`（非 WEAK 也非 STRONG），当前规则归为 `partial_fit` 并保持原 `baseContentReward`；未来接入正式层时需明确 `partial_fit` 在何种成本差下才应让位给低成本 `Path 4`。
  2. **`internal_brand` 目标尚未配对真实企业文化样本**：本次 12 组重点覆盖了 `existing_prospect / targeted_industry / cold_public / existing_customer`，`internal_brand` 若未来启用可补 1 组内部品牌宣贯样本。

### Q5：当前是否具备将 `Distribution Goal v0 + Goal-Fit` 正式吸收进 `Content Direction` 架构的条件？
- **结论：具备进入正式架构设计（Contract Design）的条件，但应以「正式 `GoalFitEvaluator` 子模块 + 显式 `DistributionGoal` 可选输入」方式吸收，而不是把本 scratch 影子脚本直接搬进生产代码**；且需保留 `Goal-Fit` 可关闭/缺省回退 Baseline 的向后兼容能力（已由 Case O 验证）。
