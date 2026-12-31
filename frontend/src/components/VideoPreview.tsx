import { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  SkipBack,
  SkipForward,
  Film,
  Music,
  Maximize2,
} from 'lucide-react';
import { api } from '../api/client';
import { formatTimecode, formatBytes } from '../utils/format';
import { VideoUploader } from './VideoUploader';
import type { Asset } from '@shared/types';

interface VideoPreviewProps {
  projectId: string;
  asset: Asset | null;
  onUploaded: (newAssets: Asset[]) => void;
}

export function VideoPreview({ projectId, asset, onUploaded }: VideoPreviewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(asset?.durationSec ?? 0);
  }, [asset?.id, asset?.durationSec]);

  const mediaEl = asset?.kind === 'audio' ? audioRef.current : videoRef.current;

  const togglePlay = () => {
    const el = asset?.kind === 'audio' ? audioRef.current : videoRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play();
    } else {
      el.pause();
    }
  };

  const seekBy = (delta: number) => {
    if (!mediaEl) return;
    mediaEl.currentTime = Math.max(0, Math.min(duration || mediaEl.duration || 0, mediaEl.currentTime + delta));
  };

  const handleScrub = (val: number) => {
    if (!mediaEl) return;
    mediaEl.currentTime = val;
    setCurrentTime(val);
  };

  const cycleRate = () => {
    const rates = [1, 1.5, 2, 0.5];
    const next = rates[(rates.indexOf(playbackRate) + 1) % rates.length];
    setPlaybackRate(next);
    if (mediaEl) mediaEl.playbackRate = next;
  };

  const toggleFullscreen = () => {
    if (videoRef.current?.requestFullscreen) {
      void videoRef.current.requestFullscreen();
    }
  };

  if (!asset) {
    return (
      <section className="flex h-full flex-col items-center justify-center bg-zinc-950 p-8">
        <div className="w-full max-w-md space-y-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-900 border border-zinc-800">
            <Film className="h-6 w-6 text-indigo-400" />
          </div>
          <div>
            <h3 className="text-sm font-medium text-zinc-200">视频预览区</h3>
            <p className="mt-1 text-xs text-zinc-500">
              从左侧素材库选择一个镜头，或直接拖入素材开始
            </p>
          </div>
          <VideoUploader projectId={projectId} onUploaded={onUploaded} />
        </div>
      </section>
    );
  }

  const mediaUrl = api.getAssetMediaUrl(asset.id);

  return (
    <section className="flex h-full flex-col bg-zinc-950 overflow-hidden">
      {/* Top metadata bar */}
      <div className="flex items-center justify-between border-b border-zinc-800/80 px-4 py-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="rounded bg-indigo-500/15 border border-indigo-500/30 px-1.5 py-0.5 text-[10px] font-mono text-indigo-300 uppercase">
            {asset.kind}
          </span>
          <span className="truncate font-medium text-zinc-200" title={asset.originalName}>
            {asset.originalName}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono text-zinc-400">
          {asset.width && asset.height && (
            <span className="rounded bg-zinc-900 border border-zinc-800 px-1.5 py-0.5">
              {asset.width}×{asset.height}
            </span>
          )}
          {asset.fps && (
            <span className="rounded bg-zinc-900 border border-zinc-800 px-1.5 py-0.5">
              {asset.fps} fps
            </span>
          )}
          {asset.codec && (
            <span className="rounded bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 uppercase">
              {asset.codec}
            </span>
          )}
          <span className="text-zinc-500">{formatBytes(asset.sizeBytes)}</span>
        </div>
      </div>

      {/* Viewport */}
      <div className="relative flex-1 flex items-center justify-center bg-black/90 p-4 overflow-hidden min-h-0">
        {asset.kind === 'video' && (
          <video
            key={asset.id}
            ref={videoRef}
            src={mediaUrl}
            muted={muted}
            playsInline
            onClick={togglePlay}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onLoadedMetadata={(e) => {
              setDuration(e.currentTarget.duration || asset.durationSec || 0);
              e.currentTarget.playbackRate = playbackRate;
            }}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            className="max-h-full max-w-full rounded-lg shadow-2xl cursor-pointer object-contain"
          />
        )}

        {asset.kind === 'image' && (
          <img
            key={asset.id}
            src={mediaUrl}
            alt={asset.originalName}
            className="max-h-full max-w-full rounded-lg shadow-2xl object-contain"
          />
        )}

        {asset.kind === 'audio' && (
          <div className="flex flex-col items-center gap-4 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-3xl bg-emerald-500/10 border border-emerald-500/30">
              <Music className="h-9 w-9 text-emerald-400" />
            </div>
            <div>
              <p className="text-sm font-medium text-zinc-200">{asset.originalName}</p>
              <p className="text-xs text-zinc-500 mt-1">音频素材预览</p>
            </div>
            <audio
              key={asset.id}
              ref={audioRef}
              src={mediaUrl}
              muted={muted}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
              onLoadedMetadata={(e) => {
                setDuration(e.currentTarget.duration || asset.durationSec || 0);
                e.currentTarget.playbackRate = playbackRate;
              }}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            />
          </div>
        )}
      </div>

      {/* Transport bar */}
      {(asset.kind === 'video' || asset.kind === 'audio') && (
        <div className="border-t border-zinc-800/80 bg-zinc-950 px-4 py-2.5 space-y-2">
          <input
            type="range"
            min={0}
            max={duration || 1}
            step={0.05}
            value={Math.min(currentTime, duration || 1)}
            onChange={(e) => handleScrub(Number(e.target.value))}
            className="w-full accent-indigo-500 h-1.5 cursor-pointer"
          />
          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => seekBy(-5)}
                title="后退 5 秒"
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <SkipBack className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
              >
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
              </button>
              <button
                type="button"
                onClick={() => seekBy(5)}
                title="前进 5 秒"
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <SkipForward className="h-4 w-4" />
              </button>
              <span className="ml-2 font-mono text-[11px] text-zinc-300">
                {formatTimecode(currentTime)}{' '}
                <span className="text-zinc-500">/ {formatTimecode(duration)}</span>
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={cycleRate}
                className="rounded-md bg-zinc-900 border border-zinc-800 px-2 py-1 font-mono text-[11px] text-zinc-300 hover:border-zinc-700"
              >
                {playbackRate}x
              </button>
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              >
                {muted ? <VolumeX className="h-4 w-4 text-red-400" /> : <Volume2 className="h-4 w-4" />}
              </button>
              {asset.kind === 'video' && (
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                >
                  <Maximize2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
