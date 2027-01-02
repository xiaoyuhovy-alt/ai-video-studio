import { useEffect, useState } from 'react';
import { ArrowLeft, Download, Settings, Loader2, Bug, Target } from 'lucide-react';
import { api } from '../api/client';
import { AssetPanel } from '../components/AssetPanel';
import { VideoPreview } from '../components/VideoPreview';
import { DirectorPanel } from '../components/DirectorPanel';
import { Timeline } from '../components/Timeline';
import { ExportPanel } from '../components/ExportPanel';
import { DistributionGoalDrawer } from '../components/DistributionGoalDrawer';
import type { Asset, EditPlan, Project, ProjectPurpose, ProjectVibe, SelectedShot } from '@shared/types';

interface ProjectPageProps {
  projectId: string;
  onBack: () => void;
  onOpenSettings: () => void;
  onOpenDebug: (assetId: string) => void;
}

export function ProjectPage({ projectId, onBack, onOpenSettings, onOpenDebug }: ProjectPageProps) {
  const [project, setProject] = useState<Project | null>(null);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [plans, setPlans] = useState<EditPlan[]>([]);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [goalDrawerOpen, setGoalDrawerOpen] = useState(false);
  const [analyzingAll, setAnalyzingAll] = useState(false);
  const [generatingPlans, setGeneratingPlans] = useState(false);
  const [directorError, setDirectorError] = useState<string | null>(null);

  const refreshProject = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [{ project: p, assets: list }, { plans: savedPlans }] = await Promise.all([
        api.getProject(projectId),
        api.listDirectorPlans(projectId),
      ]);
      setProject(p);
      setAssets(list);
      setPlans(savedPlans);
      setSelectedAssetId((prev) => (prev && list.some((a) => a.id === prev) ? prev : list[0]?.id ?? null));
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : '加载项目失败');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void refreshProject(false);
  }, [projectId]);

  const hasAnalyzing = assets.some((a) => a.analysisStatus === 'analyzing');

  useEffect(() => {
    if (!hasAnalyzing && !analyzingAll) return;
    const timer = setInterval(() => {
      void refreshProject(true).then(() => {
        setAnalyzingAll(false);
      });
    }, 1800);
    return () => clearInterval(timer);
  }, [hasAnalyzing, analyzingAll, projectId]);

  const selectedAsset = assets.find((a) => a.id === selectedAssetId) ?? null;
  const activePlan = plans.find((p) => p.isActive) ?? plans[0] ?? null;

  const handleUploaded = (newAssets: Asset[]) => {
    setAssets((prev) => [...prev, ...newAssets]);
    if (!selectedAssetId && newAssets[0]) {
      setSelectedAssetId(newAssets[0].id);
    }
  };

  const handleDeleteAsset = async (assetId: string) => {
    await api.deleteAsset(assetId);
    setAssets((prev) => {
      const next = prev.filter((a) => a.id !== assetId);
      if (selectedAssetId === assetId) {
        setSelectedAssetId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleAnalyzeAll = async () => {
    setAnalyzingAll(true);
    try {
      await api.analyzeProject(projectId, false);
      await refreshProject(true);
    } finally {
      setTimeout(() => setAnalyzingAll(false), 1200);
    }
  };

  const handleAnalyzeAsset = async (assetId: string, force = false) => {
    await api.analyzeAsset(assetId, force);
    await refreshProject(true);
  };

  const handleUpdateBrief = async (patch: {
    purpose?: ProjectPurpose;
    vibe?: ProjectVibe;
    briefNote?: string;
  }) => {
    if (!project) return;
    const { project: updated } = await api.updateProject(project.id, patch);
    setProject(updated);
  };

  const handleGeneratePlans = async (targetDuration: number) => {
    setGeneratingPlans(true);
    setDirectorError(null);
    try {
      const { plans: newPlans } = await api.generateDirectorPlans(projectId, targetDuration);
      setPlans(newPlans);
    } catch (err) {
      setDirectorError(err instanceof Error ? err.message : '生成导演方案失败');
    } finally {
      setGeneratingPlans(false);
    }
  };

  const handleSelectPlan = async (planId: string) => {
    const { plans: nextPlans } = await api.selectDirectorPlan(projectId, planId);
    setPlans(nextPlans);
  };

  const handleUpdatePlanShots = async (
    nextSelected: SelectedShot[],
    nextRejected: EditPlan['rejectedShots']
  ) => {
    if (!activePlan) return;
    const { plans: nextPlans } = await api.updateDirectorPlan(projectId, activePlan.id, {
      selectedShots: nextSelected,
      rejectedShots: nextRejected,
    });
    setPlans(nextPlans);
  };

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-zinc-950 text-zinc-400 gap-2 text-sm">
        <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
        正在加载工作台…
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-zinc-950 text-zinc-300 gap-3">
        <p className="text-sm text-red-400">{error || '项目不存在'}</p>
        <button
          type="button"
          onClick={onBack}
          className="rounded-xl bg-zinc-800 hover:bg-zinc-700 px-4 py-2 text-xs"
        >
          返回项目列表
        </button>
      </div>
    );
  }

  const debugTargetId =
    selectedAsset && selectedAsset.kind !== 'audio'
      ? selectedAsset.id
      : assets.find((a) => a.kind !== 'audio')?.id;

  return (
    <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100 overflow-hidden">
      {/* Studio Top Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-zinc-800/80 bg-zinc-950 px-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100 transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            项目列表
          </button>
          <span className="text-zinc-700">/</span>
          <h1 className="truncate text-sm font-semibold text-zinc-100">{project.name}</h1>
          {project.purpose && (
            <span className="hidden sm:inline-block rounded-md bg-zinc-900 border border-zinc-800 px-2 py-0.5 text-[11px] text-zinc-400">
              {project.purpose}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {debugTargetId && (
            <button
              type="button"
              onClick={() => onOpenDebug(debugTargetId)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1.5 text-xs text-zinc-300 transition-colors"
              title="打开开发用 Analysis Debug 页面"
            >
              <Bug className="h-3.5 w-3.5 text-sky-400" />
              Analysis Debug
            </button>
          )}
          <button
            type="button"
            onClick={() => setGoalDrawerOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 hover:bg-indigo-500/25 px-3 py-1.5 text-xs font-medium text-indigo-300 transition-colors"
            title="发布目标与不可变决策快照 (Distribution Goal v1)"
          >
            <Target className="h-3.5 w-3.5" />
            发布目标
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
            title="AI 与渲染设置"
          >
            <Settings className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
          >
            <Download className="h-3.5 w-3.5" />
            导出
          </button>
        </div>
      </header>

      {/* Main Three-Column Workspace */}
      <div className="grid flex-1 min-h-0 overflow-hidden grid-cols-[290px_minmax(0,1fr)_410px]">
        <AssetPanel
          projectId={project.id}
          assets={assets}
          selectedAssetId={selectedAssetId}
          analyzingAll={analyzingAll || hasAnalyzing}
          onSelect={(asset) => setSelectedAssetId(asset.id)}
          onUploaded={handleUploaded}
          onDelete={(id) => void handleDeleteAsset(id)}
          onAnalyzeAll={() => void handleAnalyzeAll()}
          onAnalyzeAsset={(id, force) => void handleAnalyzeAsset(id, force)}
          onOpenDebug={onOpenDebug}
        />
        <VideoPreview
          projectId={project.id}
          asset={selectedAsset}
          onUploaded={handleUploaded}
        />
        <DirectorPanel
          project={project}
          assets={assets}
          plans={plans}
          activePlan={activePlan}
          generating={generatingPlans}
          directorError={directorError}
          onUpdateBrief={handleUpdateBrief}
          onGeneratePlans={handleGeneratePlans}
          onSelectPlan={handleSelectPlan}
          onSelectAssetId={(id) => setSelectedAssetId(id)}
        />
      </div>

      {/* Bottom AI Timeline */}
      <Timeline
        assets={assets}
        activePlan={activePlan}
        selectedAssetId={selectedAssetId}
        onSelectAsset={(asset) => setSelectedAssetId(asset.id)}
        onSelectAssetId={(id) => setSelectedAssetId(id)}
        onUpdatePlanShots={(nextSel, nextRej) => void handleUpdatePlanShots(nextSel, nextRej)}
      />

      <ExportPanel
        open={exportOpen}
        project={project}
        assets={assets}
        plans={plans}
        activePlan={activePlan}
        onPlansUpdated={(updated) => setPlans(updated)}
        onClose={() => setExportOpen(false)}
      />

      <DistributionGoalDrawer
        open={goalDrawerOpen}
        project={project}
        assets={assets}
        onClose={() => setGoalDrawerOpen(false)}
      />
    </div>
  );
}
