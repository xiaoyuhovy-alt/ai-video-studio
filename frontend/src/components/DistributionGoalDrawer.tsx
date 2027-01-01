import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileCheck2,
  Loader2,
  Play,
  RotateCcw,
  Save,
  ShieldAlert,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import type { Asset, Project } from '@shared/types';
import { ApiHttpError, distributionGoalApi } from '../api/distributionGoalApi';
import {
  AUDIENCE_STAGE_OPTIONS,
  DESIRED_ACTION_OPTIONS,
  GOAL_SOURCE_LABELS,
  PATH_LABELS,
  PRIMARY_OBJECTIVE_OPTIONS,
  type ContentDirectionRunView,
  type ContentPlanWithRunTraceView,
  type DesiredViewerAction,
  type DistributionGoalV0,
  type PrimaryObjective,
  type TargetAudienceStage,
} from '../types/distributionGoal';

interface DistributionGoalDrawerProps {
  open: boolean;
  project: Project;
  assets: Asset[];
  onClose: () => void;
}

type RunMode = 'baseline_no_goal' | 'goal_fit_enabled' | 'baseline_with_goal_snapshot';

function buildCandidateSummariesFromAssets(project: Project, assets: Asset[]) {
  const analyzed = assets.filter((a) => a.analysisStatus === 'completed');
  const factLines =
    analyzed.length > 0
      ? analyzed.slice(0, 8).map((a) => `${a.originalName}: ${a.primaryAnalysis?.scene || a.kind}`)
      : assets.slice(0, 8).map((a) => `${a.originalName} (${a.kind})`);
  const existingFactsSummary = factLines.length > 0 ? factLines : [`项目「${project.name}」素材集合`];
  const humanContext = project.briefNote.trim() ? [project.briefNote.trim()] : [];

  const hasSingle = assets.length >= 1;
  const hasMulti = assets.length >= 2;
  const hasHc = humanContext.length > 0 && hasMulti;

  return {
    existingFactsSummary,
    humanContext,
    candidatesByPath: [
      {
        pathId: 'PATH_1_ATOMIC',
        available: hasSingle,
        summary: hasSingle ? '单镜独立呈现核心画面' : '无可用素材',
        evidenceBasis: existingFactsSummary.slice(0, 2),
        requiredNewActions: [],
      },
      {
        pathId: 'PATH_2_COMPOSITE',
        available: hasMulti,
        summary: hasMulti ? '多镜组合形成跨镜头信息增量' : '素材不足两段，无法组合',
        evidenceBasis: existingFactsSummary.slice(0, 4),
        requiredNewActions: [],
      },
      {
        pathId: 'PATH_3_HUMAN_CONTEXT_COMPOSITE',
        available: hasHc,
        summary: hasHc ? '结合已确认项目背景形成多镜实证' : '未提供项目背景说明',
        evidenceBasis: [...existingFactsSummary.slice(0, 3), ...humanContext],
        requiredNewActions: [],
      },
      {
        pathId: 'PATH_4_CONTENT_DESIGN',
        available: true,
        summary: '设计新的真实可验证拍摄事件以补充信息或痛点入口',
        evidenceBasis: existingFactsSummary.slice(0, 2),
        requiredNewActions: ['按实拍协议执行补充拍摄'],
      },
      {
        pathId: 'PATH_5_ABORT',
        available: true,
        summary: '若所有路径性价比不足则诚实停止生产',
        evidenceBasis: existingFactsSummary.slice(0, 1),
        requiredNewActions: [],
      },
    ],
  };
}

