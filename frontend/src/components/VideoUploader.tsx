import { useRef, useState } from 'react';
import { Upload, Loader2, AlertCircle } from 'lucide-react';
import { api } from '../api/client';
import type { Asset } from '@shared/types';

const ACCEPT = '.mp4,.mov,.webm,.jpg,.jpeg,.png,.wav,.mp3';

interface VideoUploaderProps {
  projectId: string;
  compact?: boolean;
  onUploaded: (newAssets: Asset[]) => void;
}

export function VideoUploader({ projectId, compact = false, onUploaded }: VideoUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || uploading) return;
    const files = Array.from(fileList);
    setError(null);
    setUploading(true);
    setProgress(0);
    try {
      const result = await api.uploadAssets(projectId, files, setProgress);
      if (result.assets.length > 0) {
        onUploaded(result.assets);
      }
      if (result.rejected.length > 0) {
        setError(
          `部分文件已跳过：${result.rejected.map((r) => `${r.name} (${r.reason})`).join('；')}`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败');
    } finally {
      setUploading(false);
      setProgress(0);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => void handleFiles(e.target.files)}
      />

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void handleFiles(e.dataTransfer.files);
        }}
        onClick={() => !uploading && inputRef.current?.click()}
        className={[
          'cursor-pointer rounded-xl border border-dashed transition-colors',
          compact ? 'px-3 py-3' : 'px-6 py-10',
          dragging
            ? 'border-indigo-400 bg-indigo-500/10'
            : 'border-zinc-700 bg-zinc-900/50 hover:border-zinc-500 hover:bg-zinc-900',
        ].join(' ')}
      >
        <div className="flex flex-col items-center justify-center text-center gap-2">
          {uploading ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
              <div className="text-xs text-zinc-300">
                正在上传并提取元数据… {progress}%
              </div>
              <div className="w-full max-w-[200px] h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className="h-full bg-indigo-500 transition-all duration-150"
                  style={{ width: `${Math.max(8, progress)}%` }}
                />
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2 text-zinc-200">
                <Upload className={compact ? 'h-4 w-4 text-indigo-400' : 'h-6 w-6 text-indigo-400'} />
                <span className={compact ? 'text-xs font-medium' : 'text-sm font-medium'}>
                  {compact ? '拖入或点击上传素材' : '拖入视频 / 图片 / 音频素材，或点击选择'}
                </span>
              </div>
              <p className="text-[11px] text-zinc-500">
                支持 MP4 · MOV · WebM · JPG · PNG · WAV · MP3
              </p>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-red-500/10 border border-red-500/30 px-2.5 py-2 text-xs text-red-300">
          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
