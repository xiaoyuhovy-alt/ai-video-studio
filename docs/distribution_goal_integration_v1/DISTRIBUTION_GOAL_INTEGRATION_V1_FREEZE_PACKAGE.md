# Distribution Goal Integration v1 — 正式冻结归档包（Freeze Package）

- **冻结基准提交**：`d72d903`（代码零改动收尾）
- **小雨总正式批准**：**`PASS / FROZEN 🔒`**（依据 [`tasks/2027-01-01-distribution-goal-freeze.md`](../../tasks/2027-01-01-distribution-goal-freeze.md)，提交 `c4bdf29`，2027-01-01）
- **冻结前状态**：`BACKEND PASS`（`9362445`）+ `FRONTEND PASS`（`d72d903`）
- **冻结层代码 diff**：`0`（所有既定冻结层与本轮后端/前端生产代码零修改）

---

## 一、冻结范围与架构定版（Option C）

**Distribution Goal Integration v1** 正式定版为 **Option C（Append-Only Immutable Decision Runs + 可选项目级 UI-Only Draft + 单源 Content Plan Run 绑定）**：

1. **不可变决策历史（Append-Only Runs）**：
   - `content_direction_runs` 为只追加不可变表，通过 `BEFORE UPDATE` 触发器 `trg_cd_runs_immutable` 拒绝任何原地修改；
   - `UNIQUE(project_id, id)` 支撑复合外键；部分唯一索引 `idx_cd_runs_project_idempotency`（`WHERE idempotency_key IS NOT NULL`）支撑跨进程幂等；
   - `parent_run_id` 外键采用 `ON DELETE RESTRICT`，显式校验子 Run 存在时返回 `409 RUN_HAS_CHILD_RUNS`；
   - `content_plan_records` 通过复合外键 `(project_id, source_run_id) ON DELETE RESTRICT` 强绑定单源 Run，删除被引用的 Run 时返回 `409 RUN_REFERENCED_BY_CONTENT_PLAN`；
   - `deleteProject()` 采用叶节点优先循环清理策略，保证与 `trg_cd_runs_immutable` 触发器无冲突。
2. **输入校验与三态语义**：
   - 严格校验 `DistributionGoal` 3 字段（`targetAudience`、`primaryObjective`、`desiredViewerAction`）；
   - `(distributionGoal, goalFitEnabled)` 真值表：`null + true → 400 GOAL_FIT_REQUIRES_DISTRIBUTION_GOAL`；`null + false → Baseline`；
   - 服务端推导 `goalSource`（`none_baseline | matches_project_draft | explicit_user_input`），项目级 `default_distribution_goal_json` 仅作为 UI 默认草稿，**永不**被后端隐式注入或篡改未提供目标的请求。
3. **并发幂等、资产快照与可追溯性**：
   - 进程内单飞 `inFlightIdempotentRuns` + 跨进程 SQLite `BEGIN IMMEDIATE` 与 `PRAGMA busy_timeout = 5000` + `UNIQUE`（`2067/1555`）捕获回放（同载荷返回 `200`、异载荷返回 `409 IDEMPOTENCY_KEY_CONFLICT`）；
   - 分析启动时冻结项目资产快照（`assetId + contentHash + COALESCE(updated_at, analyzed_at, created_at)`）；
   - 真实可追溯字段：完整 Stage 1 Prompt 哈希（`systemPrompt + dynamic userPayload`）、真实 `modelParams`、诚实 `codeRevision`（无 git 环境/仓库时返回 `unavailable:no_git_commit_env_or_repo`）。
4. **前端工作台集成（零 Mock，零隐式写）**：
   - `DistributionGoalDrawer` 提供目标配置、项目级 UI 草稿保存、不可变 Run 发起与重跑、Baseline vs Goal-Fit 历史对比、单源 Content Plan 绑定与删除保护提示。

### 冻结文件清单