export function DistributionGoalDrawer({
  open,
  project,
  assets,
  onClose,
}: DistributionGoalDrawerProps) {
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState<DistributionGoalV0 | null>(null);
  const [runs, setRuns] = useState<ContentDirectionRunView[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);

  // Explicit run form state (NEVER implicitly reads project.purpose or auto-applies draft)
  const [runMode, setRunMode] = useState<RunMode>('baseline_no_goal');
  const [stage, setStage] = useState<TargetAudienceStage | ''>('');
  const [objective, setObjective] = useState<PrimaryObjective | ''>('');
  const [action, setAction] = useState<DesiredViewerAction | ''>('');
  const [parentRunId, setParentRunId] = useState<string | null>(null);

  const [savingDraft, setSavingDraft] = useState(false);
  const [running, setRunning] = useState(false);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [boundPlan, setBoundPlan] = useState<ContentPlanWithRunTraceView | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [draftRes, runsRes] = await Promise.all([
        distributionGoalApi.getDraft(project.id),
        distributionGoalApi.listRuns(project.id, includeArchived),
      ]);
      setDraft(draftRes.defaultDistributionGoal);
      setRuns(runsRes.runs);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载发布目标与历史决策失败');
    } finally {
      setLoading(false);
    }
  }, [project.id, includeArchived]);

  useEffect(() => {
    if (open) {
      void loadData();
    }
  }, [open, loadData]);

  if (!open) return null;

  const isFormGoalComplete = Boolean(stage && objective && action);
  const currentFormGoal: DistributionGoalV0 | null = isFormGoalComplete
    ? {
        targetAudienceStage: stage as TargetAudienceStage,
        primaryObjective: objective as PrimaryObjective,
        desiredViewerAction: action as DesiredViewerAction,
      }
    : null;

  const handleApplyDraftToForm = () => {
    if (!draft) return;
    setStage(draft.targetAudienceStage);
    setObjective(draft.primaryObjective);
    setAction(draft.desiredViewerAction);
    if (runMode === 'baseline_no_goal') {
      setRunMode('goal_fit_enabled');
    }
    setStatusMsg('已将项目草稿预填至本次决策表单（仍需点击执行提交才会生效）');
    setErrorMsg(null);
  };

  const handleSaveDraft = async () => {
    if (!currentFormGoal) {
      setErrorMsg('保存草稿需完整填写全部 3 个目标字段（受众阶段、核心目标、期望动作）');
      return;
    }
    setSavingDraft(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await distributionGoalApi.saveDraft(project.id, currentFormGoal);
      setDraft(res.defaultDistributionGoal);
      setStatusMsg('已更新项目默认草稿（仅用于表单预填，不影响任何历史决策）');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存草稿失败');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleClearDraft = async () => {
    setSavingDraft(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await distributionGoalApi.saveDraft(project.id, null);
      setDraft(null);
      setStatusMsg('已清空项目默认草稿（历史决策快照不受影响）');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '清空草稿失败');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleExecuteRun = async () => {
    setErrorMsg(null);
    setStatusMsg(null);

    let distributionGoal: DistributionGoalV0 | null = null;
    let goalFitEnabled = false;

    if (runMode === 'baseline_no_goal') {
      distributionGoal = null;
      goalFitEnabled = false;
    } else {
      if (!currentFormGoal) {
        setErrorMsg('请完整填写受众阶段、核心目标与期望动作，或切换为「暂不确定 / Baseline 模式」');
        return;
      }
      distributionGoal = currentFormGoal;
      goalFitEnabled = runMode === 'goal_fit_enabled';
    }

    setRunning(true);
    try {
      const base = buildCandidateSummariesFromAssets(project, assets);
      const idempotencyKey = `ui_${project.id}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const res = await distributionGoalApi.createRun(
        project.id,
        {
          domainLabel: project.name,
          ...base,
          distributionGoal,
          goalFitEnabled,
          parentRunId,
        },
        idempotencyKey
      );
      setParentRunId(null);
      setStatusMsg(
        `新决策已不可变落库 (${res.run.runId.slice(0, 14)}…) · Winner: ${PATH_LABELS[res.run.winnerPath]}`
      );
      setExpandedRunId(res.run.runId);
      await loadData();
    } catch (err) {
      if (err instanceof ApiHttpError) {
        setErrorMsg(`[${err.code}] ${err.message}`);
      } else {
        setErrorMsg(err instanceof Error ? err.message : '执行 Content Direction 失败');
      }
    } finally {
      setRunning(false);
    }
  };

  const handleArchiveRun = async (runId: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await distributionGoalApi.archiveRun(project.id, runId);
      setStatusMsg(`已软归档决策 ${runId.slice(0, 14)}…（历史审计链保持可读）`);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '归档失败');
    }
  };

  const handleDeleteRun = async (runId: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await distributionGoalApi.deleteRun(project.id, runId);
      setStatusMsg(`已删除未被引用的决策 ${runId.slice(0, 14)}…`);
      await loadData();
    } catch (err) {
      if (err instanceof ApiHttpError) {
        setErrorMsg(`[${err.code}] ${err.message}`);
      } else {
        setErrorMsg(err instanceof Error ? err.message : '删除失败');
      }
    }
  };

  const handleBindContentPlan = async (runId: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const out = await distributionGoalApi.createContentPlan(project.id, runId);
      setBoundPlan(out);
      setStatusMsg(
        `已生成单一来源 Content Plan (${out.record.planId.slice(0, 14)}…)，唯一绑定 Run ${runId.slice(0, 14)}…`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '生成 Content Plan 失败');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-zinc-800 bg-zinc-950 text-zinc-100 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold">发布目标与不可变决策快照（Distribution Goal v1）</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-red-900/60 bg-red-950/50 px-3 py-2 text-xs text-red-200">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <span>{errorMsg}</span>
            </div>
          )}
          {statusMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-900/60 bg-emerald-950/40 px-3 py-2 text-xs text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span>{statusMsg}</span>
            </div>
          )}

          {/* Section 1: Project Draft (UI pre-fill only) */}
          <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-zinc-200">
                项目默认草稿（仅用于表单预填，永不自动生效）
              </h3>
              <div className="flex items-center gap-2">
                {draft && (
                  <>
                    <button
                      type="button"
                      onClick={handleApplyDraftToForm}
                      className="rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/25"
                    >
                      填入本次决策表单
                    </button>
                    <button
                      type="button"
                      disabled={savingDraft}
                      onClick={() => void handleClearDraft()}
                      className="rounded-md border border-zinc-700 px-2 py-1 text-[11px] text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                    >
                      清空草稿
                    </button>
                  </>
                )}
              </div>
            </div>
            {draft ? (
              <div className="flex flex-wrap gap-2 text-[11px] text-zinc-300">
                <span className="rounded bg-zinc-800 px-2 py-0.5">受众: {draft.targetAudienceStage}</span>
                <span className="rounded bg-zinc-800 px-2 py-0.5">目标: {draft.primaryObjective}</span>
                <span className="rounded bg-zinc-800 px-2 py-0.5">动作约束: {draft.desiredViewerAction}</span>
              </div>
            ) : (
              <p className="text-xs text-zinc-500">
                当前项目未保存默认草稿。后端绝不会从项目用途（{project.purpose || '未设'}）自动推断发布目标。
              </p>
            )}
          </section>

          {/* Section 2: Explicit Decision Run Submission Form */}
          <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-zinc-200">新建不可变决策快照（Option C）</h3>
              {parentRunId && (
                <div className="flex items-center gap-1.5 rounded bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-300">
                  <span>基于父 Run 修正: {parentRunId.slice(0, 12)}…</span>
                  <button
                    type="button"
                    onClick={() => setParentRunId(null)}
                    className="hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>

            {/* 3-mode selector strictly matching Contract truth table */}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setRunMode('baseline_no_goal')}
                className={`rounded-lg border px-2.5 py-2 text-left text-[11px] transition-colors ${
                  runMode === 'baseline_no_goal'
                    ? 'border-indigo-500 bg-indigo-500/15 text-indigo-200'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700'
                }`}
              >
                <div className="font-medium">暂不确定 / Baseline</div>
                <div className="mt-0.5 text-[10px] opacity-80">不传目标，按素材客观基线</div>
              </button>
              <button
                type="button"
                onClick={() => setRunMode('goal_fit_enabled')}
                className={`rounded-lg border px-2.5 py-2 text-left text-[11px] transition-colors ${
                  runMode === 'goal_fit_enabled'
                    ? 'border-indigo-500 bg-indigo-500/15 text-indigo-200'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700'
                }`}
              >
                <div className="font-medium">设定目标 + 启用 Goal-Fit</div>
                <div className="mt-0.5 text-[10px] opacity-80">三字段完整必填，参与适配</div>
              </button>
              <button
                type="button"
                onClick={() => setRunMode('baseline_with_goal_snapshot')}
                className={`rounded-lg border px-2.5 py-2 text-left text-[11px] transition-colors ${
                  runMode === 'baseline_with_goal_snapshot'
                    ? 'border-indigo-500 bg-indigo-500/15 text-indigo-200'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700'
                }`}
              >
                <div className="font-medium">记录目标 · 关闭 Goal-Fit</div>
                <div className="mt-0.5 text-[10px] opacity-80">走 Baseline 并保留目标快照</div>
              </button>
            </div>

            {runMode !== 'baseline_no_goal' && (
              <div className="space-y-3 pt-1">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-300">
                    1. 受众关系阶段 (targetAudienceStage) *
                  </label>
                  <select
                    value={stage}
                    onChange={(e) => setStage(e.target.value as TargetAudienceStage | '')}
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="">请选择受众关系阶段…</option>
                    {AUDIENCE_STAGE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label} — {opt.hint}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-300">
                    2. 核心发布目标 (primaryObjective) *
                  </label>
                  <select
                    value={objective}
                    onChange={(e) => setObjective(e.target.value as PrimaryObjective | '')}
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="">请选择核心发布目标…</option>
                    {PRIMARY_OBJECTIVE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-300">
                    3. 期望观众动作 (desiredViewerAction) *
                  </label>
                  <select
                    value={action}
                    onChange={(e) => setAction(e.target.value as DesiredViewerAction | '')}
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="">请选择期望观众动作…</option>
                    {DESIRED_ACTION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[10px] text-zinc-500">
                    契约约束：desiredViewerAction 仅作为核心目标的结果约束提示，绝不作为 Goal-Fit 独立加分项。
                  </p>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                disabled={savingDraft || !isFormGoalComplete}
                onClick={() => void handleSaveDraft()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5" />
                保存为项目草稿
              </button>

              <button
                type="button"
                disabled={running || (runMode !== 'baseline_no_goal' && !isFormGoalComplete)}
                onClick={() => void handleExecuteRun()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                {running ? '执行决策中…' : '执行并固化新决策快照'}
              </button>
            </div>
          </section>

          {/* Latest Bound Content Plan Trace */}
          {boundPlan && (
            <section className="rounded-xl border border-emerald-800/50 bg-emerald-950/20 p-3.5 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-emerald-300">
                  单一来源 Content Plan 已绑定 ({boundPlan.record.planId.slice(0, 14)}…)
                </span>
                <button
                  type="button"
                  onClick={() => setBoundPlan(null)}
                  className="text-zinc-400 hover:text-zinc-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="text-[11px] text-zinc-300">
                唯一来源 Run：<code className="text-emerald-200">{boundPlan.sourceRunTrace.runId}</code> · Winner：
                <span className="ml-1 font-medium">{PATH_LABELS[boundPlan.sourceRunTrace.winnerPath]}</span>
              </div>
              <div className="text-[11px] text-zinc-400">
                目标快照：
                {boundPlan.sourceRunTrace.distributionGoalSnapshot
                  ? `${boundPlan.sourceRunTrace.distributionGoalSnapshot.targetAudienceStage} / ${boundPlan.sourceRunTrace.distributionGoalSnapshot.primaryObjective} / ${boundPlan.sourceRunTrace.distributionGoalSnapshot.desiredViewerAction}`
                  : '无（Baseline）'}{' '}
                · Goal-Fit: {boundPlan.sourceRunTrace.goalFitEnabled ? '启用' : '关闭'}
              </div>
            </section>
          )}

          {/* Section 3: Immutable Decision Runs History */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-zinc-200">
                不可变历史决策快照（共 {runs.length} 条）
              </h3>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
                <input
                  type="checkbox"
                  checked={includeArchived}
                  onChange={(e) => setIncludeArchived(e.target.checked)}
                  className="rounded border-zinc-700 bg-zinc-900"
                />
                显示已归档
              </label>
            </div>

            {loading ? (
              <div className="flex items-center gap-2 py-6 text-xs text-zinc-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                加载中…
              </div>
            ) : runs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-800 py-8 text-center text-xs text-zinc-500">
                暂无决策快照。可在上方选择 Baseline 或设定发布目标后执行。
              </div>
            ) : (
              <div className="space-y-2.5">
                {runs.map((run) => {
                  const expanded = expandedRunId === run.runId;
                  const evals = Object.values(run.result.goalFitSummary?.evaluationsByPath ?? {});
                  return (
                    <div
                      key={run.runId}
                      className={`rounded-xl border p-3.5 text-xs ${
                        run.status === 'archived'
                          ? 'border-zinc-800/60 bg-zinc-900/30 opacity-75'
                          : 'border-zinc-800 bg-zinc-900/70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-indigo-500/20 px-2 py-0.5 text-[11px] font-semibold text-indigo-300">
                              {PATH_LABELS[run.winnerPath]}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] ${
                                run.goalFitEnabled
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-zinc-800 text-zinc-400'
                              }`}
                            >
                              {run.goalFitEnabled ? 'Goal-Fit 启用' : 'Baseline 模式'}
                            </span>
                            <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
                              {GOAL_SOURCE_LABELS[run.goalSource]}
                            </span>
                            {run.status === 'archived' && (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                                已归档
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-zinc-400">
                            {run.distributionGoalSnapshot ? (
                              <>
                                目标快照：{run.distributionGoalSnapshot.targetAudienceStage} /{' '}
                                {run.distributionGoalSnapshot.primaryObjective} /{' '}
                                {run.distributionGoalSnapshot.desiredViewerAction}
                              </>
                            ) : (
                              '未设定发布目标（客观基线）'
                            )}
                          </div>
                          {run.parentRunId && (
                            <div className="text-[10px] text-amber-400/80">
                              血缘父 Run: {run.parentRunId}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => setExpandedRunId(expanded ? null : run.runId)}
                          className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                        >
                          {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                        </button>
                      </div>

                      <p className="mt-2 text-[11px] leading-relaxed text-zinc-300">
                        {run.result.winnerSelection.whyWinnerWins}
                      </p>

                      {expanded && (
                        <div className="mt-3 space-y-2 border-t border-zinc-800 pt-2.5 text-[11px]">
                          {evals.length > 0 && (
                            <div className="space-y-1">
                              <div className="font-medium text-zinc-400">Goal-Fit 路径诊断：</div>
                              {evals.map((gf) =>
                                gf ? (
                                  <div
                                    key={gf.pathId}
                                    className="rounded bg-zinc-950/80 px-2.5 py-1.5 text-[10px] text-zinc-300"
                                  >
                                    <span className="font-semibold text-zinc-200">{gf.pathId}</span> ·{' '}
                                    <span className="text-indigo-300">{gf.goalFit}</span> ({gf.reasonCode}) ·{' '}
                                    <span>adjustment={gf.rewardAdjustment}</span>
                                    {gf.isProjectedNotYetOccurred && (
                                      <span className="ml-1.5 rounded bg-amber-500/20 px-1 text-amber-300">
                                        尚未发生条件性提案
                                      </span>
                                    )}
                                  </div>
                                ) : null
                              )}
                            </div>
                          )}
                          <div className="grid grid-cols-2 gap-1 text-[10px] text-zinc-500">
                            <span>Run ID: {run.runId}</span>
                            <span>Selector: {run.selectorVersion}</span>
                            <span>Model: {run.stage1Model}</span>
                            <span>AssetHash: {run.assetSetHash.slice(0, 12)}…</span>
                            <span>CodeRev: {run.codeRevision}</span>
                            <span>Audit: {run.allAuditChecksPassed ? 'PASS' : 'FAIL'}</span>
                          </div>
                        </div>
                      )}

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/70 pt-2">
                        <span className="text-[10px] text-zinc-500">
                          {new Date(run.createdAt).toLocaleString()}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setParentRunId(run.runId);
                              if (run.distributionGoalSnapshot) {
                                setStage(run.distributionGoalSnapshot.targetAudienceStage);
                                setObjective(run.distributionGoalSnapshot.primaryObjective);
                                setAction(run.distributionGoalSnapshot.desiredViewerAction);
                                setRunMode(
                                  run.goalFitEnabled ? 'goal_fit_enabled' : 'baseline_with_goal_snapshot'
                                );
                              } else {
                                setRunMode('baseline_no_goal');
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-1 text-[10px] text-zinc-300 hover:bg-zinc-800"
                          >
                            <RotateCcw className="h-3 w-3" />
                            基于此修正新建
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleBindContentPlan(run.runId)}
                            className="inline-flex items-center gap-1 rounded border border-emerald-700/60 bg-emerald-950/30 px-2 py-1 text-[10px] text-emerald-300 hover:bg-emerald-900/40"
                          >
                            <FileCheck2 className="h-3 w-3" />
                            绑定 Content Plan
                          </button>
                          {run.status !== 'archived' && (
                            <button
                              type="button"
                              onClick={() => void handleArchiveRun(run.runId)}
                              className="inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-1 text-[10px] text-zinc-400 hover:bg-zinc-800"
                            >
                              <Archive className="h-3 w-3" />
                              归档
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDeleteRun(run.runId)}
                            className="inline-flex items-center gap-1 rounded border border-red-900/50 px-2 py-1 text-[10px] text-red-400 hover:bg-red-950/40"
                          >
                            <Trash2 className="h-3 w-3" />
                            删除
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
