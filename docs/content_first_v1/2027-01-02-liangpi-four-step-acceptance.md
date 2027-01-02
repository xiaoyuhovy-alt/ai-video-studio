# 凉皮擀面皮四步全链验证 + Content-First v1 A包五项验收报告

- **任务单**：[`tasks/2027-01-02-liangpi-four-step-acceptance.md`](../../tasks/2027-01-02-liangpi-four-step-acceptance.md)
- **执行日期**：2027-01-02
- **状态**：`EVIDENCE COMPLETE / PENDING GPT REVIEW & XIAOYU SIGN-OFF / NOT FROZEN`
- **硬边界核验**：
  - OpenFilm 扩展已叫停（仅做本单要求的两道安全门与最小安全修复）；
  - 冻结层（Phase 1–6B、Content Direction v1.2 + GoalFitEvaluator v1.0、Distribution Goal Integration v1、Content Design v1.1、Content Plan v1、OpenFilm Integration v1、Visual Packaging v1-A.1、Viewer-Facing Copy v1.1）**代码 diff = 0**；
  - 本任务单文件保留于 `tasks/2027-01-02-liangpi-four-step-acceptance.md`，未删除。

---

## 一、凉皮擀面皮四步全链验证结论（仅使用指定真实素材）

- **唯一验证素材**：`proj_bce210b7-467` / `56361f9384d13c552c6fc123e0365efd.mp4`（小雨上传的凉皮吃面真实视频，27s，560×1280）
- **本轮真实运行 ID**：`cfp_0b24d040-9e7b-4661-b77f-dd7593899ec9`（2027-01-02T06:54:03Z → 07:01:44Z）
- **结构化完整证据**：[`liangpi_4step_and_3domain_evidence.json`](./liangpi_4step_and_3domain_evidence.json)

| 步骤 | 结论 | 关键证据摘要 |
| :--- | :---: | :--- |
| **第 1 步：内容发现** | **PASS** | 真实跑通 Vision（1 镜）→ Phase 5（2 个 L1 真实看点）→ Discovery（2 机会）→ Synthesis（`NO_ELIGIBLE_COMPOSITE`，拒绝 3 个伪组合）→ Design（`TRIGGER_CONTENT_DESIGN`，3 个补拍事件）。全部趋势信号均显式标注 `model_estimated_hypothesis` 与「模型估计，非真实市场趋势」。 |
| **第 2 步：方向决策** | **PASS** | 走唯一冻结入口 `createContentDirectionRun` → `runContentDirectionSelectionPoc`（含 `PATH_5_ABORT` 候选与 Goal-Fit）：Baseline=`PATH_1_ATOMIC`、Goal-Fit（`cold_public + brand_awareness + watch_retention`）=`PATH_1_ATOMIC`（`goalFit=partial_fit`）。同规范化输入重跑可复现校验 `reproducibleOnIdenticalInput = true`（`orig === repro === PATH_1_ATOMIC`）。冻结层 diff=0。 |
| **第 3 步：Content Plan 审批** | **PASS** | ① 未审批直调 `POST /approve-openfilm` 与 `POST /openfilm/render` 均被后端拒绝 **`403 CONTENT_PLAN_NOT_APPROVED`**（0 LLM / 0 渲染 / 0 成本）；② 调用 `POST /plan-approval` 落盘审批记录（`approved / xiaoyu_acceptance / 2027-01-02T07:01:45.068Z`），0 LLM / 0 渲染；③ 审批后未授 Gate 2 时直调 `POST /approve-openfilm` 被后端拒绝 **`403 PRODUCTION_NOT_AUTHORIZED`**；④ 另起全新 OS 进程模拟重启读取磁盘，审批状态 100% 恢复。 |
| **第 4 步：剪辑出片** | **PASS** | ① 显式调用 `POST /production-authorization` 记录可审计授权（`xiaoyu_acceptance / 2027-01-02T07:01:45.520Z / openfilm_handoff_and_render`）；② 调用 `POST /approve-openfilm`（默认 `autoAiEdit=false, autoRender=false`）仅产出交接包 `ofh_1798873367518`，`renderOutput = null`（验证默认不自动出片）；③ 显式调用 `POST /openfilm/render` 渲染产出 `output.mp4`（5,507,003 字节，`SHA-256 = d5617ff9fa30b809dedb5f0f082bf6ea1507494233e75f42218fd2340f31efa9` 校验一致，流式 `HEAD /output.mp4` 返回 `HTTP 200`）；④ `ffprobe` 验证：`1080×1920`、`30 fps`、`3.3s`、`h264 + aac`，OpenFilm 30fps 逐帧体检通过（无白闪/黑帧/跳帧）。 |

---

## 二、A包五项必做 + OpenFilm 最小安全核验结论

