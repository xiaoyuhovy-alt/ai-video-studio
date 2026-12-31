import { Film, Ban, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { formatDuration } from '../utils/format';
import type { Asset, EditPlan, EditPlanRole, SelectedShot } from '@shared/types';

const ROLE_COLORS: Record<EditPlanRole, string> = {
  hook: 'border-rose-500/60 bg-rose-500/20 text-rose-100',
  establishing: 'border-sky-500/60 bg-sky-500/20 text-sky-100',
  process: 'border-indigo-500/60 bg-indigo-500/20 text-indigo-100',
  detail: 'border-cyan-500/60 bg-cyan-500/20 text-cyan-100',
  craftsmanship: 'border-amber-500/60 bg-amber-500/20 text-amber-100',
  transition: 'border-zinc-500/60 bg-zinc-700/40 text-zinc-100',
  climax: 'border-fuchsia-500/60 bg-fuchsia-500/20 text-fuchsia-100',
  ending: 'border-emerald-500/60 bg-emerald-500/20 text-emerald-100',
};

interface TimelineProps {
  assets: Asset[];
  activePlan: EditPlan | null;
  selectedAssetId: string | null;
  onSelectAsset: (asset: Asset) => void;
  onSelectAssetId: (assetId: string) => void;
  onUpdatePlanShots?: (nextSelected: SelectedShot[], nextRejected: EditPlan['rejectedShots']) => void;
}

export function Timeline({
  assets,
  activePlan,
  selectedAssetId,
  onSelectAsset,
  onSelectAssetId,
  onUpdatePlanShots,
}: TimelineProps) {
  const videoAssets = assets.filter((a) => a.kind === 'video' || a.kind === 'image');
  const rawTotalSec = videoAssets.reduce((sum, a) => sum + (a.durationSec ?? 3), 0);

  const moveShot = (index: number, dir: -1 | 1) => {
    if (!activePlan || !onUpdatePlanShots) return;
    const target = index + dir;
    if (target < 0 || target >= activePlan.selectedShots.length) return;
    const copy = [...activePlan.selectedShots];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    onUpdatePlanShots(copy, activePlan.rejectedShots);
  };

  const rejectShot = (index: number) => {
    if (!activePlan || !onUpdatePlanShots) return;
    const copy = [...activePlan.selectedShots];
    const [removed] = copy.splice(index, 1);
    const nextRejected = [
      ...activePlan.rejectedShots,
      {
        shotId: removed.shotId,
        assetId: removed.assetId,
        clipName: removed.clipName,
        reason: '人工从时间线移出',
        anomalies: [],
      },
    ];
    onUpdatePlanShots(copy, nextRejected);
  };

  return (
    <section className="relative z-20 flex h-48 shrink-0 flex-col border-t border-zinc-800/80 bg-zinc-950 select-none">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-zinc-800/80 px-4 py-1.5 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-zinc-200">AI 时间线</span>
          {activePlan ? (
            <span className="rounded bg-indigo-500/15 border border-indigo-500/30 px-2 py-0.5 text-[10px] text-indigo-300">
              {activePlan.styleLabel} · 可编辑导演序列（{activePlan.selectedShots.length} 镜头）
            </span>
          ) : (
            <span className="rounded bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
              参数化轨道 · 点击右侧「生成双风格导演方案」自动编排
            </span>
          )}
        </div>
        <div className="font-mono text-[11px] text-zinc-400">
          {activePlan
            ? `成片时长：${activePlan.actualDuration.toFixed(1)}s / 目标 ${activePlan.targetDuration}s`
            : `原始素材总时长：${formatDuration(rawTotalSec)}`}
        </div>
      </div>

      {/* Tracks */}
      <div className="flex-1 overflow-x-auto overflow-y-hidden p-3 space-y-2.5">
        {activePlan ? (
          <>
            {/* Directed Video Track */}
            <div className="flex items-center gap-2.5">
              <div className="flex w-16 shrink-0 items-center gap-1.5 text-[11px] text-zinc-400">
                <Film className="h-3.5 w-3.5 text-indigo-400" />
                <span>入选轨</span>
              </div>
              <div className="flex flex-1 items-center gap-1.5 rounded-lg bg-zinc-900/70 border border-zinc-800/80 p-1.5 min-h-[62px]">
                {activePlan.selectedShots.map((shot, idx) => {
                  const widthPx = Math.max(132, Math.min(260, Math.round(shot.duration * 30)));
                  const selected = shot.assetId === selectedAssetId;
                  const roleCls = ROLE_COLORS[shot.role] ?? ROLE_COLORS.process;
                  return (
                    <div
                      key={shot.id}
                      onClick={() => onSelectAssetId(shot.assetId)}
                      style={{ width: `${widthPx}px` }}
                      className={[
                        'group shrink-0 rounded-lg border px-2 py-1.5 cursor-pointer transition-all space-y-1',
                        roleCls,
                        selected ? 'ring-2 ring-white/60' : 'opacity-90 hover:opacity-100',
                      ].join(' ')}
                      title={`${shot.clipName} (${shot.sourceStart}s–${shot.sourceEnd}s)\n${shot.reason}`}
                    >
                      <div className="flex items-center justify-between gap-1 text-[10px]">
                        <span className="font-mono font-bold uppercase">{shot.role}</span>
                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={(e) => {
                              e.stopPropagation();
                              moveShot(idx, -1);
                            }}
                            className="rounded bg-black/40 p-0.5 hover:bg-black/70 disabled:opacity-30"
                            title="左移"
                          >
                            <ChevronLeft className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === activePlan.selectedShots.length - 1}
                            onClick={(e) => {
                              e.stopPropagation();
                              moveShot(idx, 1);
                            }}
                            className="rounded bg-black/40 p-0.5 hover:bg-black/70 disabled:opacity-30"
                            title="右移"
                          >
                            <ChevronRight className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              rejectShot(idx);
                            }}
                            className="rounded bg-black/40 p-0.5 hover:bg-red-600"
                            title="移出时间线"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                      <div className="truncate text-[11px] font-medium">
                        #{idx + 1} {shot.clipName}
                      </div>
                      <div className="flex items-center justify-between font-mono text-[10px] opacity-80">
                        <span>
                          {shot.sourceStart.toFixed(1)}–{shot.sourceEnd.toFixed(1)}s
                        </span>
                        <span>{shot.duration.toFixed(1)}s</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Rejected Shots Track */}
            <div className="flex items-center gap-2.5">
              <div className="flex w-16 shrink-0 items-center gap-1.5 text-[11px] text-zinc-400">
                <Ban className="h-3.5 w-3.5 text-red-400" />
                <span>已淘汰</span>
              </div>
              <div className="flex flex-1 items-center gap-1.5 rounded-lg bg-zinc-900/50 border border-zinc-800/60 p-1.5 min-h-[34px]">
                {activePlan.rejectedShots.length === 0 ? (
                  <span className="px-2 text-[11px] text-zinc-600">所有已分析镜头均已入选</span>
                ) : (
                  activePlan.rejectedShots.map((rej) => (
                    <button
                      key={rej.shotId}
                      type="button"
                      onClick={() => onSelectAssetId(rej.assetId)}
                      title={rej.reason}
                      className="shrink-0 inline-flex items-center gap-1.5 rounded-md border border-red-500/30 bg-red-500/10 px-2 py-1 text-[11px] text-red-300 hover:bg-red-500/20"
                    >
                      <span className="font-medium">{rej.clipName}</span>
                      <span className="max-w-[180px] truncate text-[10px] opacity-75">
                        ({rej.reason})
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </>
        ) : (
          /* Fallback: raw asset preview before Director runs */
          <div className="flex items-center gap-2.5">
            <div className="flex w-16 shrink-0 items-center gap-1.5 text-[11px] text-zinc-400">
              <Film className="h-3.5 w-3.5 text-indigo-400" />
              <span>素材</span>
            </div>
            <div className="flex flex-1 items-center gap-1.5 rounded-lg bg-zinc-900/70 border border-zinc-800/80 p-1.5 min-h-[44px]">
              {videoAssets.length === 0 ? (
                <span className="px-2 text-[11px] text-zinc-600">
                  上传素材并完成分析后，点击右侧 AI 导演生成双风格时间线
                </span>
              ) : (
                videoAssets.map((asset, idx) => {
                  const dur = asset.durationSec ?? 3;
                  const widthPx = Math.max(76, Math.min(200, Math.round(dur * 14)));
                  const selected = asset.id === selectedAssetId;
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() => onSelectAsset(asset)}
                      style={{ width: `${widthPx}px` }}
                      className={[
                        'shrink-0 flex items-center justify-between gap-1 rounded-md px-2 py-1 text-left text-[11px] border transition-colors',
                        selected
                          ? 'border-indigo-400 bg-indigo-500/30 text-indigo-100'
                          : 'border-indigo-500/30 bg-indigo-500/15 text-indigo-200/90 hover:bg-indigo-500/25',
                      ].join(' ')}
                    >
                      <span className="truncate font-medium">
                        #{idx + 1} {asset.originalName}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] opacity-75">{dur.toFixed(1)}s</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
