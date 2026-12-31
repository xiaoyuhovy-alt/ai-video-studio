# Human Content Design Framework v1（人工内容设计介入框架）

> [!IMPORTANT]
> **核心定位（Design Only — 零代码修改、暂不做 Hook Audit、暂不写 Engine）**
> 本框架与 [OPPORTUNITY_SYNTHESIS_FRAMEWORK_V1.md](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/OPPORTUNITY_SYNTHESIS_FRAMEWORK_V1.md) 配套使用，回答系统最根本的产品命题：
> **「这套系统到底只是在“分析视频”，还是已经开始具备“做内容”的能力？」**

---

## 1. 为什么必须有「Human Content Design 层」

在真实内容生产中，AI 与人类存在天然的能力分工：
- **AI 擅长（底层确定性与穷举）**：从杂乱素材中提炼客观事实（Phase 2/5）、穷举 Atomic / Composite 候选机会、守住 L0–L4 证据边界、拦截低价值空洞素材、以及零漂移执行剪辑与包装（6B → OpenFilm → Packaging）。
- **AI 天然不擅长（必须由人拍板）**：
  1. **真涌现 vs 伪组合的最终审美判别**：分辨一个 Composite 是真有内容张力，还是“听起来很高级的文学拼凑”；
  2. **画面之外的真实世界上下文（L2 业务/生活事实）**：AI 只能看见像素，不知道“这是我养了 3 年的狗”“这是上周刚交付的园区项目”或“今天这条片想推哪项服务”；
  3. **账号立场、受众语气与发布取舍**：同样一组素材，做成“轻松分享”还是“专业获客”，本质上是人的内容意图。

**核心原则**：Human-in-the-Loop **绝不是让人重新写脚本或手动剪辑**，而是 **「AI 把 80% 的感知、归拢、结构与证据守门做完，人在 4 个高杠杆闸门做低成本拍板」**。

---

## 2. 架构位置（与 Opportunity Synthesis 联合闭环）

```text
Phase 2 / Phase 5（客观事实 / 事件 / 变化 / 关系基础感知层 — Frozen）
        ↓
Content Director：Opportunity Discovery + Opportunity Synthesis（Atomic & Composite 候选）
        ↓
┌──────────────────────────────────────────────────────────┐
│  Human Content Design Layer（4 个高杠杆人工介入闸门）        │
│  H1 机会与组合拍板 → H2 视角与外部事实注入 → H3 关键文案拍板  │
└──────────────────────────────────────────────────────────┘
        ↓
6A Strategy → 6B Edit Director → Viewer Copy → Packaging V1-A.1 → OpenFilm Render
        ↓
H4 成片发布验收
```

---

## 3. 四个高杠杆人工介入闸门（4 Human Intervention Gates）

### Gate H1｜Opportunity & Synthesis Gate（机会与组合拍板）
- **AI 交付给人的输入**：`Atomic` 候选列表 + `Composite` 候选列表（附带 `New Proposition`、`Extra Reward`、证据片段与已拒绝的伪组合）+ 推荐 `Winner`（或 `NO_STRONG_CONTENT_OPPORTUNITY` 拒产建议）。
- **人的 4 种轻量动作**：
  1. `APPROVE_WINNER`：认可推荐方向；
  2. `SELECT_ALTERNATIVE`：改选 Runner-up 或某个强 Atomic；
  3. `REJECT_PSEUDO_EMERGENCE`：一票否决“文学硬凑的伪组合”，退回单镜或换关系；
  4. `CONFIRM_ABORT`：认可素材价值不足，放弃生产（避免浪费算力与时间）。

### Gate H2｜Angle, Stance & L2 Context Gate（视角、立场与外部事实注入）
- **解决的痛点**：此前系统因严守证据边界，无法说出任何画面外真实背景，也无法输出商业 CTA（如 Carport 的 `CTA_NOT_APPROVED`）。
- **人的轻量注入项（全部可选，不填则保持纯客观 L0/L1）**：
  - **`L2_HUMAN_ATTESTED` 真实背景事实**：由人显式声明并背书的外部事实（例如“这是我们刚完工的园区项目”），与 AI 猜测彻底隔离；
  - **受众与语感选择**：纪实克制 / 轻松日常 / 专业工程；
  - **显式 `approvedCtaText`**：由人直接确认面向观众的行动引导文案（若留空，下游严格输出 `ctaCarrier = none`）。

### Gate H3｜Key Viewer Copy Gate（关键 2–4 句观众表达拍板）
- **解决的痛点**：Pet A/B 对照实验已证明，整条视频真正决定“像不像真人短视频”的往往只是屏幕上 **2–4 句关键文案**（Hook + 关键信息增量 + Payoff）。
- **人的轻量动作**：
  - 只审这 2–4 句（附带绑定的真实镜头画面与 `[sourceStart, sourceEnd]`），支持 `保留` / `一键删成 NO_COPY（留白）` / `微调措辞`；
  - 人的微调自动继承 `L2_HUMAN_ATTESTED` 标签，直接交冻结 Packaging V1-A.1 零改写排版渲染。

