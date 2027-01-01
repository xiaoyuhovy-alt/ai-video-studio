# Distribution Goal 设计补充

小雨批准方案 C 方向。按 GPT 评审补充设计报告，暂不进实现：

- Run 输入快照完整性：素材版本、完整输入、Selector 与 Contract 版本、模型版本
- 草稿与 Run 关系写死
- 不可变边界：修正建新 Run、并发幂等、删除归档
- Content Plan 单一来源 Run 绑定
- 开关矛盾：null+启用 Goal-Fit 应 400；完整目标+显式关闭走 Baseline 保留快照；goalSource 后端生成
- 测试补 T10-T18

更新 DESIGN_REPORT.md 后停止，等小雨批准完整 Contract。
