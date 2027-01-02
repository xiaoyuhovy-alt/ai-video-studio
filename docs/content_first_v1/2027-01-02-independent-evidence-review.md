# Content-First v1 Independent Evidence Review

- **任务单**：[`tasks/2027-01-02-independent-evidence-review.md`](../../tasks/2027-01-02-independent-evidence-review.md)
- **复核日期**：2027-01-02
- **复核基准提交**：`c6f1501`（本轮**零功能新增、零代码改动、零 OpenFilm 扩展**，仅独立复跑与原始证据入仓）
- **OpenFilm 定位**：**保留不默认**（选项 A：`autoAiEdit=false`、`autoRender=false` 默认关闭；批准 Content Plan 不自动触发 LLM/渲染；生产执行须独立显式授权且后端强制校验；本轮不认可自动出片为已批准产品行为）
- **最终结论**：**`NEEDS EVIDENCE`**（**待小雨本人验收签字**；`NOT FROZEN`）

> **为什么结论是 `NEEDS EVIDENCE` 而非 `PASS`（如实汇报，不凑 PASS）**：
> 1. **审批 actor 非小雨本人签字**：上轮及本轮自动化复核中的审批人均为测试身份（`xiaoyu_acceptance` / `test_reviewer_actor`），尚未由小雨本人在真实界面完成签字确认，因此仅能记为**「待小雨本人验收签字」**。
> 2. **真实弱素材端到端拒绝（`PATH_5_ABORT`）尚未证明**：冻结版 Selector v1.2 在确定性全弱评价下可正确输出 `PATH_5_ABORT`（已附零 LLM 证据），但在真实单镜静态车棚素材 `IMG_0004.mp4` 上，冻结版 Stage 1 LLM 仍给出 `PATH_1_ATOMIC = medium`，导致端到端未拒绝。本轮严守「不调参凑 PASS、不动冻结层」红线，如实报未证明。

---

## 一、冻结层 `diff = 0` 可核查证据

- **基线 commit**：`f7c6fe88a6d0a78e55f734afdbfd2b3520211f4b`（Distribution Goal Integration v1 正式冻结归档）
- **对比目标**：`c6f1501`（经 GitHub Compare API 实测导出）
- **原始 diff stat 全文**：[`evidence_2027_01_02/01_frozen_diff_stat.txt`](./evidence_2027_01_02/01_frozen_diff_stat.txt)
- **核查结论**：共 17 个文件变更，**0 个文件触及任何既定冻结层**（`backend/src/contentDirector/*`、`backend/src/distributionGoal/*`、`backend/src/intelligence/*`、`backend/src/strategy/*`、`backend/src/editDirector/*`、`backend/src/copy/*`、`backend/src/openfilm/*`、`backend/src/render/*`、`backend/src/db/database.ts` 全部 **diff = 0**）。仅新增 `backend/src/pipeline/*`、`backend/src/routes/contentFirst.ts`、`frontend/src/components/ContentFirstPanel.tsx` 及小雨已授权的入口挂载点（`backend/src/index.ts`、`DirectorPanel.tsx`、`ProjectPage.tsx`）。

---

## 二、缺口 1：独立复核原始证据（全部原始全文入仓）

