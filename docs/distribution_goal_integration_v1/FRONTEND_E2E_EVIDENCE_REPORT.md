# Distribution Goal Frontend — Final Acceptance Evidence Report (E1–E5)

- **基准提交**：`92da556`
- **任务依据**：`tasks/2027-01-01-distribution-goal-frontend-evidence.md`
- **当前状态**：**`FRONTEND PASS / PENDING FINAL FREEZE APPROVAL / NOT FROZEN`**（未改动后端与任何冻结核心层，未标记 `FROZEN`，现暂停等待小雨总单独批准最终冻结）
- **测试环境**：
  - Node.js：`v26.15.0`（Windows `win32`）
  - 真实前端：`http://127.0.0.1:5173`（Vite v6.4.6 + React 19 + TypeScript）
  - 真实后端：`http://127.0.0.1:3001`（Express + SQLite WAL + `busy_timeout=5000`，**0 Mock API**）
  - Stage 1 真实模型：`qwen-plus-2025-12-01`（`content_direction_selector_v1_2`）
- **原始证据文件**：
  - 真实浏览器刷新后持久态截图：[e1_e3_live_browser_verified_after_reload.png](./screenshots/e1_e3_live_browser_verified_after_reload.png)
  - 脱敏实时数据库与 API 联调原始 JSON：[frontend_e2e_evidence_results.json](./frontend_e2e_evidence_results.json)

---

## 一、E1–E4 实测执行记录（全部 PASS）

### E1：真实浏览器基本流程与三种模式提交（PASS）
在真实浏览器打开 `http://127.0.0.1:5173`，新建测试项目 `E2E_DG_Frontend_Verify`（`proj_dc2a65c1-f4f`，项目用途刻意设为 `获客`），进入顶部「发布目标」抽屉依次完成：
1. **Mode 1（暂不确定 / Baseline）**：创建 Run `cdrun_773273a0-8f65-484c-a7b3-8500e16c664c`，展示 `Baseline 模式`、`无目标（Baseline）`，库内 `distribution_goal_snapshot_json = null`、`goal_fit_enabled = 0`、`goal_source = 'none_baseline'`。
2. **Mode 2（设定目标 + 启用 Goal-Fit）**：先保存项目草稿 `existing_prospect / trust_building / inquiry`，再执行创建 Run `cdrun_6b864d51-c691-47ec-a598-88082c495672`，展示 `Goal-Fit 启用`、`内容匹配项目草稿（仅表字段一致）`，展开可见路径诊断（`PATH_4_CONTENT_DESIGN · partial_fit`）与完整追溯（`Selector`、`Model: qwen-plus-2025-12-01`、`AssetHash`、`CodeRev: unavailable:no_git_commit_env_or_repo`、`Audit: PASS`）。
3. **Mode 3（记录目标 · 关闭 Goal-Fit）**：切换目标为 `cold_public / cold_acquisition / watch_retention` 并关闭 Goal-Fit，创建 Run `cdrun_12105b58-47c2-46c7-8057-cd2737d677b0`，展示 `Baseline 模式`、`本次显式输入` 且库内完整保留目标快照。
4. **刷新持久化验证**：执行浏览器 `page.reload()` 后重开项目与「发布目标」抽屉并勾选「显示已归档」，项目草稿与全部 4 条 Run（含已归档状态）均从真实 SQLite 完整恢复（见 [e1_e3_live_browser_verified_after_reload.png](./screenshots/e1_e3_live_browser_verified_after_reload.png)）。

### E2：真实后端联调与 SQLite 一致性（PASS）
逐一验证以下真实 HTTP 接口请求/响应与 `data/studio.sqlite` 落库状态 100% 一致（0 Mock）：
- `GET / PUT /api/projects/:id/distribution-goal-draft` → `default_distribution_goal_json` 精确匹配；
- `GET / POST /api/projects/:id/content-direction/runs` → 4 条 Run 与 `content_direction_runs` 逐列一致；
- `POST /api/projects/:id/content-direction/runs/:runId/archive` → Run 4 状态更新为 `archived`，取消勾选隐藏、勾选「显示已归档」复现；
- `DELETE /api/projects/:id/content-direction/runs/:runId` → 对父 Run 返回 `409 RUN_HAS_CHILD_RUNS`，对已绑定 Content Plan 的 Run 返回 `409 RUN_REFERENCED_BY_CONTENT_PLAN`；
- `POST / GET /api/projects/:id/content-plans` → `cplan_afb9c04b-a500-4956-837d-30637b4ee2e5` 唯一绑定 `source_run_id = cdrun_6b864d51-c691-47ec-a598-88082c495672`，`sourceRunTrace` 100% 与 Run 2 快照一致。

### E3：关键业务边界实测（PASS）
- 暂不确定模式精确提交 `{ distributionGoal: null, goalFitEnabled: false }`，未被项目用途 `获客` 或项目草稿干扰；
- 三字段缺失（仅选 `targetAudienceStage`）时，前端「保存为项目草稿」与「执行并固化新决策快照」按钮均置灰禁用，后端同样返回 `400 INVALID_DISTRIBUTION_GOAL`；
- 删除有子 Run（`cdrun_751286bf-...`）的父 Run（`cdrun_12105b58-...`）时，页面红色错误栏展示 `[RUN_HAS_CHILD_RUNS]`，列表未先乐观移除该记录；
- 基于历史 Run 点击「基于此修正新建」生成的子 Run 精确携带 `parentRunId = cdrun_12105b58-...` 并在 UI 显示 `血缘父 Run` 标签；
- 修改项目草稿后不提交 Run，历史 Run 1 的 API 与 DB 内容字节级零变化（`draftMutationLeavesHistoricalRunUnchanged = true`）。

### E4：浏览器与真实后端异常处理（PASS）
- 连续双击提交：执行中按钮 `disabled={running}` 锁死，且请求携带唯一 `Idempotency-Key`；
- 相同 `Idempotency-Key` 重复提交：首次 `201`，重复提交稳定返回 `200`（`idempotentReplay: true`，相同 `runId`）；
- 相同 `Idempotency-Key` 不同 Payload：稳定返回 `409 IDEMPOTENCY_KEY_CONFLICT`；
- 后端返回 `400`（`GOAL_FIT_REQUIRES_DISTRIBUTION_GOAL` / `INVALID_DISTRIBUTION_GOAL`）与 `409`（`RUN_HAS_CHILD_RUNS` / `RUN_REFERENCED_BY_CONTENT_PLAN`）均由前端 `ApiHttpError` 结构化捕获并展示错误码与原因，不崩溃、不污染列表状态。

---

## 二、工程验收与冻结边界核对
- **全仓 `npm.cmd run typecheck`**（backend + frontend）：**`0 errors`**
- **前端生产构建 `npm.cmd --prefix frontend run build`**（Vite）：**PASS**
- **后端与所有冻结核心层 diff**：**`0`**（本轮纯补证，代码 diff = `0`）

状态更新为 **`FRONTEND PASS / PENDING FINAL FREEZE APPROVAL / NOT FROZEN`**，现暂停等待小雨总单独批准最终冻结。
