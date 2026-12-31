import { useRef, useState } from 'react';
import { X, Sparkles, Upload, FileVideo, Loader2 } from 'lucide-react';
import { api } from '../api/client';
import type { Project, ProjectPurpose, ProjectVibe } from '@shared/types';

const PURPOSES: Exclude<ProjectPurpose, ''>[] = [
  '企业宣传',
  '产品展示',
  '工程展示',
  '获客',
  '社交媒体',
];

const VIBES: Array<{ value: ProjectVibe; label: string; hint?: string }> = [
  { value: 'ai_decide', label: '我不确定 → 让 AI 决定', hint: '推荐' },
  { value: '新颖', label: '新颖' },
  { value: '稳重', label: '稳重' },
  { value: '高级', label: '高级' },
  { value: '专业', label: '专业' },
  { value: '纪实', label: '纪实' },
];

interface NewProjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (project: Project) => void;
}

export function NewProjectModal({ open, onClose, onCreated }: NewProjectModalProps) {
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState<ProjectPurpose>('');
  const [vibe, setVibe] = useState<ProjectVibe>('ai_decide');
  const [briefNote, setBriefNote] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('请输入项目名称');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const { project } = await api.createProject({
        name: name.trim(),
        purpose,
        vibe,
        briefNote: briefNote.trim(),
      });
      if (files.length > 0) {
        await api.uploadAssets(project.id, files, setUploadProgress);
      }
      onCreated(project);
      setName('');
      setPurpose('');
      setVibe('ai_decide');
      setBriefNote('');
      setFiles([]);
      setUploadProgress(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建项目失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-xl rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-zinc-800 px-6 py-4">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-indigo-400" />
            <h2 className="text-base font-semibold text-zinc-100">新建项目</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              项目名称 <span className="text-red-400">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：膜结构车棚宣传片"
              autoFocus
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-2">
              视频用途 <span className="text-zinc-500 font-normal">（可不填）</span>
            </label>
            <div className="flex flex-wrap gap-2">
              {PURPOSES.map((item) => {
                const active = purpose === item;
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setPurpose(active ? '' : item)}
                    className={[
                      'rounded-lg px-3 py-1.5 text-xs font-medium border transition-colors',
                      active
                        ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200',
                    ].join(' ')}
                  >
                    {item}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-2">
              想要的感觉
            </label>
            <div className="flex flex-wrap gap-2">
              {VIBES.map((item) => {
                const active = vibe === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setVibe(item.value)}
                    className={[
                      'rounded-lg px-3 py-1.5 text-xs font-medium border transition-colors flex items-center gap-1.5',
                      active
                        ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200',
                    ].join(' ')}
                  >
                    <span>{item.label}</span>
                    {item.hint && (
                      <span className="rounded bg-indigo-500/30 px-1 py-0.5 text-[10px] text-indigo-200">
                        {item.hint}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              一句话补充需求 <span className="text-zinc-500 font-normal">（可选）</span>
            </label>
            <textarea
              rows={2}
              value={briefNote}
              onChange={(e) => setBriefNote(e.target.value)}
              placeholder="例如：我不太确定想要什么方向，但希望新颖或者稳重，突出施工专业度。"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none resize-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              初始素材 <span className="text-zinc-500 font-normal">（可稍后在项目内上传）</span>
            </label>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".mp4,.mov,.webm,.jpg,.jpeg,.png,.wav,.mp3"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) {
                  setFiles((prev) => [...prev, ...Array.from(e.target.files!)]);
                }
              }}
            />
            <div
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files.length > 0) {
                  setFiles((prev) => [...prev, ...Array.from(e.dataTransfer.files)]);
                }
              }}
              className="cursor-pointer rounded-xl border border-dashed border-zinc-700 bg-zinc-900/50 hover:border-zinc-500 px-4 py-4 text-center transition-colors"
            >
              <Upload className="mx-auto h-5 w-5 text-zinc-400 mb-1" />
              <div className="text-xs text-zinc-300">点击或拖入素材（MP4 / MOV / WebM / JPG / PNG / WAV / MP3）</div>
            </div>
            {files.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {files.map((f, idx) => (
                  <span
                    key={`${f.name}-${idx}`}
                    className="inline-flex items-center gap-1 rounded-md bg-zinc-900 border border-zinc-800 px-2 py-1 text-[11px] text-zinc-300"
                  >
                    <FileVideo className="h-3 w-3 text-indigo-400" />
                    <span className="max-w-[160px] truncate">{f.name}</span>
                    <button
                      type="button"
                      onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-zinc-500 hover:text-zinc-200"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-zinc-800">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl px-4 py-2 text-sm text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 px-5 py-2 text-sm font-medium text-white transition-colors"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {submitting
                ? files.length > 0
                  ? `创建并上传中 (${uploadProgress}%)…`
                  : '创建中…'
                : '创建并进入工作台'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
