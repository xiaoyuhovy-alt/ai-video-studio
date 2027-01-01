# Content Direction v1.2 Implementation & Migration Report

- **审批依据**：`tasks/2026-12-31-content-direction-v1-2.md`（小雨总已批准升级方向）
- **当前状态**：**`PASS / FROZEN 🔒`**（依据 `tasks/2026-12-31-freeze-approved.md`，小雨总 2026-12-31 正式批准；归档包见 [CONTENT_DIRECTION_V1_2_FREEZE_PACKAGE.md](./CONTENT_DIRECTION_V1_2_FREEZE_PACKAGE.md)）
- **变更范围**：仅限 `backend/src/contentDirector/contentDirectionSelector.ts` 与 `backend/src/contentDirector/contentDirectionTypes.ts`（`schemaVersion: 'content_direction_poc_v1_2'`）；其余无关冻结层 diff = `0`。

---

## 一、核心升级点（v1.1 → v1.2）

1. **LLM 只评价、程序唯一决策**：
   - `systemPrompt` 移除 `winnerSelection` 输出要求，明确禁止 LLM 输出任何 Winner 指令或排序字段；
   - 移除 `baselineWinnerSelection` 双轨分支，唯一程序 Selector `selectWinnerFromEvaluations()` 统一接管 Baseline 与 Goal-Fit Enabled 两种模式。
2. **`Case 3` `PATH_4_CONTENT_DESIGN` 严格条件**：
   - 仅当零补拍可行池（`viableZero`）为空时，`PATH_4` 满足以下任一分支方可胜出：
     - 分支 1：`applicable && effectiveReward === 'high' && (low_reshoot | medium_reshoot) && goalFit !== 'mismatch'`
     - 分支 2（严格 Case 3 边界）：`applicable && effectiveReward >= 'medium' && evidenceConfidence === 'high' && executionCost === 'low_reshoot' && outcomeUncertainty === 'low' && goalFit !== 'mismatch'`
3. **统一 `runnerUp` 定义**：
   - `orderedViable = [...viableZero, ...(isViablePath4(path4) ? [path4] : [])]`；
   - `winner = orderedViable[0]`（空则 `PATH_5_ABORT`），`runnerUp = orderedViable[1]?.pathId ?? null`（严格为同规则下一个可行候选）。
4. **`normalizePathEvaluations` 严格校验**：
   - 非法 `pathId` 抛错（不默认 `PATH_5_ABORT`）；
   - `applicable` 强制严格布尔值 `typeof === 'boolean'`（禁止 `Boolean()` 宽松转换）；
   - 重复 `pathId` 抛错（不覆盖）；
   - 缺失任意 5 路径之一抛错（不自动补默认）；
   - 枚举字段严格校验；
   - 保留 11 字段白名单剥离 `FORBIDDEN_LLM_WINNER_DIRECTIVE_KEYS` 并规范为 `ALL_PATHS` 固定顺序。

---

## 二、旧版 v1.1 冻结 5 案例逐字段迁移对照（5/5 Winner 100% 一致）

原始结果：`docs/goal_fit_absorption_v1_0/content_direction_v1_2_verification.json`

| 案例 | v1.1 Winner | v1.2 Winner | v1.1 runnerUp | v1.2 runnerUp（同规则下一可行候选） | v1.1 Upgrade | v1.2 Upgrade | Abort 一致 | 8/8 护栏 | Disabled=Omitted |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :---: | :---: | :---: |
| `case1_pet_complete_5shots` | `PATH_2_COMPOSITE` | `PATH_2_COMPOSITE` | `PATH_1_ATOMIC` | `PATH_1_ATOMIC` | `PATH_4` | `PATH_4` | ✅ | ✅ | ✅ |
| `case2_carport_complete_with_hc` | `PATH_3_HC_COMPOSITE` | `PATH_3_HC_COMPOSITE` | `PATH_1_ATOMIC` | `PATH_1_ATOMIC` | `PATH_4` | `PATH_4` | ✅ | ✅ | ✅ |
| `case3_carport_low_value_display_only` | `PATH_4_CONTENT_DESIGN` | `PATH_4_CONTENT_DESIGN` | `PATH_1_ATOMIC` | `null`（`PATH_1` 为 `low` 不可行） | `null` | `null` | ✅ | ✅ | ✅ |
| `case4_strong_atomic_vs_weak_composite` | `PATH_1_ATOMIC` | `PATH_1_ATOMIC` | `PATH_2_COMPOSITE` | `null`（`PATH_2` 为 `low`、`PATH_4` 为 `high_reshoot` 均不可行） | `PATH_4` | `PATH_4` | ✅ | ✅ | ✅ |
| `case5_all_paths_weak_abort` | `PATH_5_ABORT` | `PATH_5_ABORT` | `null` | `null` | `null` | `null` | ✅ | ✅ | ✅ |

