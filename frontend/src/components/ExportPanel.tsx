import { useEffect, useState } from 'react';
import {
  X,
  Download,
  Film,
  Play,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Music,
} from 'lucide-react';
import { api } from '../api/client';
import type { Asset, EditPlan, Project, RenderPreset, RenderRecord } from '@shared/types';

interface ExportPanelProps {
  open: boolean;
  project: Project;
  assets: Asset[];
  plans: EditPlan[];
  activePlan: EditPlan | null;
  onPlansUpdated: (plans: EditPlan[]) => void;
  onClose: () => void;
}

const PRESET_OPTIONS: Array<{ value: RenderPreset; label: string; hint: string }> = [
  { value: 'auto', label: '自动匹配素材方向', hint: '竖屏 1080×1920 / 横屏 1920×1080，保持比例不拉伸' },
  { value: 'portrait_1080p', label: '竖屏 1080×1920 (9:16)', hint: '适合短视频 / 竖拍工程素材' },
  { value: 'landscape_1080p', label: '横屏 1920×1080 (16:9)', hint: '适合大屏展播，竖屏素材自动等比缩放+黑边' },
];

export function ExportPanel({
  open,
  project,
  assets,
  plans,
  activePlan,
  onPlansUpdated,
  onClose,
}: ExportPanelProps) {
  const [selectedPlanId, setSelectedPlanId] = useState<string>(activePlan?.id ?? '');
  const [preset, setPreset] = useState<RenderPreset>('auto');
  const [renders, setRenders] = useState<RenderRecord[]>([]);
  const [selectedRenderId, setSelectedRenderId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [savingAudio, setSavingAudio] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const audioAssets = assets.filter((a) => a.kind === 'audio');
  const targetPlan = plans.find((p) => p.id === selectedPlanId) ?? activePlan ?? null;

  const [bgmAssetId, setBgmAssetId] = useState<string>(targetPlan?.audioPlan?.bgmAssetId ?? '');
  const [bgmOffsetSec, setBgmOffsetSec] = useState<number>(targetPlan?.audioPlan?.bgmOffsetSec ?? 0);
  const [bgmGainDb, setBgmGainDb] = useState<number>(targetPlan?.audioPlan?.bgmGainDb ?? -10);
  const [ambientGainDb, setAmbientGainDb] = useState<number>(targetPlan?.audioPlan?.ambientGainDb ?? -10);
  const [beatAlignEnabled, setBeatAlignEnabled] = useState<boolean>(
    Boolean(targetPlan?.audioPlan?.beatAlignment?.enabled)
  );

  useEffect(() => {
    if (activePlan?.id) {
      setSelectedPlanId(activePlan.id);
    }
  }, [activePlan?.id]);

  useEffect(() => {
    const ap = targetPlan?.audioPlan;
    setBgmAssetId(ap?.bgmAssetId ?? '');
    setBgmOffsetSec(ap?.bgmOffsetSec ?? 0);
    setBgmGainDb(ap?.bgmGainDb ?? -10);
    setAmbientGainDb(ap?.ambientGainDb ?? -10);
    setBeatAlignEnabled(Boolean(ap?.beatAlignment?.enabled));
  }, [targetPlan?.id, targetPlan?.audioPlan?.bgmAssetId]);

  const loadRenders = async () => {
    try {
      const { renders: list } = await api.listRenders(project.id);
      setRenders(list);
      setSelectedRenderId((prev) =>
        prev && list.some((r) => r.id === prev) ? prev : list[0]?.id ?? null
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取渲染记录失败');
    }
  };

  useEffect(() => {
    if (!open) return;
    setError(null);
    void loadRenders();
  }, [open, project.id]);

  const hasActiveRender = renders.some((r) => r.status === 'queued' || r.status === 'rendering');

  useEffect(() => {
    if (!open || !hasActiveRender) return;
    const timer = setInterval(() => {
      void loadRenders();
    }, 1500);
    return () => clearInterval(timer);
  }, [open, hasActiveRender, project.id]);

  if (!open) return null;

  const activeRender = renders.find((r) => r.id === selectedRenderId) ?? renders[0] ?? null;

  const handleApplyAudioPlan = async () => {
    if (!targetPlan) return;
    setSavingAudio(true);
    setError(null);
    try {
      const { plans: updatedPlans } = await api.updatePlanAudio(project.id, targetPlan.id, {
        bgmAssetId: bgmAssetId || null,
        bgmOffsetSec,
        bgmGainDb,
        ambientGainDb,
        bgmFadeInSec: 0.6,
        bgmFadeOutSec: 1.2,
        beatAlignment: { enabled: beatAlignEnabled, maxShiftSec: 0.35 },
      });
      onPlansUpdated(updatedPlans);
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新音频与节奏参数失败');
    } finally {
      setSavingAudio(false);
    }
  };

  const handleStartRender = async () => {
    if (!targetPlan) return;
    setSubmitting(true);
    setError(null);
    try {
      const { render } = await api.startRender(project.id, {
        planId: targetPlan.id,
        preset,
      });
      setRenders((prev) => [render, ...prev]);
      setSelectedRenderId(render.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : '启动渲染失败');
    } finally {
      setSubmitting(false);
    }
  };

  const report = activeRender?.validationReport ?? null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Film className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              Phase 3B · 确定性 FFmpeg 渲染与 Post-Render 校验
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Controls */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-zinc-400">选择要执行的 EditPlan</label>
              <select
                value={selectedPlanId}
                onChange={(e) => setSelectedPlanId(e.target.value)}
                disabled={plans.length === 0 || submitting}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs text-zinc-100"
              >
                {plans.length === 0 ? (
                  <option value="">请先生成 AI 导演方案</option>
                ) : (
                  plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.styleLabel} · {p.actualDuration.toFixed(2)}s ({p.selectedShots.length} 镜)
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-zinc-400">输出画幅规格（等比缩放不拉伸）</label>
              <select
                value={preset}
                onChange={(e) => setPreset(e.target.value as RenderPreset)}
                disabled={submitting}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs text-zinc-100"
              >
                {PRESET_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-end gap-2">
              <button
                type="button"
                disabled={!targetPlan || submitting}
                onClick={() => void handleStartRender()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 px-4 py-2 text-xs font-medium text-white transition-colors"
              >
                {submitting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                执行 FFmpeg 渲染
              </button>
              <button
                type="button"
                onClick={() => void loadRenders()}
                className="rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 p-2 text-zinc-400 hover:text-zinc-100"
                title="刷新渲染记录"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
              {error}
            </div>
          )}

          {/* Phase 4A Minimal Audio & Beat Alignment Controls */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/30 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                <Music className="h-3.5 w-3.5 text-emerald-400" />
                Phase 4A · 音频与节拍参数（留空则完全保持 Phase 3B 行为）
              </div>
              <button
                type="button"
                disabled={!targetPlan || savingAudio}
                onClick={() => void handleApplyAudioPlan()}
                className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-40 px-3 py-1 text-[11px] font-medium text-emerald-200 transition-colors"
              >
                {savingAudio ? '应用中…' : '应用到 EditPlan'}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-[11px]">
              <div className="sm:col-span-2 space-y-1">
                <label className="text-zinc-400">BGM 音轨</label>
                <select
                  value={bgmAssetId}
                  onChange={(e) => setBgmAssetId(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                >
                  <option value="">无 BGM（Phase 3B 原声模式）</option>
                  {audioAssets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.originalName} ({a.durationSec ? `${a.durationSec.toFixed(1)}s` : 'audio'})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-zinc-400">起点偏移 (s)</label>
                <input
                  type="number"
                  step={0.5}
                  min={0}
                  value={bgmOffsetSec}
                  onChange={(e) => setBgmOffsetSec(Number(e.target.value) || 0)}
                  disabled={!bgmAssetId}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 font-mono text-xs text-zinc-100 disabled:opacity-40"
                />
              </div>
              <div className="space-y-1">
                <label className="text-zinc-400">BGM / 环境 (dB)</label>
                <div className="flex gap-1">
                  <input
                    type="number"
                    step={1}
                    min={-30}
                    max={6}
                    value={bgmGainDb}
                    onChange={(e) => setBgmGainDb(Number(e.target.value))}
                    disabled={!bgmAssetId}
                    title="BGM 音量 (dB)"
                    className="w-1/2 rounded-lg border border-zinc-800 bg-zinc-950 px-1.5 py-1.5 font-mono text-xs text-zinc-100 disabled:opacity-40"
                  />
                  <input
                    type="number"
                    step={1}
                    min={-30}
                    max={6}
                    value={ambientGainDb}
                    onChange={(e) => setAmbientGainDb(Number(e.target.value))}
                    disabled={!bgmAssetId}
                    title="环境声音量 (dB)"
                    className="w-1/2 rounded-lg border border-zinc-800 bg-zinc-950 px-1.5 py-1.5 font-mono text-xs text-zinc-100 disabled:opacity-40"
                  />
                </div>
              </div>
              <div className="flex items-end pb-1">
                <label className="inline-flex items-center gap-1.5 text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={beatAlignEnabled}
                    onChange={(e) => setBeatAlignEnabled(e.target.checked)}
                    disabled={!bgmAssetId}
                    className="rounded border-zinc-700 bg-zinc-950"
                  />
                  <span>候选节拍对齐</span>
                </label>
              </div>
            </div>
          </div>

          {/* Render History Tabs */}
          {renders.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-zinc-500">渲染记录：</span>
              {renders.map((r) => {
                const selected = activeRender?.id === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedRenderId(r.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] transition-colors ${
                      selected
                        ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-200'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {r.status === 'rendering' || r.status === 'queued' ? (
                      <Loader2 className="h-3 w-3 animate-spin text-amber-400" />
                    ) : r.status === 'completed' ? (
                      <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="h-3 w-3 text-red-400" />
                    )}
                    <span>{r.styleLabel}</span>
                    <span className="font-mono text-[10px] opacity-75">
                      {r.actualDuration !== null ? `${r.actualDuration.toFixed(2)}s` : r.status}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Active Render Preview & Validation */}
          {activeRender ? (
            <div className="space-y-4">
              {(activeRender.status === 'queued' || activeRender.status === 'rendering') && (
                <div className="flex items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                  <div>
                    正在按 EditPlan 执行逐段帧精确裁切、等比缩放归一化与无损拼接，完成后将自动运行独立 ffprobe 校验…
                  </div>
                </div>
              )}

              {activeRender.error && (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3.5 text-xs text-red-300">
                  {activeRender.error}
                </div>
              )}

              {activeRender.mediaUrl && (
                <div className="grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] gap-4">
                  {/* Player */}
                  <div className="flex flex-col gap-2.5 rounded-xl border border-zinc-800 bg-black p-3">
                    <video
                      key={activeRender.id}
                      src={activeRender.mediaUrl}
                      controls
                      className="max-h-[360px] w-full rounded-lg bg-black object-contain"
                    />
                    {activeRender.downloadUrl && (
                      <a
                        href={activeRender.downloadUrl}
                        download
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-2 text-xs font-medium text-white transition-colors"
                      >
                        <Download className="h-3.5 w-3.5" />
                        下载成片 MP4
                      </a>
                    )}
                  </div>

                  {/* Validation Report Summary */}
                  {report && (
                    <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
                      <div className="flex items-center justify-between">
                        <div className="text-xs font-semibold text-zinc-100">
                          Post-Render ffprobe 自动校验
                        </div>
                        <span
                          className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
                            report.passed
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : 'bg-red-500/15 text-red-300 border border-red-500/30'
                          }`}
                        >
                          {report.passed ? 'ALL PASS' : 'FAILED'} (
                          {report.checks.filter((c) => c.status === 'PASS').length}/{report.checks.length})
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                        <div className="rounded-lg bg-zinc-950 border border-zinc-800/80 p-2">
                          <div className="text-zinc-500">分辨率 / FPS</div>
                          <div className="font-mono text-zinc-200 mt-0.5">
                            {report.width}×{report.height} @ {report.fps}fps
                          </div>
                        </div>
                        <div className="rounded-lg bg-zinc-950 border border-zinc-800/80 p-2">
                          <div className="text-zinc-500">实测 / 计划时长</div>
                          <div className="font-mono text-zinc-200 mt-0.5">
                            {report.actualDurationSec?.toFixed(3)}s / {report.plannedDurationSec.toFixed(3)}s
                          </div>
                        </div>
                        <div className="rounded-lg bg-zinc-950 border border-zinc-800/80 p-2">
                          <div className="text-zinc-500">总时长漂移</div>
                          <div className="font-mono text-zinc-200 mt-0.5">
                            {report.totalDriftSec !== null ? `${report.totalDriftSec >= 0 ? '+' : ''}${report.totalDriftSec.toFixed(3)}s` : '-'}
                          </div>
                        </div>
                        <div className="rounded-lg bg-zinc-950 border border-zinc-800/80 p-2">
                          <div className="text-zinc-500">体积 / 渲染耗时</div>
                          <div className="font-mono text-zinc-200 mt-0.5">
                            {(report.fileSizeBytes / (1024 * 1024)).toFixed(2)}MB ·{' '}
                            {activeRender.renderDurationMs ? `${(activeRender.renderDurationMs / 1000).toFixed(1)}s` : '-'}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        {report.checks.map((chk) => (
                          <div
                            key={chk.name}
                            className="flex items-center justify-between gap-2 rounded-lg bg-zinc-950/80 border border-zinc-800/60 px-2.5 py-1.5 text-[11px]"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                  chk.status === 'PASS'
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : 'bg-red-500/15 text-red-300'
                                }`}
                              >
                                {chk.status}
                              </span>
                              <span className="font-mono text-zinc-300 truncate">{chk.name}</span>
                            </div>
                            <span className="text-zinc-400 font-mono text-[10px] truncate">{chk.detail}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Per-Segment Verification Table */}
              {report && report.segments.length > 0 && (
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/30 overflow-hidden">
                  <div className="border-b border-zinc-800 px-3.5 py-2 text-[11px] font-semibold text-zinc-300">
                    逐镜头执行核对表（Planned vs Actual）
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-zinc-900/80 text-zinc-400">
                        <tr>
                          <th className="px-3 py-2">#</th>
                          <th className="px-3 py-2">素材</th>
                          <th className="px-3 py-2">角色</th>
                          <th className="px-3 py-2">计划源区间</th>
                          <th className="px-3 py-2">计划时长</th>
                          <th className="px-3 py-2">实测段长</th>
                          <th className="px-3 py-2">误差</th>
                          <th className="px-3 py-2">成片时间线</th>
                          <th className="px-3 py-2">画幅策略</th>
                          <th className="px-3 py-2">底部裁切</th>
                          <th className="px-3 py-2">音轨</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/70 font-mono text-zinc-300">
                        {report.segments.map((seg) => (
                          <tr key={seg.shotId + seg.index} className="hover:bg-zinc-900/40">
                            <td className="px-3 py-1.5 text-zinc-500">{seg.index + 1}</td>
                            <td className="px-3 py-1.5 font-sans text-zinc-200">{seg.clipName}</td>
                            <td className="px-3 py-1.5 text-indigo-300">{seg.role}</td>
                            <td className="px-3 py-1.5">
                              {seg.plannedSourceStart.toFixed(2)}–{seg.plannedSourceEnd.toFixed(2)}s
                            </td>
                            <td className="px-3 py-1.5">{seg.plannedDuration.toFixed(3)}s</td>
                            <td className="px-3 py-1.5">{seg.actualSegmentDuration.toFixed(3)}s</td>
                            <td
                              className={`px-3 py-1.5 ${
                                Math.abs(seg.driftSec) <= 0.15 ? 'text-emerald-400' : 'text-red-400'
                              }`}
                            >
                              {seg.driftSec >= 0 ? '+' : ''}
                              {seg.driftSec.toFixed(3)}s
                            </td>
                            <td className="px-3 py-1.5">
                              {seg.timelineStart.toFixed(2)}–{seg.timelineEnd.toFixed(2)}s
                            </td>
                            <td className="px-3 py-1.5 text-sky-300">{seg.framingMode || 'contain_pad'}</td>
                            <td className="px-3 py-1.5">
                              {seg.plannedCropBottomPct ?? 0}% → {seg.executedCropBottomPct ?? 0}%
                            </td>
                            <td className="px-3 py-1.5 font-sans text-zinc-400">
                              {seg.hadSourceAudio ? '原声归一化' : '静音补轨'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-zinc-800 p-8 text-center text-xs text-zinc-500">
              尚未执行渲染。选择上方 EditPlan 与输出画幅后，点击「执行 FFmpeg 渲染」即可生成可播放、可校验的 MP4 成片。
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
