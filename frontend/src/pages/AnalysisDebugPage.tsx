import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  RefreshCw,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Clock,
  Activity,
  Film,
  Cpu,
  Database,
  Check,
  X,
  Timer,
} from 'lucide-react';
import { api } from '../api/client';
import { formatDuration, formatBytes } from '../utils/format';
import type { Asset, AssetAnalysisDetail, ShotRecord } from '@shared/types';

const SHOT_TYPE_ZH: Record<string, string> = {
  wide: '全景 (wide)',
  medium: '中景 (medium)',
  close_up: '特写 (close_up)',
  detail: '细节 (detail)',
  aerial: '航拍 (aerial)',
  unknown: '未知',
};

const MOTION_ZH: Record<string, string> = {
  static: '固定机位 (static)',
  slow_pan: '缓慢横移 (slow_pan)',
  fast_pan: '快速横移 (fast_pan)',
  tilt: '俯仰 (tilt)',
  dolly: '推拉 (dolly)',
  tracking: '跟拍 (tracking)',
  handheld: '手持 (handheld)',
  drone: '航拍运镜 (drone)',
  mixed: '变速/复合运镜 (mixed)',
  unknown: '未知',
};

interface AnalysisDebugPageProps {
  projectId: string;
  initialAssetId: string;
  onBack: () => void;
}