| 层级 | 文件路径 |
| :--- | :--- |
| **SQLite Schema / 迁移** | `backend/src/db/database.ts` |
| **后端校验 / 仓储 / 服务** | `backend/src/distributionGoal/distributionGoalValidation.ts`<br>`backend/src/distributionGoal/contentDirectionRunRepo.ts`<br>`backend/src/distributionGoal/contentDirectionRunService.ts` |
| **后端路由与挂载** | `backend/src/routes/contentDirectionRuns.ts`<br>`backend/src/index.ts` |
| **后端证据脚本** | `backend/scripts/distribution_goal_evidence/cross_process_worker.ts`<br>`backend/scripts/distribution_goal_evidence/run_p0_evidence_suite.ts` |
| **前端类型 / API / UI** | `frontend/src/types/distributionGoal.ts`<br>`frontend/src/api/distributionGoalApi.ts`<br>`frontend/src/components/DistributionGoalDrawer.tsx`<br>`frontend/src/pages/ProjectPage.tsx` |
| **设计、验收与证据档案** | `docs/distribution_goal_integration_v1/DESIGN_REPORT.md`<br>`docs/distribution_goal_integration_v1/BACKEND_ACCEPTANCE_REPORT.md` + `backend_t1_t18_results.json`<br>`docs/distribution_goal_integration_v1/BACKEND_FIX_REPORT.md` + `backend_fix_tests_results.json`<br>`docs/distribution_goal_integration_v1/BACKEND_P0_EVIDENCE_REPORT.md` + `backend_p0_evidence_results.json`<br>`docs/distribution_goal_integration_v1/FRONTEND_ACCEPTANCE_REPORT.md`<br>`docs/distribution_goal_integration_v1/FRONTEND_E2E_EVIDENCE_REPORT.md` + `frontend_e2e_evidence_results.json`<br>`docs/distribution_goal_integration_v1/screenshots/e1_e3_live_browser_verified_after_reload.png` |

---

## 二、全量测试与验收汇总

| 验收阶段 | 结果 | 关键提交 | 证据文档 / 说明 |
| :--- | :---: | :---: | :--- |
| **架构设计 v1.1.1** | **PASS** | `ca3226f` | Option C 定版、表结构、触发器、幂等与三态语义规范（[DESIGN_REPORT.md](./DESIGN_REPORT.md)） |
| **后端功能与契约验收（T1–T18）** | **18/18 PASS** | `505a561` | 校验、真值表、不可变触发器、单源 Content Plan 绑定、409 删除保护、Baseline 回退（[BACKEND_ACCEPTANCE_REPORT.md](./BACKEND_ACCEPTANCE_REPORT.md)） |
| **后端 P0/P1 修复回归（F1–F8）** | **8/8 PASS** | `8a6e34b` | 跨进程幂等竞争、父 Run 删除 `409`、叶节点优先 `deleteProject`、资产快照、真实可追溯字段（[BACKEND_FIX_REPORT.md](./BACKEND_FIX_REPORT.md)） |
| **后端真实双 OS 进程 P0 证据（E1–E5）** | **5/5 PASS** | `9362445` | 真实双进程 SQLite 并发幂等（`201 + 200` / `409`）、旧库迁移 `BEGIN IMMEDIATE`、完整 Prompt 哈希与诚实 `codeRevision`（[BACKEND_P0_EVIDENCE_REPORT.md](./BACKEND_P0_EVIDENCE_REPORT.md)） |
| **上游核心回归（v1.2 + Goal-Fit A–Q + M/N/O + INT1–3）** | **ALL PASS** | `9362445` | v1.2（5/5 + 8/8 + 7/7）与 Goal-Fit（14/14 + 3/3 + 3/3）零回归 |
| **前端实现与构建** | **PASS** | `92da556` | `DistributionGoalDrawer` + API 客户端 + `ProjectPage` 挂载，Vite `build` PASS（[FRONTEND_ACCEPTANCE_REPORT.md](./FRONTEND_ACCEPTANCE_REPORT.md)） |
| **前端真实浏览器 + 真实后端 E2E 证据（E1–E5）** | **5/5 PASS** | `d72d903` | 真实浏览器（`127.0.0.1:5173`）+ 真实后端（`127.0.0.1:3001`、`qwen-plus-2025-12-01`、真实 SQLite、0 Mock），含刷新持久化实拍截图（[FRONTEND_E2E_EVIDENCE_REPORT.md](./FRONTEND_E2E_EVIDENCE_REPORT.md)） |
| **全仓 `npm.cmd run typecheck`** | **0 errors** | `d72d903` | `@ai-video-studio/backend` + `@ai-video-studio/frontend` |
| **冻结核心层 diff** | **`0`** | 全程 | Phase 1–6B / Content Direction v1.2 / GoalFitEvaluator v1.0 / Content Design v1.1 / Content Plan v1 / OpenFilm / Packaging / Copy 零修改 |

---

## 三、未决事项留档（Deferred Items — 不在本轮实现）

1. **`partial_fit = keep` 语义**：延续 `Content Direction v1.2` 冻结约定，维持 `V1 SEMANTICS / PENDING REAL-WORLD VALIDATION`，待真实生产数据积累后另立阶段评估。
2. **决策历史分页与高级筛选**：当前项目级 Runs 列表按时间倒序全量返回，满足 v1 使用需求；海量历史场景的游标分页/按目标筛选留待后续需求驱动。
3. **跨 Run 聚合分析与真实业务转化回流**：本版仅提供单项目只读决策历史与单源 Content Plan 绑定，不引入预测分数或自动反馈闭环。