| 核验项 | 状态 | 原始证据文件 | 核心核验结果 |
| :--- | :---: | :--- | :--- |
| **T1–T9 干净独立复跑** | **9/9 PASS** | [`evidence_2027_01_02/02_t1_t9_raw_run.log`](./evidence_2027_01_02/02_t1_t9_raw_run.log) | Commit `c6f1501`、Node `v26.15.0`、Windows NT 10.0.26100，命令 `npx.cmd tsx scripts/content_first_v1/run_acceptance_tests.ts`，原始全文 9/9 PASS。 |
| **两道后端强制门原始 HTTP 请求/响应** | **PASS** | [`evidence_2027_01_02/03_two_gates_and_restart_raw_http.json`](./evidence_2027_01_02/03_two_gates_and_restart_raw_http.json) | ① 未审批直调 `POST /approve-openfilm` → `403 CONTENT_PLAN_NOT_APPROVED`；<br>② 未审批直调 `POST /openfilm/render` → `403 CONTENT_PLAN_NOT_APPROVED`；<br>③ Gate 1 `POST /plan-approval` → `200`（0 LLM / 0 渲染 / 0 成本）；<br>④ 仅过 Gate 1 未过 Gate 2 直调 `POST /approve-openfilm` → `403 PRODUCTION_NOT_AUTHORIZED`。 |
| **审批持久化 + 跨进程重启恢复前后对比** | **PASS** | [`evidence_2027_01_02/03_two_gates_and_restart_raw_http.json`](./evidence_2027_01_02/03_two_gates_and_restart_raw_http.json) | 重启前 `GET /latest` 与全新 OS 子进程直接读盘恢复的 `contentPlanApproval` 字段逐字一致（`identical: true`）；`T6` 同步验证运行中重启恢复为 `interrupted_by_restart` 且不重复执行。 |
| **趋势信号诚实标注接口原始输出** | **PASS** | [`evidence_2027_01_02/03_two_gates_and_restart_raw_http.json`](./evidence_2027_01_02/03_two_gates_and_restart_raw_http.json) | 凉皮真实流水线输出 `trendHonestyNotice = "趋势信号为模型估计，非真实市场趋势（model_estimated_hypothesis）..."`，3 条先验趋势均为 `trendSource: "model_estimate"` + `trendStrengthBasis: "model_estimated_hypothesis"`。 |
| **三类真实素材原始输入/输出/判定** | **已入仓** | [`evidence_2027_01_02/05_three_domain_and_weak_abort_evidence.json`](./evidence_2027_01_02/05_three_domain_and_weak_abort_evidence.json) | 凉皮源素材可精确溯源：`56361f9384d13c552c6fc123e0365efd.mp4`（2,171,027 bytes，`SHA-256 = 36a08d542dbedd4513516b588575643a757b6f394c7d81990d3c2fdc8dc50111`）；工业车棚 `proj_417a832c-422`（8 镜）；弱素材 `IMG_0004.mp4`（1 镜）。 |

---

## 三、缺口 2：审批 actor 身份与真实签字流程说明

1. **如实声明**：上轮（`4e45be8`）审批记录中的 `decidedBy: "xiaoyu_acceptance"` 与 `authorizedBy: "xiaoyu_acceptance"`，以及本轮独立复核中的 `test_reviewer_actor`，均为**自动化测试身份，绝非小雨本人签字**。
2. **真实签字流程与 actor 记录机制**：
   - 在实际使用中，小雨本人在前端工作台 **「① 内容发现与决策」** 审阅 7 步内容与 `whatWeAreNotClaiming` 证据红线后，点击 **「批准 Content Plan」**（向 `POST /plan-approval` 提交 `decidedBy` 与时间戳，零成本落盘）；
   - 如确认要消耗算力出片，小雨再独立点击 **「显式授予生产执行授权」**（向 `POST /production-authorization` 提交 `authorizedBy`、`scope` 与时间戳）；
   - 当前因尚无小雨本人在界面/接口完成实名操作，本轮审批状态严格记为：**「待小雨本人验收签字」**。

---

## 四、缺口 3：3.3 秒成片 ↔ 27 秒凉皮源素材 ↔ Content Plan 对应关系

- **原始 `ffprobe` + `SHA-256` + `film.html` + `captions/zh.vtt` 全文**：[`evidence_2027_01_02/04_liangpi_source_and_output_probe.txt`](./evidence_2027_01_02/04_liangpi_source_and_output_probe.txt)
- **源素材校验**：`56361f9384d13c552c6fc123e0365efd.mp4`，`560×1280`、`30 fps`、`27.000s`（810 帧，HEVC + AAC mono），`2,171,027 bytes`，`SHA-256 = 36a08d542dbedd4513516b588575643a757b6f394c7d81990d3c2fdc8dc50111`。
- **成片校验**：`ofh_1798873367518/output.mp4`，`1080×1920`（9:16）、`30 fps`、`3.300s`（99 帧，H.264 + AAC stereo），`5,507,003 bytes`，`SHA-256 = d5617ff9fa30b809dedb5f0f082bf6ea1507494233e75f42218fd2340f31efa9`（与后端绑定哈希 100% 一致）。

