# Opportunity Synthesis Framework v1（Content Director Intelligence）

> [!IMPORTANT]
> **唯一核心问题**
> 如何从多个普通事实 / `Atomic Opportunities` 中，发现一个**单独镜头无法表达、但组合后产生更高内容价值**的 `Composite Opportunity`——同时坚决拒绝“把镜头 A+B+C 强行拼在一起并套一句文学概括”的伪组合。
> **冻结红线**：Phase 2 / 5 / 6A / 6B / Packaging / Viewer Copy / OpenFilm **全部 0 修改**，本轮不写 Engine、不接热点/账号数据。

---

## 1. 三层 Opportunity 架构定义

| 层级 | 定义 | 成立条件 | v1 状态 |
| :--- | :--- | :--- | :---: |
| **Atomic Opportunity** | 单个事实 / 单个镜头即可独立成立的内容机会 | 单镜即具明确 `Evidence + Attention + Reward + Closure` | 已支持 |
| **Composite Opportunity** | 2 个及以上 Atomic Facts 之间形成**可验证的新关系**，产生**单镜无法表达的新命题**与**额外信息/情绪/认知回报** | 必须通过 9 项 Synthesis Eligibility 判定与反强行组合检查 | **本框架核心** |
| **Strategic Opportunity** | 跨多条视频/系列栏目/长期账号资产级的战略机会 | 需外部账号运营与系列规划输入 | **仅保留接口（v1 不实现）** |

---

## 2. Composite Opportunity Schema

