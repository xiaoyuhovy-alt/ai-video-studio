# Distribution Goal Integration v1 — Frontend Acceptance Report

- **审批依据**：`tasks/2027-01-01-distribution-goal-frontend.md`（小雨总在 BACKEND PASS 后批准启动前端开发）
- **当前状态**：**`FRONTEND IMPLEMENTED & BUILD/TYPECHECK PASS / PENDING FINAL REVIEW (NOT FROZEN)`**
- **范围与冻结边界**：
  - 仅新增/改动前端文件，**后端与所有冻结核心层 diff = `0`**（Phase 1–6B、OpenFilm Integration/Packaging、Viewer-Facing Copy v1.1、Human Context、Opportunity Synthesis、Content Design v1.1、Content Direction v1.2 + GoalFitEvaluator v1.0、Content Plan v1 全部零改动）；
  - **未自行标记 `FROZEN`**（最终冻结由小雨总另行批准）。

---

## 一、前端交付模块
1. **类型与枚举常量**（`frontend/src/types/distributionGoal.ts`）：
   - 严格对齐 `DistributionGoalV0` 三字段枚举（`targetAudienceStage` 5 枚举、`primaryObjective` 6 枚举、`desiredViewerAction` 7 枚举）与后端 `ContentDirectionRunView` / `ContentPlanWithRunTraceView` 响应类型；
   - `GOAL_SOURCE_LABELS` 明确标注 `matches_project_draft` 为「内容匹配项目草稿（仅表字段一致）」。
2. **API 客户端**（`frontend/src/api/distributionGoalApi.ts`）：
   - 完整对接后端 7 个端点（`GET/PUT distribution-goal-draft`、`GET/POST content-direction/runs`、`POST archive`、`DELETE run`、`POST content-plans`），自动携带 `Idempotency-Key` 并结构化透传 `400 / 409` 错误码（如 `GOAL_FIT_REQUIRES_DISTRIBUTION_GOAL`、`RUN_REFERENCED_BY_CONTENT_PLAN`、`RUN_HAS_CHILD_RUNS`、`IDEMPOTENCY_KEY_CONFLICT`）。
3. **发布目标与不可变决策快照抽屉**（`frontend/src/components/DistributionGoalDrawer.tsx`，挂载于 `frontend/src/pages/ProjectPage.tsx` 顶部「发布目标」入口）：
   - **项目默认草稿区**：明确提示「仅用于表单预填，永不自动生效；修改草稿不影响历史决策」，支持保存/清空草稿及一键填入本次表单；
   - **显式 3 模式决策表单（严格对齐真值表）**：
     1. `暂不确定 / Baseline` → 显式提交 `{ distributionGoal: null, goalFitEnabled: false }`（绝不从 `Project.purpose` 推断）；
     2. `设定目标 + 启用 Goal-Fit` → 3 字段全部必填（部分填写不可提交），且 UI 显式说明 `desiredViewerAction` 仅为结果约束、绝不独立加分；
     3. `记录目标 · 关闭 Goal-Fit` → 3 字段全部必填，走 Baseline 决策并完整保留目标快照以便对照；
     - 前端绝不伪造/提交 `goalSource`（完全由后端权威生成）。
   - **不可变历史决策列表与操作**：
     - 展示 `winnerPath`、`goalFitEnabled`、`goalSource`、`distributionGoalSnapshot`、`parentRunId` 血缘、展开查看每条 Path 的 `goalFit / reasonCode / rewardAdjustment / 尚未发生条件性提案` 及 `selectorVersion / stage1Model / assetSetHash / codeRevision` 追溯信息；
     - 支持「基于此修正新建（带 `parentRunId`）」、「绑定 Content Plan（单一来源 `sourceRunId`）」、「软归档（含显示已归档开关）」、「删除（完整透传 `409` 保护提示）」。

---

## 二、工程验收结果
- **全仓 `npm.cmd run typecheck`**（`@ai-video-studio/backend` + `@ai-video-studio/frontend`）：**`0 errors`**
- **前端生产构建 `npm.cmd --prefix frontend run build`**（Vite）：**PASS**
- **后端与所有冻结核心层 diff**：**`0`**

现等待评审，最终 `FROZEN` 由小雨总另行批准。
