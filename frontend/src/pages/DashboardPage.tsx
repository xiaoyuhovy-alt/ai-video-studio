import { useEffect, useState } from 'react';
import { Plus, Film, Clock, Trash2, Settings, Clapperboard, FolderOpen } from 'lucide-react';
import { api } from '../api/client';
import { formatDate, formatDuration } from '../utils/format';
import { NewProjectModal } from '../components/NewProjectModal';
import type { Project } from '@shared/types';

interface DashboardPageProps {
  onOpenProject: (projectId: string) => void;
  onOpenSettings: () => void;
}

export function DashboardPage({ onOpenProject, onOpenSettings }: DashboardPageProps) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const { projects: list } = await api.listProjects();
      setProjects(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleDelete = async (e: React.MouseEvent, project: Project) => {
    e.stopPropagation();
    if (!window.confirm(`确定删除项目「${project.name}」及其所有素材吗？`)) return;
    await api.deleteProject(project.id);
    setProjects((prev) => prev.filter((p) => p.id !== project.id));
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600/20 border border-indigo-500/40">
              <Clapperboard className="h-5 w-5 text-indigo-400" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-zinc-100">AI Video Studio</h1>
              <p className="text-[11px] text-zinc-500">上传素材 → AI 理解 → AI 导演 → 自动剪辑</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-300 transition-colors"
            >
              <Settings className="h-3.5 w-3.5" />
              设置
            </button>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-medium text-white transition-colors shadow-lg shadow-indigo-600/20"
            >
              <Plus className="h-4 w-4" />
              新建项目
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-8">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-sm font-semibold text-zinc-200">最近项目</h2>
          <span className="text-xs text-zinc-500">共 {projects.length} 个项目</span>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-52 rounded-2xl border border-zinc-800/80 bg-zinc-900/40 animate-pulse"
              />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/30 py-20 text-center px-6">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-zinc-900 border border-zinc-800 mb-4">
              <FolderOpen className="h-7 w-7 text-indigo-400" />
            </div>
            <h3 className="text-sm font-medium text-zinc-200">还没有视频项目</h3>
            <p className="mt-1.5 max-w-sm text-xs text-zinc-500 leading-relaxed">
              点击「新建项目」，上传你的现场空镜或产品素材，先跑通素材库与实时预览。
            </p>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-5 py-2.5 text-xs font-medium text-white transition-colors"
            >
              <Plus className="h-4 w-4" />
              创建第一个项目
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {projects.map((project) => (
              <div
                key={project.id}
                onClick={() => onOpenProject(project.id)}
                className="group cursor-pointer overflow-hidden rounded-2xl border border-zinc-800/80 bg-zinc-900/40 hover:border-indigo-500/60 hover:bg-zinc-900/80 transition-all"
              >
                <div className="relative aspect-video bg-zinc-900 flex items-center justify-center overflow-hidden border-b border-zinc-800/80">
                  {project.coverThumbnailUrl ? (
                    <img
                      src={project.coverThumbnailUrl}
                      alt={project.name}
                      className="h-full w-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                    />
                  ) : (
                    <Film className="h-8 w-8 text-zinc-700" />
                  )}

                  <button
                    type="button"
                    title="删除项目"
                    onClick={(e) => void handleDelete(e, project)}
                    className="absolute top-2.5 right-2.5 opacity-0 group-hover:opacity-100 rounded-lg bg-black/70 p-1.5 text-zinc-400 hover:text-red-400 transition-all"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>

                  <div className="absolute bottom-2 left-2 flex items-center gap-1.5">
                    {project.purpose && (
                      <span className="rounded-md bg-black/75 backdrop-blur px-2 py-0.5 text-[10px] text-zinc-200">
                        {project.purpose}
                      </span>
                    )}
                    <span className="rounded-md bg-indigo-600/85 px-2 py-0.5 text-[10px] text-white">
                      {project.vibe === 'ai_decide' ? 'AI 决定风格' : project.vibe}
                    </span>
                  </div>
                </div>

                <div className="p-4">
                  <h3 className="truncate text-sm font-semibold text-zinc-100">{project.name}</h3>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-500">
                    <div className="flex items-center gap-3">
                      <span className="inline-flex items-center gap-1">
                        <Film className="h-3 w-3" />
                        {project.assetCount ?? 0} 个素材
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Clock className="h-3 w-3" />
                        {formatDuration(project.totalDurationSec)}
                      </span>
                    </div>
                    <span>{formatDate(project.updatedAt)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      <NewProjectModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onCreated={(project) => {
          setModalOpen(false);
          onOpenProject(project.id);
        }}
      />
    </div>
  );
}