### Gate H4｜Final Cut Sign-Off（成片发布验收）
- 人观看 OpenFilm 渲染出的真实 MP4，做最终 `发布` / `仅回退 H3 调某句字幕` / `放弃` 决策，绝不把表现层问题倒灌成重改导演层。

---

## 4. Human vs AI 权责矩阵

| 职责项 | AI 负责 | Human 负责 | 边界说明 |
| :--- | :---: | :---: | :--- |
| 镜头解析、可用区间、抖动/水印检测 | ✅ | ❌ | 确定性媒体与视觉感知 |
| 穷举 Atomic 与 Composite 候选关系 | ✅ | ❌ | AI 提供结构化选项与证据链 |
| 拦截 L4 编造、伪时间线、伪因果 | ✅ | ❌ | AI 守住下限，绝不替人编事实 |
| 判定「真涌现 vs 伪组合」的最终内容品位 | ❌ | ✅ | **H1 核心人权** |
| 注入画面外真实背景（`L2_HUMAN_ATTESTED`）与 CTA | ❌ | ✅ | **H2 核心人权**，AI 绝不代劳 |
| 最终确认/微调屏幕上 2–4 句核心观众表达 | 草案 | ✅ 拍板 | **H3 核心人权**，支持一键 `NO_COPY` |
| 零漂移时间线编译、安全区排版、OpenFilm 渲染 | ✅ | ❌ | 冻结确定性执行层 |
| 是否值得发布（或拒绝生产） | 建议 | ✅ 终审 | **H4 终审权** |

---

## 5. 「分析视频」vs「做内容」的 5 条分水岭判准

| 维度 | 只是在“分析视频” | 开始具备“做内容”的能力 |
| :--- | :--- | :--- |
| **1. 命题来源** | 逐镜复述画面里有什么（“边牧沿路行走，逆光轮廓与岗亭并置”） | 从多镜关系中提炼单镜没有的新命题（“不止拔河与奔跑，还能下水上岸、也会安静回应”） |
| **2. 取舍与留白** | 把所有高画质镜头和全部文字塞满时间线 | 敢于删掉无增量镜头、敢于 `NO_COPY` 留白、烂素材敢于 `NO_STRONG_CONTENT_OPPORTUNITY` 拒产 |
| **3. 证据诚实度** | 要么机械报告腔，要么为了“抓人”编造“一秒甩干 / 没拆一片瓦 / 3次预测” | 严格区分 `L0/L1 画面事实`、`L2 人工背书事实`、`L3 策略表达`，0 无证据编造 |
| **4. 观众链路** | 镜头只是按画质或顺序拼接 | 形成清晰的 `Hook 观看问题 → Information Gain 展开 → Payoff 兑现` |
| **5. 人的介入成本** | 人需要从零写脚本、重选镜头、手动拉时间线 | 人只需在 H1–H3 做 **2–3 次高杠杆拍板**，执行与合规由系统确定性兜底 |

---

## 6. 双样本轻量介入走查（纸面验证）

- **Pet（5 条日常素材）**：
  - `H1`：人在 10 秒内批准 `comp_pet_01`（跨场景行为累积 + 动静反差），否决单镜 `A3` 与伪时间线组合；
  - `H2`：保持纯生活分享（不填商业 CTA → 自动 `none`）；
  - `H3`：确认 3 句极简字幕（Hook + 水岸增量 + 伸手回应）与 2 处 `NO_COPY` 留白 → 直接出片（即此前 A/B 实验中已验证的 B 版效果）。
- **Carport（8 条工程素材）**：
  - `H1`：人批准 `comp_carport_01`（`multi_proof` 工艺与成品互证），系统自动拒绝伪 `before_after` 与 `cause_effect`；
  - `H2`：人显式填入 1 条真实 `approvedCtaText`（例如“园区车棚定制，私信看同款方案”），标记 `L2_HUMAN_ATTESTED`；
  - `H3`：确认 1 句 Hook + 1 句展膜工序点题 + 焊花/成品留白 → 直接出片。

---

## 7. 当前阶段边界确认
- ✅ 零代码修改（Phase 1–6B、OpenFilm、Packaging、Viewer Copy、Content Director 源码均未改动）
- ✅ 未做 Hook Audit、未写完整 Engine
- ▶️ 下一关（待你审阅本框架与 `Opportunity Synthesis Framework` 后拍板）：**验证「真涌现 vs 伪组合」**。
