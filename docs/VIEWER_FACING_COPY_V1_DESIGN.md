# Viewer-Facing Copy Layer v1 — Technical Design

> [!NOTE]
> 本技术设计文档配套 [VIEWER_FACING_COPY_V1_CONTRACT.md](file:///C:/Users/zhangpengfei/.gemini/antigravity/brain/33e48e45-4bc1-41f2-b19f-fa9869082db7/VIEWER_FACING_COPY_V1_CONTRACT.md)，当前处于 **Design Phase**（零生产代码改动）。

---

## 1. 现有冻结接口审计（6A / 6B / Packaging V1-A.1）

| 冻结模块 | 现有关键数据结构 | 审计结论（与 Copy Layer 的衔接点） |
| :--- | :--- | :--- |
| **Phase 6A** (`strategy/types.ts`) | `communicationArc`（`hook / corePromise / proofPoints[] / payoff / cta`）、`narrativeBeats[]`、`factualGovernance` | `proofPoints[]` 有明确 `shotId` 与 `factLevel`；`payoff` 无 `shotId` 绑定；`cta` 仅有 `{ type, intent }` 无 `approvedCtaText` |
| **Phase 6B** (`editDirector/types.ts`) | `selectedShots[]`（`shotId / sourceStart / sourceEnd / duration / timelineStart / timelineEnd / role / beatIndex / proofPointId / sourceMomentId / informationDeltaServed`） | 提供唯一的 Carrier Shot 真相源与时间窗真相源；Copy Layer 必须严格以 `selectedShots[]` 为载体清单 |
| **Packaging V1-A.1** (`openfilm/packaging/`) | `BuildPackagingPlanInput` 当前接收 `editPlan + compiledBase + strategy + intelligenceReport + manifestContext`，直接把内部文本原样排版渲染 | **架构洞察**：V1-A.1 的「内容不可变、只做确定性排版」原则完全正确；只要在未来实现阶段通过一个极薄的只读适配器将 `ViewerCopyPlan`（仅 `approved === true` 的 cues）映射为 V1-A.1 的输入，**无需打破 Packaging V1-A.1「0 LLM / 0 改写」的冻结原则** |

---

## 2. 模块设计与目录规划（未来 Implementation Phase 落位）

独立模块，零侵入冻结目录：
```text
backend/src/copy/
  ├── types.ts                # ViewerCopyPlan, ViewerCopyCue, ViewerCopyAuditReport
  ├── copyCandidateCollector.ts # 100% 确定性：从冻结 6A/6B/Phase5 收集每个 Shot 合法绑定的源文本（先验过滤 NO_VALID_SHOT_BINDING / SHORT_SHOT / CTA_NOT_APPROVED）
  ├── viewerCopyTranslator.ts   # 受控单次转译器：把合法源文本转译为观众短句 + 判定 NO_INFORMATION_GAIN（严守 L0-L3，不接触未授权 Shot）
  └── viewerCopyAuditor.ts      # 100% 确定性 11 项硬审计（拦住任何语义漂移、L4、越权、绑定错位）
```

---

## 3. 两阶段安全流水线设计

### Stage 1：确定性候选与绑定收集（0 LLM）
对 `editPlan.selectedShots[]` 逐镜执行：
1. 若 `shot.duration < 1.2s` → 直接标记 `skipped`（`COPY_LAYOUT_UNSAFE`），**不送入转译器**；
2. 仅检索与 `shot.shotId` 显式绑定的上游证据（`proofPoints` where `shotId === shot.shotId`、`topInterestingMoments` where `shotId === shot.shotId`、或 `hookShotId`）；
3. 若无显式绑定（含无 `shotId` 的 `strategy.payoff`）→ 直接标记 `skipped`（`NO_VALID_SHOT_BINDING`），**绝不猜测**；
4. 对 `CTA`：若无显式 `approvedCtaText` → 直接标记 `skipped`（`CTA_NOT_APPROVED`），**绝不送入转译器**。

### Stage 2：受控观众化转译 + 11 项确定性硬审计
- **输入严格收窄**：转译器只能看到 Stage 1 已通过绑定的 `(shotId, role, verbatimSourceText, factLevel, forbiddenCopyPhrases, unsupportedClaims)`，**根本看不到未选中的镜头或被排除素材**（从输入层根除“重新选镜”的可能）。
- **显式允许跳过**：转译器必须先回答 `shouldRender`（Information Gain Guard），若画面已自足，直接输出 `skipReason: "NO_INFORMATION_GAIN"`。
- **确定性 11 项硬审计（`viewerCopyAuditor.ts`）**：
  - 任何 cue 触发 `unsupported_claims`、`shot_binding_integrity`、`cta_integrity` 或 `semantic_drift`（新增数字、新增未出现实体、新增虚假时间词如「立刻/回到/全程/证明」），直接置为 `copyStatus: "blocked"`, `approved: false`（**宁缺毋滥，绝不降级放行**）。

---

## 4. 与冻结 Packaging V1-A.1 的无侵入对接设计

在未来 Implementation Phase：
- **不改** Phase 1–6B，**不改** `openfilmCompiler.ts`，**不改** `packagingComposer.ts` 与 `packagingAuditor.ts` 的 12 项核心红线；
- 在调用 `buildDeterministicPackagingPlan` 前，通过独立桥接函数 `adaptViewerCopyToPackagingInput(viewerCopyPlan)`，仅将 `copyStatus === 'approved'` 的 `ViewerCopyCue` 交由 Packaging V1-A.1 做不可变排版、Safe Area 与 OpenFilm 渲染；
- Packaging V1-A.1 仍严格执行 **「Content immutable; Layout flexible」**（对 `ViewerCopyCue.text` 零改写、零截断，100% 溯源回 `ViewerCopyCue.sourceRef`）。

---

## 5. 下一阶段（V1 Implementation Phase）最小实现范围建议

1. 仅实现 `backend/src/copy/{types,copyCandidateCollector,viewerCopyTranslator,viewerCopyAuditor}.ts`；
2. 复用现有 `qwen-plus-2025-12-01`（不接入新 LLM runtime）；
3. 用双冻结样本（车棚 E2E-3B + 宠物 E2E-3C Calibrated）跑通：
   `Frozen 6A/6B → ViewerCopyPlan → 11-Gate Copy Audit → Frozen Packaging V1-A.1 → OpenFilm Render → MP4`；
4. 验收对比 **Before（V1-A.1 原内部文本）vs After（Viewer Copy v1 观众表达）**，重点真人核查：是否更像短视频而非分析报告、是否 0 事实升级、是否 0 越权。
