import { useState } from 'react';
import {
  Film,
  Image as ImageIcon,
  Music,
  Trash2,
  Volume2,
  ScanEye,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Clock,
  RotateCcw,
  Bug,
} from 'lucide-react';
import { api } from '../api/client';
import { formatDuration, formatBytes } from '../utils/format';
import { VideoUploader } from './VideoUploader';
import type { AnalysisStatus, Asset, AssetKind } from '@shared/types';

const SHOT_TYPE_LABELS: Record<string, string> = {
  wide: '全景',
  medium: '中景',
  close_up: '特写',
  detail: '细节',
  aerial: '航拍',
  unknown: '未知景别',
};

const MOTION_LABELS: Record<string, string> = {
  static: '固定',
  slow_pan: '缓慢横移',
  fast_pan: '快速横移',
  tilt: '俯仰',
  dolly: '推拉',
  tracking: '跟拍',
  handheld: '手持',
  drone: '航拍运镜',
  mixed: '变速/复合',
  unknown: '未知运镜',
};

function StatusBadge({ status, shotCount }: { status: AnalysisStatus; shotCount?: number }) {
  if (status === 'analyzing') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-sky-500/15 border border-sky-500/30 px-1.5 py-0.5 text-[10px] text-sky-300">
        <Loader2 className="h-2.5 w-2.5 animate-spin" />
        analyzing
      </span>
    );
  }
  if (status === 'completed') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] text-emerald-300">
        <CheckCircle2 className="h-2.5 w-2.5" />
        completed{shotCount ? ` · ${shotCount}镜头` : ''}
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-red-500/15 border border-red-500/30 px-1.5 py-0.5 text-[10px] text-red-300">
        <AlertCircle className="h-2.5 w-2.5" />
        failed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded bg-zinc-800 border border-zinc-700/80 px-1.5 py-0.5 text-[10px] text-zinc-400">
      <Clock className="h-2.5 w-2.5" />
      pending
    </span>
  );
}

interface AssetPanelProps {
  projectId: string;
  assets: Asset[];
  selectedAssetId: string | null;
  analyzingAll: boolean;
  onSelect: (asset: Asset) => void;
  onUploaded: (newAssets: Asset[]) => void;
  onDelete: (assetId: string) => void;
  onAnalyzeAll: () => void;
  onAnalyzeAsset: (assetId: string, force?: boolean) => void;
  onOpenDebug: (assetId: string) => void;
}

