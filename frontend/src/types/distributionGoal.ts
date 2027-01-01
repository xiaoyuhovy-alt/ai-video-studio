export type TargetAudienceStage =
  | 'cold_public'
  | 'targeted_industry'
  | 'existing_prospect'
  | 'existing_customer'
  | 'internal_brand';

export type PrimaryObjective =
  | 'cold_acquisition'
  | 'lead_generation'
  | 'trust_building'
  | 'capability_proof'
  | 'brand_awareness'
  | 'demand_conversion';

export type DesiredViewerAction =
  | 'watch_retention'
  | 'follow'
  | 'comment'
  | 'dm'
  | 'inquiry'
  | 'lead_form'
  | 'purchase';

export interface DistributionGoalV0 {
  targetAudienceStage: TargetAudienceStage;
  primaryObjective: PrimaryObjective;
  desiredViewerAction: DesiredViewerAction;
}

export type DistributionGoalSource =
  | 'none_baseline'
  | 'matches_project_draft'
  | 'explicit_user_input';

export type ProductionPathId =
  | 'PATH_1_ATOMIC'
  | 'PATH_2_COMPOSITE'
  | 'PATH_3_HUMAN_CONTEXT_COMPOSITE'
  | 'PATH_4_CONTENT_DESIGN'
  | 'PATH_5_ABORT';

export interface GoalFitResultView {
  pathId: ProductionPathId;
  goalFit: 'aligned' | 'partial_fit' | 'mismatch' | 'not_applicable';
  reasonCode: string;
  effectiveAudienceValue: string;
  rewardAdjustment: 'keep' | 'downgrade_to_low';
  rationale: string;
  isProjectedNotYetOccurred: boolean;
  desiredViewerActionIgnoredAsBonus: true;
  evidenceSafetyPassed: boolean;
}

export interface ContentDirectionRunView {
  runId: string;
  projectId: string;
  parentRunId: string | null;
  idempotencyKey: string | null;
  assetSetHash: string;
  distributionGoalSnapshot: DistributionGoalV0 | null;
  goalFitEnabled: boolean;
  goalSource: DistributionGoalSource;
  selectorVersion: string;
  contractSchemaVersion: string;
  goalFitContractVersion: string;
  stage1Model: string;
  promptVersion: string;
  promptHash: string;
  codeRevision: string;
  winnerPath: ProductionPathId;
  allAuditChecksPassed: boolean;
  status: 'active' | 'archived';
  createdAt: string;
  archivedAt: string | null;
  result: {
    winnerSelection: {
      winnerPath: ProductionPathId;
      whyWinnerWins: string;
      runnerUp: ProductionPathId | null;
      upgradePath: {
        pathId: ProductionPathId;
        whyNotImmediateWinner: string;
        whenWorthUpgrading: string;
      } | null;
      abortReason: string | null;
    };
    goalFitSummary?: {
      enabled: boolean;
      goal: DistributionGoalV0 | null;
      evaluationsByPath: Partial<Record<ProductionPathId, GoalFitResultView>>;
    } | null;
  };
}

export interface ContentPlanWithRunTraceView {
  record: {
    planId: string;
    projectId: string;
    sourceRunId: string;
    createdAt: string;
    plan: {
      sourceWinnerPath: ProductionPathId;
      downstreamTarget: string;
    };
  };
  sourceRunTrace: {
    runId: string;
    distributionGoalSnapshot: DistributionGoalV0 | null;
    goalFitEnabled: boolean;
    goalSource: DistributionGoalSource;
    winnerPath: ProductionPathId;
    selectorVersion: string;
    contractSchemaVersion: string;
    stage1Model: string;
    assetSetHash: string;
    status: 'active' | 'archived';
  };
}

export const AUDIENCE_STAGE_OPTIONS: Array<{ value: TargetAudienceStage; label: string; hint: string }> = [
  { value: 'cold_public', label: '公域陌生观众 (cold_public)', hint: '推荐流拉新 / 泛受众曝光' },
  { value: 'targeted_industry', label: '垂直行业同行 (targeted_industry)', hint: '精准 B2B 行业圈层' },
  { value: 'existing_prospect', label: '已有意向潜客 (existing_prospect)', hint: '销售跟进 / 方案评估期' },
  { value: 'existing_customer', label: '已购老客户 (existing_customer)', hint: '复购 / 扩建 / 转介绍' },
  { value: 'internal_brand', label: '内部团队品牌 (internal_brand)', hint: '内部宣贯 / 雇主品牌' },
];

export const PRIMARY_OBJECTIVE_OPTIONS: Array<{ value: PrimaryObjective; label: string }> = [
  { value: 'cold_acquisition', label: '公域拉新获客 (cold_acquisition)' },
  { value: 'lead_generation', label: '获取线索/询盘 (lead_generation)' },
  { value: 'trust_building', label: '建立信任背书 (trust_building)' },
  { value: 'capability_proof', label: '证明专业/交付能力 (capability_proof)' },
  { value: 'brand_awareness', label: '品牌曝光与认知 (brand_awareness)' },
  { value: 'demand_conversion', label: '促进成交/复购转化 (demand_conversion)' },
];

export const DESIRED_ACTION_OPTIONS: Array<{ value: DesiredViewerAction; label: string }> = [
  { value: 'watch_retention', label: '完播停留 (watch_retention)' },
  { value: 'follow', label: '关注账号 (follow)' },
  { value: 'comment', label: '评论互动 (comment)' },
  { value: 'dm', label: '私信咨询 (dm)' },
  { value: 'inquiry', label: '商务询盘 (inquiry)' },
  { value: 'lead_form', label: '留资表单 (lead_form)' },
  { value: 'purchase', label: '直接下单/复购 (purchase)' },
];

export const GOAL_SOURCE_LABELS: Record<DistributionGoalSource, string> = {
  none_baseline: '无目标（Baseline）',
  matches_project_draft: '内容匹配项目草稿（仅表字段一致）',
  explicit_user_input: '本次显式输入',
};

export const PATH_LABELS: Record<ProductionPathId, string> = {
  PATH_1_ATOMIC: 'Path 1 · 单镜原子',
  PATH_2_COMPOSITE: 'Path 2 · 多镜组合',
  PATH_3_HUMAN_CONTEXT_COMPOSITE: 'Path 3 · 人工背景组合',
  PATH_4_CONTENT_DESIGN: 'Path 4 · 主动拍摄设计',
  PATH_5_ABORT: 'Path 5 · 诚实放弃 (ABORT)',
};
