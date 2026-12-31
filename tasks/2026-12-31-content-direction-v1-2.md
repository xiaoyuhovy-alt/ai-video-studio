# Content Direction v1.2 Implementation & Migration（小雨总已批准，2026-12-31）

批准内容：Content Direction 从「LLM 同时评价并选 Winner」升级为「LLM 只评价、程序决策」。
约束：唯一程序 Selector 接管 Baseline 与 Goal-Fit 两种模式；Case 3 PATH_4 条件写严（applicable、>=medium、high confidence、low_reshoot、low uncertainty、非 mismatch，零补拍池为空）；runnerUp 定义为同规则下一个可行候选；冻结前旧版 5 案例逐字段迁移对照 + Case 3 边界矩阵；normalizePathEvaluations 严格校验（非法 pathId 不默认 ABORT、禁止 Boolean() 宽松转换、重复不覆盖、缺失不自动补默认）。
实施后重新审查，FROZEN 由小雨总单独批准，不得自行标记。
