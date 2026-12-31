# Human Context Layer — Architecture Decision v1

> [!IMPORTANT]
> **架构结论：`Human Context Layer = ARCHITECTURE VALIDATED`**
> 本文档基于 Carport A/B 单变量对照实验，正式将 **Human Context Layer（人类现实世界上下文层）** 确立为 Content Director Intelligence 的核心架构层（零冻结层修改、零业务代码修改）。

---

## 1. 单变量对照实验实证记录（Carport A vs Carport B）

| 组别 | 唯一变量：`humanContext` | 实测结论 | Eligible Composites | Rejected Syntheses |
| :--- | :--- | :---: | :---: | :---: |
| **Carport A** | `NONE`（无 Human Context） | **`NO_ELIGIBLE_COMPOSITE`** | `0` | `5`（`narrative_sequence / multi_proof / transformation / capability_accumulation / cross_context_consistency`） |
| **Carport B** | `「这是我们公司膜结构车棚的真实车间加工与户外完工案例实拍。」`（1 条 `L2_HUMAN_ATTESTED`） | **`TRUE_EMERGENCE_FOUND`** | `1`（`comp_1`: `multi_proof + cross_context_consistency`） | `4`（`before_after / progression / transformation / cause_effect`） |

- **单变量因果成立**：输入 Atomic Facts、禁止清单、模型参数与判别逻辑 100% 相同，**唯一变量只有 `humanContext`**。
- **正式验证的架构公式**：
  `AI-visible evidence + Human Context → richer real-world context → valid Opportunity Synthesis`
- 完整实验原始 JSON：
  - [carport_A_no_human_context.json](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/scratch/content-director-v1/carport_human_context_ab/carport_A_no_human_context.json)
  - [carport_B_with_human_context.json](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/scratch/content-director-v1/carport_human_context_ab/carport_B_with_human_context.json)

---

## 2. Human Context Layer 的正式架构定位

```text
AI 观察（Phase 2 / Phase 5 客观视觉与时间事实）
        +
Human Context Layer（人类现实世界上下文：L2_HUMAN_ATTESTED）
        ↓
更完整的事实世界（Richer Real-World Context）
        ↓
Opportunity Discovery → Opportunity Synthesis → Content Design
```

### 明确不是什么
- ❌ **不是**人工审核按钮（Human Review Gate）
- ❌ **不是**替 AI 做剪辑或内容判断
- ❌ **不是**允许用户随意“编故事”或绕过事实红线的后门

### 明确是什么
- ✅ **补充 AI 无法从像素观察、但用户真实知道的现实世界上下文**（例如：同源归属、项目背景、客户背景、真实交付关系）；
- ✅ 补充后的 `L2_HUMAN_ATTESTED` 信息**必须继续严格受证据等级（L0–L4）与字面边界约束**，不得被外推放大。

---

## 3. Human Context 能证明什么 vs 不能证明什么（已验证边界）

以 Carport B（`「这是我们公司膜结构车棚的真实车间加工与户外完工案例实拍。」`）为例：

| 类别 | 具体关系 / 主张 | 判定 | 原因 |
| :--- | :--- | :---: | :--- |
| **✅ 合法解锁（在 L2 字面范围内）** | `multi_proof + cross_context_consistency`（车间加工与户外完工案例同属该公司实拍，共同支撑制造+完工可见性） | **PASS** | `L2_HUMAN_ATTESTED` 合法建立了跨物理空间的同源归属桥梁 |
| **❌ 依然严格拒绝（超出 L2 范围）** | `before_after` / `progression`（“这是同一个车棚从生产到安装的完整过程”） | **REJECT** | Human Context 未声明车间构件与户外成品属于同一座物理车棚 |
| **❌ 依然严格拒绝（超出 L2 范围）** | `cause_effect`（“因此证明这个车棚抗风能力强 / 施工质量很好”） | **REJECT** | 无结构检测与性能测试数据，严禁将有焊接画面外推为性能因果 |
| **❌ 依然严格拒绝（超出 L2 范围）** | `transformation`（两段重复户外成品全景） | **REJECT** | 视角变化不构成形态或状态变化 |

---

## 4. 已知问题记录（暂不实现，仅归档为后续护栏候选）

- **已知问题 `HCL-001`（措辞轻微外推）**：Carport B 生成的 `NewProposition` 中出现了 **「全流程」** 与 **「自主实施」** 两个词。
- **问题性质**：用户仅声明「真实车间加工与户外完工案例实拍」，该 L2 声明**不足以**严格证明覆盖了基础施工/吊装等**「全流程」**，也**不足以**证明非外包的**「自主实施」**。
- **处理状态**：标记为后续 **Evidence Guardrail 候选问题**，本轮**不扩展代码、不新增 Audit 系统**。

---

## 5. Next Decision

- **Human Context Layer**：`ARCHITECTURE VALIDATED`
- **Opportunity Synthesis**：继续进入下一轮验证
- **当前不进入生产化 Engine**
- **下一阶段方向**：继续验证 Content Director 是否能从“理解素材”真正走向“设计值得做的内容”，而不是继续修辞和包装。
