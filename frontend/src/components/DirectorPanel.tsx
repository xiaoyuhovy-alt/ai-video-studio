import { useState } from 'react';
import {
  Sparkles,
  Check,
  Wand2,
  Loader2,
  AlertCircle,
  Ban,
  Film,
  Activity,
  Link2,
} from 'lucide-react';
import { formatDuration } from '../utils/format';
import { ContentFirstPanel, type ContentFirstPipeline } from './ContentFirstPanel';
import type {
  Asset,
  EditPlan,
  EditPlanRole,
  Project,
  ProjectPurpose,
  ProjectVibe,
} from '@shared/types';

const PURPOSES: Exclude<ProjectPurpose, ''>[] = [
  '企业宣传',
  '产品展示',
  '工程展示',
  '获客',
  '社交媒体',
];

const VIBES: Array<{ value: ProjectVibe; label: string }> = [
  { value: 'ai_decide', label: '让 AI 决定' },
  { value: '新颖', label: '新颖' },
  { value: '稳重', label: '稳重' },
  { value: '高级', label: '高级' },
  { value: '专业', label: '专业' },
  { value: '纪实', label: '纪实' },
];

const ROLE_LABELS: Record<EditPlanRole, { text: string; cls: string }> = {
  hook: { text: 'Hook 开场', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
  establishing: { text: '环境建立', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40' },
  process: { text: '过程', cls: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40' },
  detail: { text: '细节', cls: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40' },
  craftsmanship: { text: '工艺', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  transition: { text: '转场', cls: 'bg-zinc-700/60 text-zinc-300 border-zinc-600' },
  climax: { text: '高潮', cls: 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/40' },
  ending: { text: '结尾', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
};

interface DirectorPanelProps {
  project: Project;
  assets: Asset[];
  plans: EditPlan[];
  activePlan: EditPlan | null;
  generating: boolean;
  directorError: string | null;
  onUpdateBrief: (patch: {
    purpose?: ProjectPurpose;
    vibe?: ProjectVibe;
    briefNote?: string;
  }) => Promise<void>;
  onGeneratePlans: (targetDuration: number) => Promise<void>;
  onSelectPlan: (planId: string) => Promise<void>;
  onSelectAssetId: (assetId: string) => void;
}

export function DirectorPanel({
  project,
  assets,
  plans,
  activePlan,
  generating,
  directorError,
  onUpdateBrief,
  onGeneratePlans,
  onSelectPlan,
  onSelectAssetId,
}: DirectorPanelProps) {
  const [briefNote, setBriefNote] = useState(project.briefNote);
  const [targetDuration, setTargetDuration] = useState<number>(30);
  const [saving, setSaving] = useState(false);
  const [savedTip, setSavedTip] = useState(false);
  const [activeTab, setActiveTab] = useState<'content_first' | 'edit'>('content_first');
  const [latestPipeline, setLatestPipeline] = useState<ContentFirstPipeline | null>(null);
  const [approvingOpenFilm, setApprovingOpenFilm] = useState(false);
  const [approveError, setApproveError] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [renderingOpenFilm, setRenderingOpenFilm] = useState(false);
  const [openingStudio, setOpeningStudio] = useState(false);
  const [openfilmActionError, setOpenfilmActionError] = useState<string | null>(null);

  const handleRecordApproval = async (decision: 'approved' | 'rejected') => {
    setApprovingOpenFilm(true);
    setApproveError(null);
    try {
      const res = await fetch(`/api/projects/${project.id}/content-first/plan-approval`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, decidedBy: 'studio_user' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || `审批失败 (${res.status})`);
      if (data.pipeline) setLatestPipeline(data.pipeline);
    } catch (e) {
      setApproveError(e instanceof Error ? e.message : String(e));
    } finally {
      setApprovingOpenFilm(false);
    }
  };

  const handleRecordAuthorization = async (
    scope: 'openfilm_handoff_only' | 'openfilm_handoff_and_render'
  ) => {
    setApprovingOpenFilm(true);
    setApproveError(null);
    try {
      const res = await fetch(`/api/projects/${project.id}/content-first/production-authorization`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ authorizedBy: 'studio_user', scope }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || `生产授权失败 (${res.status})`);
      if (data.pipeline) setLatestPipeline(data.pipeline);
    } catch (e) {
      setApproveError(e instanceof Error ? e.message : String(e));
    } finally {
      setApprovingOpenFilm(false);
    }
  };

  const handleApproveToOpenFilm = async (opts?: { autoAiEdit?: boolean; autoRender?: boolean }) => {
    setApprovingOpenFilm(true);
    setApproveError(null);
    try {
      const res = await fetch(`/api/projects/${project.id}/content-first/approve-openfilm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetDurationSec: targetDuration,
          autoAiEdit: opts?.autoAiEdit === true,
          autoRender: opts?.autoRender === true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data as { error?: string }).error || `交接 OpenFilm 失败 (${res.status})`);
      }
      if (data.pipeline) setLatestPipeline(data.pipeline);
      setActiveTab('edit');
    } catch (e) {
      setApproveError(e instanceof Error ? e.message : String(e));
    } finally {
      setApprovingOpenFilm(false);
    }
  };

  const handoff = latestPipeline?.openfilmHandoff ?? null;
  const isApproved = latestPipeline?.contentPlanApproval?.decision === 'approved';
  const isAuthorized = Boolean(latestPipeline?.productionAuthorization?.authorized);

  const handleRenderOpenFilm = async () => {
    setRenderingOpenFilm(true);
    setOpenfilmActionError(null);
    try {
      const res = await fetch(`/api/projects/${project.id}/content-first/openfilm/render`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data as { error?: string }).error || `OpenFilm 渲染失败 (${res.status})`);
      }
      if (data.pipeline) setLatestPipeline(data.pipeline);
    } catch (e) {
      setOpenfilmActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setRenderingOpenFilm(false);
    }
  };

  const handleOpenOpenFilmStudio = async () => {
    setOpeningStudio(true);
    setOpenfilmActionError(null);
    try {
      const res = await fetch(`/api/projects/${project.id}/content-first/openfilm/studio`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data as { error?: string }).error || `启动 OpenFilm Studio 失败 (${res.status})`);
      }
      if (data.pipeline) setLatestPipeline(data.pipeline);
      if (data.studioUrl) {
        window.open(data.studioUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (e) {
      setOpenfilmActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setOpeningStudio(false);
    }
  };

  const videoAssets = assets.filter((a) => a.kind === 'video');
  const analyzedVideos = videoAssets.filter((a) => a.analysisStatus === 'completed');

  const handleSaveNote = async () => {
    setSaving(true);
    try {
      await onUpdateBrief({ briefNote });
      setSavedTip(true);
      setTimeout(() => setSavedTip(false), 1800);
    } finally {
      setSaving(false);
    }
  };

  return (
    <aside className="flex h-full flex-col border-l border-zinc-800/80 bg-zinc-950/80 overflow-y-auto">
      <div className="flex items-center justify-between border-b border-zinc-800/80 px-4 py-3 shrink-0">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-indigo-400" />
          <span className="text-xs font-semibold tracking-wide text-zinc-200 uppercase">AI 内容导演</span>
        </div>
        <span className="rounded-full bg-indigo-500/15 border border-indigo-500/30 px-2 py-0.5 text-[10px] text-indigo-300">
          {activeTab === 'content_first' ? '内容优先 · 唯一上游' : '剪辑方案'}
        </span>
      </div>

      {/* Primary Workflow Switcher: Content-First is always Step 1 */}
      <div className="grid grid-cols-2 border-b border-zinc-800/80 bg-zinc-950/60 shrink-0 text-xs">
        <button
          type="button"
          onClick={() => setActiveTab('content_first')}
          className={[
            'py-2 font-medium border-b-2 transition-colors',
            activeTab === 'content_first'
              ? 'border-indigo-500 text-indigo-300 bg-indigo-500/10'
              : 'border-transparent text-zinc-400 hover:text-zinc-200',
          ].join(' ')}
        >
          ① 内容发现与决策
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('edit')}
          className={[
            'py-2 font-medium border-b-2 transition-colors',
            activeTab === 'edit'
              ? 'border-indigo-500 text-indigo-300 bg-indigo-500/10'
              : 'border-transparent text-zinc-400 hover:text-zinc-200',
          ].join(' ')}
        >
          ② OpenFilm 剪辑{isApproved ? ' ✓' : ''}
        </button>
      </div>

      <div className="p-4 space-y-4 flex-1">
        {activeTab === 'content_first' ? (
          <ContentFirstPanel
            projectId={project.id}
            approvingOpenFilm={approvingOpenFilm}
            approveError={approveError}
            onPipelineChange={(p) => setLatestPipeline(p)}
            onRecordApproval={handleRecordApproval}
            onRecordAuthorization={handleRecordAuthorization}
            onExecuteOpenFilm={(opts) => handleApproveToOpenFilm(opts)}
          />
        ) : (
          <>
        {(!isApproved || !isAuthorized) && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-200 space-y-1.5">
            <div className="font-semibold">
              {latestPipeline?.finalDecision.aborted
                ? '内容决策判定：不建议生产（PATH_5_ABORT）'
                : !isApproved
                  ? '请先在「① 内容发现与决策」完成第 3 步 Content Plan 审批'
                  : '内容已批准，请再完成第 4 步前置「生产执行授权」'}
            </div>
            <div className="text-amber-200/80">
              {latestPipeline?.finalDecision.aborted
                ? latestPipeline.finalDecision.reason || '现有素材不足以形成值得观看的内容，已阻止盲目剪辑。'
                : '后端强制执行两道门：内容批准 ≠ 生产执行授权。两道门均落盘后才允许执行 OpenFilm 交接或渲染。'}
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('content_first')}
              className="rounded-lg bg-amber-500/20 hover:bg-amber-500/30 px-2.5 py-1 text-[11px] font-medium text-amber-100"
            >
              返回内容发现与决策
            </button>
          </div>
        )}

        {/* Primary OpenFilm Handoff & Detailed Editing Prompt */}
        {isApproved && isAuthorized && handoff && (
          <div className="space-y-3">
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-emerald-200">
                  {handoff.aiEditResult?.status === 'AI_EDITED_VERIFIED'
                    ? 'OpenFilm AI 已完成剪辑并校验通过'
                    : 'OpenFilm 剪辑交接包已就绪'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(handoff.openfilmPromptMarkdown || '');
                    setCopiedPrompt(true);
                    setTimeout(() => setCopiedPrompt(false), 1800);
                  }}
                  className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-2.5 py-1 text-[11px] font-medium text-white transition-colors"
                >
                  {copiedPrompt ? '已复制 ✓' : '复制完整 OpenFilm 提示词'}
                </button>
              </div>
              <div className="text-zinc-300">
                <div><strong>画布：</strong>{handoff.targetSpec?.width}×{handoff.targetSpec?.height} @ {handoff.targetSpec?.fps}fps｜总时长 {Number(handoff.openfilmCompile?.totalDurationSec || 0).toFixed(2)}s（{handoff.openfilmCompile?.shotsTrace?.length || 0} 镜）</div>
                <div className="mt-0.5 break-all text-zinc-400"><strong>OpenFilm 目录：</strong>{handoff.openfilmProjectDir}</div>
                <div className="mt-0.5 break-all text-zinc-400"><strong>提示词文件：</strong>{handoff.openfilmPromptPath}</div>
              </div>
              {handoff.aiEditResult && (
                <div className="rounded-lg border border-emerald-500/30 bg-zinc-950/70 p-2 space-y-1 text-[11px]">
                  <div className="font-semibold text-emerald-300">
                    AI 剪辑执行说明（{handoff.aiEditResult.status}
                    {handoff.aiEditResult.repaired ? ' · 自动修复通过' : ''}）
                  </div>
                  <div className="text-zinc-200 leading-relaxed">{handoff.aiEditResult.editSummary}</div>
                  {handoff.aiEditResult.filesWritten?.length > 0 && (
                    <div className="text-[10px] text-zinc-400">
                      已生成工程文件：{handoff.aiEditResult.filesWritten.join(' · ')}
                    </div>
                  )}
                  {handoff.aiEditResult.fallbackReason && (
                    <div className="text-[10px] text-amber-300">
                      回退原因：{handoff.aiEditResult.fallbackReason}
                    </div>
                  )}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={renderingOpenFilm}
                  onClick={() => void handleRenderOpenFilm()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 px-3 py-1.5 text-[11px] font-medium text-white transition-colors"
                >
                  {renderingOpenFilm && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {renderingOpenFilm
                    ? 'OpenFilm 渲染中（约 30–90 秒）…'
                    : handoff.renderOutput
                      ? '重新用 OpenFilm 渲染成片'
                      : '一键 OpenFilm 渲染成片'}
                </button>
                <button
                  type="button"
                  disabled={openingStudio}
                  onClick={() => void handleOpenOpenFilmStudio()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-60 px-2.5 py-1.5 text-[11px] font-medium text-sky-200 transition-colors"
                >
                  {openingStudio && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {openingStudio ? '启动 Studio 中…' : '打开 OpenFilm Studio'}
                </button>
                <button
                  type="button"
                  disabled={approvingOpenFilm}
                  onClick={() => void handleApproveToOpenFilm({ autoAiEdit: false, autoRender: false })}
                  className="rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1.5 text-[11px] text-zinc-300"
                >
                  {approvingOpenFilm ? '重新生成交接包中…' : '重新生成 OpenFilm 交接包'}
                </button>
              </div>
              {handoff.studioUrl && (
                <div className="text-[11px] text-sky-300 break-all">
                  Studio 地址：
                  <a
                    href={handoff.studioUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-sky-200"
                  >
                    {handoff.studioUrl}
                  </a>
                </div>
              )}
              {openfilmActionError && (
                <div className="text-[11px] text-rose-400">{openfilmActionError}</div>
              )}
            </div>

            {/* Inline OpenFilm Rendered MP4 Player & Download */}
            {handoff.renderOutput?.outputMp4Url && (
              <div className="rounded-xl border border-indigo-500/40 bg-zinc-950 p-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-indigo-200">
                    OpenFilm 已出片（MP4 预览）
                  </span>
                  <a
                    href={`/api/projects/${project.id}/content-first/openfilm/output.mp4?download=1`}
                    className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-2.5 py-1 text-[11px] font-medium text-white"
                  >
                    下载 MP4
                  </a>
                </div>
                <video
                  key={handoff.renderOutput.outputMp4Url}
                  src={handoff.renderOutput.outputMp4Url}
                  controls
                  playsInline
                  className="w-full max-h-[380px] rounded-lg bg-black object-contain"
                />
              </div>
            )}

            <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-2.5 space-y-1.5">
              <div className="text-xs font-semibold text-zinc-200">完整 OpenFilm 剪辑提示词（符合 openfilm/film 规范）</div>
              <pre className="max-h-[460px] overflow-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed text-zinc-300 font-mono">
                {handoff.openfilmPromptMarkdown}
              </pre>
            </div>
          </div>
        )}

        {/* Legacy Style-Template Controls (Collapsed fallback only after approval) */}
        {isApproved && (
        <details className="rounded-xl border border-zinc-800/70 bg-zinc-900/20 p-2.5">
          <summary className="cursor-pointer text-[11px] font-medium text-zinc-400 select-none">
            旧版风格模板出片（仅备用）
          </summary>
          <div className="mt-3 space-y-4">
        <details open={!activePlan} className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3">
          <summary className="cursor-pointer text-xs font-medium text-zinc-200 select-none">
            项目需求与风格偏好
          </summary>
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {PURPOSES.map((p) => {
                const active = project.purpose === p;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => void onUpdateBrief({ purpose: active ? '' : p })}
                    className={[
                      'rounded-md px-2 py-1 text-[11px] border transition-colors',
                      active
                        ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700',
                    ].join(' ')}
                  >
                    {p}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {VIBES.map((v) => {
                const active = project.vibe === v.value;
                return (
                  <button
                    key={v.value}
                    type="button"
                    onClick={() => void onUpdateBrief({ vibe: v.value })}
                    className={[
                      'rounded-md px-2 py-1 text-[11px] border transition-colors',
                      active
                        ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700',
                    ].join(' ')}
                  >
                    {v.label}
                  </button>
                );
              })}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px] text-zinc-400">导演说明</span>
                {savedTip && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-400">
                    <Check className="h-3 w-3" /> 已保存
                  </span>
                )}
              </div>
              <textarea
                rows={2}
                value={briefNote}
                onChange={(e) => setBriefNote(e.target.value)}
                onBlur={() => {
                  if (briefNote !== project.briefNote) void handleSaveNote();
                }}
                placeholder="例如：30 秒车棚企业宣传片，希望新颖或稳重。"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none resize-none"
              />
              {briefNote !== project.briefNote && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveNote()}
                  className="mt-1 rounded bg-zinc-800 hover:bg-zinc-700 px-2 py-0.5 text-[10px] text-zinc-200"
                >
                  保存
                </button>
              )}
            </div>
          </div>
        </details>

        {/* Generate Dual EditPlans Action */}
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-3 space-y-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-zinc-300">目标成片时长</span>
            <div className="flex items-center gap-1">
              {[15, 30, 60].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setTargetDuration(sec)}
                  className={[
                    'rounded-md px-2 py-0.5 font-mono text-[11px] border transition-colors',
                    targetDuration === sec
                      ? 'border-indigo-400 bg-indigo-600 text-white'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200',
                  ].join(' ')}
                >
                  {sec}s
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={generating || analyzedVideos.length === 0}
            onClick={() => void onGeneratePlans(targetDuration)}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-3.5 py-2 text-xs font-medium text-white transition-colors"
          >
            {generating ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                AI 导演正在生成双风格方案…
              </>
            ) : (
              <>
                <Wand2 className="h-3.5 w-3.5" />
                {plans.length > 0 ? '重新生成 A/B 双风格方案' : '生成 A/B 双风格导演方案'}
              </>
            )}
          </button>

          <div className="flex items-center justify-between text-[10px] text-zinc-500">
            <span>已分析可用视频：{analyzedVideos.length} / {videoAssets.length}</span>
            <span>仅生成 EditPlan JSON，不渲染视频</span>
          </div>

          {directorError && (
            <div className="flex items-start gap-1.5 rounded-lg bg-red-500/10 border border-red-500/30 p-2 text-[11px] text-red-300">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>{directorError}</span>
            </div>
          )}
        </div>

        {/* Plan A / Plan B Switcher */}
        {plans.length > 0 && (
          <div className="grid grid-cols-2 gap-2">
            {plans.map((p, idx) => {
              const active = p.id === activePlan?.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => void onSelectPlan(p.id)}
                  className={[
                    'rounded-xl border p-2.5 text-left transition-all space-y-1',
                    active
                      ? 'border-indigo-500 bg-indigo-500/15'
                      : 'border-zinc-800 bg-zinc-900/50 hover:border-zinc-700',
                  ].join(' ')}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono text-indigo-300">
                      方案 {idx === 0 ? 'A' : 'B'}
                    </span>
                    {active && <Check className="h-3 w-3 text-indigo-400" />}
                  </div>
                  <div className="text-xs font-semibold text-zinc-100">{p.styleLabel}</div>
                  <div className="font-mono text-[10px] text-zinc-400">
                    {p.actualDuration.toFixed(1)}s · {p.selectedShots.length} 镜头
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Active EditPlan Details */}
        {activePlan && (
          <div className="space-y-4">
            {/* Summary & Reasoning */}
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-zinc-200">导演阐述</span>
                <span className="font-mono text-[10px] text-zinc-500">
                  均长 {activePlan.pacing.avgShotDurationSec}s · 目标 {formatDuration(activePlan.targetDuration)}
                </span>
              </div>
              <p className="text-[11px] text-zinc-300 leading-relaxed">{activePlan.directorReasoning}</p>
              {activePlan.hook.description && (
                <div className="rounded-lg bg-rose-500/10 border border-rose-500/20 px-2.5 py-1.5 text-[11px] text-rose-200">
                  <strong>Hook ({activePlan.hook.clipName})：</strong>
                  {activePlan.hook.description}
                </div>
              )}
              {activePlan.pacing.notes && (
                <div className="text-[11px] text-zinc-400">
                  <strong className="text-zinc-300">节奏：</strong>
                  {activePlan.pacing.rhythmStyle} — {activePlan.pacing.notes}
                </div>
              )}
            </div>

            {/* Emotional Curve */}
            {activePlan.emotionalCurve.length > 0 && (
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <Activity className="h-3.5 w-3.5 text-fuchsia-400" />
                  <span>情绪曲线</span>
                </div>
                <div className="grid grid-cols-4 gap-1.5 items-end h-20 pt-2">
                  {activePlan.emotionalCurve.slice(0, 6).map((pt, idx) => (
                    <div key={idx} className="flex flex-col items-center gap-1 h-full justify-end">
                      <span className="font-mono text-[9px] text-zinc-400">
                        {Math.round(pt.energy * 100)}
                      </span>
                      <div
                        className="w-full rounded-t bg-gradient-to-t from-indigo-600/80 to-fuchsia-500/80"
                        style={{ height: `${Math.max(18, Math.round(pt.energy * 56))}px` }}
                        title={`${pt.timeSec}s: ${pt.label}`}
                      />
                      <span className="truncate w-full text-center text-[9px] text-zinc-400" title={pt.label}>
                        {pt.phase}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Selected Shots */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-zinc-200 flex items-center gap-1.5">
                  <Film className="h-3.5 w-3.5 text-indigo-400" />
                  入选镜头 ({activePlan.selectedShots.length})
                </span>
                <span className="font-mono text-[11px] text-emerald-400">
                  总计 {activePlan.actualDuration.toFixed(1)}s
                </span>
              </div>
              <div className="space-y-1.5">
                {activePlan.selectedShots.map((s, idx) => {
                  const badge = ROLE_LABELS[s.role] ?? ROLE_LABELS.process;
                  return (
                    <div
                      key={s.id}
                      onClick={() => onSelectAssetId(s.assetId)}
                      className="cursor-pointer rounded-xl border border-zinc-800 bg-zinc-900/50 hover:border-indigo-500/50 p-2.5 space-y-1 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono text-[10px] text-zinc-500">#{idx + 1}</span>
                          <span className="truncate text-xs font-medium text-zinc-200">{s.clipName}</span>
                        </div>
                        <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] ${badge.cls}`}>
                          {badge.text}
                        </span>
                      </div>
                      <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                        <span>
                          取 {s.sourceStart.toFixed(1)}s–{s.sourceEnd.toFixed(1)}s ({s.duration.toFixed(1)}s)
                        </span>
                        <span>{s.transitionIntent} · P{s.priority}</span>
                      </div>
                      <p className="text-[11px] text-zinc-400 leading-snug">{s.reason}</p>
                      {s.anomalyHandling && (
                        <div className="text-[10px] text-amber-300/90">
                          处理：{s.anomalyHandling}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Rejected Shots */}
            {activePlan.rejectedShots.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
                  <Ban className="h-3.5 w-3.5 text-red-400" />
                  <span>已淘汰镜头 ({activePlan.rejectedShots.length})</span>
                </div>
                {activePlan.rejectedShots.map((r) => (
                  <div
                    key={r.shotId}
                    onClick={() => onSelectAssetId(r.assetId)}
                    className="cursor-pointer rounded-xl border border-red-500/20 bg-red-500/5 p-2.5 space-y-1 text-[11px]"
                  >
                    <div className="font-medium text-red-200">{r.clipName}</div>
                    <p className="text-red-300/80">{r.reason}</p>
                  </div>
                ))}
              </div>
            )}

            {/* Continuity Notes */}
            {activePlan.continuityNotes.length > 0 && (
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-3 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <Link2 className="h-3.5 w-3.5 text-sky-400" />
                  <span>衔接建议</span>
                </div>
                <ul className="space-y-1 text-[11px] text-zinc-400 list-disc pl-4">
                  {activePlan.continuityNotes.map((n, idx) => (
                    <li key={idx}>{n}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
          </div>
        </details>
        )}
        </>
        )}
      </div>
    </aside>
  );
}
