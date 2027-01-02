import { useEffect, useState } from 'react';
import { Loader2, Play, CheckCircle2, XCircle, Circle, MinusCircle, ChevronDown, ChevronRight, Ban, Sparkles } from 'lucide-react';

/* Loose view types mirroring backend/src/pipeline/contentFirstOrchestrator.ts (read-only rendering). */
type StepStatus = 'pending' | 'running' | 'done' | 'skipped' | 'failed';
interface Step { id: string; label: string; status: StepStatus; note: string | null; error: string | null }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
export interface ContentFirstPipeline {
  pipelineId: string;
  status: 'running' | 'completed' | 'failed' | 'interrupted_by_restart';
  createdAt: string;
  trendHonestyNotice?: string;
  steps: Step[];
  outputs: Any;
  finalDecision: { winnerPath: string | null; aborted: boolean; reason: string | null };
  contentPlanApproval?: {
    decision: 'approved' | 'rejected';
    decidedBy: string;
    decidedAt: string;
    sourcePlanId: string;
    note: string | null;
  } | null;
  productionAuthorization?: {
    authorized: true;
    authorizedBy: string;
    authorizedAt: string;
    scope: 'openfilm_handoff_only' | 'openfilm_handoff_and_render';
    sourcePlanId: string;
    note: string | null;
  } | null;
  openfilmHandoff?: Any;
  error: string | null;
}

const PATH_LABEL: Record<string, string> = {
  PATH_1_ATOMIC: '单镜直接做',
  PATH_2_COMPOSITE: '多镜组合做',
  PATH_3_HUMAN_CONTEXT_COMPOSITE: '补充背景后组合做',
  PATH_4_CONTENT_DESIGN: '设计补拍后再做',
  PATH_5_ABORT: '不建议生产',
};

const AUDIENCE = [
  ['', '不设目标（仅 Baseline）'],
  ['cold_public', '公域陌生人'],
  ['targeted_industry', '行业精准人群'],
  ['existing_prospect', '已有潜在客户'],
  ['existing_customer', '老客户'],
  ['internal_brand', '内部/品牌'],
] as const;
const OBJECTIVE = [
  ['brand_awareness', '品牌曝光'],
  ['cold_acquisition', '冷启动拉新'],
  ['lead_generation', '获取线索'],
  ['trust_building', '建立信任'],
  ['capability_proof', '能力证明'],
  ['demand_conversion', '需求转化'],
] as const;
const ACTION = [
  ['watch_retention', '看完'],
  ['follow', '关注'],
  ['comment', '评论'],
  ['dm', '私信'],
  ['inquiry', '咨询'],
  ['lead_form', '留资'],
  ['purchase', '购买'],
] as const;

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `请求失败 (${res.status})`);
  return data as T;
}

function StepIcon({ s }: { s: StepStatus }) {
  if (s === 'running') return <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />;
  if (s === 'done') return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />;
  if (s === 'failed') return <XCircle className="h-3.5 w-3.5 text-rose-400" />;
  if (s === 'skipped') return <MinusCircle className="h-3.5 w-3.5 text-zinc-500" />;
  return <Circle className="h-3.5 w-3.5 text-zinc-600" />;
}

function Section({ title, count, children, defaultOpen = false }: { title: string; count?: number; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/40">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-1.5 px-2.5 py-2 text-left text-xs font-semibold text-zinc-200">
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        {title}
        {count !== undefined && <span className="ml-auto text-[10px] font-normal text-zinc-500">{count}</span>}
      </button>
      {open && <div className="space-y-2 px-2.5 pb-2.5 text-[11px] leading-relaxed text-zinc-300">{children}</div>}
    </div>
  );
}

