# Distribution Goal Integration v1 — Backend Acceptance Fix Report

- **基线提交**：`505a561`
- **任务依据**：`tasks/2027-01-01-distribution-goal-backend-fix.md`（GPT 评审 4 项定点修复 + 1 项同项目外键增强）
- **当前状态**：**`PAUSED FOR REVIEW / NOT FROZEN`**（未启动前端开发，未标记 `FROZEN`，等待小雨总下一步审批）
- **冻结核心层 diff**：**`0`**（未修改 `DistributionGoal` 三字段及枚举、未修改 `Content Direction v1.2` Selector、未修改 `GoalFitEvaluator v1.0`、未修改 `partial_fit=keep`、未修改 Phase 6A 或任何冻结 Contract）

---

## 一、四项定点修复与同项目约束增强

### 1. P0：幂等并发（消除先查后插竞态 + 补全 Hash 维度）
- **代码位置**：`backend/src/distributionGoal/contentDirectionRunService.ts`、`backend/src/routes/contentDirectionRuns.ts`
- **修复内容**：
  - 引入进程内单飞协调器 `inFlightIdempotentRuns`（以 `projectId::idempotencyKey` 为键）+ SQLite `UNIQUE(project_id, idempotency_key)` 捕获兜底：
    - 并发相同键 + 相同规范化输入：复用同一执行 Promise，0 重复执行，返回相同 `runId`（主请求 `idempotentReplay=false`，并发复用返回 `idempotentReplay=true`）；
    - 并发相同键 + 不同规范化输入：直接抛出 **HTTP 409 `IDEMPOTENCY_KEY_CONFLICT`**。
  - `requestPayloadHash` 补全全部影响决策输入字段，显式纳入规范化后的 `sourceKind` 与 `syntheticNote`，并在路由层透传这两个字段。

### 2. P0：Run 血缘与删除保护（消除 `ON DELETE SET NULL` 与不可变触发器冲突）
- **代码位置**：`backend/src/db/database.ts`、`backend/src/distributionGoal/contentDirectionRunRepo.ts`
- **修复内容**：
  - `content_direction_runs.parent_run_id` 外键改为 `ON DELETE RESTRICT`（新建库生效）；
  - `hardDeleteContentDirectionRun()` 在删除前显式检查 `countChildRuns(runId) > 0`，存在子 Run 时直接拒绝并返回 **HTTP 409 `RUN_HAS_CHILD_RUNS`**（兼容已存在旧库），绝不静默清空历史 `parentRunId`；
  - 保留 `deleteProject()` 整项目叶节点优先清理能力；
  - **非阻塞增强落地**：`content_direction_runs` 增加 `UNIQUE(project_id, id)`，`content_plan_records` 增加同项目复合外键 `FOREIGN KEY (project_id, source_run_id) REFERENCES content_direction_runs(project_id, id) ON DELETE RESTRICT`。

### 3. P1：素材版本快照（按 Contract 使用 `updatedAt` 且分析开始时固定）
- **代码位置**：`backend/src/db/database.ts`、`backend/src/distributionGoal/contentDirectionRunRepo.ts`、`backend/src/distributionGoal/contentDirectionRunService.ts`
- **修复内容**：
  - `assets` 表增量补充 `updated_at TEXT` 列；
  - `captureProjectAssetSnapshot(projectId)` 使用 `COALESCE(updated_at, analyzed_at, created_at)` 采集有序 `(assetId, contentHash, updatedAt)`；
  - 在 `createContentDirectionRun()` 执行最开始固定素材快照并计算 `assetSetHash`，后续分析与落库统一使用该份初始快照，分析期间素材更新不会污染本次 Run 的版本锚点。

### 4. P1：版本追溯真实化（零伪造 Commit / 真实 Prompt 内容哈希 / 真实模型配置）
- **代码位置**：`backend/src/distributionGoal/contentDirectionRunService.ts`
- **修复内容**：
  - `resolveActualCodeRevision()`：移除伪造回退值 `'74cfcd2+dg-v1-backend'`；仅读取 `GIT_COMMIT_SHA` / `COMMIT_SHA` 环境变量或 `.git/HEAD`，无法取得时明确记录 `'unavailable:no_git_commit_env_or_repo'`；
  - `inspectActualStage1ExecutionMetadata()`：在不修改冻结文件 `contentDirectionSelector.ts` 的前提下，直接读取其真实 `systemPrompt` 内容计算 SHA-256（不再对版本字符串计算哈希），并提取真实 `temperature`、`maxTokens` 与 `getActiveOpenAIConfig().directorModel`。

---

## 二、全量测试验收结果

| 测试套件 | 结果 | 原始结果文件 |
| :--- | :---: | :--- |
| **新增定点修复测试 `F1–F8`**（并发相同/不同幂等键、`sourceKind`/`syntheticNote` 哈希、父 Run 拒删 409、分析中素材更新快照不变、真实 Prompt Hash / Code Revision / Model Params） | **8/8 PASS** | [backend_fix_tests_results.json](./backend_fix_tests_results.json) |
| **原后端验收 `T1–T18`**（真实 Express 路由 + SQLite） | **18/18 PASS** | [backend_t1_t18_results.json](./backend_t1_t18_results.json) |
| **Content Direction v1.2 回归**（5 案例迁移 + Case 3 8/8 + 严格校验 7/7） | **PASS** | `docs/goal_fit_absorption_v1_0/content_direction_v1_2_verification.json` |
| **Goal-Fit 决策链回归**（A–L + P/Q 14/14 + M/N/O 3/3 + Integration 1–3） | **PASS** | `docs/goal_fit_absorption_v1_0/absorption_regression_results.json` |
| **全仓 `npm.cmd run typecheck`**（backend + frontend） | **0 errors** | — |
| **冻结核心层 diff** | **`0`** | — |

---

## 三、明确的未解决问题清单（Open / Deferred Items）

1. **已存在旧 SQLite 文件的表级外键定义**：
   - `CREATE TABLE IF NOT EXISTS` 对新建库立即生效 `parent_run_id ON DELETE RESTRICT` 与 `content_plan_records(project_id, source_run_id)` 同项目复合外键；对于此前已建好表的存量本地 `.sqlite` 文件，SQLite 不支持原地 `ALTER TABLE` 修改外键。当前已通过应用层 `countChildRuns()`（返回 `409 RUN_HAS_CHILD_RUNS`）与 `getRunForProject(projectId, sourceRunId)` 保证存量库行为 100% 一致；如未来需要存量库表结构重建迁移，可另立迁移脚本。
2. **多进程部署下的跨进程单飞**：
   - 当前单机部署下 `inFlightIdempotentRuns` 消除进程内并发重复执行，SQLite `UNIQUE` 约束兜底跨进程数据一致性；若未来扩展到多实例分布式部署，需将单飞锁升级为 Redis/分布式锁。
3. **无 `.git` 运行环境的 `codeRevision` 注入**：
   - 本机未安装 `.git` 目录，未设置 `GIT_COMMIT_SHA` 时按契约诚实记录 `'unavailable:no_git_commit_env_or_repo'`；上线部署时应在启动脚本/CI 中注入 `GIT_COMMIT_SHA`。
4. **上游未决项（沿用既定路线，本轮不碰）**：
   - `partial_fit = keep` 仍为 `V1 SEMANTICS / PENDING REAL-WORLD VALIDATION`；
   - 前端表单与 UI 集成待小雨总另行审批后启动；
   - 最终 `FROZEN` 由小雨总单独批准。
