# Distribution Goal Integration — Architecture Design v1

基线 74cfcd2。只做架构设计，不写实现代码，不改冻结文件/Contract/schema/Winner规则。

调查：DistributionGoal 现有定义、输入来源、Goal-Fit 输入、Selector 影响、Baseline 区分、隐式推断。提供文件路径和函数证据。

设计：targetAudienceStage / primaryObjective / desiredViewerAction 字段规范、缺失/未知处理、目标修改与历史决策、Baseline 行为、兼容迁移、测试矩阵。

比较三种方案：A 显式输入 Content Direction；B 项目级上下文；C 每次决策快照。推荐一种并说明理由。

输出 docs/distribution_goal_integration_v1/DESIGN_REPORT.md，状态 DESIGN COMPLETE / PENDING XIAOYU ARCHITECTURE APPROVAL，不标记 FROZEN，完成后停止等待审批。
