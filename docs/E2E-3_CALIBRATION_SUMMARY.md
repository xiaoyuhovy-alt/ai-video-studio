# E2E-3 Director Quality Calibration 总结与归因报告

**冻结基线**：
- `Phase 1–4B`：CLOSED / FROZEN 🔒
- `Phase 5 Content Intelligence`：PASS / FROZEN 🔒
- `Phase 6A Content Strategy`：PASS / FROZEN 🔒
- `Phase 6B Edit Director Contract v1`：PASS / FROZEN 🔒
- `E2E-1.1`：PASS / FROZEN 🔒
- `E2E-3A`（6B Payoff / Hero / Ending-Cluster）：**PASS / FROZEN 🔒**（Carport Case A ✅ ｜ Beauty Case A ✅）
- `E2E-3B`（6A Information Architecture）：**PASS / FROZEN 🔒**（Carport `Q1/Q2/Q6/Q4` 4/4 ✅ ｜ Beauty `Q1/Q3/Q6/Q4` 4/4 ✅）

> **核心系统结论**：E2E-3A + E2E-3B 通过双样本单变量对照实验证明，Human Content Quality 的两个核心导演层问题——**「信息怎么组织（6A）」**与**「什么时候止盈并落到 Hero（6B）」**——可以分别在 6A 与 6B 独立解决，无需通过 Renderer 堆特效/字幕/音乐来掩盖叙事缺陷。

---

## 一、已验证的规律（Verified Principles）

这些规律已在车棚 + 美妆双样本受控实验中获得干净的因果证据（固定其余层、单变量改变后真人验收从 FAIL/WEAK 跃升至 PASS）：

### 1. 属于 Phase 6A（Information Architecture）的已验证规律
| 规律 | 实验证据 | 对应指标 |
|---|---|---|
| **Hook 必须建立可验证的观看问题** | 车棚将第 1 镜从「焊工干活」改为「成品车棚先行」后，观众立刻形成“它是怎么造出来的？”；美妆第 1 镜聚焦素颜眼部基线，立刻形成“眼部会变怎样？” | `Q1 Hook Question` |
| **视觉信息跃迁 > 文案上的 Delta 差异** | 车棚原 6A 把同一 `IMG_0003` 拆成“展膜”和“边角料翻滚”两个 Beat，人眼仍感知为重复；改为 `成品 → 焊接 → 展膜 → 成品` 后，无字幕也实现清晰视觉跃迁 | `Q2 Perceived Information Gain` |
| **明确三段式对比（State A → Action → State B）能显著放大变化可读性** | 美妆紧致化 `Before Eye → 贴睫毛 → After Eye` 后，观众无需字幕即可准确说出具体眼部视觉差异（睫毛存在感、眼部轮廓、妆面完成度） | `Q3 Transformation Clarity` |
| **一句话命题必须忠实于 L0/L1 边界** | 收窄为“经历了哪些关键画面”与“贴睫毛前后眼部妆效变化”，既形成清晰记忆点，又不越界宣称“完整工艺链”或“全部变化皆因假睫毛” | `Q6 One-Sentence Story` |

### 2. 属于 Phase 6B（Payoff / Hero / Ending-Cluster）的已验证规律
| 规律 | 实验证据 | 对应指标 |
|---|---|---|
| **Zero-Gain Tail 止盈可独立改善观感** | 车棚仅将末镜 `IMG_0004` 从 `6.20s` 压缩至 `2.50s`（6A 一字不动），立即消除揭示后的 4 秒空转 | `Q4 Payoff / Zero-Gain Tail` |
| **Ending-Cluster 的“蓄势 → Hero 终帧”排序显著影响收尾力度** | 美妆仅调整 `XCLIP_04` 后两拍取段（蓄势遮半眼 `0.8–2.2s` → 全妆微笑 Hero `2.6–3.8s`，保持原 `transitionIntent` 不变），收尾明确度大幅提升 | `Q4 Hero Closure` |
| **诚实不足原则（`sufficientForTarget: false`）与观感提升不冲突** | 两样本在缩短为 `7.73s` 与 `8.22s` 后反而比 `10.88s` / `11.98s` 更有传播节奏，证明“宁短不拖”优于“为凑时长拉长” | `Q4 + Duration Honesty` |

---

## 二、尚未验证的规律（Unverified / Pending）

在仅基于 2 个样本的当前阶段，以下问题**尚无足够证据**支撑工程化定型：

