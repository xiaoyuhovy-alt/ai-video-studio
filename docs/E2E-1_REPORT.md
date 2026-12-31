# E2E-1：首次真实 End-to-End 验证报告

**验证链路**：`Phase 5 Content Intelligence 🔒 → Phase 6A Content Strategy 🔒 → Phase 6B StrategyBoundEditPlan 🔒 → Phase 3B Deterministic FFmpeg Compiler 🔒 → Phase 4A BGM / BeatAligner / Validator 🔒 → Final MP4`  
**执行时间**：2026-12-29  
**最终判定**：**`E2E-1 CONDITIONAL PASS`**

---

## 1. Executive Summary

| 样本 | 目标时长 / 实际成片时长 | `sufficientForTarget` | 机器验收 (Validator) | 逐拍追溯 (Traceability) | 真人视觉验收 (Human Review) |
|---|---|---|---|---|---|
| **Sample A：CARPORT 30s** (`proj_417a832c-422`) | 30s (`[27,33]`) / **10.88s** | `false`（诚实不足，合法输出） | **PASS** (13/13，注：#13 存在桥接字段未透传) | **100%** (4/4) | **CONDITIONAL PASS**（无黑边/无拉伸/水印已除，但末镜 6.2s 略长且无文字 CTA） |
| **Sample B：BEAUTY 15s** (`proj_88a6d054-07e`) | 15s (`[13,17]`) / **11.98s** | `false`（诚实不足，合法输出） | **PASS** (13/13，注：#13 存在桥接字段未透传) | **100%** (5/5) | **FAIL（技术视觉瑕疵）**（第 2 镜 `XCLIP_01` 旋转竖屏被误判横屏导致左右黑边） |

---

## 2. Frozen Integrity（冻结完整性证明）

- **Phase 1–4B**：**0 modification**
- **Phase 5 Content Intelligence**：**0 modification**
- **Phase 6A Content Strategy**：**0 modification**
- **Phase 6B Edit Director Contract v1**：**0 modification**
- **Frontend / Database / OpenFilm / Shotstack**：**0 modification**
- 本次 E2E-1 全部运行脚本、Manifest、Traceability JSON、Validator JSON 与最终 MP4 均严格隔离在对话独立 `scratch/e2e-1/` 目录中，未修改仓库内任何一行代码与任何原始 JSON。

---

## 3. Traceability（逐拍端到端追溯）

- **Sample A (CARPORT)**：**100% (4/4)** — [e2e_traceability_carport.json](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/scratch/e2e-1/e2e_traceability_carport.json)
  - Seg #0 (`0.00–1.03s`, `IMG_0002`) → Beat #1 `hook` → `p2` / `m02` → Phase 6A Strategy → Phase 5 `story_2` → Phase 2 `shot_clip_5d8f90b8-4_000`
  - Seg #1 (`1.03–3.04s`, `IMG_0003`) → Beat #2 `proof` → `p1` / `m03` → Phase 6A Strategy → Phase 5 `story_2` → Phase 2 `shot_clip_40f469c3-7_000`
  - Seg #2 (`3.04–4.61s`, `IMG_0003`) → Beat #3 `turn` → `p1` / `m10` → Phase 6A Strategy → Phase 5 `story_2` → Phase 2 `shot_clip_40f469c3-7_000`
  - Seg #3 (`4.61–10.81s`, `IMG_0004`) → Beat #5 `cta` → `m04` → Phase 6A Strategy → Phase 5 `story_2` → Phase 2 `shot_clip_de1de667-8_000`
- **Sample B (BEAUTY)**：**100% (5/5)** — [e2e_traceability_beauty.json](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/scratch/e2e-1/e2e_traceability_beauty.json)
  - Seg #0 (`0.00–2.70s`, `XCLIP_05`) → Beat #1 `hook` → `p1` / `m04` → Phase 6A Strategy → Phase 5 `story_3` → Phase 2 `shot_clip_bba64a20-e_000`
  - Seg #1 (`2.70–4.11s`, `XCLIP_01`) → Beat #2 `tension` → `p2` / `m01` → Phase 6A Strategy → Phase 5 `story_3` → Phase 2 `shot_clip_738d42a2-8_000`
  - Seg #2 (`4.11–7.74s`, `XCLIP_05`) → Beat #3 `proof` → `p1` → Phase 6A Strategy → Phase 5 `story_3` → Phase 2 `shot_clip_bba64a20-e_000`
  - Seg #3 (`7.74–10.52s`, `XCLIP_04`) → Beat #4 `turn` → `p3` / `m03` → Phase 6A Strategy → Phase 5 `story_3` → Phase 2 `shot_clip_9dee4b47-2_000`
  - Seg #4 (`10.52–11.92s`, `XCLIP_04`) → Beat #5 `payoff` → `p3` → Phase 6A Strategy → Phase 5 `story_3` → Phase 2 `shot_clip_9dee4b47-2_000`

---

## 4. Final Media Validation（冻结 Validator 13 项结果）

| 检查项 | CARPORT (`carport_e2e1_final.mp4`) | BEAUTY (`beauty_e2e1_final.mp4`) |
|---|---|---|
| `output_exists_and_nonempty` | ✅ PASS (8.66 MB) | ✅ PASS (10.90 MB) |
| `playable_media_streams` | ✅ PASS (`h264` + `aac`) | ✅ PASS (`h264` + `aac`) |
| `resolution_matches_target` | ✅ PASS (`1080×1920`) | ✅ PASS (`1080×1920`) |
| `fps_matches_target` | ✅ PASS (`29.97fps`) | ✅ PASS (`29.94fps`) |
| `audio_track_valid` | ✅ PASS (`aac`, 48k stereo) | ✅ PASS (`aac`, 48k stereo) |
| `per_segment_duration_accuracy` | ✅ PASS (4/4 误差 ≤ 0.02s) | ✅ PASS (5/5 误差 = 0.00s) |
| `total_duration_matches_plan` | ✅ PASS (`10.88s` vs `10.77s`, drift `0.11s`) | ✅ PASS (`11.98s` vs `11.92s`, drift `0.06s`) |
| `structured_crop_contract` | ✅ PASS (1 段 `IMG_0004` 执行 4.5% 底部去水印) | ✅ PASS (0 段需裁切) |
| `audio_no_clipping` | ✅ PASS (`max=-12.5 dB`, `mean=-28.9 dB`) | ✅ PASS (`max=-13.9 dB`, `mean=-29.7 dB`) |
| `audio_mix_contract` | ✅ PASS (`bgm=-10dB`, `amb=-10dB`, fade `0.6s/1.0s`) | ✅ PASS (`bgm=-10dB`, `amb=-10dB`, fade `0.6s/1.0s`) |
| `audio_duration_exact` | ✅ PASS (`diff=0.003s`) | ✅ PASS (`diff=0.001s`) |
| `ambient_audio_preserved` | ✅ PASS (`preMix=-49.3 dB`) | ✅ PASS (`preMix=-36.4 dB`) |
| `beat_alignment_accuracy` | ⚠️ 报告「未开启节拍对齐」（见 `ISSUE-01` 桥接字段名不匹配） | ⚠️ 报告「未开启节拍对齐」（见 `ISSUE-01` 桥接字段名不匹配） |

完整 Validator 报告：[e2e1_validator_carport.json](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/scratch/e2e-1/e2e1_validator_carport.json) ｜ [e2e1_validator_beauty.json](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/scratch/e2e-1/e2e1_validator_beauty.json)

---

## 5. Strategy Fidelity（策略忠实度与诚实不足核查）

- **Hook 锁定**：车棚锁定 `IMG_0002`（焊接弧光）、美妆锁定 `XCLIP_05`（三阶段妆容对比），0 偏移。
- **Proof 覆盖**：车棚 `p1/p2` 100% 覆盖、美妆 `p1/p2/p3`（含 `XCLIP_04` 心形镜）100% 覆盖。
- **诚实不足严格遵守**：两样本 `sufficientForTarget: false` 均未硬凑时长、未引入未授权镜头、未放宽 `high_shake`（`IMG_0001` 保持淘汰）。
- **`AVOID_AS_HOOK` 风险护栏**：BeatAligner 对齐后，所有 `AVOID_AS_HOOK` 镜头实测均未超过 Phase 6B `rescueMaxDurationSec`（`IMG_0003`: `2.01s ≤ 3.10s`, `1.55s ≤ 2.79s`；`XCLIP_01`: `1.41s ≤ 1.58s`）。

---

## 6. Audio（Phase 4A 音频与节拍对齐）

- **Carport**：使用 `corporate_industrial_118bpm_realistic.mp3`（118 BPM，缓存命中），BeatAligner 实际吸附 **3/3** 切点（delta `+0.07s / +0.11s / -0.25s`），无削波（`-12.5 dB`），环境声保留。
- **Beauty**：使用本地已有 `pool_b_corporate_premium_105bpm.mp3`（实测 130.5 BPM，缓存命中），BeatAligner 实际吸附 **3/4** 切点（第 3 切点因 `already_aligned_within_40ms` 合理拒绝），无削波（`-13.9 dB`），环境声保留。

---

## 7. Human Review（真人实际观看抽帧验收）

### Sample A：CARPORT 抽帧实看（4 段中帧横拼）
![Carport E2E-1 Review Strip](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/carport_e2e1_review_strip.png)

- **Hook**：✅ 第 1 秒即出现高对比蓝白焊接弧光，抓眼且有明确观看理由。
- **Information Progression**：✅ `焊接弧光 → 四人展膜远景 → 四人展膜推进 → 成品车棚与中式屋顶`，信息明确递进，**已明显脱离“AI 工程相册”**。
- **Evidence**：✅ 无黑边、无拉伸、`IMG_0004` 底部华为水印已被 4.5% 裁切彻底清除。
- **Rhythm / Ending**：⚠️ 因 Beat #4（`IMG_0001`）被 `high_shake` 淘汰，末镜 `IMG_0004` 独自占了 **6.20s**（全片 57%）且当前 3B 不渲染文字 CTA，结尾体感偏长、略空。

### Sample B：BEAUTY 抽帧实看（5 段中帧横拼）
![Beauty E2E-1 Review Strip](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/beauty_e2e1_review_strip.png)

- **Hook**：✅ 首帧素颜戴眼镜近景自然建立“Before”预期。
- **Information Progression**：✅ `素颜 → 贴假睫毛过程 → 成妆特写 → 心形镜自赏`，故事弧非常清晰，完全不是“漂亮镜头堆砌”。
- **Evidence / Visual Defect**：❌ **第 2 镜（`XCLIP_01`）左右出现明显黑边**（见 `ISSUE-02`）；第 4/5 镜右上角存在原片手机支架灰框（Phase 2 已记录为异常）。
- **Rhythm / Ending**：⚠️ 第 5 镜（`12.8–14.2s`）显示半边素眼+半边遮挡，接在第 4 镜全妆之后略有回退感；且本地池中缺少美妆风格音乐（用了企业风 BGM）。

---

## 8. Issues（问题台账与严格分类，均未擅自修改）

| issueId | sample | severity | category | affectedStage | evidence |
|---|---|---|---|---|---|
| `E2E1-001` | Carport + Beauty | Medium | **A — Bridge Bug** | 6B → 4A Bridge | 桥接层将节拍字段写成扁平 `beatAlignEnabled / beatSnapDecisions`，而冻结版 Phase 3B/4A Validator 读取嵌套 `audioPlan.beatAlignment.enabled / decisions`，导致 Validator #13 误报「未开启节拍对齐」（实际已吸附 3/3 与 3/4）。 |
| `E2E1-002` | Beauty | **High** | **B — Execution Bug** | Phase 3B `renderCompiler.ts` (`resolveFramingMode`) | `XCLIP_01.mp4` 为带旋转元数据的竖拍手机视频，但 `probeMedia` 编码宽高为 `2448×1080`（宽>高），冻结版 `resolveFramingMode` 未结合 `rotation` 翻转显示宽高，误判为横屏→竖屏并执行 `contain_pad`，导致成片第 2 镜出现明显左右黑边。 |
| `E2E1-003` | Carport + Beauty | Low-Medium | **D — Contract Defect** | Phase 6B → Phase 4A 跨层边界 | 冻结版 Phase 4A `alignPlanCutsToBeats` 仅感知 Phase 3A 全局 `maxSingleShotDuration`，不感知 Phase 6B 逐镜 `rescueMaxDurationSec`。本轮虽未超限，但向右吸附 `+0.35s` 时理论上可能突破 `AVOID_AS_HOOK` 50% 上限。 |
| `E2E1-004` | Carport | Medium | **E — Human Quality Issue** | Phase 6B / 3B（无字幕层） | Beat #4 因 `high_shake` 被安全淘汰后，Beat #5（`IMG_0004`）长达 6.20s 且无画面文字 CTA，结尾观感偏长偏空。 |
| `E2E1-005` | Beauty | Low-Medium | **E / F — Human Quality & Local Pool** | 6B 末镜选段 + 本地测试 BGM 池 | ① 第 5 镜 `12.8–14.2s` 处于半妆态接在全妆之后；② 本地测试音频池无美妆/轻柔生活方式曲目，暂用企业风 BGM。 |

---

## 9. Decision（E2E-1 初轮）

**`E2E-1 CONDITIONAL PASS`**（见下方 E2E-1.1 修复复验闭环）

---

## 10. E2E-1.1 Minimal Repair & Same-Input Regression Verification

### 修复范围（严格仅修 `E2E1-001` + `E2E1-002`）
1. **Fix 1 (`E2E1-001` — Bridge Bug)**：仅修正 `scratch/e2e-1/run_e2e1.ts` 桥接层 `audioPlan.beatAlignment` 嵌套结构（Phase 4A **0 修改**）。
2. **Fix 2 (`E2E1-002` — Execution Bug)**：在 `backend/src/render/renderCompiler.ts` 新增 `resolveDisplayDimensions(width, height, rotation)`（`rotation === 90 || 270` 交换显示宽高），接入 `resolveRenderTargetSpec`、`resolveFramingMode` 与 `renderNormalizedSegment`。
3. **绝对冻结**：Phase 4A / Phase 5 / Phase 6A / Phase 6B / Frontend / Database **0 修改**，未重跑任何 AI 决策，严格复用同一份 Manifest / Strategy / EditPlan。

### 回归与同输入复验结果
- **TypeScript 检查**：`npm run typecheck` **0 errors**
- **旋转构图单元回归测试**：**7/7 PASS**（普通横屏 `1920×1080`、普通竖屏 `720×1280`、窄竖屏 `560×1280`、90°/-90° 旋转竖拍 `2448×1080`、180° 倒置横屏）
- **A. Bridge (`beat_alignment_accuracy`)**：
  - CARPORT：✅ **`已吸附 3/3 个切点，平均节拍误差=0.018s (≤0.12s)`**（13/13 TRUE PASS）
  - BEAUTY：✅ **`已吸附 3/4 个切点，平均节拍误差=0.004s (≤0.12s)`**（13/13 TRUE PASS）
- **B. Framing（目视实看确认）**：
  - BEAUTY 第 2 镜 `XCLIP_01` 由 `contain_pad` 切换为 `cover_crop`，**左右黑边彻底消失、0 拉伸、主体居中完整**；CARPORT 0 回归（8.66 MB）。
- **C. Traceability**：CARPORT **100% (4/4)** ｜ BEAUTY **100% (5/5)**
- **D. Strategy Fidelity**：Hook / Proof / Turn / Payoff / CTA 0 漂移
- **E. Duration Honesty**：两样本均维持 `sufficientForTarget: false`（`10.88s` / `11.98s`），0 补时长

### E2E-1.1 修复后美妆成片抽帧实看（第 2 镜黑边已清零）
![Beauty E2E-1.1 Review Strip](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/beauty_e2e1_1_review_strip.png)

### E2E-1.1 最终判定
**`E2E-1.1 PASS`**（`E2E1-001` 与 `E2E1-002` 已闭环；`E2E1-003/004/005` 按拍板继续保留为独立观察/产品 Backlog，不扩大范围）。