const Tag = ({ children, tone = 'zinc' }: { children: React.ReactNode; tone?: 'zinc' | 'green' | 'amber' | 'rose' | 'sky' }) => {
  const map = {
    zinc: 'bg-zinc-800 text-zinc-300',
    green: 'bg-emerald-500/15 text-emerald-300',
    amber: 'bg-amber-500/15 text-amber-300',
    rose: 'bg-rose-500/15 text-rose-300',
    sky: 'bg-sky-500/15 text-sky-300',
  } as const;
  return <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] ${map[tone]}`}>{children}</span>;
};

export function ContentFirstPanel({
  projectId,
  approvingOpenFilm,
  approveError,
  onPipelineChange,
  onRecordApproval,
  onRecordAuthorization,
  onExecuteOpenFilm,
}: {
  projectId: string;
  approvingOpenFilm?: boolean;
  approveError?: string | null;
  onPipelineChange?: (p: ContentFirstPipeline | null) => void;
  onRecordApproval?: (decision: 'approved' | 'rejected') => Promise<void>;
  onRecordAuthorization?: (scope: 'openfilm_handoff_only' | 'openfilm_handoff_and_render') => Promise<void>;
  onExecuteOpenFilm?: (opts: { autoAiEdit: boolean; autoRender: boolean }) => Promise<void>;
}) {
  const [pipeline, setPipeline] = useState<ContentFirstPipeline | null>(null);
  const [starting, setStarting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [humanContext, setHumanContext] = useState('');
  const [aud, setAud] = useState('');
  const [obj, setObj] = useState('brand_awareness');
  const [act, setAct] = useState('watch_retention');

  const load = async () => {
    try {
      const { pipeline: p } = await req<{ pipeline: ContentFirstPipeline | null }>(`/api/projects/${projectId}/content-first/latest`);
      setPipeline(p);
      onPipelineChange?.(p);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    void load();
  }, [projectId]);

  useEffect(() => {
    if (pipeline?.status !== 'running') return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [pipeline?.status, projectId]);

  const start = async () => {
    setStarting(true);
    setErr(null);
    try {
      const p = await req<ContentFirstPipeline>(`/api/projects/${projectId}/content-first/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          humanContext: humanContext.split('\n').map((s) => s.trim()).filter(Boolean),
          distributionGoal: aud ? { targetAudienceStage: aud, primaryObjective: obj, desiredViewerAction: act } : null,
        }),
      });
      setPipeline(p);
      onPipelineChange?.(p);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  };

  const o = pipeline?.outputs ?? {};
  const intel = o.intelligence;
  const disc = o.discovery;
  const syn = o.synthesis;
  const synHc = o.synthesisWithHumanContext;
  const design = o.design;
  const baseRun = o.baselineRun;
  const goalRun = o.goalRun;
  const finalRun = goalRun || baseRun;
  const plan = o.contentPlan?.record?.plan;
  const running = pipeline?.status === 'running';

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/5 p-2.5 text-[11px] text-zinc-300">
        <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
          <Sparkles className="h-3.5 w-3.5" /> 先发现内容，再决定方向
        </div>
        系统先从视频里识别真实看点与内容机会，从不同角度比较，选出最值得做的方向；都不值得就明确拒绝生产。最后结合你的发布目标生成 Content Plan，你批准后才进入剪辑出片。
      </div>

      <div className="space-y-2 rounded-lg border border-zinc-800 p-2.5">
        <label className="block text-[11px] text-zinc-400">画面外的真实背景（可选，每行一条，只写你能确认的事实）</label>
        <textarea
          value={humanContext}
          onChange={(e) => setHumanContext(e.target.value)}
          rows={2}
          placeholder="例如：这是我们自家店的招牌凉皮，开了十年"
          className="w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-[11px] text-zinc-200 outline-none focus:border-indigo-500"
        />
        <label className="block text-[11px] text-zinc-400">发布目标（可选）</label>
        <select value={aud} onChange={(e) => setAud(e.target.value)} className="w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200">
          {AUDIENCE.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {aud && (
          <div className="grid grid-cols-2 gap-2">
            <select value={obj} onChange={(e) => setObj(e.target.value)} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200">
              {OBJECTIVE.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <select value={act} onChange={(e) => setAct(e.target.value)} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200">
              {ACTION.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        )}
        <button
          type="button"
          disabled={starting || running}
          onClick={() => void start()}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {starting || running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
          {running ? '分析中（约 3–8 分钟）…' : pipeline ? '重新分析' : '开始内容发现'}
        </button>
        {err && <div className="text-[11px] text-rose-400">{err}</div>}
      </div>

      {pipeline && (
        <div className="space-y-1 rounded-lg border border-zinc-800 p-2.5">
          {pipeline.steps.map((s) => (
            <div key={s.id} className="flex items-start gap-2 text-[11px]">
              <span className="mt-0.5"><StepIcon s={s.status} /></span>
              <div className="min-w-0">
                <div className="text-zinc-200">{s.label}</div>
                {s.note && <div className="text-zinc-500">{s.note}</div>}
                {s.error && <div className="text-rose-400">{s.error}</div>}
              </div>
            </div>
          ))}
          {pipeline.error && <div className="pt-1 text-[11px] text-rose-400">流程中断：{pipeline.error}</div>}
        </div>
      )}

      {pipeline?.status === 'completed' && finalRun && (
        <div className={`rounded-lg border p-2.5 ${pipeline.finalDecision.aborted ? 'border-rose-500/40 bg-rose-500/10' : 'border-emerald-500/40 bg-emerald-500/10'}`}>
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            {pipeline.finalDecision.aborted ? <Ban className="h-3.5 w-3.5 text-rose-300" /> : <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />}
            <span className={pipeline.finalDecision.aborted ? 'text-rose-200' : 'text-emerald-200'}>
              结论：{PATH_LABEL[finalRun.winnerPath] || finalRun.winnerPath}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-zinc-300">{pipeline.finalDecision.reason}</div>
          {goalRun && baseRun && goalRun.winnerPath !== baseRun.winnerPath && (
            <div className="mt-1 text-[11px] text-amber-300">
              注意：不设目标时结论是「{PATH_LABEL[baseRun.winnerPath]}」，按你的发布目标调整为「{PATH_LABEL[goalRun.winnerPath]}」。
            </div>
          )}
        </div>
      )}

      {o.shotSummaries?.length > 0 && (
        <Section title="① 镜头识别" count={o.shotSummaries.length}>
          {o.shotSummaries.map((s: Any) => (
            <div key={s.shotId} className="border-b border-zinc-800/60 pb-1.5">
              <Tag tone="sky">{s.clipName} {s.startSec.toFixed(1)}–{s.endSec.toFixed(1)}s</Tag> {s.scene}｜{s.subject}
              {s.visualFocus && <div className="text-zinc-500">焦点：{s.visualFocus}</div>}
            </div>
          ))}
        </Section>
      )}

      {intel && (
        <Section title="② 看到了什么（真实看点）" count={intel.topInterestingMoments?.length} defaultOpen>
          <div className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-[10px] text-sky-200">
            {pipeline?.trendHonestyNotice || '趋势信号为模型估计，非真实市场趋势（model_estimated_hypothesis）。'}
          </div>
          {intel.topInterestingMoments?.map((m: Any) => (
            <div key={m.id} className="border-b border-zinc-800/60 pb-1.5">
              <div className="font-medium text-zinc-100">{m.momentTitle} <Tag>{m.evidenceLevel}</Tag> <Tag tone="sky">{m.clipName} {m.timeRangeSec}</Tag></div>
              <div>{m.evidence}</div>
              <div className="text-zinc-500">为什么值得看：{m.whyInteresting}</div>
            </div>
          ))}
          {intel.unsupportedClaims?.length > 0 && (
            <div className="text-amber-300/90">画面无法证明（不会写进内容）：{intel.unsupportedClaims.map((u: Any) => u.claim).join('；')}</div>
          )}
        </Section>
      )}

      {disc && (
        <Section title="③ 内容机会：能做什么 / 为什么有人看" count={disc.opportunities?.length} defaultOpen>
          {disc.opportunities?.map((op: Any) => {
            const ev = disc.valueEvaluations?.find((v: Any) => v.opportunityId === op.opportunityId);
            const mot = disc.motivationAnalyses?.find((m: Any) => m.opportunityId === op.opportunityId);
            const pass = op.evidenceGate?.verdict === 'PASS';
            return (
              <div key={op.opportunityId} className="border-b border-zinc-800/60 pb-1.5">
                <div className="font-medium text-zinc-100">
                  {op.audienceQuestion} {' '}
                  <Tag tone={pass ? 'green' : 'rose'}>{pass ? '证据成立' : '证据不足'}</Tag>{' '}
                  {ev && <Tag tone={ev.overallTier === 'high_value' ? 'green' : ev.overallTier === 'medium_conditional' ? 'amber' : 'rose'}>{ev.overallTier}</Tag>}
                </div>
                <div>事实：{op.factualBasis}</div>
                <div className="text-zinc-500">观众回报：{op.expectedPayoff}</div>
                {mot && <div className="text-zinc-500">观众动机：{mot.primaryMotivation} — {mot.psychologicalMechanism}</div>}
                {!pass && op.evidenceGate?.rejectionReason && <div className="text-rose-300/80">拒绝：{op.evidenceGate.rejectionReason}</div>}
              </div>
            );
          })}
          {disc.hypotheses?.length > 0 && (
            <div className="pt-1">
              <div className="mb-1 font-semibold text-zinc-200">可做成的内容假设</div>
              {disc.hypotheses.map((h: Any) => (
                <div key={h.hypothesisId} className="mb-1.5 rounded border border-zinc-800 p-1.5">
                  <div className="text-zinc-100">Hook：{h.hook}</div>
                  <div>承诺：{h.corePromise}</div>
                  <div className="text-zinc-500">结构：{h.storyStructure?.join(' → ')}</div>
                </div>
              ))}
            </div>
          )}
          <div className="text-zinc-400">内容层结论：{disc.winnerSelection?.decisionStatus}｜{disc.winnerSelection?.whyWinnerWins || disc.winnerSelection?.noProductionReason}</div>
        </Section>
      )}

      {syn && (
        <Section title="④ 不同角度组合（真涌现 / 伪组合）" count={syn.eligibleComposites?.length}>
          <div><Tag tone={syn.emergenceVerdict === 'TRUE_EMERGENCE_FOUND' ? 'green' : 'amber'}>{syn.emergenceVerdict}</Tag></div>
          {syn.eligibleComposites?.map((c: Any) => (
            <div key={c.compositeId} className="border-b border-zinc-800/60 pb-1.5">
              <div className="font-medium text-zinc-100">{c.newProposition} <Tag>{c.relationType}</Tag></div>
              <div className="text-zinc-500">组合事实：{c.sourceAtomicFacts?.map((a: Any) => `${a.clipName}(${a.observedFact})`).join(' + ')}</div>
              <div className="text-zinc-500">额外回报：{c.extraAudienceReward}</div>
            </div>
          ))}
          {syn.rejectedSyntheses?.map((r: Any, i: number) => (
            <div key={i} className="text-rose-300/80">✕ 伪组合（{r.attemptedRelation}）：{r.rejectionReason}</div>
          ))}
          {synHc && <div className="text-sky-300">加入你提供的背景后：{synHc.eligibleComposites?.length} 个合法组合（{synHc.emergenceVerdict}）</div>}
        </Section>
      )}

      {design && (
        <Section title="⑤ 素材不够时：可以补拍什么" count={design.designedEvents?.length}>
          <div><Tag tone={design.triggerVerdict === 'TRIGGER_CONTENT_DESIGN' ? 'amber' : 'green'}>{design.triggerVerdict}</Tag></div>
          <div className="text-zinc-400">{design.materialGapDiagnosis?.whyExistingMaterialIsInsufficient}</div>
          {design.designedEvents?.map((e: Any) => (
            <div key={e.designId} className="rounded border border-zinc-800 p-1.5">
              <div className="text-zinc-100">{e.title} <Tag tone="amber">尚未发生</Tag></div>
              <div>怎么拍：{e.testProtocol}</div>
              <div className="text-zinc-500">记录维度：{e.observationDimensions?.join('、')}</div>
            </div>
          ))}
        </Section>
      )}

      {finalRun && (
        <Section title="⑥ 方向比较：哪个最值得做" count={finalRun.result?.pathEvaluations?.length} defaultOpen>
          {finalRun.result?.pathEvaluations?.map((pe: Any) => (
            <div key={pe.pathId} className={`rounded border p-1.5 ${pe.pathId === finalRun.winnerPath ? 'border-emerald-500/50' : 'border-zinc-800'}`}>
              <div className="font-medium text-zinc-100">
                {PATH_LABEL[pe.pathId] || pe.pathId} {pe.pathId === finalRun.winnerPath && <Tag tone="green">Winner</Tag>} {!pe.applicable && <Tag tone="rose">不可行</Tag>}
              </div>
              <div className="text-zinc-500">回报 {pe.contentReward}｜证据 {pe.evidenceConfidence}｜成本 {pe.executionCost}｜不确定性 {pe.outcomeUncertainty}</div>
              <div>{pe.rationale}</div>
            </div>
          ))}
          {finalRun.result?.winnerSelection?.whyAlternativesLose?.length > 0 && (
            <div className="text-zinc-400">
              {finalRun.result.winnerSelection.whyAlternativesLose.map((a: Any) => (
                <div key={a.pathId}>✕ {PATH_LABEL[a.pathId] || a.pathId}：{a.reason}</div>
              ))}
            </div>
          )}
          {finalRun.result?.goalFitSummary?.enabled && (
            <div className="text-sky-300">目标匹配：{JSON.stringify(finalRun.result.goalFitSummary).slice(0, 300)}</div>
          )}
        </Section>
      )}

      {plan && (
        <Section title="⑦ Content Plan（请你拍板）" defaultOpen>
          {plan.userFacingDecision && (
            <div className="space-y-1.5">
              <div className="font-medium text-zinc-100">{plan.userFacingDecision.whatWeRecommend}</div>
              <div className="text-zinc-300"><strong className="text-zinc-200">理由：</strong>{plan.userFacingDecision.why}</div>
              <div className="text-zinc-300"><strong className="text-zinc-200">传达内容：</strong>{plan.userFacingDecision.whatTheFinalContentWillCommunicate}</div>
              <div className="text-zinc-400"><strong className="text-zinc-300">你需要做什么：</strong>{plan.userFacingDecision.whatYouNeedToDo}</div>
              {plan.userFacingDecision.whatWeAreNotClaiming?.length > 0 && (
                <div className="rounded border border-amber-500/20 bg-amber-500/5 p-1.5 text-[10px] text-amber-200/90">
                  <div className="font-semibold mb-0.5">明确不宣称（证据边界）：</div>
                  <ul className="list-disc pl-3.5 space-y-0.5">
                    {plan.userFacingDecision.whatWeAreNotClaiming.slice(0, 5).map((c: string, i: number) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
          {plan.abortReport && (
            <div className="rounded border border-rose-500/30 bg-rose-500/10 p-2 text-rose-200">
              <div className="font-semibold">已拒绝生产（PATH_5_ABORT）</div>
              <div className="mt-0.5">{plan.abortReport.reason || plan.userFacingDecision?.why}</div>
            </div>
          )}
          {plan.captureTask && (
            <div className="rounded border border-amber-500/30 bg-amber-500/10 p-2 text-amber-200">
              <div className="font-semibold">需先执行真实补拍任务（尚未发生）</div>
              <div className="mt-0.5">{plan.captureTask.event?.title}：{plan.captureTask.event?.testProtocol}</div>
            </div>
          )}
          {plan.upgradeNote && (
            <div className="text-[10px] text-zinc-400">
              升级选项（{PATH_LABEL[plan.upgradeNote.pathId] || plan.upgradeNote.pathId}）：{plan.upgradeNote.whenWorthUpgrading}
            </div>
          )}
          {pipeline && !pipeline.finalDecision.aborted && (
            <div className="space-y-2 pt-2 border-t border-zinc-800/80">
              {/* Gate 1: Content Plan Approval (0 cost, backend-persisted) */}
              <div className="space-y-1">
                <div className="text-[10px] font-semibold text-zinc-400">第 3 步 · Content Plan 审批（仅确认内容方向，不触发剪辑/渲染，零成本）</div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={approvingOpenFilm}
                    onClick={() => void onRecordApproval?.('approved')}
                    className="flex-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 px-2.5 py-1.5 text-xs font-medium text-white transition-colors"
                  >
                    {pipeline.contentPlanApproval?.decision === 'approved' ? '✓ 已批准 Content Plan' : '批准 Content Plan'}
                  </button>
                  <button
                    type="button"
                    disabled={approvingOpenFilm}
                    onClick={() => void onRecordApproval?.('rejected')}
                    className="rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1.5 text-xs text-zinc-300 transition-colors"
                  >
                    拒绝/放弃
                  </button>
                </div>
                {pipeline.contentPlanApproval && (
                  <div className="text-[10px] text-zinc-400">
                    审批记录：{pipeline.contentPlanApproval.decision} · {pipeline.contentPlanApproval.decidedBy} · {pipeline.contentPlanApproval.decidedAt}
                  </div>
                )}
              </div>

              {/* Gate 2: Independent Production Execution Authorization (only after Gate 1 approved) */}
              {pipeline.contentPlanApproval?.decision === 'approved' && (
                <div className="space-y-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/5 p-2">
                  <div className="text-[10px] font-semibold text-indigo-300">
                    第 4 步前置 · 生产执行授权（与内容批准独立，显式授权后才允许产生剪辑/渲染成本）
                  </div>
                  {!pipeline.productionAuthorization?.authorized ? (
                    <button
                      type="button"
                      disabled={approvingOpenFilm}
                      onClick={() => void onRecordAuthorization?.('openfilm_handoff_and_render')}
                      className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 px-2.5 py-1.5 text-xs font-medium text-white"
                    >
                      显式授予生产执行授权（允许 OpenFilm 交接与渲染）
                    </button>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="text-[10px] text-emerald-300">
                        ✓ 已授权：{pipeline.productionAuthorization.scope} · {pipeline.productionAuthorization.authorizedBy} · {pipeline.productionAuthorization.authorizedAt}
                      </div>
                      <button
                        type="button"
                        disabled={approvingOpenFilm}
                        onClick={() => void onExecuteOpenFilm?.({ autoAiEdit: false, autoRender: false })}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 px-2.5 py-1.5 text-xs font-medium text-white"
                      >
                        {approvingOpenFilm && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        {approvingOpenFilm ? '正在生成 OpenFilm 交接包…' : '执行 OpenFilm 交接（默认不自动渲染）'}
                      </button>
                    </div>
                  )}
                </div>
              )}
              {approveError && <div className="text-[11px] text-rose-400">{approveError}</div>}
            </div>
          )}
          <details className="pt-1">
            <summary className="cursor-pointer text-[10px] text-zinc-500">查看完整 Content Plan JSON（含证据追溯）</summary>
            <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-zinc-950 p-2 text-[10px] text-zinc-400">{JSON.stringify(plan, null, 2)}</pre>
          </details>
        </Section>
      )}
    </div>
  );
}