---

## 三、Case 3 边界矩阵（8/8 PASS）

| 用例 | 单变量条件 | 预期 Winner | 实测 Winner | 预期 runnerUp | 实测 runnerUp | 结果 |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| `C3_0_ExactPass` | 6 条件全满足 + `viableZero=[]` | `PATH_4_CONTENT_DESIGN` | `PATH_4_CONTENT_DESIGN` | `null` | `null` | PASS |
| `C3_1_NotApplicable` | `applicable=false` | `PATH_5_ABORT` | `PATH_5_ABORT` | `null` | `null` | PASS |
| `C3_2_RewardLow` | `contentReward=low` | `PATH_5_ABORT` | `PATH_5_ABORT` | `null` | `null` | PASS |
| `C3_3_ConfidenceMedium` | `evidenceConfidence=medium` | `PATH_5_ABORT` | `PATH_5_ABORT` | `null` | `null` | PASS |
| `C3_4_CostMediumReshoot` | `executionCost=medium_reshoot` | `PATH_5_ABORT` | `PATH_5_ABORT` | `null` | `null` | PASS |
| `C3_5_UncertaintyMedium` | `outcomeUncertainty=medium` | `PATH_5_ABORT` | `PATH_5_ABORT` | `null` | `null` | PASS |
| `C3_6_GoalFitMismatch` | `goalFit=mismatch` | `PATH_5_ABORT` | `PATH_5_ABORT` | `null` | `null` | PASS |
| `C3_7_ViableZeroNonEmpty` | `PATH_1` 进入 `viableZero` | `PATH_1_ATOMIC` | `PATH_1_ATOMIC` | `PATH_4_CONTENT_DESIGN` | `PATH_4_CONTENT_DESIGN` | PASS |

---

## 四、`normalizePathEvaluations` 严格校验矩阵（7/7 PASS）

- `N1_IllegalPathId_NoDefaultAbort`：非法 `pathId` 抛 `Invalid pathId`（不默认 `PATH_5_ABORT`）✅
- `N2_ApplicableStringFalse_NoBooleanCoercion`：`applicable: "false"` 抛 `expected strict boolean` ✅
- `N3_ApplicableNumberOne_NoBooleanCoercion`：`applicable: 1` 抛 `expected strict boolean` ✅
- `N4_DuplicatePathId_NoOverwrite`：重复 `pathId` 抛 `Duplicate pathId` ✅
- `N5_MissingPath_NoAutoFillDefault`：缺失路径抛 `Missing required pathEvaluations` ✅
- `N6_InvalidEnum_NoSilentFallback`：非法枚举抛 `Invalid contentReward` ✅
- `N7_LLM_Isolation`：合法 5 路径倒序 + 注入 `recommendedWinner / priority / rank / totalScore` → 剥离全部禁用字段、规范为 `ALL_PATHS` 顺序，Selector 选出 `PATH_1_ATOMIC`（`runnerUp=PATH_4_CONTENT_DESIGN`）✅

---

## 五、全量回归与工程验收

- **A–L + `internal_brand` P/Q（经唯一正式入口 `runContentDirectionSelectionPoc()`）**：14/14 PASS
- **M / N / O**：3/3 PASS（Case N 证明 `preEvaluatedPaths` 规范化输入后的程序决策三次字节级确定性）
- **Integration Tests 1–3**：3/3 PASS
- **Projected Audience Value 三处保留 & Evidence Governance & Evaluator 防越权**：PASS
- **`partial_fit` 定版标注**：`aligned=keep`、`partial_fit=keep`、`mismatch=downgrade_to_low`（`V1 SEMANTICS / PENDING REAL-WORLD VALIDATION`）
- **全仓 `npm.cmd run typecheck`**：`0 errors`（backend + frontend）
- **冻结状态**：**NOT FROZEN — 待小雨总重新审查并单独批准 FROZEN**。
