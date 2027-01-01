# Distribution Goal 后端验收补证与 P0 边界核查报告

- **基线提交**：`8a6e34b`
- **任务依据**：`tasks/2027-01-01-distribution-goal-backend-evidence.md`
- **当前状态**：**`BACKEND PASS / PAUSED FOR FRONTEND APPROVAL`**（**NOT FROZEN**；未改动前端；所有冻结核心层 diff = `0`）
- **新增测试代码与原始结果**：
  - 测试代码：`backend/scripts/distribution_goal_evidence/cross_process_worker.ts`、`backend/scripts/distribution_goal_evidence/run_p0_evidence_suite.ts`
  - 原始结果：`docs/distribution_goal_integration_v1/backend_p0_evidence_results.json`

---

## 一、本轮针对性加固说明（`8a6e34b` 之上最小必要修正）

1. **跨进程 SQLite 锁等待与 `UNIQUE` 冲突精确转换**：
   - `backend/src/db/database.ts`：新增 `PRAGMA busy_timeout = 5000;`（配合 `WAL` 模式），避免双进程并发写直接抛 `SQLITE_BUSY`。
   - `backend/src/distributionGoal/contentDirectionRunService.ts`：
     - `isSqliteUniqueError()` 同时识别 SQLite `errcode 2067 / 1555` 与 `UNIQUE constraint failed` 文本；
     - `executeAndPersist()` 在捕获 `UNIQUE` 冲突后执行 `findRunByIdempotencyKey(projectId, idempotencyKey)`：
       - `raced.requestPayloadHash === requestPayloadHash` → 准确返回 `{ run: raced, idempotentReplay: true }`（路由层返回 **HTTP 200** + 相同 `runId`，不再误返 `201`）；
       - `raced.requestPayloadHash !== requestPayloadHash` → 稳定抛出 `DistributionGoalHttpError(409, 'IDEMPOTENCY_KEY_CONFLICT', ...)`（路由层返回 **HTTP 409**，绝不抛 500 / 原始 SQLite 异常）。
2. **旧库删除保护与 `BEGIN IMMEDIATE` 事务串行化**：
   - `backend/src/distributionGoal/contentDirectionRunRepo.ts`：
     - `hardDeleteContentDirectionRun()` 包裹在 `BEGIN IMMEDIATE ... COMMIT` 事务中，立即获取 SQLite `RESERVED` 写锁，使 `countContentPlansByRun`、`countChildRuns` 与 `DELETE` 原子串行化，彻底消除检查与删除之间的竞态；
     - `insertContentDirectionRun()` 同样包裹在 `BEGIN IMMEDIATE ... COMMIT` 事务中，在 `INSERT` 前校验 `parentRunId` 仍存在（若父 Run 已被先提交的并发删除移除，立即抛 `400 PARENT_RUN_NOT_FOUND`）。
3. **完整 Prompt 哈希（`systemPrompt + dynamic userPayload`）**：
   - `backend/src/distributionGoal/contentDirectionRunService.ts`：新增 `computeActualFullStage1PromptHash(directionInput)`，对从冻结 `contentDirectionSelector.ts` 解析出的实际 `systemPrompt` 与动态拼接的 `userPayload`（`caseId / domainLabel / existingFactsSummary / humanContext / candidatesByPath`）联合计算 SHA-256，纳入动态输入变化，同时冻结 `contentDirectionSelector.ts` 保持 diff = `0`。

---

## 二、真实双进程 / 旧库 / 追溯补证结果（`E1–E5`：5/5 PASS）

| 编号 | 测试项 | 并发方式 / 场景 | 预期结果 | 实测结果 | 状态 |
| :--- | :--- | :--- | :--- | :--- | :---: |
| **E1** | 跨进程同幂等键 + 同 Payload 并发 | 2 个独立 OS Node 进程（`pid=10420`、`pid=20600`）共享同一 WAL SQLite | 库内 1 条 Run，两进程返回相同 `runId`，一个 `201` + 一个 `200` replay | `dbRows=1`, 相同 `runId=cdrun_381e47fe-...`, `statuses=[200, 201]` | **PASS** |
| **E2** | 跨进程同幂等键 + 不同 Payload 并发 | 2 个独立 OS Node 进程（`pid=24044`、`pid=26996`）共享同一 WAL SQLite | 库内 1 条 Run，一个 `201` + 一个 `409 IDEMPOTENCY_KEY_CONFLICT`（绝非 500） | `dbRows=1`, `w1=409/IDEMPOTENCY_KEY_CONFLICT`, `w2=201/OK` | **PASS** |
| **E3** | 旧库（`505a561` `ON DELETE SET NULL`）父 Run 删除保护 | 旧 Schema SQLite + `BEGIN IMMEDIATE` 校验 | 返回 `409 RUN_HAS_CHILD_RUNS`，子 Run `parent_run_id` 不被清空 | `status=409/RUN_HAS_CHILD_RUNS`, `childParentPreserved=true` | **PASS** |
| **E4** | 旧库跨进程并发：创建子 Run vs 删除父 Run | 2 个独立 OS Node 进程（`pid=17516`、`pid=3228`）`BEGIN IMMEDIATE` 串行化 | 0 孤儿/0 清空血缘：`child=201 & del=409` 或 `del=200 & child=400` | `child=201/OK`, `del=409/RUN_HAS_CHILD_RUNS`, `parentExists=true`, `orphans=0` | **PASS** |
| **E5** | 完整 Prompt Hash + 真实 `modelParams` + 诚实 `codeRevision` | 对照冻结 `contentDirectionSelector.ts` 验证动态拼接 | `hashA === sha256(system+userA)`、`hashA !== hashB`、`modelParams` 与配置一致、无伪造 commit | `exactFullMatch=true`, `dynamicDiff=true`, `model=qwen-plus-2025-12-01`, `temp=0.15`, `maxTokens=4200`, `rev=unavailable:no_git_commit_env_or_repo` | **PASS** |

---

## 三、全量回归与工程验收
- **P0 跨进程与追溯补证 `E1–E5`**：**5/5 PASS**
- **定点修复测试 `F1–F8`**：**8/8 PASS**
- **后端契约验收 `T1–T18`**：**18/18 PASS**
- **Content Direction v1.2 + Goal-Fit A–Q 回归**：**全过**
- **全仓 `npm.cmd run typecheck`**（backend + frontend）：**`0 errors`**
- **冻结核心层 diff**：**`0`**（前端 diff = `0`）

---

## 四、生产部署进程模型与 `GIT_COMMIT_SHA` 注入要求
1. **生产部署进程模型**：
   - **推荐模型**：单机单 Node 进程 + 本地 SQLite（WAL + `busy_timeout=5000`），由进程内单飞锁 `inFlightIdempotentRuns` 保证零重复 LLM 调用；
   - **跨进程容错**：如单机偶发双进程/滚动重启共享同一 SQLite，已由 `UNIQUE(project_id, idempotency_key)` + `BEGIN IMMEDIATE` 事务保证数据零重复、血缘零破坏、冲突稳定返回 `409`（注：跨进程并发在到达 `INSERT` 前各自可能触发一次 LLM 调用，但落库与返回严格幂等；如未来迁移到多机集群部署，须切换至 PostgreSQL + 分布式单飞锁）。
2. **`GIT_COMMIT_SHA` 注入要求**：
   - 生产启动脚本 / CI 构建镜像时必须显式注入环境变量 `GIT_COMMIT_SHA=<full-commit-sha>`（或保留 `.git/HEAD`），否则系统将按诚实原则记录 `unavailable:no_git_commit_env_or_repo`，绝不伪造版本号。