### 时间线映射表（Source 27.0s → Output 3.3s）

| 源素材区间（27.0s） | 处置方式 | 成片区间（3.3s） | 对应 Content Plan / 轨道元素 | 为什么这样处置 |
| :--- | :---: | :---: | :--- | :--- |
| `0.00s – 1.50s` | **未入选（丢弃）** | — | — | 未处于 Phase 5 标定的核心看点区间，不硬凑开头 |
| **`1.50s – 4.80s`** | **入选（3.30s）** | **`0.00s – 3.30s`** | • `<video id="shot_01" src="assets/...#t=1.5,4.8" at="0" overrides='[{"fade":[0,0.4]}]' />`<br>• `<iframe id="hook_title" src="pages/hook_title.html#t=0,3.3" at="0" />`<br>• `<track src="captions/zh.vtt" />`（`0.15s–3.15s`：「她下一秒会笑吗？」） | 对应已批准 `PATH_1_ATOMIC` 与 Phase 5 L1 看点 `m01`（`1.5–4.8s`，筷子夹面入口与微表情）。因单镜原片为 `560×1280` 且含手持抖动（`HIGH / RESCUE_CANDIDATE`），冻结 6B 按诚实不足原则（`sufficientForTarget=false`）未强凑 15s，交接层按 `RESCUE_FALLBACK` 仅取已验证的 3.30s 核心区间并加 0.4s 片尾淡出 |
| `4.80s – 27.00s` | **未入选（丢弃）** | — | — | 严守「不重复片段、不拉长凑 15s、不塞未授权片段」硬原则，其余 22.2s 未被纳入成片 |

---

## 五、缺口 4：弱素材拒绝能力（`PATH_5_ABORT`）实证结论

- **原始证据**：[`evidence_2027_01_02/05_three_domain_and_weak_abort_evidence.json`](./evidence_2027_01_02/05_three_domain_and_weak_abort_evidence.json)
- **两层拆分结论（不混淆、不调参）**：
  1. **冻结 Selector v1.2 程序层（零 LLM 确定性边界）**：输入全弱 `preEvaluatedPaths`（`PATH_1 = low`、`PATH_2/3 = inapplicable`、`PATH_4 = medium_reshoot / high uncertainty`）时，冻结 Selector v1.2 确定性输出 **`PATH_5_ABORT`**（`allAuditChecksPassed = true`），证明程序决策器本身具备拒绝生产能力。
  2. **真实单镜弱素材端到端链路（`IMG_0004.mp4`）**：`Synthesis` 正确输出 `NO_ELIGIBLE_COMPOSITE`、`Design` 正确输出 `TRIGGER_CONTENT_DESIGN`，但冻结 `Stage 1 LLM` 仍将 `PATH_1_ATOMIC` 评为 `contentReward = medium`，导致最终输出 `PATH_1_ATOMIC` 而**未触发 `PATH_5_ABORT`**。
  3. **如实判定**：**真实弱素材端到端自动拒绝能力 = `NEEDS EVIDENCE / NOT YET PROVEN`**（根因在冻结上游 Stage 1 评分宽严度，本轮严禁调参或改冻结层，留待后续单独立项评审）。

---

## 六、本轮成本与停止声明

- **本轮 LLM / 渲染成本**：**0 次 LLM 调用、0 次渲染、0 成本**（全部复核基于既有落盘真实产物 + 零 LLM 确定性自动化测试 `T1–T9` + 零 LLM Selector ABORT 边界检查 + 本地 `ffprobe`/哈希校验）。
- **后续动作**：本报告与全部原始证据入仓推送后**立即停止**，不开启下一轮、不新增功能、不扩展 OpenFilm，等待 GPT 评审与小雨本人签字拍板。