完整 TypeScript 定义见 [synthesisTypes.ts](file:///C:/Users/zhangpengfei/.gemini/antigravity/scratch/ai-video-studio/backend/src/contentDirector/synthesisTypes.ts)：
- `CompositeOpportunity`：`compositeId`、`tier: 'composite'`、`relationType`、`sourceAtomicFacts: AtomicFactRef[]`、`evidenceTimeRanges: ShotTimeRangeRef[]`、`newProposition`、`trigger`、`audienceQuestion`、`expectedPayoff`、`extraAudienceReward`、`humanMotivation[]`、`eligibilityCheck`、`evidenceRisks[]`。
- `OpportunityRankingDecision`：明确记录 `winnerKind`（4 种合法格局）、`whyWinnerWins`、`whyOthersLose`、`rejectedSyntheses`。

---

## 3. Composite Relation Taxonomy（10 类关系与证据红线）

| # | Relation | 本质含义 | 必须满足的证据前提 | 常见越界红线（一旦触犯即 `REJECT`） |
| :-: | :--- | :--- | :--- | :--- |
| 1 | `capability_accumulation` | 同一主体在不同场景/任务中连续展现多种能力 | 同一主体在 ≥2 个独立动作中均被 L0/L1 观测 | 严禁升级为“最聪明/全能/受过专业训练” |
| 2 | `contrast` | 预期与实际、或同一主体/对象在不同状态间形成明显反差 | 两侧状态均直接可见且差异显著 | 严禁虚构心理动机（如“白天装乖晚上调皮”） |
| 3 | `transformation` | 同一对象的状态或形态发生真实可观测改变 | 可证实指向同一对象/同一过程的前后变化 | 严禁把无关联的两个对象拼成“变身” |
| 4 | `progression` | 同一行为或过程呈现清晰递进（尺度/难度/强度） | 递进维度在画面中客观可比 | 严禁虚构“越来越难/突破极限” |
| 5 | `before_after` | 明确动作介入前后的同一对象对照 | 必须证明 Before 与 After 属于**同一对象** | 严禁把 A 成品与 B 车间强行拼成同一件产品的 Before/After |
| 6 | `cross_context_consistency` | 不同环境下保持同一种稳定特征/行为习惯 | ≥2 个异构场景中重复出现同一可观测特征 | 严禁把单次偶发动作夸大为“一贯习惯” |
| 7 | `cause_effect` | 事实 A 直接导致事实 B | 画面或 L2 事实必须能直接证实因果链 | **极高风险**：严禁把剪辑先后顺序伪造为因果 |
| 8 | `hidden_trait_discovery` | 初始印象之外，后续镜头揭示未预料的另一面 | 初始印象与新揭示特征均真实可见 | 严禁脑补“没想到它内心竟然…” |
| 9 | `multi_proof` | 多个不同维度事实共同支撑同一个核心命题 | 每个事实独立真实，共同指向同一可验证维度 | 严禁把无关镜头硬塞进“共同证明” |
| 10 | `narrative_sequence` | 多个片段构成同一真实事件的起承转合 | 必须存在连续时空/事件证据 | **极高风险**：严禁把不同日期的碎片硬编成“同一天的故事” |

---

## 4. Synthesis Eligibility Rules（9 项必答判定）

任何候选组合必须逐项回答以下 9 题；任一红线项不成立 → `verdict = "REJECT_SYNTHESIS"`：
1. 哪些 **Atomic Facts** 被组合？（必须 ≥2 个真实 `shotId + [startSec, endSec]`）
2. 它们之间形成了什么**新关系**？（必须落在 10 类 Taxonomy 内且满足证据前提）
3. 组合后产生了什么**新命题（`newProposition`）**？
4. **为什么这个命题不是单个事实可以表达的？**（若任意单镜删掉其余镜头仍可表达同一命题 → 拒绝！）
5. **观众因此多获得了什么**（`extraAudienceReward`：新认知 / 情绪反差 / 更强信任）？
6. 是否存在**完整真实证据**？（0 缺失关键桥接事实）
7. 是否存在**时间 / 因果 / 语义越界**？（严禁“第一次 / 最强 / 害怕 / 突破 / 脑补动机 / 伪因果 / 伪时间线”）
8. 拆开看，是否仍然只是普通事实？（验证“1+1 > 2”的涌现性）
9. 若组合后没有新增意义，是否已明确拒绝组合？

---

## 5. Atomic vs Composite Ranking Rules（4 种合法竞争格局）

**严禁写死「Composite 永远优于 Atomic」**！系统必须在同一决策池中让 Atomic 与 Composite 平等竞争，允许以下全部 4 种结果：
1. **`strong_atomic_beats_weak_composite`**：某单一镜头本身具备极强视觉奇观/情绪冲击与完整闭环，而多镜组合反而稀释节奏 → **强 Atomic 胜出**。
2. **`strong_composite_beats_ordinary_atomics`**：单镜各自平平，但组合后产生明确新命题与更高认知/情绪回报 → **强 Composite 胜出**。
3. **`independent_atomics_no_merge`**：多个 Atomic 各自成立但彼此无真实关系，强行合并无新增意义 → **保持独立，不合并**。
4. **`no_strong_content_opportunity`**：无论单镜还是组合均无法通过 `Evidence + Attention + Reward + Closure` → **诚实拒产**。

---

## 6. Anti-Forced-Combination Rules（反强行组合 5 条红线）

1. **拼接否定律**：`镜头 A + 镜头 B + 镜头 C`（例如“拔河 + 走路 + 游泳”）只是素材清单，**不是** Composite Opportunity。
2. **单镜可替否决**：若组合命题其实仅靠其中 1 个镜头就能讲完，其余镜头只是陪衬 → `REJECT_SYNTHESIS`。
3. **桥接脑补否决**：凡需要用“同一天 / 第一次 / 因此 / 因为它很勇敢 / 所以产品很耐用”等素材外桥接词才能成立的组合 → `REJECT_SYNTHESIS`。
4. **文学包装否决**：仅靠“工业与生命的静默对话”这类抽象文学修辞把无关镜头强行拉到一起，而无真实行为/结构关系 → `REJECT_SYNTHESIS`。
5. **零额外回报否决**：组合后观众没有多获得任何认知、反差、信任或情绪增量 → `REJECT_SYNTHESIS`。

---

## 7. Pet Static Dry-Run（跨场景推导验证）

完整静态 JSON：[synthesis_pet_dryrun.json](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/scratch/content-director-v1/synthesis_pet_dryrun.json)

### 正向推导链（不硬编码结论，由 Atomic Facts 逐层推演）
- **Atomic Facts（拆开均属普通日常）**：
  - `A1`（`CCLIP_02 [2.0–4.5s]`）：街头咬牵引绳撑地拔河（普通）
  - `A2`（`CCLIP_05 [0.8–3.3s]`）：户外路边小跑（普通）
  - `A3`（`CCLIP_03 [6.5–10.5s]`）：浅水游回岸边踏上岸堤（中等）
  - `A4`（`CCLIP_01 [1.5–4.5s]`）：室内瓷砖地安静张望（普通）
  - `A5`（`CCLIP_04 [15.5–18.0s]`）：草坪上抬头张嘴回应伸来的人手（普通/温和）
- **Relation**：`capability_accumulation`（主：陆地拔河 + 路边奔跑 + 水中游回上岸 + 人手互动回应）+ `contrast`（辅：户外高动态撒欢 vs 室内/草坪安静互动）。
- **Composite Opportunity（`comp_pet_01`）**：
  - **New Proposition**：单看任一镜头只是“一只狗在拔河/游泳/坐着”，组合后产生单镜无法表达的新命题——**「同一只边牧在完全不同的场景里展现出从户外行动到安静回应的多面状态」**。
  - **Audience Reward**：观众从“看一个普通宠物动作”升级为“通过跨场景行为累积与动静反差，立体认识这只狗的多面性”。
  - **证据边界核查**：0 “第一次”、0 “聪明/黏人/勇敢”、0 同一天时间线脑补。
- **Ranking 结论**：`strong_composite_beats_ordinary_atomics` — `comp_pet_01` 胜过任意单镜（如单镜 `A3` 游泳虽完整但信息薄、吸引力弱）。
- **被拒绝的伪 Composite（反例验证）**：尝试用 `narrative_sequence` 把 5 镜编成“这只边牧充实的一天（先拔河→再去河边→回家休息）” → **`REJECT_SYNTHESIS`**（素材无连续时间证据，属伪时间线脑补）。

---

## 8. Carport Static Dry-Run（成立 + 明确拒绝双重验证）

完整静态 JSON：[synthesis_carport_dryrun.json](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/scratch/content-director-v1/synthesis_carport_dryrun.json)

### 成立的 Composite（`comp_carport_01` — `multi_proof`）
- **Atomic Facts**：
  - `C1`（`IMG_0007 [3.2–5.27s]`）：黄昏膜结构车棚成品全貌
  - `C2`（`IMG_0002 [2.8–3.75s]`）：车间双人同步焊接钢构弧光
  - `C3`（`IMG_0003 [5.2–7.27s]`）：四人四角同步展开绷紧白色膜材
  - `C4`（`IMG_0004 [3.5–6.0s]`）：户外带人物尺度的膜结构车棚成品全景
- **Relation**：`multi_proof`（多维实拍证据互证）。
- **New Proposition**：单看成品像普通工程相册，单看车间不知最终交付形态；组合后产生新命题——**「成品效果与车间钢构焊接、多人展膜实拍互证，直观看见工程制造与落地交付两个环节」**。
- **Audience Reward**：B 端工程受众获得单镜无法提供的“既见成品尺度、又见真实加工过程”的双重信任回报。
- **Ranking 结论**：`strong_composite_beats_ordinary_atomics` — 胜过单镜成品（无过程信任）与单镜焊花（无成品落点）。

### 被明确拒绝的伪 Composite（反例验证）
1. **尝试 `before_after` / `cause_effect`**（“正是车间里焊接和展开的那块膜，变成了户外这座车棚，并因此结构稳固不积水”）→ **`REJECT_SYNTHESIS`**（素材**无法证明**车间内加工的钢构/膜材与户外成品属于同一座物理车棚，更无法证明结构性能因果！绝不为了成立强行硬凑）。
2. **尝试 `narrative_sequence`**（“同一座车棚从零开始完工的全过程”）→ **`REJECT_SYNTHESIS`**（缺少现场吊装、基础施工等中间环节，不能冒充“全过程”）。

---

## 9. 当前 Framework 的明确局限

1. **最大设计问题 — 「伪新命题（Pseudo-Emergence）」难以纯规则判别**：LLM 极擅长把 3 个毫无关系的普通镜头包装出一句听起来像“新命题”的抽象概括（例如“现代生活中的三种静谧”），目前框架只能靠人工/启发式反强行组合规则拦截，尚未证明自动化系统能稳定区分**「真实关系涌现」**与**「抽象修辞硬凑」**。
2. **同主体跨镜身份确认依赖上游感知**：`capability_accumulation` 与 `contrast` 高度依赖“多个镜头里是同一只狗/同一家团队”，当前 Phase 2/5 尚无跨视频 Re-ID 校验，若素材库混入两只外形相似的狗，框架本身无法发现。
3. **无外部趋势与账号数据时，Ranking 仍偏内容本体视角**：缺乏 `Culture / Trend Intelligence` 与账号历史表现，暂时无法判断两个同等强度的 Composite 在具体平台上的优先次序。