1. **多行业泛化稳定性**：目前仅验证了「工业车棚」与「美妆特写」两类素材，尚未在餐饮、城市旅游、人物活动、开箱评测等第 3/4 类素材上验证同一套 6A/6B 校准模式是否普适。
2. **Candidate Eligibility 提升规则（`IMG_0007` 案例）**：E2E-3B 车棚将此前因 `repetitionGroup` 被排除的 `IMG_0007` 重新提升为 Hook 候选，证明“repetitionGroup 中的非 `keepShotId` 在承担独特 Hook 角色时仍有价值”，但何时允许 6A 从重复组中“捞回”镜头，尚未建立清晰契约。
3. **跨层风险时长护栏（`E2E1-003`）**：Phase 4A `BeatAligner` 尚未感知 Phase 6B 逐镜 `rescueMaxDurationSec`（目前未触发实际越界，但仍属潜在跨层缺口）。
4. **静音原片与 `ambient_audio_preserved` 校验阈值**：E2E-3A/3B 车棚在截去 `IMG_0004` 后段后，4 段原片本身恰好无环境声（`-91 dB`），导致冻结 Phase 4A Validator 报 `FAIL`，说明“原片自身静音”与“混音丢失环境声”尚未在校验器中区分。
5. **CTA 载体与音乐风格适配（`E2E1-004 / 005`）**：`CTA Intent → CTA Carrier → CTA Execution`（文字/二维码/落版）与跨行业音乐供给（非企业风 BGM）均属后续独立能力层，尚未验证。

---

## 三、明确不能写死成确定性规则的部分（Must NOT Hardcode）

为避免把“两个样本的经验”错误固化成僵硬规则，以下内容**严禁写死为确定性代码**：

| 禁止写死的伪规则 | 为什么不能写死 |
|---|---|
| ❌ **“所有视频都必须结果先行做 Hook”** | 车棚适合“成品先行 → 加工过程”，但美妆恰恰相反，是“Before 素颜先行 → 动作 → After 成品”才成立。Hook 结构取决于内容类型（过程揭秘 vs 变化对比），不能一刀切。 |
| ❌ **“所有 Payoff / Ending 必须固定 ≤ 2.5s”** | 止盈的本质是**“零新信息增量即停”**，而非死守 2.5 秒。如果结尾镜头本身在运动推进、有情绪余韵或承载文字 CTA，2.5s 硬上限反而会误杀。 |
| ❌ **“同一 `shotId` 全片只能出现 1 次”** | 车棚 `IMG_0003` 两次相似展膜确实是冗余，但美妆 `XCLIP_05` 在 Beat #1（素颜）和 Beat #3（成妆）复用同一素材的完全不同视觉状态，恰恰是 Q3 成功的关键。判断单位必须是**“视觉状态是否跃迁”**，而非简单按 `shotId` 计数。 |
| ❌ **“把画面因果升级为物理/产品全因归因”** | 严禁为了增强 Q6 命题把“焊接+展膜+成品”写成“完整工艺流程”，或把美妆全妆效果全部归因于假睫毛（违反 L0/L1 边界）。 |
| ❌ **“把本次两样本的精确秒数或镜头顺序当模板”** | `3.5–6.0s`、`0.8–2.2s` 等只对当前样本有效，绝不能抽象为通用时间比例模板。 |

---

## 四、后续决策门（何时才值得正式解冻 6A / 6B）

当前所有源码继续保持 **100% 冻结**。只有当你拍板以下二选一路径时，才进入下一阶段：

- **路径 A（最稳健，推荐）**：再选 1 组**完全未测试过的第 3 类真实素材**（如餐饮 / 产品开箱 / 活动人物），直接跑现有冻结的 `Phase 5 → 6A → 6B → 3B/4A`，用 `E2E-3` 的 `Q1–Q6` 观察**同样的 6A/6B 缺陷是否跨 3 类素材反复出现**，确认普适性后再一次性制定 `Phase 6A v1.1` / `Phase 6B v1.1` 升级契约。
- **路径 B（窄范围原型升级）**：基于已验证的 2 类样本，先只针对 **Phase 6A 提示词/校验契约**（引入“视觉状态跃迁检查”防止同视觉状态双 Beat + 明确 `Q1 Hook 观看问题` 与 `Q6 一句话命题` 字段）和 **Phase 6B Payoff 止盈意图**（基于 `informationDelta` 而非固定秒数，要求 Payoff 锚定高光终态且避免无效尾段）设计一份极小的 `6A/6B Calibration Contract v1.1` 草案，经你审阅后再解冻实现。
