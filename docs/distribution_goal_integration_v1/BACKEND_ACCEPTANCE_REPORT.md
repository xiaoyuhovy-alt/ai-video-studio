# Distribution Goal Integration v1 — Backend Acceptance Report

- **审批依据**：`tasks/2027-01-01-distribution-goal-backend.md`（小雨总批准方案 C 完整 Contract，启动后端 API + SQLite 增量迁移 + `T1–T18` 验收）
- **当前状态**：**`BACKEND IMPLEMENTED & T1–T18 PASS / PAUSED FOR REVIEW (NOT FROZEN)`**
- **范围边界**：
  - 仅新增后端验证/持久化/服务/路由与 SQLite 增量迁移；
  - **未改动前端**（前端另行审批）；
  - **所有冻结核心层 diff = `0`**（Phase 1–6B、OpenFilm Integration/Packaging、Viewer-Facing Copy v1.1、Human Context、Opportunity Synthesis、Content Design v1.1、Content Direction v1.2 + GoalFitEvaluator v1.0、Content Plan v1 全部零修改）。

---

## 一、新增与变更模块
1. **SQLite 增量迁移**（`backend/src/db/database.ts`）：
   - `projects.default_distribution_goal_json` 可选草稿列（`NULL` 默认，旧项目 100% 兼容）；
   - `content_direction_runs` 不可变追加表 + `(project_id, idempotency_key)` 部分唯一索引 + `trg_cd_runs_immutable` `BEFORE UPDATE` 触发器（阻断决策/输入/目标/版本/结果列修改，仅允许软归档更新 `status/archived_at`）；
   - `content_plan_records` 单一来源绑定表（`source_run_id REFERENCES content_direction_runs(id) ON DELETE RESTRICT`）。
2. **严格校验与真值表**（`backend/src/distributionGoal/distributionGoalValidation.ts`）：
   - 严格 3 字段校验（部分填写/非法枚举 → `400 INVALID_DISTRIBUTION_GOAL`）；
   - 开关矛盾 `null/省略 + goalFitEnabled: true` → `400 GOAL_FIT_REQUIRES_DISTRIBUTION_GOAL`；
   - 完整目标 + `goalFitEnabled: false` → Baseline 决策并保留目标快照；
   - `goalSource`（`none_baseline | matches_project_draft | explicit_user_input`）严格由后端生成，忽略客户端伪造值。
3. **Repository / Service / Express Routes**：
   - `backend/src/distributionGoal/contentDirectionRunRepo.ts`
   - `backend/src/distributionGoal/contentDirectionRunService.ts`
   - `backend/src/routes/contentDirectionRuns.ts`（挂载于 `backend/src/index.ts`）

---

## 二、全量验收结果

| 验收套件 | 结果 | 原始结果文件 |
| :--- | :---: | :--- |
| **Distribution Goal Backend `T1–T18`**（真实 Express 路由 + SQLite） | **18/18 PASS** | [backend_t1_t18_results.json](./backend_t1_t18_results.json) |
| **Content Direction v1.2 迁移与边界回归**（5 案例迁移 + Case 3 8/8 + 严格校验 7/7） | **PASS** | `docs/goal_fit_absorption_v1_0/content_direction_v1_2_verification.json` |
| **Goal-Fit 决策链回归**（A–L + P/Q 14/14 + M/N/O 3/3 + Integration 1–3 + Projected + Evidence Gov） | **PASS** | `docs/goal_fit_absorption_v1_0/absorption_regression_results.json` |
| **全仓 `npm.cmd run typecheck`**（backend + frontend） | **0 errors** | — |
| **冻结核心层 diff** | **`0`** | — |

按任务单要求：**后端验收完成即暂停，不启动前端开发，不自行标记 `FROZEN`**，等待架构评审与下一步审批。