| A包项目 | 结论 | 实现与证据 |
| :--- | :---: | :--- |
| **1. 审批持久化 + 两道后端强制门** | **PASS** | 后端 `contentFirstOrchestrator.ts` + `routes/contentFirst.ts` 强制拆分 Gate 1（`POST /plan-approval`，仅批方向、零成本）与 Gate 2（`POST /production-authorization`，独立可审计授权、零成本）；所有执行端点强制 `assertProductionAuthorized()`，`autoAiEdit` 与 `autoRender` 默认 `false`。前端按钮同步改造，但安全边界由后端强制兜底。 |
| **2. 自动化测试 + 运行报告** | **PASS（9/9）** | 新增 [`backend/scripts/content_first_v1/run_acceptance_tests.ts`](../../backend/scripts/content_first_v1/run_acceptance_tests.ts)，运行命令 `npx.cmd tsx scripts/content_first_v1/run_acceptance_tests.ts`，结果 **9/9 PASS**，结构化报告入仓 [`automated_acceptance_results.json`](./automated_acceptance_results.json)。 |
| **3. 异步 / 重启恢复验证** | **PASS** | 自动化 `T5`（跨 OS 进程恢复 Gate 1/2）与 `T6`（磁盘 `status=running` 进程重启后自动恢复为 `interrupted_by_restart`，将中断步骤标为 `failed`、未跑步骤标为 `skipped`，绝不重复执行）双项通过；`T7` 验证篡改/旧 `output.mp4` 直接 `404` 拒绝，绝不误认旧文件。 |
| **4. 三类真实素材质量验证** | **PASS（含诚实质量观察）** | 独立于四步主链，均使用真实原片（0 合成）：<br>• **生活类**（凉皮擀面皮 `proj_bce210b7-467`）：2 看点 → `NO_ELIGIBLE_COMPOSITE` → `PATH_1_ATOMIC`；<br>• **工业类**（车棚 `proj_417a832c-422`，8 镜）：5 看点 → `NO_ELIGIBLE_COMPOSITE`（未提供 HC）→ `PATH_1_ATOMIC`（基础回报 `high`）；<br>• **弱素材类**（单条静态成品车棚 `IMG_0004.mp4`）：1 看点 → `NO_ELIGIBLE_COMPOSITE` → `TRIGGER_CONTENT_DESIGN` → Baseline `PATH_1_ATOMIC`（基础回报 `medium`）。 |
| **5. 趋势信号诚实标注** | **PASS** | 全仓排查 `DEFAULT_TREND_PRIORS`、`TREND_HONESTY_NOTICE` 与前端 `ContentFirstPanel.tsx`，全部硬编码/模型先验趋势均显式标注 `model_estimated_hypothesis` 与「模型估计，非真实市场趋势」，由自动化 `T9` 回归锁定。 |
| **OpenFilm 最小安全核验** | **PASS（最小修复完成）** | ① **版本固定**：全仓替换 `openfilm@latest` 为 `OPENFILM_PINNED_SPEC = 'openfilm@1.0.0'`；<br>② **消除 `shell:true` 注入面**：改为直接以 `process.execPath` 执行 `npx-cli.js`（`shell: false`），并校验 `cwd` 严格位于 `DATA_DIR/content_first` 内；<br>③ **消除 `dotfiles: 'allow'`**：改为 `res.sendFile('output.mp4', { root: safeDir, dotfiles: 'deny' })` 与流式下载；<br>④ **防旧 `output.mp4` 回填**：删除 `GET /latest` 对磁盘未验证文件的自动回填，绑定 `{ handoffId, sha256, sizeBytes, mtimeMs }` 校验（由 `T7`/`T8` 锁定）。 |

---

## 三、本轮 LLM / 渲染调用清单与成本说明

- **无授权期间（Gate 1 前、Gate 1 后 Gate 2 前、审批与授权接口本身）**：**0 次 LLM 调用、0 次 OpenFilm 调用、0 次渲染、0 成本**（经 `T1–T4` 及凉皮第 3 步直调日志实测确认）。
- **已授权 / 验收跑测调用**（全部使用既有 `.env` 已批准额度 `qwen-plus-2025-12-01` + 本地 OpenFilm `1.0.0` 渲染，无新付费/新订阅/对外发布）：
  1. 凉皮擀面皮四步实测（`proj_bce210b7-467`）：内容发现 + 方向决策 + 显式授权后的 6A/6B/Copy 交接与本地 OpenFilm 渲染（1 次 MP4 渲染）；
  2. A包三类真实素材质量验证：工业车棚（`proj_417a832c-422`）内容发现→方向决策 1 次；弱素材单镜（`IMG_0004.mp4`）内容发现→方向决策 1 次（均未触发出片）。

---

## 四、真实质量观察与未完成/卡点（如实记录）

1. **冻结上游 Phase 5 提示词残余偏置**：在凉皮擀面皮 `m02` 中，冻结版 Phase 5 输出了「强化‘工地间隙真实一餐’的纪实语境」——因 Phase 5 属既定冻结层，本轮严格遵守冻结红线（diff = 0）未做修改，特此如实记录供后续解冻评审。
2. **弱素材单镜未自动走到 `PATH_5_ABORT`**：单条静态车棚 `IMG_0004.mp4` 虽正确触发了 `NO_ELIGIBLE_COMPOSITE` 与 `TRIGGER_CONTENT_DESIGN`，但在 Baseline 模式下冻结版 Selector 仍评为 `PATH_1_ATOMIC`（`contentReward = medium`）。本轮未擅自改写冻结 Selector 规则，如实记录。
3. **本轮完成后暂停**：按任务单第 4 节要求，本报告与证据入仓推送后即停下，等待 GPT 评审与小雨拍板，不自动开启下一轮、不扩展 OpenFilm。
