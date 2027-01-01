# AI Video Studio — 当前项目进度与模块冻结状态

> 最后更新：2026-12-31

## 一、已冻结基线（FROZEN — 零越权修改）

| 模块 / 阶段 | 状态 | 核心能力与验收结果 |
| :--- | :---: | :--- |
| **Phase 1–2** | `CLOSED / FROZEN 🔒` | 项目 CRUD、720p/30fps 代理归一化、镜头切分、4fps 运动特征、Vision 分析与调试页 |
| **Phase 3A / 3B v1.1** | `CLOSED / FROZEN 🔒` | EditPlan → 确定性 FFmpeg 编译、旋转构图修复（黑边归零）、结构化 `cropBottomPct` 水印裁切、字节级可复现 |
| **Phase 4A / 4B-1 / 4B-2** | `CLOSED / FROZEN 🔒` | BGM 节奏分析、有限幅度切点节拍对齐、双轨混音、MusicIntent + Matcher、Epidemic Sound 真实 API POC |
| **Phase 5 Content Intelligence** | `PASS / FROZEN 🔒` | 客观素材理解、L0–L4 证据边界、Contact Sheet 零泄漏、跨场景候选资格修复（Pet 回归 PASS） |
| **Phase 6A Content Strategy** | `PASS / FROZEN 🔒` | 车棚 + 美妆双样本验收通过、100% 证据可追溯、CTA 分流、零未实测时间/工程结论 |
| **Phase 6B Edit Director v1** | `PASS / FROZEN 🔒` | Strategy-Bound 选镜与区间、零抖动区间、零重叠跨 Beat 复用、`sufficientForTarget=false` 诚实报缺 |
| **Calibration Contract v1.1** | `PASS / FROZEN 🔒` | 跨三行业（车棚 / 美妆 / 宠物）E2E-3A/3B/3C 真人成片校准沉淀 |
| **OpenFilm Integration v1** | `PASS / FROZEN 🔒` | `EditPlan → film.html → MP4` 零时间漂移、100% 可追溯，车棚 + 宠物双实片 PASS |
| **OpenFilm Visual Packaging v1-A.1** | `PASS / FROZEN 🔒` | Shot-Scoped 内容绑定、不可变文本弹性排版、12/12 机检 + 真人实片 PASS |
| **Viewer-Facing Copy v1.1** | `Grounding Gate PASS` | `segment_grounding_integrity` + `purpose_is_not_evidence`、OpenFilm Real POC 与 Pet 人工导演 A/B 验证完成 |
| **Opportunity Synthesis** | `POC VALIDATED 🔒` | 真涌现 vs 伪组合判别（Pet 真涌现 + 双负样本拒绝 + Carport 无 HC 拒绝） |
| **Human Context Layer** | `ARCHITECTURE VALIDATED 🔒` | `L2_HUMAN_ATTESTED` 画面外真实事实注入（Carport 单变量 A/B 验证解锁 `multi_proof` 且拒绝超范围外推） |
| **Content Design v1.1** | `PASS / FROZEN 🔒` | 低价值素材主动设计真实可执行拍摄事件；A–J 10/10 护栏闭环（1:1 Hypothesis、禁预写结果/假身份/无来源数字/未来反馈） |
| **Content Direction v1.2 + GoalFitEvaluator v1.0** | `PASS / FROZEN 🔒` | 依据 `tasks/2026-12-31-freeze-approved.md`（小雨总 2026-12-31 批准）正式封版：LLM 只评价、唯一程序 Selector 统一接管 Baseline 与 Goal-Fit、Case 3 边界 8/8、严格校验 7/7、旧版 5 案例迁移 5/5、A–Q 14/14、M/N/O 3/3、Integration 3/3、typecheck 0 errors；`partial_fit=keep` 留档 `V1 SEMANTICS / PENDING REAL-WORLD VALIDATION`。详见 [CONTENT_DIRECTION_V1_2_FREEZE_PACKAGE.md](./docs/goal_fit_absorption_v1_0/CONTENT_DIRECTION_V1_2_FREEZE_PACKAGE.md) |
| **Content Plan / Handoff Contract v1** | `PASS / FROZEN 🔒` | 确定性决策解释与安全交接层（Path 4 严格停在 Capture Task、Path 5 严格 STOPPED、Guardrails A–F 6/6 PASS） |

---

## 二、正在验证中的前沿研究层（NOT YET FROZEN）

| 模块 | 当前状态 | 已验证结论 | 下一步 |
| :--- | :---: | :--- | :--- |
| **Audience Value Validation v0** | `PASS / POC VALIDATED / NOT FROZEN` | 零 LLM、6 维确定性诊断（Relevance / Reward / Scarcity / Density / Curiosity / EntryPoint），反直觉验证 `Content Value High ≠ Audience Value High` | 不单独建层，维持 POC 验证态 |
| **Distribution Goal Integration v1** | `DESIGN REVISED / PENDING XIAOYU FULL CONTRACT APPROVAL` | v1.1.1 终版设计完成（零代码改动、冻结层 diff = 0）：补齐方案 C 完整不可变 Run 快照（含 `prompt_version`/`prompt_hash`/`model_params_json`/`code_revision`，明确为「完整审计与输入追溯」而非承诺 LLM 确定性重放）、`goalSource` 归因修正为 `matches_project_draft`（仅表内容匹配）、草稿与 Run 严格边界、不可变/并发幂等/归档删除保护、Content Plan 单一来源绑定、开关矛盾真值表与 `T1–T18` 测试矩阵。详见 [docs/distribution_goal_integration_v1/DESIGN_REPORT.md](./docs/distribution_goal_integration_v1/DESIGN_REPORT.md) | 停止等待小雨总批准完整 Contract，暂不启动实现、不标记 `FROZEN` |

---

## 三、目录结构速览
- `backend/src/ai/` — Vision & Director 客户端与分析器
- `backend/src/audio/` — BGM 节拍分析与 BeatAligner
- `backend/src/music/` — MusicIntent、Matcher、Epidemic Sound Provider
- `backend/src/intelligence/` — Phase 5 Content Intelligence
- `backend/src/strategy/` — Phase 6A Content Strategy
- `backend/src/editDirector/` — Phase 6B Edit Director
- `backend/src/copy/` — Viewer-Facing Copy v1.1
- `backend/src/openfilm/` — OpenFilm Integration v1 & Visual Packaging v1-A.1
- `backend/src/contentDirector/` — Content Director Intelligence / Synthesis / Content Design v1.1 / Content Direction / Content Plan v1 / Audience Value Validation v0
- `backend/src/render/` — Phase 3B Deterministic FFmpeg Compiler
- `frontend/` — React 19 + Vite Web 工作台
- `shared/` — 前后端共享 TypeScript 类型
- `docs/` — 各阶段 Contract、设计文档与验收报告