export function AnalysisDebugPage({ projectId, initialAssetId, onBack }: AnalysisDebugPageProps) {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [assetId, setAssetId] = useState(initialAssetId);
  const [detail, setDetail] = useState<AssetAnalysisDetail | null>(null);
  const [selectedShotId, setSelectedShotId] = useState<string | null>(null);
  const [videoSource, setVideoSource] = useState<'proxy' | 'original'>('proxy');
  const [loading, setLoading] = useState(true);
  const [triggering, setTriggering] = useState(false);

  const loadProjectAssets = async () => {
    const { assets: list } = await api.getProject(projectId);
    setAssets(list.filter((a) => a.kind !== 'audio'));
  };

  const loadDetail = async (targetId: string) => {
    const data = await api.getAssetAnalysis(targetId);
    setDetail(data);
    if (data.shots.length > 0) {
      setSelectedShotId((prev) => (data.shots.some((s) => s.id === prev) ? prev : data.shots[0].id));
    } else {
      setSelectedShotId(null);
    }
    if (!data.asset.proxyKey) {
      setVideoSource('original');
    }
  };

  useEffect(() => {
    void loadProjectAssets();
  }, [projectId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadDetail(assetId)
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [assetId]);

  useEffect(() => {
    if (detail?.asset.analysisStatus !== 'analyzing') return;
    const timer = setInterval(() => {
      void loadDetail(assetId);
    }, 1500);
    return () => clearInterval(timer);
  }, [detail?.asset.analysisStatus, assetId]);

  const triggerAnalyze = async (force: boolean) => {
    setTriggering(true);
    try {
      await api.analyzeAsset(assetId, force);
      await loadDetail(assetId);
    } finally {
      setTriggering(false);
    }
  };

  const selectedShot: ShotRecord | null =
    detail?.shots.find((s) => s.id === selectedShotId) ?? detail?.shots[0] ?? null;

  const providerLabel =
    detail?.summary.visionProvider === 'mock'
      ? 'Mock'
      : detail?.summary.visionProvider === 'openai_compatible'
        ? 'API (OpenAI 兼容)'
        : '未运行';

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur px-6 py-3">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
            >
              <ArrowLeft className="h-4 w-4" />
              返回工作台
            </button>
            <span className="text-zinc-700">/</span>
            <h1 className="text-sm font-semibold text-zinc-100">Analysis Debug 视图</h1>
            <select
              value={assetId}
              onChange={(e) => setAssetId(e.target.value)}
              className="ml-2 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none max-w-[260px]"
            >
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.originalName} ({a.analysisStatus})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={triggering || detail?.asset.analysisStatus === 'analyzing'}
              onClick={() => void triggerAnalyze(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 px-3 py-1.5 text-xs text-zinc-200"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              分析 / 校验缓存
            </button>
            <button
              type="button"
              disabled={triggering || detail?.asset.analysisStatus === 'analyzing'}
              onClick={() => void triggerAnalyze(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-3 py-1.5 text-xs font-medium text-white"
            >
              重新分析（忽略缓存）
            </button>
          </div>
        </div>
      </header>

      {loading || !detail ? (
        <div className="flex h-[70vh] items-center justify-center gap-2 text-sm text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
          正在加载分析详情…
        </div>
      ) : (
        <main className="mx-auto max-w-7xl px-6 py-6 space-y-6">
          {/* 1. Original vs Proxy + FFprobe Metadata + Provider & Timing */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 rounded-2xl border border-zinc-800 bg-zinc-900/40 overflow-hidden flex flex-col">
              <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5 text-xs">
                <span className="font-medium text-zinc-200 flex items-center gap-1.5">
                  <Film className="h-3.5 w-3.5 text-indigo-400" />
                  视频预览
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={!detail.asset.proxyKey}
                    onClick={() => setVideoSource('proxy')}
                    className={[
                      'rounded px-2 py-0.5 text-[11px]',
                      videoSource === 'proxy'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-zinc-800 text-zinc-400 disabled:opacity-40',
                    ].join(' ')}
                  >
                    720p 代理
                  </button>
                  <button
                    type="button"
                    onClick={() => setVideoSource('original')}
                    className={[
                      'rounded px-2 py-0.5 text-[11px]',
                      videoSource === 'original'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-zinc-800 text-zinc-400',
                    ].join(' ')}
                  >
                    原始素材
                  </button>
                </div>
              </div>
              <div className="flex-1 bg-black flex items-center justify-center p-3 min-h-[220px]">
                {detail.asset.kind === 'video' ? (
                  <video
                    key={`${detail.asset.id}-${videoSource}`}
                    controls
                    src={
                      videoSource === 'proxy' && detail.asset.proxyKey
                        ? api.getAssetProxyUrl(detail.asset.id)
                        : api.getAssetMediaUrl(detail.asset.id)
                    }
                    className="max-h-[260px] w-full rounded object-contain"
                  />
                ) : (
                  <img
                    src={api.getAssetMediaUrl(detail.asset.id)}
                    alt={detail.asset.originalName}
                    className="max-h-[260px] rounded object-contain"
                  />
                )}
              </div>
            </div>

            <div className="lg:col-span-7 rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-300">
                  FFprobe 原始媒体信息 & 代理归一化映射
                </h2>
                <div className="flex items-center gap-2 text-[11px] font-mono">
                  <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-emerald-300">
                    Vision Provider: {providerLabel}
                  </span>
                  <span className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-300">
                    状态: {detail.asset.analysisStatus}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="rounded-xl bg-zinc-950 border border-zinc-800/80 p-2.5">
                  <div className="text-[10px] text-zinc-500">原始分辨率 / 比例 / FPS</div>
                  <div className="mt-1 font-mono text-zinc-200">
                    {detail.asset.width ?? '-'}×{detail.asset.height ?? '-'} (AR {detail.asset.aspectRatio ?? '-'}) @{' '}
                    {detail.asset.fps ?? '-'}fps
                  </div>
                </div>
                <div className="rounded-xl bg-zinc-950 border border-zinc-800/80 p-2.5">
                  <div className="text-[10px] text-zinc-500">时长 / 大小</div>
                  <div className="mt-1 font-mono text-zinc-200">
                    {formatDuration(detail.asset.durationSec)} · {formatBytes(detail.asset.sizeBytes)}
                  </div>
                </div>
                <div className="rounded-xl bg-zinc-950 border border-zinc-800/80 p-2.5">
                  <div className="text-[10px] text-zinc-500">编码 / 音轨</div>
                  <div className="mt-1 font-mono text-zinc-200 uppercase">
                    {detail.asset.codec ?? '-'} / {detail.asset.hasAudio ? detail.asset.audioCodec || 'audio' : '无音轨'}
                  </div>
                </div>
                <div className="rounded-xl bg-zinc-950 border border-zinc-800/80 p-2.5">
                  <div className="text-[10px] text-zinc-500">旋转 / HDR</div>
                  <div className="mt-1 font-mono text-zinc-200">
                    {detail.asset.rotation}° · {detail.asset.isHdr ? 'HDR (已转 SDR)' : 'SDR'}
                  </div>
                </div>
                <div className="rounded-xl bg-zinc-950 border border-zinc-800/80 p-2.5">
                  <div className="text-[10px] text-zinc-500">色彩信息</div>
                  <div className="mt-1 font-mono text-[11px] text-zinc-300 truncate">
                    {[detail.asset.colorSpace, detail.asset.colorTransfer, detail.asset.colorPrimaries]
                      .filter(Boolean)
                      .join(' / ') || '未标记 (默认 SDR)'}
                  </div>
                </div>
                <div className="rounded-xl bg-zinc-950 border border-zinc-800/80 p-2.5">
                  <div className="text-[10px] text-zinc-500">720p/30fps 代理</div>
                  <div className="mt-1 font-mono text-emerald-300">
                    {detail.asset.proxyKey
                      ? `${detail.asset.proxyWidth ?? '-'}×${detail.asset.proxyHeight ?? '-'} @ ${detail.asset.proxyFps ?? 30}fps`
                      : '未生成'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-zinc-800/80 text-xs">
                <div className="flex items-center gap-2 text-zinc-300">
                  <Database className="h-4 w-4 text-emerald-400" />
                  <div>
                    <div className="text-[10px] text-zinc-500">镜头 / 缓存命中</div>
                    <div className="font-mono">
                      {detail.summary.completedShots}/{detail.summary.totalShots} (命中 {detail.summary.cacheHits})
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-zinc-300">
                  <Timer className="h-4 w-4 text-amber-400" />
                  <div>
                    <div className="text-[10px] text-zinc-500">Vision 分析耗时</div>
                    <div className="font-mono">{detail.summary.totalDurationMs} ms</div>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-zinc-300">
                  <Cpu className="h-4 w-4 text-indigo-400" />
                  <div>
                    <div className="text-[10px] text-zinc-500">发送图片数</div>
                    <div className="font-mono">{detail.summary.totalImagesSent} 张</div>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-zinc-300">
                  <Activity className="h-4 w-4 text-sky-400" />
                  <div>
                    <div className="text-[10px] text-zinc-500">Total Tokens</div>
                    <div className="font-mono text-indigo-300">{detail.summary.totalTokens}</div>
                  </div>
                </div>
              </div>

              {detail.asset.analysisError && (
                <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-3 py-2 text-xs text-red-300">
                  错误：{detail.asset.analysisError}
                </div>
              )}
            </div>
          </section>

          {/* 2. Shot List + Keyframes + Contact Sheet + Motion Stats + ClipAnalysis + JSON */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Shot List */}
            <div className="lg:col-span-3 rounded-2xl border border-zinc-800 bg-zinc-900/40 p-3 space-y-2">
              <div className="flex items-center justify-between px-1 pb-1 border-b border-zinc-800/80">
                <span className="text-xs font-semibold text-zinc-200">
                  Shot 列表 ({detail.shots.length})
                </span>
              </div>
              {detail.shots.length === 0 ? (
                <div className="py-10 text-center text-xs text-zinc-500">
                  尚未切分镜头，请点击右上角运行分析
                </div>
              ) : (
                detail.shots.map((shot) => {
                  const active = shot.id === selectedShot?.id;
                  return (
                    <button
                      key={shot.id}
                      type="button"
                      onClick={() => setSelectedShotId(shot.id)}
                      className={[
                        'w-full text-left rounded-xl border p-2.5 transition-colors space-y-1',
                        active
                          ? 'border-indigo-500 bg-indigo-500/15'
                          : 'border-zinc-800 bg-zinc-950/60 hover:border-zinc-700',
                      ].join(' ')}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-semibold text-zinc-200">
                          Shot #{String(shot.shotIndex + 1).padStart(2, '0')}
                        </span>
                        {shot.status === 'completed' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                        ) : shot.status === 'failed' ? (
                          <AlertCircle className="h-3.5 w-3.5 text-red-400" />
                        ) : shot.status === 'analyzing' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                        ) : (
                          <Clock className="h-3.5 w-3.5 text-zinc-500" />
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-zinc-400">
                        {shot.visualStart.toFixed(2)}s → {shot.visualEnd.toFixed(2)}s ({shot.durationSec.toFixed(2)}s)
                      </div>
                      <div className="font-mono text-[10px] text-emerald-400">
                        可用区间: {shot.usableStart.toFixed(2)}s → {shot.usableEnd.toFixed(2)}s
                        {shot.segments.length > 1 ? ` · ${shot.segments.length}分段` : ''}
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px]">
                        {shot.analysisDurationMs !== null && (
                          <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-zinc-400">
                            {shot.analysisDurationMs}ms
                          </span>
                        )}
                        {shot.tokenUsage?.cacheHit && (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">
                            缓存命中
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Shot Detail */}
            <div className="lg:col-span-9 space-y-5">
              {!selectedShot ? (
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-12 text-center text-xs text-zinc-500">
                  暂无可查看的 Shot 数据
                </div>
              ) : (
                <>
                  {/* Individual Start / Mid / End Keyframes */}
                  <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-zinc-200">首 / 中 / 尾关键帧</span>
                      <span className="font-mono text-[11px] text-zinc-400">
                        {selectedShot.startSec.toFixed(2)}s – {selectedShot.endSec.toFixed(2)}s
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                      {(
                        [
                          { key: 'start', label: '首帧 (Start)', url: selectedShot.keyframeUrls.start },
                          { key: 'mid', label: '中帧 (Middle)', url: selectedShot.keyframeUrls.mid },
                          { key: 'end', label: '尾帧 (End)', url: selectedShot.keyframeUrls.end },
                        ] as const
                      ).map((frame) => (
                        <div
                          key={frame.key}
                          className="overflow-hidden rounded-xl border border-zinc-800 bg-black"
                        >
                          {frame.url ? (
                            <img src={frame.url} alt={frame.label} className="w-full max-h-[260px] object-contain bg-zinc-950" />
                          ) : (
                            <div className="flex aspect-video items-center justify-center text-[11px] text-zinc-600">
                              未生成
                            </div>
                          )}
                          <div className="border-t border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[10px] text-zinc-400">
                            {frame.label}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Contact Sheet */}
                  <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-zinc-200">
                        合成 Contact Sheet（原比例零黑边）
                      </span>
                      <span className="font-mono text-[11px] text-zinc-500">
                        Provider: {selectedShot.visionProvider === 'mock' ? 'Mock' : selectedShot.visionProvider || '-'} ·{' '}
                        {selectedShot.visionModel || '-'}
                      </span>
                    </div>
                    {selectedShot.contactSheetUrl ? (
                      <div className="flex justify-center rounded-xl border border-zinc-800 bg-zinc-950 p-2">
                        <img
                          src={selectedShot.contactSheetUrl}
                          alt="Contact Sheet"
                          className="max-h-[340px] max-w-full rounded object-contain"
                        />
                      </div>
                    ) : (
                      <div className="py-8 text-center text-xs text-zinc-500">Contact Sheet 尚未生成</div>
                    )}
                  </div>

                  {/* Usable Range & Sub-shot Segments */}
                  <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-zinc-200">
                        镜头可用区间与内部 Sub-shot 分段（{selectedShot.segments.length} 段）
                      </span>
                      <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                        usable: {selectedShot.usableStart.toFixed(2)}s → {selectedShot.usableEnd.toFixed(2)}s
                        （visual: {selectedShot.visualStart.toFixed(2)}s → {selectedShot.visualEnd.toFixed(2)}s）
                      </span>
                    </div>

                    {selectedShot.lightingEvents.length > 0 && (
                      <div className="space-y-1.5">
                        {selectedShot.lightingEvents.map((ev, idx) => (
                          <div
                            key={idx}
                            className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs text-amber-200 flex items-center justify-between gap-2"
                          >
                            <span>⚡ {ev.description}</span>
                            <span className="font-mono text-[10px] uppercase bg-amber-500/20 px-1.5 py-0.5 rounded">
                              {ev.type}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {selectedShot.segments.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        {selectedShot.segments.map((seg) => (
                          <div
                            key={seg.index}
                            className={[
                              'rounded-xl border p-2.5 space-y-1',
                              seg.isUsableCandidate
                                ? 'border-emerald-500/30 bg-emerald-500/5'
                                : 'border-zinc-800 bg-zinc-950/60',
                            ].join(' ')}
                          >
                            <div className="flex items-center justify-between font-mono text-[11px]">
                              <span className="text-zinc-200">
                                Seg #{seg.index + 1} · {seg.startSec.toFixed(2)}s–{seg.endSec.toFixed(2)}s ({seg.durationSec.toFixed(1)}s)
                              </span>
                              <span className="text-emerald-300">稳定 {seg.stabilityScore}分</span>
                            </div>
                            <div className="text-[11px] text-zinc-400">{seg.reason}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Motion Stats */}
                  {selectedShot.motionStats && (
                    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 space-y-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-zinc-200">
                          FFmpeg 4fps 帧间运动特征（辅助运镜判断）
                        </span>
                        <span className="rounded bg-sky-500/15 border border-sky-500/30 px-2 py-0.5 font-mono text-[11px] text-sky-300">
                          {selectedShot.motionStats.motionProfile}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-300">{selectedShot.motionStats.summary}</p>
                      <div className="grid grid-cols-3 gap-3 text-xs">
                        {[
                          { label: '前 1/3 段 MAFD', val: selectedShot.motionStats.startThirdMafd },
                          { label: '中 1/3 段 MAFD', val: selectedShot.motionStats.middleThirdMafd },
                          { label: '尾 1/3 段 MAFD', val: selectedShot.motionStats.endThirdMafd },
                        ].map((bar) => (
                          <div key={bar.label} className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                            <div className="flex justify-between text-[11px] text-zinc-400 mb-1.5">
                              <span>{bar.label}</span>
                              <span className="font-mono text-zinc-200">{bar.val}</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                              <div
                                className="h-full bg-sky-500 rounded-full"
                                style={{ width: `${Math.min(100, Math.round((bar.val / 20) * 100))}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* ClipAnalysis Card + ClipAnalysis JSON */}
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold text-zinc-200">结构化 ClipAnalysis</h3>
                        {selectedShot.clipAnalysis && (
                          <span className="font-mono text-xs text-emerald-400">
                            画质 {selectedShot.clipAnalysis.qualityScore}/100 · 置信度{' '}
                            {Math.round(selectedShot.clipAnalysis.confidence * 100)}%
                          </span>
                        )}
                      </div>
                      {selectedShot.clipAnalysis ? (
                        <div className="space-y-2.5 text-xs">
                          <div className="grid grid-cols-2 gap-2">
                            <div className="rounded-lg bg-zinc-950 border border-zinc-800/80 p-2">
                              <div className="text-[10px] text-zinc-500">场景</div>
                              <div className="mt-0.5 text-zinc-100">{selectedShot.clipAnalysis.scene}</div>
                            </div>
                            <div className="rounded-lg bg-zinc-950 border border-zinc-800/80 p-2">
                              <div className="text-[10px] text-zinc-500">主体</div>
                              <div className="mt-0.5 text-zinc-100">{selectedShot.clipAnalysis.subject}</div>
                            </div>
                            <div className="rounded-lg bg-zinc-950 border border-zinc-800/80 p-2">
                              <div className="text-[10px] text-zinc-500">景别</div>
                              <div className="mt-0.5 text-indigo-300">
                                {SHOT_TYPE_ZH[selectedShot.clipAnalysis.shotType] ?? selectedShot.clipAnalysis.shotType}
                              </div>
                            </div>
                            <div className="rounded-lg bg-zinc-950 border border-zinc-800/80 p-2">
                              <div className="text-[10px] text-zinc-500">运镜</div>
                              <div className="mt-0.5 text-violet-300">
                                {MOTION_ZH[selectedShot.clipAnalysis.cameraMotion] ??
                                  selectedShot.clipAnalysis.cameraMotion}
                              </div>
                            </div>
                            <div className="rounded-lg bg-zinc-950 border border-zinc-800/80 p-2">
                              <div className="text-[10px] text-zinc-500">光线 / 色调</div>
                              <div className="mt-0.5 text-zinc-200">
                                {selectedShot.clipAnalysis.lighting} · {selectedShot.clipAnalysis.color}
                              </div>
                            </div>
                            <div className="rounded-lg bg-zinc-950 border border-zinc-800/80 p-2">
                              <div className="text-[10px] text-zinc-500">构图</div>
                              <div className="mt-0.5 text-zinc-200">{selectedShot.clipAnalysis.composition}</div>
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-1.5">
                            {selectedShot.clipAnalysis.visualTags.map((t) => (
                              <span
                                key={t}
                                className="rounded-md bg-zinc-800 border border-zinc-700 px-2 py-0.5 text-[11px] text-zinc-300"
                              >
                                #{t}
                              </span>
                            ))}
                          </div>

                          <div className="grid grid-cols-2 gap-2 pt-1">
                            <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/20 p-2.5 space-y-1">
                              <div className="text-[10px] font-medium text-emerald-300">推荐用途</div>
                              {selectedShot.clipAnalysis.recommendedUse.suitable.length > 0 ? (
                                selectedShot.clipAnalysis.recommendedUse.suitable.map((u) => (
                                  <div key={u} className="flex items-center gap-1 text-emerald-200">
                                    <Check className="h-3 w-3 shrink-0" />
                                    <span>{u}</span>
                                  </div>
                                ))
                              ) : (
                                <span className="text-zinc-500">无</span>
                              )}
                            </div>
                            <div className="rounded-lg bg-red-500/10 border border-red-500/20 p-2.5 space-y-1">
                              <div className="text-[10px] font-medium text-red-300">不推荐</div>
                              {selectedShot.clipAnalysis.recommendedUse.avoid.length > 0 ? (
                                selectedShot.clipAnalysis.recommendedUse.avoid.map((u) => (
                                  <div key={u} className="flex items-center gap-1 text-red-200">
                                    <X className="h-3 w-3 shrink-0" />
                                    <span>{u}</span>
                                  </div>
                                ))
                              ) : (
                                <span className="text-zinc-500">无</span>
                              )}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="py-8 text-center text-xs text-zinc-500">
                          {selectedShot.error || '尚无 ClipAnalysis 结果'}
                        </div>
                      )}
                    </div>

                    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 space-y-2">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold text-zinc-200">ClipAnalysis / Vision JSON</h3>
                        <span className="font-mono text-[11px] text-zinc-500">
                          {selectedShot.analysisDurationMs !== null ? `${selectedShot.analysisDurationMs} ms` : '-'}
                        </span>
                      </div>
                      <pre className="max-h-[340px] overflow-auto rounded-xl bg-zinc-950 border border-zinc-800 p-3 font-mono text-[11px] text-zinc-300 leading-relaxed">
                        {selectedShot.visionRawJson
                          ? JSON.stringify(selectedShot.visionRawJson, null, 2)
                          : '// 尚未执行分析'}
                      </pre>
                    </div>
                  </div>
                </>
              )}
            </div>
          </section>
        </main>
      )}
    </div>
  );
}
