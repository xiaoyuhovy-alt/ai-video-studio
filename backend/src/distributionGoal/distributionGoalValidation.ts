import type {
  DesiredViewerAction,
  DistributionGoalV0,
  PrimaryObjective,
  TargetAudienceStage,
} from '../contentDirector/goalFitTypes.js';

export type DistributionGoalSource =
  | 'none_baseline'
  | 'matches_project_draft'
  | 'explicit_user_input';

export const VALID_TARGET_AUDIENCE_STAGES = new Set<TargetAudienceStage>([
  'cold_public',
  'targeted_industry',
  'existing_prospect',
  'existing_customer',
  'internal_brand',
]);

export const VALID_PRIMARY_OBJECTIVES = new Set<PrimaryObjective>([
  'cold_acquisition',
  'lead_generation',
  'trust_building',
  'capability_proof',
  'brand_awareness',
  'demand_conversion',
]);

export const VALID_DESIRED_VIEWER_ACTIONS = new Set<DesiredViewerAction>([
  'watch_retention',
  'follow',
  'comment',
  'dm',
  'inquiry',
  'lead_form',
  'purchase',
]);

export class DistributionGoalHttpError extends Error {
  readonly httpStatus: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    httpStatus: number,
    code: string,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'DistributionGoalHttpError';
    this.httpStatus = httpStatus;
    this.code = code;
    this.details = details;
  }
}

/**
 * Strictly validates a 3-field DistributionGoalV0 object.
 * - Rejects non-objects, partial objects, and invalid enums with HTTP 400 INVALID_DISTRIBUTION_GOAL.
 * - NEVER silently fills default values.
 */
export function validateDistributionGoalObject(raw: unknown): DistributionGoalV0 {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new DistributionGoalHttpError(
      400,
      'INVALID_DISTRIBUTION_GOAL',
      'distributionGoal must be a non-null object with targetAudienceStage, primaryObjective, and desiredViewerAction'
    );
  }

  const obj = raw as Record<string, unknown>;
  const missingFields: string[] = [];
  const invalidFields: Record<string, unknown> = {};

  if (obj.targetAudienceStage === undefined || obj.targetAudienceStage === null || obj.targetAudienceStage === '') {
    missingFields.push('targetAudienceStage');
  } else if (
    typeof obj.targetAudienceStage !== 'string' ||
    !VALID_TARGET_AUDIENCE_STAGES.has(obj.targetAudienceStage as TargetAudienceStage)
  ) {
    invalidFields.targetAudienceStage = obj.targetAudienceStage;
  }

  if (obj.primaryObjective === undefined || obj.primaryObjective === null || obj.primaryObjective === '') {
    missingFields.push('primaryObjective');
  } else if (
    typeof obj.primaryObjective !== 'string' ||
    !VALID_PRIMARY_OBJECTIVES.has(obj.primaryObjective as PrimaryObjective)
  ) {
    invalidFields.primaryObjective = obj.primaryObjective;
  }

  if (obj.desiredViewerAction === undefined || obj.desiredViewerAction === null || obj.desiredViewerAction === '') {
    missingFields.push('desiredViewerAction');
  } else if (
    typeof obj.desiredViewerAction !== 'string' ||
    !VALID_DESIRED_VIEWER_ACTIONS.has(obj.desiredViewerAction as DesiredViewerAction)
  ) {
    invalidFields.desiredViewerAction = obj.desiredViewerAction;
  }

  if (missingFields.length > 0 || Object.keys(invalidFields).length > 0) {
    throw new DistributionGoalHttpError(
      400,
      'INVALID_DISTRIBUTION_GOAL',
      `Invalid distributionGoal: missing=[${missingFields.join(', ')}], invalid=${JSON.stringify(invalidFields)}`,
      { missingFields, invalidFields }
    );
  }

  return {
    targetAudienceStage: obj.targetAudienceStage as TargetAudienceStage,
    primaryObjective: obj.primaryObjective as PrimaryObjective,
    desiredViewerAction: obj.desiredViewerAction as DesiredViewerAction,
  };
}

export function areDistributionGoalsEqual(
  a: DistributionGoalV0 | null | undefined,
  b: DistributionGoalV0 | null | undefined
): boolean {
  if (!a || !b) return false;
  return (
    a.targetAudienceStage === b.targetAudienceStage &&
    a.primaryObjective === b.primaryObjective &&
    a.desiredViewerAction === b.desiredViewerAction
  );
}

export interface ResolvedDistributionGoalRequest {
  distributionGoal: DistributionGoalV0 | null;
  goalFitEnabled: boolean;
  goalSource: DistributionGoalSource;
}

/**
 * Enforces the exact v1.1.1 Contract truth table for (distributionGoal, goalFitEnabled):
 * 1. distributionGoal omitted/null + goalFitEnabled === true -> 400 GOAL_FIT_REQUIRES_DISTRIBUTION_GOAL
 * 2. distributionGoal omitted/null + goalFitEnabled omitted/false -> Baseline (goal=null, enabled=false, source='none_baseline')
 * 3. valid 3-field + goalFitEnabled === false -> Baseline WITH preserved snapshot (enabled=false, server-derived goalSource)
 * 4. valid 3-field + goalFitEnabled omitted/true -> Goal-Fit Enabled (enabled=true, server-derived goalSource)
 * 5. partial/invalid distributionGoal under any goalFitEnabled -> 400 INVALID_DISTRIBUTION_GOAL
 *
 * Strictly ignores any client-supplied goalSource and NEVER falls back to projectDefaultDraft.
 */
export function resolveDistributionGoalForRun(params: {
  rawDistributionGoal: unknown;
  rawGoalFitEnabled: unknown;
  projectDefaultDraft: DistributionGoalV0 | null;
}): ResolvedDistributionGoalRequest {
  const { rawDistributionGoal, rawGoalFitEnabled, projectDefaultDraft } = params;

  if (rawGoalFitEnabled !== undefined && typeof rawGoalFitEnabled !== 'boolean') {
    throw new DistributionGoalHttpError(
      400,
      'INVALID_GOAL_FIT_ENABLED',
      'goalFitEnabled must be a strict boolean when provided'
    );
  }

  const isNullOrOmitted =
    rawDistributionGoal === undefined || rawDistributionGoal === null;

  if (isNullOrOmitted) {
    if (rawGoalFitEnabled === true) {
      throw new DistributionGoalHttpError(
        400,
        'GOAL_FIT_REQUIRES_DISTRIBUTION_GOAL',
        'goalFitEnabled=true requires a valid 3-field distributionGoal (cannot be null or omitted)'
      );
    }
    return {
      distributionGoal: null,
      goalFitEnabled: false,
      goalSource: 'none_baseline',
    };
  }

  const validatedGoal = validateDistributionGoalObject(rawDistributionGoal);
  const goalFitEnabled = rawGoalFitEnabled !== false;
  const goalSource: DistributionGoalSource = areDistributionGoalsEqual(
    validatedGoal,
    projectDefaultDraft
  )
    ? 'matches_project_draft'
    : 'explicit_user_input';

  return {
    distributionGoal: validatedGoal,
    goalFitEnabled,
    goalSource,
  };
}