export function AssetPanel({
  projectId,
  assets,
  selectedAssetId,
  analyzingAll,
  onSelect,
  onUploaded,
  onDelete,
  onAnalyzeAll,
  onAnalyzeAsset,
  onOpenDebug,
}: AssetPanelProps) {
  const [filter, setFilter] = useState<'all' | AssetKind>('all');

  const filtered = filter === 'all' ? assets : assets.filter((a) => a.kind === filter);
  const videoCount = assets.filter((a) => a.kind === 'video').length;
  const imageCount = assets.filter((a) => a.kind === 'image').length;
  const audioCount = assets.filter((a) => a.kind === 'audio').length;
  const analyzableCount = videoCount + imageCount;

  return (
    <aside className="flex h-full flex-col border-r border-zinc-800/80 bg-zinc-950/80">
      <div className="flex items-center justify-between border-b border-zinc-800/80 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold tracking-wide text-zinc-200 uppercase">素材库</span>
          <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-400">
            {assets.length}
          </span>
        </div>
        {analyzableCount > 0 && (
          <button
            type="button"
            disabled={analyzingAll}
            onClick={onAnalyzeAll}
            className="inline-flex items-center gap-1 rounded-lg bg-sky-600/90 hover:bg-sky-500 disabled:opacity-50 px-2.5 py-1 text-[11px] font-medium text-white transition-colors"
            title="对所有待分析或失败的素材运行预处理 + Vision 分析"
          >
            {analyzingAll ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <ScanEye className="h-3 w-3" />
            )}
            分析素材
          </button>
        )}
      </div>

      <div className="p-3 border-b border-zinc-800/80">
        <VideoUploader projectId={projectId} compact onUploaded={onUploaded} />
      </div>

      <div className="flex items-center gap-1 px-3 py-2 border-b border-zinc-800/60 text-[11px]">
        {(
          [
            { key: 'all', label: `全部 ${assets.length}` },
            { key: 'video', label: `视频 ${videoCount}` },
            { key: 'image', label: `图片 ${imageCount}` },
            { key: 'audio', label: `音频 ${audioCount}` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setFilter(tab.key)}
            className={[
              'rounded-md px-2 py-1 transition-colors',
              filter === tab.key
                ? 'bg-zinc-800 text-zinc-100 font-medium'
                : 'text-zinc-500 hover:text-zinc-300',
            ].join(' ')}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {filtered.length === 0 ? (
          <div className="py-10 text-center text-xs text-zinc-500">
            {assets.length === 0 ? '还没有素材，拖入文件即可开始' : '当前分类暂无素材'}
          </div>
        ) : (
          filtered.map((asset, index) => {
            const selected = asset.id === selectedAssetId;
            const analysis = asset.primaryAnalysis;
            return (
              <div
                key={asset.id}
                onClick={() => onSelect(asset)}
                className={[
                  'group relative rounded-xl border p-2 cursor-pointer transition-all space-y-2',
                  selected
                    ? 'border-indigo-500/70 bg-indigo-500/10'
                    : 'border-zinc-800/70 bg-zinc-900/40 hover:border-zinc-700 hover:bg-zinc-900',
                ].join(' ')}
              >
                <div className="flex items-center gap-2.5">
                  <div className="relative h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-zinc-900 border border-zinc-800 flex items-center justify-center">
                    {asset.thumbnailKey ? (
                      <img
                        src={api.getAssetThumbnailUrl(asset.id)}
                        alt={asset.originalName}
                        className="h-full w-full object-cover"
                        loading="lazy"
                      />
                    ) : asset.kind === 'audio' ? (
                      <Music className="h-5 w-5 text-emerald-400" />
                    ) : asset.kind === 'image' ? (
                      <ImageIcon className="h-5 w-5 text-sky-400" />
                    ) : (
                      <Film className="h-5 w-5 text-zinc-500" />
                    )}

                    {asset.durationSec !== null && (
                      <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 py-0.5 text-[10px] font-mono text-zinc-100">
                        {formatDuration(asset.durationSec)}
                      </span>
                    )}
                    {asset.isHdr && (
                      <span className="absolute top-1 left-1 rounded bg-amber-500/80 px-1 text-[9px] font-bold text-black">
                        HDR
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-mono text-zinc-500">
                        #{String(index + 1).padStart(2, '0')}
                      </span>
                      <p className="truncate text-xs font-medium text-zinc-200" title={asset.originalName}>
                        {asset.originalName}
                      </p>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-zinc-500">
                      {asset.width && asset.height && (
                        <span>
                          {asset.width}×{asset.height}
                        </span>
                      )}
                      {asset.fps && <span>· {asset.fps}fps</span>}
                      <span>· {formatBytes(asset.sizeBytes)}</span>
                      {asset.kind === 'video' && asset.hasAudio && (
                        <Volume2 className="h-3 w-3 text-zinc-400" />
                      )}
                    </div>
                    {asset.kind !== 'audio' && (
                      <div className="mt-1.5 flex items-center justify-between gap-1">
                        <StatusBadge status={asset.analysisStatus} shotCount={asset.shotCount} />
                        <div className="flex items-center gap-1">
                          {(asset.analysisStatus === 'pending' || asset.analysisStatus === 'failed') && (
                            <button
                              type="button"
                              title={asset.analysisStatus === 'failed' ? '重试分析' : '开始分析'}
                              onClick={(e) => {
                                e.stopPropagation();
                                onAnalyzeAsset(asset.id, false);
                              }}
                              className="rounded px-1.5 py-0.5 text-[10px] bg-zinc-800 hover:bg-sky-600 text-zinc-300 hover:text-white transition-colors inline-flex items-center gap-0.5"
                            >
                              <RotateCcw className="h-2.5 w-2.5" />
                              {asset.analysisStatus === 'failed' ? '重试' : '分析'}
                            </button>
                          )}
                          <button
                            type="button"
                            title="打开 Analysis Debug 详情"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenDebug(asset.id);
                            }}
                            className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-indigo-300 transition-colors"
                          >
                            <Bug className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="删除素材"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDelete(asset.id);
                            }}
                            className="opacity-0 group-hover:opacity-100 rounded p-1 text-zinc-500 hover:bg-red-500/15 hover:text-red-400 transition-all"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Error hint */}
                {asset.analysisStatus === 'failed' && asset.analysisError && (
                  <div
                    className="rounded-lg bg-red-500/10 border border-red-500/20 px-2 py-1 text-[10px] text-red-300 truncate"
                    title={asset.analysisError}
                  >
                    {asset.analysisError}
                  </div>
                )}

                {/* Compact ClipAnalysis tags when completed */}
                {analysis && (
                  <div className="rounded-lg bg-zinc-950/80 border border-zinc-800/80 px-2 py-1.5 space-y-1 text-[10px]">
                    <div className="flex items-center justify-between gap-1 text-zinc-200">
                      <span className="truncate font-medium" title={analysis.scene}>
                        {analysis.scene}
                      </span>
                      <span className="shrink-0 font-mono text-emerald-400">
                        {analysis.qualityScore}分
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-indigo-300">
                        {SHOT_TYPE_LABELS[analysis.shotType] ?? analysis.shotType}
                      </span>
                      <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-violet-300">
                        {MOTION_LABELS[analysis.cameraMotion] ?? analysis.cameraMotion}
                      </span>
                      {analysis.visualTags.slice(0, 3).map((tag) => (
                        <span key={tag} className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-400">
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
