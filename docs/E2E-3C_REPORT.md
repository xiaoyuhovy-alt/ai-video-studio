# E2E-3C Step 3：跨领域校准与候选资格恢复联合诊断报告

> [!IMPORTANT]
> **实验归因声明（强约束）**
> 本轮不是纯粹的 6A Calibration 实验，而是 **“Phase 5 Candidate Eligibility Recovery + 6A Information Architecture Calibration”的联合诊断实验**。

---

## 1. 实验边界与合规核验

| 约束项 | 执行结果 |
| :--- | :--- |
| 冻结源码修改（Phase 1–6B / Renderer / Frontend / DB） | **0 修改**（`frozenSourceModified: false`） |
| AI 重跑（LLM / Vision） | **0 次**（`aiRerun: false`） |
| 额外字幕 / BGM / CTA 贴片 | **0 添加**（纯冻结 Phase 3B 原声确定性渲染） |
| `Q3 Transformation Clarity` | **`N/A`**（行为多样性 / 性格反差，不强套 Before→Action→After） |
| `AVOID_AS_HOOK`（`CCLIP_04`） | **遵守**（非首镜，且末镜时长 `2.50s ≤ 2.5s`） |
| `sufficientForTarget: false` 诚实机制 | **遵守**（`14.50s < 27s`，不补时长、不硬凑 30s） |
| 全部时间窗处于 Phase 2 安全非抖动区间内 | **5/5 PASS** |

---

## 2. 两版真实成片与机器验收（8/8 PASS）

| 版本 | MP4 文件路径 | 计划 / 实测时长 | 分辨率 / 帧率 | 大小 | Validator |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Baseline（冻结 5→6A→6B）** | [pet_e2e3c_baseline.mp4](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/scratch/e2e-3c/pet_e2e3c_baseline.mp4) | `9.29s` / `9.32s`（漂移 `0.03s`） | `1080×1920 @ 30fps` | `13.49 MB` | **8/8 PASS** |
| **Calibrated（5 镜联合校准）** | [pet_e2e3c_calibrated.mp4](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/scratch/e2e-3c/pet_e2e3c_calibrated.mp4) | `14.50s` / `14.52s`（漂移 `0.02s`） | `1080×1920 @ 30fps` | `16.37 MB` | **8/8 PASS** |

### 校准版 5 镜逐段参数与纸面契约
- **Q1 Hook Question**：`“这只边牧除了拔河，还会做些什么？”`
- **Q6 One-Sentence Story**：`“同一只边牧，在户外撒欢、下水上岸，也会在室内和与人互动时展现安静的一面。”`

| Beat | 阶段 | Clip | 源时间窗 | 成片时间线 | Framing / Crop | 风险策略 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `#1` | `hook` | `CCLIP_02.mp4` | `2.00–4.50s` (`2.50s`) | `0.00–2.50s` | `exact_fit` / `0%` | `LOW` |
| `#2` | `process` | `CCLIP_05.mp4` | `0.80–3.30s` (`2.50s`) | `2.50–5.00s` | `exact_fit` / `0%` | `MEDIUM` |
| `#3` | `peak` | `CCLIP_03.mp4` | `6.50–10.50s` (`4.00s`) | `5.00–9.00s` | `exact_fit` / `0%` | `MEDIUM` (`vQ=88`) |
| `#4` | `contrast` | `CCLIP_01.mp4` | `1.50–4.50s` (`3.00s`) | `9.00–12.00s` | `exact_fit` / `0%` | `MEDIUM` |
| `#5` | `payoff` | `CCLIP_04.mp4` | `15.50–18.00s` (`2.50s`) | `12.00–14.50s` | `cover_crop` / `0%` | `HIGH` (`AVOID_AS_HOOK`) |

---

## 3. 逐帧审查条对比（Baseline vs Calibrated）

### Baseline（9.32s：仅 `CCLIP_03` 单镜头切两段，其余 4 个场景全部被 Phase 5 去重误杀）
![Baseline Review Strip](/C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/pet_e2e3c_baseline_review_strip.png)

### Calibrated（14.52s：恢复 4 个被误杀场景 + 5 镜性格反差结构，零黑边）
![Calibrated Review Strip](/C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/pet_e2e3c_calibrated_review_strip.png)

### 抽帧自检诚实备注（供真人观看时重点核查）
1. **无黑边 / 无拉伸**：`CCLIP_04`（`544×1280`）经冻结版 Phase 3B 自动走 `cover_crop`，成片铺满 `1080×1920`，人手与边牧微笑主体完整无裁切。
2. **源片客观画质现象（如实提示）**：
   - `Seg #2 (CCLIP_05)` 中段（`t=2.05s`）因原始素材强烈逆光存在明显雾感/光晕；
   - `Seg #4 (CCLIP_01)` 中段（`t=3.00s`）边牧在室内瓷砖地转身移动，中点帧处于画面右侧边缘（非静态居中坐姿）。

---

## 4. 真人验收定性框架（待你观看 MP4 后拍板）

核心验收问题：**「这到底是一个真正的宠物故事，还是把 5 个漂亮宠物镜头拼成了一个看起来很顺的 montage？」**

- **Case A1**：Eligibility Recovery 成功 + 6A 信息架构成功（`Q1/Q2/Q6/Q4` 明显成立，不只是素材拼盘）
- **Case A2**：Eligibility Recovery 成功，但 6A 仍偏“宠物素材拼盘”（说明主要瓶颈在 Phase 5 候选池而非 6A）
- **Case B**：结构有效，但过度依赖人工恢复候选素材（须先修 Phase 5 `repetitionGroups` 跨场景误折叠，暂不解冻 6A/6B）
- **Case C**：即使恢复候选素材，`Q1/Q2/Q6` 仍无明显改善（说明既有导演原则泛化性不足）

---

## 5. 佐证文件清单
- Baseline Manifest：[e2e3c_manifest_baseline.json](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/scratch/e2e-3c/e2e3c_manifest_baseline.json)
- Calibrated Manifest：[e2e3c_manifest_calibrated.json](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/scratch/e2e-3c/e2e3c_manifest_calibrated.json)
- Baseline Validator：[e2e3c_validator_baseline.json](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/scratch/e2e-3c/e2e3c_validator_baseline.json)
- Calibrated Validator：[e2e3c_validator_calibrated.json](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/scratch/e2e-3c/e2e3c_validator_calibrated.json)
