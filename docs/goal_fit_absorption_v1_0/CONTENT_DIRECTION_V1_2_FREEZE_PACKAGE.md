# Content Direction v1.2 + GoalFitEvaluator v1.0 — 正式冻结归档包（Freeze Package）

- **冻结基准提交**：`12d48f6`（代码零改动收尾）
- **GPT 评审结论**：`READY FOR FREEZE`（`tasks/2026-12-31-content-direction-v1-2-freeze-preparation.md`）
- **小雨总正式批准**：**`PASS / FROZEN 🔒`**（依据 `tasks/2026-12-31-freeze-approved.md`，2026-12-31）
- **后续动作**：依据 `tasks/2026-12-31-pause-notice.md`，本收尾归档完成后**暂停，不启动新一轮任务**，等待小雨总通知。

---

## 一、`schemaVersion` 命名核对结论

- **当前值**：`content_direction_poc_v1_2`（位于 `backend/src/contentDirector/contentDirectionTypes.ts` 与 `contentDirectionSelector.ts`）
- **核对结论**：**v1.2 冻结版保留 `content_direction_poc_v1_2`，本轮不改名。**
- **理由**：
  1. 与历史冻结基线 `content_direction_poc_v1_1` 保持命名连续性，避免在冻结收尾阶段引入无收益的 Schema 破坏性变更；
  2. 下游冻结层 `Content Plan v1` 仅消费 `ContentDirectionPocResult` 类型而不强绑定字面量，当前可零改动安全兼容；
  3. **若未来改名（例如去掉 `poc` 改为 `content_direction_v2_0`），影响面如下**（须单独走变更审批后再执行）：
     - 接口与契约文档（`contentDirectionTypes.ts`、各阶段 Contract/Report）；
     - 既有回归脚本与 JSON 产物解析逻辑（`absorption_regression_results.json`、`content_direction_v1_2_verification.json`）；
     - 运行日志字段与后续历史数据版本兼容/迁移判断。

---

## 二、全量测试与验收汇总（均经唯一正式入口 `runContentDirectionSelectionPoc()`）

| 验收项 | 结果 | 证据文件 / 说明 |
| :--- | :---: | :--- |
| **旧版 v1.1 冻结 5 案例逐字段迁移** | **5/5 PASS** | 5/5 Winner 100% 一致（含 Case 3 `PATH_4_CONTENT_DESIGN`）；`runnerUp` 统一为同规则下一可行候选；8/8 护栏全过；`disabled === omitted` 字节一致（[content_direction_v1_2_verification.json](./content_direction_v1_2_verification.json)） |
| **Case 3 严格 6 条件边界矩阵** | **8/8 PASS** | 覆盖 `applicable / >=medium / high confidence / low_reshoot / low uncertainty / !=mismatch / viableZero非空` 单变量翻转（[CONTENT_DIRECTION_V1_2_MIGRATION_REPORT.md](./CONTENT_DIRECTION_V1_2_MIGRATION_REPORT.md)） |
| **`normalizePathEvaluations` 严格校验矩阵** | **7/7 PASS** | 非法 `pathId` 不默认 ABORT、禁止 `Boolean()` 宽松转换、重复不覆盖、缺失不补默认、非法枚举抛错、LLM 隐性 Winner 字段剥离 + 规范顺序 |
| **Goal-Fit 矩阵回归（A–L + `internal_brand` P/Q）** | **14/14 PASS** | 全部经唯一正式入口 `runContentDirectionSelectionPoc()` 执行（[absorption_regression_results.json](./absorption_regression_results.json)） |
| **M / N / O 回归** | **3/3 PASS** | M（`desiredViewerAction` 不加分）、N（`preEvaluatedPaths` 规范化输入下 3x 字节级确定性）、O（`goalFitEnabled=false` 恢复 Baseline） |
| **Integration Tests 1–3** | **3/3 PASS** | INT1（同候选 Baseline `PATH_3` → Goal-Fit `PATH_4`）、INT2（唯一正式 Selector 断言 + 零 Shadow 引用 + Evaluator 防越权）、INT3（省略/`null`/`false` 三态回退字节一致） |
| **Projected Audience Value 三处保留** | **PASS** | `NOT_YET_OCCURRED_PROPOSAL` 条件属性在 Winner 说明、Upgrade 说明、`GoalFitResult`/审计输出三处完整保留 |
| **Evidence Governance & Evaluator 防越权** | **PASS** | 拦截预写结论/扩写/伪总分/越权输出 `winnerPath` |
| **全仓 `npm.cmd run typecheck`** | **0 errors** | `@ai-video-studio/backend` + `@ai-video-studio/frontend` |
| **无关 Frozen 层 diff** | **`0`** | Phase 1–6B / Human Context / Opportunity Synthesis / Content Design / Content Plan / OpenFilm / Packaging / Copy / Frontend / DB 均零改动 |

---

## 三、未决事项留档（Deferred Items — 不在本轮实现）

1. **`partial_fit = keep` 语义**：定版为 **`V1 SEMANTICS / PENDING REAL-WORLD VALIDATION`**（`aligned=keep`、`partial_fit=keep`、`mismatch=downgrade_to_low`），不新增数字分数、不制造人为降级，待真实业务数据验证。
2. **真实 LLM Stage 1 输出波动**：v1.2 的确定性承诺边界为「相同规范化输入 → 相同程序决策结果」，不承诺多次真实 LLM 调用产出完全一致的 `PathEvaluation[]`；真实 LLM 评价稳定性留待后续生产接入阶段持续观测。
3. **`DistributionGoal` 真实业务输入设计**：当前尚无正式生产 HTTP 路由传入 `distributionGoal`，其产品交互、默认策略与业务输入结构列为下一阶段独立设计，本轮暂不启动。
