# AI Video Studio

**From Raw Footage to Audience-Validated Content Direction & Deterministic Production.**

AI Video Studio 是一个面向真实短视频与商业内容生产的 **AI Content Director + Deterministic Video Production** 系统，采用严格分层与契约冻结机制，将「素材理解 → 内容发现 → 机会合成 → 现实上下文 → 内容设计 → 路径决策 → 用户拍板计划 → 确定性剪辑与包装渲染」彻底解耦。

## 核心架构分层

```text
Raw Media
  ↓  Phase 1–2  : Project / Media Ingest / Proxy / Shot Detection / Vision (FROZEN)
  ↓  Phase 5    : Content Intelligence — 客观事实 / 事件 / 关系 / 候选资格 (FROZEN)
  ↓  Content Director Layer:
       • Opportunity Synthesis (POC VALIDATED) — 真涌现 vs 伪组合
       • Human Context Layer (ARCHITECTURE VALIDATED) — L2_HUMAN_ATTESTED 画面外事实
       • Content Design v1.1 (FROZEN) — 素材不足时设计真实世界可拍摄事件
       • Audience Value Validation v0 (POC VALIDATED / NOT FROZEN) — 6 维观众价值诊断
       • Distribution Goal v0 + Goal-Fit Shadow (CAUSALITY VALIDATED / NOT FROZEN)
       • Content Direction / Winner Selection (FROZEN) — Path 1–5 成本/回报/确定性权衡
       • Content Plan / Handoff Contract v1 (FROZEN) — 用户可拍板计划与安全交接
  ↓  Phase 6A   : Content Strategy (FROZEN)
  ↓  Phase 6B   : Strategy-Bound Edit Director v1 (FROZEN)
  ↓  Copy Layer : Viewer-Facing Copy v1.1 (Grounding Gate PASS)
  ↓  Execution  : Phase 3B FFmpeg Compiler / Phase 4A Audio & BeatAligner / Phase 4B Music
                  OpenFilm Integration v1 + Visual Packaging v1-A.1 (FROZEN)
```

## 技术栈
- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS v4
- **Backend**: Node.js (v26, 内置 `node:sqlite`) + Express + Multer + FFmpeg/FFprobe
- **AI 接口**: OpenAI 兼容协议（支持 Qwen-VL / Qwen-Plus / Gemini / OpenAI / DeepSeek）
- **渲染引擎**: Deterministic FFmpeg Compiler + OpenFilm (`film.html` + `window.film`)

## 快速开始

1. 复制环境变量模板并填写你自己的 API Key（**切勿提交 `.env`**）：
   ```powershell
   Copy-Item .env.example .env
   ```
2. 安装依赖并校验类型：
   ```powershell
   npm.cmd install
   npm.cmd run typecheck
   ```
3. 启动前后端开发服务（前端 `:5173`，后端 `:3001`）：
   ```powershell
   npm.cmd run dev
   ```

## 文档与当前进度
- 当前详细模块状态与里程碑见 [PROGRESS.md](./PROGRESS.md)
- 各阶段契约、验收报告与架构决策文档位于 [docs/](./docs/)
