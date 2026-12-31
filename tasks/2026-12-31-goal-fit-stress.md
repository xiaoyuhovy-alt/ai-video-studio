# Goal-Fit 压力测试任务单 v0.1（GPT 出，2026-12-31）

目标：验证 Distribution Goal × Audience Value Fit 是否稳定、可解释、可泛化。
禁止：改 backend/、Frozen 层、正式 selector、Winner Contract；引入 LLM/随机/新总分公式；直接合并 Shadow Selector。
允许：scratch/ 实验文件、复用 frozen selector、JSON 报告、全仓 typecheck。
原则：单变量（只改 DistributionGoalV0）；不硬编码 Winner；保留 PATH_5_ABORT；不泄漏未来事实。
15 Case A-O 见控制台群任务单。输出 scratch/content-director-v1/goal_fit_stress_poc/ 下 json+md 报告，回答 Q1-Q5。验收 backend/frozen diff=0，typecheck 0 errors。全部 PASS 才建议正式吸收。
