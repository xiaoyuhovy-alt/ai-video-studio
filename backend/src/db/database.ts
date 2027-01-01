import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { DB_PATH } from '../config.js';
import type {
  AnalysisStatus,
  Asset,
  AssetKind,
  BgmBeatAnalysis,
  ClipAnalysis,
  EditPlan,
  LightingEvent,
  ParameterizedTimeline,
  Project,
  ProjectPurpose,
  ProjectVibe,
  RenderPreset,
  RenderRecord,
  RenderStatus,
  RenderValidationReport,
  ShotMotionStats,
  ShotRecord,
  ShotSegment,
  TokenUsage,
  VisionProviderType,
} from '../../../shared/types.js';

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    purpose TEXT NOT NULL DEFAULT '',
    vibe TEXT NOT NULL DEFAULT 'ai_decide',
    brief_note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft',
    active_timeline_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    kind TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    storage_key TEXT NOT NULL,
    thumbnail_key TEXT,
    content_hash TEXT,
    duration_sec REAL,
    width INTEGER,
    height INTEGER,
    fps REAL,
    codec TEXT,
    has_audio INTEGER NOT NULL DEFAULT 0,
    audio_codec TEXT,
    rotation INTEGER NOT NULL DEFAULT 0,
    color_space TEXT,
    color_transfer TEXT,
    color_primaries TEXT,
    is_hdr INTEGER NOT NULL DEFAULT 0,
    proxy_key TEXT,
    proxy_width INTEGER,
    proxy_height INTEGER,
    proxy_fps REAL,
    analysis_status TEXT NOT NULL DEFAULT 'pending',
    analysis_error TEXT,
    analyzed_at TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS shots (
    id TEXT PRIMARY KEY,
    asset_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    shot_index INTEGER NOT NULL,
    start_sec REAL NOT NULL,
    end_sec REAL NOT NULL,
    duration_sec REAL NOT NULL,
    usable_start_sec REAL,
    usable_end_sec REAL,
    segments_json TEXT,
    lighting_events_json TEXT,
    contact_sheet_key TEXT,
    keyframe_keys_json TEXT,
    motion_stats_json TEXT,
    vision_cache_key TEXT,
    vision_provider TEXT,
    vision_model TEXT,
    vision_raw_json TEXT,
    clip_analysis_json TEXT,
    token_usage_json TEXT,
    analysis_duration_ms INTEGER,
    status TEXT NOT NULL DEFAULT 'pending',
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_shots_asset_id ON shots(asset_id);

  CREATE TABLE IF NOT EXISTS vision_cache (
    cache_key TEXT PRIMARY KEY,
    vision_model TEXT NOT NULL,
    vision_raw_json TEXT NOT NULL,
    clip_analysis_json TEXT NOT NULL,
    token_usage_json TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS bgm_analysis_cache (
    content_hash TEXT PRIMARY KEY,
    analysis_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    progress INTEGER NOT NULL DEFAULT 0,
    payload_json TEXT,
    result_json TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS edit_plans (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    style_key TEXT NOT NULL,
    style_label TEXT NOT NULL,
    target_duration REAL NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 0,
    plan_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_edit_plans_project_id ON edit_plans(project_id);

  CREATE TABLE IF NOT EXISTS renders (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    plan_id TEXT NOT NULL,
    style_key TEXT NOT NULL,
    style_label TEXT NOT NULL,
    preset TEXT NOT NULL DEFAULT 'auto',
    status TEXT NOT NULL DEFAULT 'queued',
    output_key TEXT,
    target_width INTEGER NOT NULL,
    target_height INTEGER NOT NULL,
    target_fps REAL NOT NULL DEFAULT 30,
    planned_duration REAL NOT NULL,
    actual_duration REAL,
    render_duration_ms INTEGER,
    validation_json TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_renders_project_id ON renders(project_id);
`);

// Safe forward migrations for databases created during Phase 1
function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('assets', 'content_hash', 'TEXT');
ensureColumn('assets', 'audio_codec', 'TEXT');
ensureColumn('assets', 'rotation', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('assets', 'color_space', 'TEXT');
ensureColumn('assets', 'color_transfer', 'TEXT');
ensureColumn('assets', 'color_primaries', 'TEXT');
ensureColumn('assets', 'is_hdr', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('assets', 'proxy_key', 'TEXT');
ensureColumn('assets', 'proxy_width', 'INTEGER');
ensureColumn('assets', 'proxy_height', 'INTEGER');
ensureColumn('assets', 'proxy_fps', 'REAL');
ensureColumn('assets', 'analysis_status', "TEXT NOT NULL DEFAULT 'pending'");
ensureColumn('assets', 'analysis_error', 'TEXT');
ensureColumn('assets', 'analyzed_at', 'TEXT');
ensureColumn('shots', 'keyframe_keys_json', 'TEXT');
ensureColumn('shots', 'vision_provider', 'TEXT');
ensureColumn('shots', 'analysis_duration_ms', 'INTEGER');
ensureColumn('shots', 'usable_start_sec', 'REAL');
ensureColumn('shots', 'usable_end_sec', 'REAL');
ensureColumn('shots', 'segments_json', 'TEXT');
ensureColumn('shots', 'lighting_events_json', 'TEXT');
ensureColumn('vision_cache', 'vision_provider', 'TEXT');
ensureColumn('assets', 'updated_at', 'TEXT');
ensureColumn('projects', 'default_distribution_goal_json', 'TEXT');

// Distribution Goal Integration v1 (Option C): append-only immutable Content Direction runs & Content Plan single-source binding
db.exec(`
  CREATE TABLE IF NOT EXISTS content_direction_runs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    parent_run_id TEXT,
    idempotency_key TEXT,
    request_payload_hash TEXT,
    asset_set_hash TEXT NOT NULL,
    upstream_snapshot_refs_json TEXT NOT NULL,
    direction_input_snapshot_json TEXT NOT NULL,
    distribution_goal_snapshot_json TEXT,
    goal_fit_enabled INTEGER NOT NULL,
    goal_source TEXT NOT NULL,
    selector_version TEXT NOT NULL,
    contract_schema_version TEXT NOT NULL,
    goal_fit_contract_version TEXT NOT NULL,
    stage1_model TEXT NOT NULL,
    prompt_version TEXT NOT NULL,
    prompt_hash TEXT NOT NULL,
    model_params_json TEXT NOT NULL,
    code_revision TEXT NOT NULL,
    result_json TEXT NOT NULL,
    winner_path TEXT NOT NULL,
    all_audit_checks_passed INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    archived_at TEXT,
    UNIQUE (project_id, id),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY (parent_run_id) REFERENCES content_direction_runs(id) ON DELETE RESTRICT
  );

  CREATE INDEX IF NOT EXISTS idx_cd_runs_project_id ON content_direction_runs(project_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_cd_runs_project_idempotency
    ON content_direction_runs(project_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

  CREATE TRIGGER IF NOT EXISTS trg_cd_runs_immutable
  BEFORE UPDATE ON content_direction_runs
  WHEN
    NEW.id IS NOT OLD.id OR
    NEW.project_id IS NOT OLD.project_id OR
    NEW.parent_run_id IS NOT OLD.parent_run_id OR
    NEW.idempotency_key IS NOT OLD.idempotency_key OR
    NEW.request_payload_hash IS NOT OLD.request_payload_hash OR
    NEW.asset_set_hash IS NOT OLD.asset_set_hash OR
    NEW.upstream_snapshot_refs_json IS NOT OLD.upstream_snapshot_refs_json OR
    NEW.direction_input_snapshot_json IS NOT OLD.direction_input_snapshot_json OR
    NEW.distribution_goal_snapshot_json IS NOT OLD.distribution_goal_snapshot_json OR
    NEW.goal_fit_enabled IS NOT OLD.goal_fit_enabled OR
    NEW.goal_source IS NOT OLD.goal_source OR
    NEW.selector_version IS NOT OLD.selector_version OR
    NEW.contract_schema_version IS NOT OLD.contract_schema_version OR
    NEW.goal_fit_contract_version IS NOT OLD.goal_fit_contract_version OR
    NEW.stage1_model IS NOT OLD.stage1_model OR
    NEW.prompt_version IS NOT OLD.prompt_version OR
    NEW.prompt_hash IS NOT OLD.prompt_hash OR
    NEW.model_params_json IS NOT OLD.model_params_json OR
    NEW.code_revision IS NOT OLD.code_revision OR
    NEW.result_json IS NOT OLD.result_json OR
    NEW.winner_path IS NOT OLD.winner_path OR
    NEW.all_audit_checks_passed IS NOT OLD.all_audit_checks_passed OR
    NEW.created_at IS NOT OLD.created_at
  BEGIN
    SELECT RAISE(ABORT, 'content_direction_runs decision fields are immutable (append-only)');
  END;

  CREATE TABLE IF NOT EXISTS content_plan_records (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    source_run_id TEXT NOT NULL,
    plan_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY (project_id, source_run_id) REFERENCES content_direction_runs(project_id, id) ON DELETE RESTRICT
  );

  CREATE INDEX IF NOT EXISTS idx_content_plan_records_project_id ON content_plan_records(project_id);
  CREATE INDEX IF NOT EXISTS idx_content_plan_records_source_run_id ON content_plan_records(source_run_id);
`);

function mapProjectRow(row: Record<string, unknown>): Project {
  return {
    id: String(row.id),
    name: String(row.name),
    purpose: (row.purpose ?? '') as ProjectPurpose,
    vibe: (row.vibe ?? 'ai_decide') as ProjectVibe,
    briefNote: String(row.brief_note ?? ''),
    status: (row.status ?? 'draft') as Project['status'],
    assetCount: row.asset_count !== undefined ? Number(row.asset_count) : undefined,
    totalDurationSec: row.total_duration_sec !== undefined ? Number(row.total_duration_sec) : undefined,
    coverThumbnailUrl: row.cover_asset_id ? `/api/assets/${String(row.cover_asset_id)}/thumbnail` : null,
    activeTimeline: row.active_timeline_json
      ? (JSON.parse(String(row.active_timeline_json)) as ParameterizedTimeline)
      : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapAssetRow(row: Record<string, unknown>): Asset {
  const rawAnalysis = row.primary_analysis_json
    ? (JSON.parse(String(row.primary_analysis_json)) as ClipAnalysis)
    : null;

  return {
    id: String(row.id),
    projectId: String(row.project_id),
    filename: String(row.filename),
    originalName: String(row.original_name),
    mimeType: String(row.mime_type),
    kind: row.kind as AssetKind,
    sizeBytes: Number(row.size_bytes),
    storageKey: String(row.storage_key),
    thumbnailKey: row.thumbnail_key ? String(row.thumbnail_key) : null,
    contentHash: row.content_hash ? String(row.content_hash) : null,
    durationSec: row.duration_sec !== null && row.duration_sec !== undefined ? Number(row.duration_sec) : null,
    width: row.width !== null && row.width !== undefined ? Number(row.width) : null,
    height: row.height !== null && row.height !== undefined ? Number(row.height) : null,
    aspectRatio:
      row.width && row.height && Number(row.height) > 0
        ? Math.round((Number(row.width) / Number(row.height)) * 1000) / 1000
        : null,
    fps: row.fps !== null && row.fps !== undefined ? Number(row.fps) : null,
    codec: row.codec ? String(row.codec) : null,
    hasAudio: Boolean(row.has_audio),
    audioCodec: row.audio_codec ? String(row.audio_codec) : null,
    rotation: Number(row.rotation ?? 0),
    colorSpace: row.color_space ? String(row.color_space) : null,
    colorTransfer: row.color_transfer ? String(row.color_transfer) : null,
    colorPrimaries: row.color_primaries ? String(row.color_primaries) : null,
    isHdr: Boolean(row.is_hdr),
    proxyKey: row.proxy_key ? String(row.proxy_key) : null,
    proxyWidth: row.proxy_width !== null && row.proxy_width !== undefined ? Number(row.proxy_width) : null,
    proxyHeight: row.proxy_height !== null && row.proxy_height !== undefined ? Number(row.proxy_height) : null,
    proxyFps: row.proxy_fps !== null && row.proxy_fps !== undefined ? Number(row.proxy_fps) : null,
    analysisStatus: ((row.analysis_status as AnalysisStatus) || 'pending') as AnalysisStatus,
    analysisError: row.analysis_error ? String(row.analysis_error) : null,
    analyzedAt: row.analyzed_at ? String(row.analyzed_at) : null,
    shotCount: row.shot_count !== undefined ? Number(row.shot_count) : undefined,
    primaryAnalysis: rawAnalysis,
    createdAt: String(row.created_at),
  };
}

function mapShotRow(row: Record<string, unknown>): ShotRecord {
  const id = String(row.id);
  const contactSheetKey = row.contact_sheet_key ? String(row.contact_sheet_key) : null;
  const kfKeys = row.keyframe_keys_json
    ? (JSON.parse(String(row.keyframe_keys_json)) as { start?: string; mid?: string; end?: string })
    : null;
  const startSec = Number(row.start_sec);
  const endSec = Number(row.end_sec);
  return {
    id,
    assetId: String(row.asset_id),
    projectId: String(row.project_id),
    shotIndex: Number(row.shot_index),
    startSec,
    endSec,
    durationSec: Number(row.duration_sec),
    visualStart: startSec,
    visualEnd: endSec,
    usableStart:
      row.usable_start_sec !== null && row.usable_start_sec !== undefined ? Number(row.usable_start_sec) : startSec,
    usableEnd:
      row.usable_end_sec !== null && row.usable_end_sec !== undefined ? Number(row.usable_end_sec) : endSec,
    segments: row.segments_json ? (JSON.parse(String(row.segments_json)) as ShotSegment[]) : [],
    lightingEvents: row.lighting_events_json ? (JSON.parse(String(row.lighting_events_json)) as LightingEvent[]) : [],
    contactSheetKey,
    contactSheetUrl: contactSheetKey ? `/api/shots/${id}/contact-sheet` : null,
    keyframeUrls: {
      start: kfKeys?.start ? `/api/shots/${id}/frame/start` : null,
      mid: kfKeys?.mid ? `/api/shots/${id}/frame/mid` : null,
      end: kfKeys?.end ? `/api/shots/${id}/frame/end` : null,
    },
    motionStats: row.motion_stats_json ? (JSON.parse(String(row.motion_stats_json)) as ShotMotionStats) : null,
    visionProvider: (row.vision_provider ? String(row.vision_provider) : null) as VisionProviderType | null,
    visionModel: row.vision_model ? String(row.vision_model) : null,
    visionRawJson: row.vision_raw_json ? (JSON.parse(String(row.vision_raw_json)) as Record<string, unknown>) : null,
    clipAnalysis: row.clip_analysis_json ? (JSON.parse(String(row.clip_analysis_json)) as ClipAnalysis) : null,
    tokenUsage: row.token_usage_json ? (JSON.parse(String(row.token_usage_json)) as TokenUsage) : null,
    analysisDurationMs:
      row.analysis_duration_ms !== null && row.analysis_duration_ms !== undefined
        ? Number(row.analysis_duration_ms)
        : null,
    status: (row.status as AnalysisStatus) || 'pending',
    error: row.error ? String(row.error) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listProjects(): Project[] {
  const rows = db
    .prepare(
      `SELECT
        p.*,
        (SELECT COUNT(*) FROM assets a WHERE a.project_id = p.id) AS asset_count,
        (SELECT COALESCE(SUM(a.duration_sec), 0) FROM assets a WHERE a.project_id = p.id AND a.kind = 'video') AS total_duration_sec,
        (SELECT a.id FROM assets a WHERE a.project_id = p.id AND a.thumbnail_key IS NOT NULL ORDER BY a.created_at ASC LIMIT 1) AS cover_asset_id
       FROM projects p
       ORDER BY p.updated_at DESC`
    )
    .all() as Record<string, unknown>[];
  return rows.map(mapProjectRow);
}

export function getProject(id: string): Project | null {
  const row = db
    .prepare(
      `SELECT
        p.*,
        (SELECT COUNT(*) FROM assets a WHERE a.project_id = p.id) AS asset_count,
        (SELECT COALESCE(SUM(a.duration_sec), 0) FROM assets a WHERE a.project_id = p.id AND a.kind = 'video') AS total_duration_sec,
        (SELECT a.id FROM assets a WHERE a.project_id = p.id AND a.thumbnail_key IS NOT NULL ORDER BY a.created_at ASC LIMIT 1) AS cover_asset_id
       FROM projects p
       WHERE p.id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapProjectRow(row) : null;
}

export function createProject(input: {
  name: string;
  purpose?: ProjectPurpose;
  vibe?: ProjectVibe;
  briefNote?: string;
}): Project {
  const id = `proj_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO projects (id, name, purpose, vibe, brief_note, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'draft', ?, ?)`
  ).run(
    id,
    input.name.trim(),
    input.purpose ?? '',
    input.vibe ?? 'ai_decide',
    input.briefNote?.trim() ?? '',
    now,
    now
  );
  return getProject(id)!;
}

export function updateProject(
  id: string,
  patch: Partial<{
    name: string;
    purpose: ProjectPurpose;
    vibe: ProjectVibe;
    briefNote: string;
    status: Project['status'];
    activeTimeline: ParameterizedTimeline | null;
  }>
): Project | null {
  const existing = getProject(id);
  if (!existing) return null;
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE projects
     SET name = ?, purpose = ?, vibe = ?, brief_note = ?, status = ?, active_timeline_json = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    patch.name !== undefined ? patch.name.trim() : existing.name,
    patch.purpose !== undefined ? patch.purpose : existing.purpose,
    patch.vibe !== undefined ? patch.vibe : existing.vibe,
    patch.briefNote !== undefined ? patch.briefNote : existing.briefNote,
    patch.status !== undefined ? patch.status : existing.status,
    patch.activeTimeline !== undefined
      ? patch.activeTimeline
        ? JSON.stringify(patch.activeTimeline)
        : null
      : existing.activeTimeline
        ? JSON.stringify(existing.activeTimeline)
        : null,
    now,
    id
  );
  return getProject(id);
}

export function deleteProject(id: string): boolean {
  // Remove content_plan_records first (ON DELETE RESTRICT on source_run_id),
  // then delete content_direction_runs leaf-first so ON DELETE SET NULL on parent_run_id
  // never triggers the append-only immutability trigger during explicit full-project deletion.
  db.prepare('DELETE FROM content_plan_records WHERE project_id = ?').run(id);
  while (true) {
    const r = db
      .prepare(
        `DELETE FROM content_direction_runs
         WHERE project_id = ?
           AND id NOT IN (
             SELECT parent_run_id FROM content_direction_runs
             WHERE project_id = ? AND parent_run_id IS NOT NULL
           )`
      )
      .run(id, id);
    if (Number(r.changes) === 0) break;
  }
  const result = db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  return Number(result.changes) > 0;
}

const ASSET_SELECT_WITH_SUMMARY = `
  SELECT
    a.*,
    (SELECT COUNT(*) FROM shots s WHERE s.asset_id = a.id) AS shot_count,
    (SELECT s.clip_analysis_json FROM shots s WHERE s.asset_id = a.id AND s.clip_analysis_json IS NOT NULL ORDER BY s.shot_index ASC LIMIT 1) AS primary_analysis_json
  FROM assets a
`;

export function listAssets(projectId: string): Asset[] {
  const rows = db
    .prepare(`${ASSET_SELECT_WITH_SUMMARY} WHERE a.project_id = ? ORDER BY a.created_at ASC`)
    .all(projectId) as Record<string, unknown>[];
  return rows.map(mapAssetRow);
}

export function getAsset(assetId: string): Asset | null {
  const row = db
    .prepare(`${ASSET_SELECT_WITH_SUMMARY} WHERE a.id = ?`)
    .get(assetId) as Record<string, unknown> | undefined;
  return row ? mapAssetRow(row) : null;
}

export function createAsset(
  input: Omit<
    Asset,
    'createdAt' | 'shotCount' | 'primaryAnalysis' | 'analysisStatus' | 'analysisError' | 'analyzedAt' | 'aspectRatio'
  > & { analysisStatus?: AnalysisStatus }
): Asset {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO assets (
      id, project_id, filename, original_name, mime_type, kind, size_bytes,
      storage_key, thumbnail_key, content_hash, duration_sec, width, height, fps, codec,
      has_audio, audio_codec, rotation, color_space, color_transfer, color_primaries, is_hdr,
      proxy_key, proxy_width, proxy_height, proxy_fps, analysis_status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    input.id,
    input.projectId,
    input.filename,
    input.originalName,
    input.mimeType,
    input.kind,
    input.sizeBytes,
    input.storageKey,
    input.thumbnailKey,
    input.contentHash,
    input.durationSec,
    input.width,
    input.height,
    input.fps,
    input.codec,
    input.hasAudio ? 1 : 0,
    input.audioCodec,
    input.rotation,
    input.colorSpace,
    input.colorTransfer,
    input.colorPrimaries,
    input.isHdr ? 1 : 0,
    input.proxyKey,
    input.proxyWidth,
    input.proxyHeight,
    input.proxyFps,
    input.analysisStatus ?? 'pending',
    now
  );
  db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(now, input.projectId);
  return getAsset(input.id)!;
}

export function updateAssetProxy(
  assetId: string,
  proxy: { proxyKey: string; proxyWidth: number | null; proxyHeight: number | null; proxyFps: number | null }
): void {
  db.prepare(
    `UPDATE assets SET proxy_key = ?, proxy_width = ?, proxy_height = ?, proxy_fps = ? WHERE id = ?`
  ).run(proxy.proxyKey, proxy.proxyWidth, proxy.proxyHeight, proxy.proxyFps, assetId);
}

export function updateAssetAnalysisStatus(
  assetId: string,
  status: AnalysisStatus,
  error: string | null = null
): void {
  const analyzedAt = status === 'completed' ? new Date().toISOString() : null;
  db.prepare(
    `UPDATE assets SET analysis_status = ?, analysis_error = ?, analyzed_at = COALESCE(?, analyzed_at) WHERE id = ?`
  ).run(status, error, analyzedAt, assetId);
}

export function deleteAsset(assetId: string): Asset | null {
  const existing = getAsset(assetId);
  if (!existing) return null;
  db.prepare('DELETE FROM assets WHERE id = ?').run(assetId);
  db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), existing.projectId);
  return existing;
}

// --- Shots ---

export function listShotsByAsset(assetId: string): ShotRecord[] {
  const rows = db
    .prepare('SELECT * FROM shots WHERE asset_id = ? ORDER BY shot_index ASC')
    .all(assetId) as Record<string, unknown>[];
  return rows.map(mapShotRow);
}

export function getShot(shotId: string): ShotRecord | null {
  const row = db.prepare('SELECT * FROM shots WHERE id = ?').get(shotId) as Record<string, unknown> | undefined;
  return row ? mapShotRow(row) : null;
}

export function deleteShotsByAsset(assetId: string): ShotRecord[] {
  const existing = listShotsByAsset(assetId);
  db.prepare('DELETE FROM shots WHERE asset_id = ?').run(assetId);
  return existing;
}

export function getShotKeyframeKeys(shotId: string): { start?: string; mid?: string; end?: string } | null {
  const row = db
    .prepare('SELECT keyframe_keys_json FROM shots WHERE id = ?')
    .get(shotId) as { keyframe_keys_json?: string | null } | undefined;
  if (!row?.keyframe_keys_json) return null;
  return JSON.parse(row.keyframe_keys_json) as { start?: string; mid?: string; end?: string };
}

export function upsertShot(input: {
  id: string;
  assetId: string;
  projectId: string;
  shotIndex: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  usableStart?: number;
  usableEnd?: number;
  segments?: ShotSegment[];
  lightingEvents?: LightingEvent[];
  contactSheetKey: string | null;
  keyframeKeys?: { start: string; mid: string; end: string } | null;
  motionStats: ShotMotionStats | null;
  status: AnalysisStatus;
}): ShotRecord {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO shots (
      id, asset_id, project_id, shot_index, start_sec, end_sec, duration_sec,
      usable_start_sec, usable_end_sec, segments_json, lighting_events_json,
      contact_sheet_key, keyframe_keys_json, motion_stats_json, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      start_sec = excluded.start_sec,
      end_sec = excluded.end_sec,
      duration_sec = excluded.duration_sec,
      usable_start_sec = COALESCE(excluded.usable_start_sec, shots.usable_start_sec),
      usable_end_sec = COALESCE(excluded.usable_end_sec, shots.usable_end_sec),
      segments_json = COALESCE(excluded.segments_json, shots.segments_json),
      lighting_events_json = COALESCE(excluded.lighting_events_json, shots.lighting_events_json),
      contact_sheet_key = COALESCE(excluded.contact_sheet_key, shots.contact_sheet_key),
      keyframe_keys_json = COALESCE(excluded.keyframe_keys_json, shots.keyframe_keys_json),
      motion_stats_json = COALESCE(excluded.motion_stats_json, shots.motion_stats_json),
      status = excluded.status,
      updated_at = excluded.updated_at`
  ).run(
    input.id,
    input.assetId,
    input.projectId,
    input.shotIndex,
    input.startSec,
    input.endSec,
    input.durationSec,
    input.usableStart ?? input.startSec,
    input.usableEnd ?? input.endSec,
    input.segments ? JSON.stringify(input.segments) : null,
    input.lightingEvents ? JSON.stringify(input.lightingEvents) : null,
    input.contactSheetKey,
    input.keyframeKeys ? JSON.stringify(input.keyframeKeys) : null,
    input.motionStats ? JSON.stringify(input.motionStats) : null,
    input.status,
    now,
    now
  );
  return getShot(input.id)!;
}

export function updateShotAnalysisResult(
  shotId: string,
  data: {
    status: AnalysisStatus;
    visionCacheKey?: string | null;
    visionProvider?: VisionProviderType | null;
    visionModel?: string | null;
    visionRawJson?: Record<string, unknown> | null;
    clipAnalysis?: ClipAnalysis | null;
    tokenUsage?: TokenUsage | null;
    analysisDurationMs?: number | null;
    error?: string | null;
  }
): ShotRecord | null {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE shots
     SET status = ?,
         vision_cache_key = COALESCE(?, vision_cache_key),
         vision_provider = COALESCE(?, vision_provider),
         vision_model = COALESCE(?, vision_model),
         vision_raw_json = COALESCE(?, vision_raw_json),
         clip_analysis_json = COALESCE(?, clip_analysis_json),
         token_usage_json = COALESCE(?, token_usage_json),
         analysis_duration_ms = COALESCE(?, analysis_duration_ms),
         error = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(
    data.status,
    data.visionCacheKey ?? null,
    data.visionProvider ?? null,
    data.visionModel ?? null,
    data.visionRawJson ? JSON.stringify(data.visionRawJson) : null,
    data.clipAnalysis ? JSON.stringify(data.clipAnalysis) : null,
    data.tokenUsage ? JSON.stringify(data.tokenUsage) : null,
    data.analysisDurationMs ?? null,
    data.error ?? null,
    now,
    shotId
  );
  return getShot(shotId);
}

// --- Vision Cache ---

export interface VisionCacheEntry {
  cacheKey: string;
  visionProvider: VisionProviderType;
  visionModel: string;
  visionRawJson: Record<string, unknown>;
  clipAnalysis: ClipAnalysis;
  tokenUsage: TokenUsage | null;
}

export function getVisionCache(cacheKey: string): VisionCacheEntry | null {
  const row = db
    .prepare('SELECT * FROM vision_cache WHERE cache_key = ?')
    .get(cacheKey) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    cacheKey: String(row.cache_key),
    visionProvider: (row.vision_provider ? String(row.vision_provider) : 'openai_compatible') as VisionProviderType,
    visionModel: String(row.vision_model),
    visionRawJson: JSON.parse(String(row.vision_raw_json)) as Record<string, unknown>,
    clipAnalysis: JSON.parse(String(row.clip_analysis_json)) as ClipAnalysis,
    tokenUsage: row.token_usage_json ? (JSON.parse(String(row.token_usage_json)) as TokenUsage) : null,
  };
}

export function setVisionCache(entry: VisionCacheEntry): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO vision_cache (cache_key, vision_provider, vision_model, vision_raw_json, clip_analysis_json, token_usage_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET
       vision_provider = excluded.vision_provider,
       vision_model = excluded.vision_model,
       vision_raw_json = excluded.vision_raw_json,
       clip_analysis_json = excluded.clip_analysis_json,
       token_usage_json = excluded.token_usage_json,
       created_at = excluded.created_at`
  ).run(
    entry.cacheKey,
    entry.visionProvider,
    entry.visionModel,
    JSON.stringify(entry.visionRawJson),
    JSON.stringify(entry.clipAnalysis),
    entry.tokenUsage ? JSON.stringify(entry.tokenUsage) : null,
    now
  );
}

export function listShotsByProject(
  projectId: string
): Array<ShotRecord & { assetName: string; assetWidth: number | null; assetHeight: number | null }> {
  const rows = db
    .prepare(
      `SELECT s.*, a.original_name AS asset_name, a.width AS asset_width, a.height AS asset_height
       FROM shots s
       JOIN assets a ON a.id = s.asset_id
       WHERE s.project_id = ?
       ORDER BY a.original_name ASC, s.shot_index ASC`
    )
    .all(projectId) as Record<string, unknown>[];
  return rows.map((r) => ({
    ...mapShotRow(r),
    assetName: String(r.asset_name),
    assetWidth: r.asset_width !== null && r.asset_width !== undefined ? Number(r.asset_width) : null,
    assetHeight: r.asset_height !== null && r.asset_height !== undefined ? Number(r.asset_height) : null,
  }));
}

// --- Edit Plans (Phase 3A AI Director) ---

export function saveEditPlan(plan: EditPlan): EditPlan {
  db.prepare(
    `INSERT INTO edit_plans (id, project_id, style_key, style_label, target_duration, is_active, plan_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       is_active = excluded.is_active,
       plan_json = excluded.plan_json`
  ).run(
    plan.id,
    plan.projectId,
    plan.styleKey,
    plan.styleLabel,
    plan.targetDuration,
    plan.isActive ? 1 : 0,
    JSON.stringify(plan),
    plan.createdAt
  );
  return plan;
}

export function listEditPlans(projectId: string): EditPlan[] {
  const rows = db
    .prepare('SELECT plan_json, is_active FROM edit_plans WHERE project_id = ? ORDER BY created_at DESC')
    .all(projectId) as Array<{ plan_json: string; is_active: number }>;
  return rows.map((r) => {
    const p = JSON.parse(r.plan_json) as EditPlan;
    return { ...p, isActive: Boolean(r.is_active) };
  });
}

export function getEditPlan(planId: string): EditPlan | null {
  const row = db
    .prepare('SELECT plan_json, is_active FROM edit_plans WHERE id = ?')
    .get(planId) as { plan_json: string; is_active: number } | undefined;
  if (!row) return null;
  const p = JSON.parse(row.plan_json) as EditPlan;
  return { ...p, isActive: Boolean(row.is_active) };
}

export function setActiveEditPlan(projectId: string, planId: string): EditPlan | null {
  db.prepare('UPDATE edit_plans SET is_active = 0 WHERE project_id = ?').run(projectId);
  db.prepare('UPDATE edit_plans SET is_active = 1 WHERE id = ? AND project_id = ?').run(planId, projectId);
  return getEditPlan(planId);
}

export function deleteEditPlansByProject(projectId: string): void {
  db.prepare('DELETE FROM edit_plans WHERE project_id = ?').run(projectId);
}

// --- Renders (Phase 3B FFmpeg Execution) ---

function mapRenderRow(row: Record<string, unknown>): RenderRecord {
  const id = String(row.id);
  const outputKey = row.output_key ? String(row.output_key) : null;
  return {
    id,
    projectId: String(row.project_id),
    planId: String(row.plan_id),
    styleKey: row.style_key as RenderRecord['styleKey'],
    styleLabel: String(row.style_label),
    preset: (row.preset as RenderPreset) || 'auto',
    status: (row.status as RenderStatus) || 'queued',
    outputKey,
    mediaUrl: outputKey ? `/api/renders/${id}/media` : null,
    downloadUrl: outputKey ? `/api/renders/${id}/media?download=1` : null,
    targetWidth: Number(row.target_width),
    targetHeight: Number(row.target_height),
    targetFps: Number(row.target_fps ?? 30),
    plannedDuration: Number(row.planned_duration),
    actualDuration:
      row.actual_duration !== null && row.actual_duration !== undefined
        ? Number(row.actual_duration)
        : null,
    renderDurationMs:
      row.render_duration_ms !== null && row.render_duration_ms !== undefined
        ? Number(row.render_duration_ms)
        : null,
    validationReport: row.validation_json
      ? (JSON.parse(String(row.validation_json)) as RenderValidationReport)
      : null,
    error: row.error ? String(row.error) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function createRenderRecord(input: {
  id: string;
  projectId: string;
  planId: string;
  styleKey: RenderRecord['styleKey'];
  styleLabel: string;
  preset: RenderPreset;
  targetWidth: number;
  targetHeight: number;
  targetFps: number;
  plannedDuration: number;
}): RenderRecord {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO renders (
      id, project_id, plan_id, style_key, style_label, preset, status,
      target_width, target_height, target_fps, planned_duration, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?)`
  ).run(
    input.id,
    input.projectId,
    input.planId,
    input.styleKey,
    input.styleLabel,
    input.preset,
    input.targetWidth,
    input.targetHeight,
    input.targetFps,
    input.plannedDuration,
    now,
    now
  );
  return getRenderRecord(input.id)!;
}

export function getRenderRecord(renderId: string): RenderRecord | null {
  const row = db.prepare('SELECT * FROM renders WHERE id = ?').get(renderId) as Record<string, unknown> | undefined;
  return row ? mapRenderRow(row) : null;
}

export function listRendersByProject(projectId: string): RenderRecord[] {
  const rows = db
    .prepare('SELECT * FROM renders WHERE project_id = ? ORDER BY created_at DESC LIMIT 30')
    .all(projectId) as Record<string, unknown>[];
  return rows.map(mapRenderRow);
}

export function updateRenderRecord(
  renderId: string,
  patch: {
    status?: RenderStatus;
    outputKey?: string | null;
    actualDuration?: number | null;
    renderDurationMs?: number | null;
    validationReport?: RenderValidationReport | null;
    error?: string | null;
  }
): RenderRecord | null {
  const existing = getRenderRecord(renderId);
  if (!existing) return null;
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE renders
     SET status = ?,
         output_key = ?,
         actual_duration = ?,
         render_duration_ms = ?,
         validation_json = ?,
         error = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(
    patch.status ?? existing.status,
    patch.outputKey !== undefined ? patch.outputKey : existing.outputKey,
    patch.actualDuration !== undefined ? patch.actualDuration : existing.actualDuration,
    patch.renderDurationMs !== undefined ? patch.renderDurationMs : existing.renderDurationMs,
    patch.validationReport !== undefined
      ? patch.validationReport
        ? JSON.stringify(patch.validationReport)
        : null
      : existing.validationReport
        ? JSON.stringify(existing.validationReport)
        : null,
    patch.error !== undefined ? patch.error : existing.error,
    now,
    renderId
  );
  return getRenderRecord(renderId);
}

// --- BGM Analysis Cache (Phase 4A) ---

export function getBgmAnalysisCache(contentHash: string): BgmBeatAnalysis | null {
  const row = db
    .prepare('SELECT analysis_json FROM bgm_analysis_cache WHERE content_hash = ?')
    .get(contentHash) as { analysis_json: string } | undefined;
  return row ? (JSON.parse(row.analysis_json) as BgmBeatAnalysis) : null;
}

export function setBgmAnalysisCache(contentHash: string, analysis: BgmBeatAnalysis): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO bgm_analysis_cache (content_hash, analysis_json, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT(content_hash) DO UPDATE SET
       analysis_json = excluded.analysis_json,
       created_at = excluded.created_at`
  ).run(contentHash, JSON.stringify(analysis), now);
}

// --- Settings ---

export function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : null;
}

export function setSetting(key: string, value: string): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    value
  );
}
