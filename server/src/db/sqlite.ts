import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type {
  AiProvider,
  AiSettingsSummary,
  BaselineRecord,
  HealSuiteResult,
  ImpactForecast,
  RegressionComparison,
  PrerequisiteRecipe,
  SpecRecord,
  SrsRequirement,
  TestCase,
  TestLifecycleStatus,
  TestResultRecord,
  TestRunRecord,
  ValidationReport,
} from '../../../shared/types.ts';

export interface RunInputs {
  spec: SpecRecord;
  tests: TestCase[];
  recipes: PrerequisiteRecipe[];
}

export interface StoredForecast {
  forecast: ImpactForecast;
  base: RunInputs;
  target: SpecRecord;
  baselineResults: TestResultRecord[];
}

export interface StoredRegression {
  comparison: RegressionComparison;
  preview?: { id: string; plan: HealSuiteResult; targetFingerprint: string };
  appliedPreviewId?: string;
}

export const SUPPORTED_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
] as const;

const SUPPORTED_GEMINI_MODEL_SET = new Set<string>(SUPPORTED_GEMINI_MODELS);

export function normalizeGeminiModel(model?: string): string {
  const trimmed = model?.trim() || '';
  return SUPPORTED_GEMINI_MODEL_SET.has(trimmed) ? trimmed : 'gemini-3.5-flash-lite';
}

export function parseKeyPool(raw?: string): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\r\n,;]+/)) {
    const k = part.trim();
    if (k && !seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

export interface RawAiConfig {
  provider: AiProvider;
  apiKey: string;
  apiKeys: string[];
  model: string;
  openAiBaseUrl: string;
  openAiApiKey: string;
  openAiModel: string;
}

export class PlatformStore {
  private db: DatabaseSync;
  private runtimeGeminiKeys: string[];
  private runtimeGeminiModel: string;
  private runtimeProvider: AiProvider;
  private runtimeOpenAiBaseUrl: string;
  private runtimeOpenAiApiKey: string;
  private runtimeOpenAiModel: string;
  private envFilePath?: string;

  constructor(dbPath: string, envFilePath?: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.envFilePath = envFilePath;

    const envKeys = [
      ...parseKeyPool(process.env.GEMINI_API_KEYS),
      ...parseKeyPool(process.env.GEMINI_API_KEY),
    ];
    this.runtimeGeminiKeys = Array.from(new Set(envKeys));
    this.runtimeGeminiModel = normalizeGeminiModel(process.env.GEMINI_MODEL);
    this.runtimeOpenAiBaseUrl = process.env.OPENAI_COMPAT_BASE_URL?.trim() || '';
    this.runtimeOpenAiApiKey = process.env.OPENAI_COMPAT_API_KEY?.trim() || '';
    this.runtimeOpenAiModel = process.env.OPENAI_COMPAT_MODEL?.trim() || 'llama-3.3-70b-versatile';
    this.runtimeProvider =
      process.env.AI_PROVIDER?.trim() === 'openai-compatible' && this.runtimeOpenAiBaseUrl
        ? 'openai-compatible'
        : 'gemini';

    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS specs (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        version_label TEXT NOT NULL,
        openapi_version TEXT NOT NULL,
        spec_version TEXT NOT NULL,
        base_url TEXT NOT NULL,
        source_url TEXT,
        operations_json TEXT NOT NULL,
        raw_spec_json TEXT NOT NULL,
        imported_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS srs_requirements (
        id TEXT PRIMARY KEY,
        spec_id TEXT NOT NULL,
        requirement_key TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        source_text TEXT NOT NULL,
        mapped_operation_ids_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(spec_id, requirement_key),
        FOREIGN KEY (spec_id) REFERENCES specs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS prerequisite_recipes (
        id TEXT PRIMARY KEY,
        spec_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        version_label TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        steps_json TEXT NOT NULL,
        teardown_steps_json TEXT NOT NULL,
        source TEXT NOT NULL,
        verified_status TEXT NOT NULL,
        last_verified_at TEXT,
        last_verify_log_json TEXT,
        FOREIGN KEY (spec_id) REFERENCES specs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS test_cases (
        id TEXT PRIMARY KEY,
        spec_id TEXT NOT NULL,
        stable_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        recipe_id TEXT,
        use_recipe_setup INTEGER NOT NULL DEFAULT 1,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        category TEXT NOT NULL,
        variant TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        setup_steps_json TEXT NOT NULL,
        request_json TEXT NOT NULL,
        assertions_json TEXT NOT NULL,
        teardown_steps_json TEXT NOT NULL,
        dependency_footprint_json TEXT NOT NULL,
        source TEXT NOT NULL,
        lifecycle_status TEXT NOT NULL DEFAULT 'VALIDATED',
        validation_json TEXT,
        operation_schema_hash TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (spec_id) REFERENCES specs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS test_runs (
        id TEXT PRIMARY KEY,
        spec_id TEXT NOT NULL,
        target_base_url TEXT NOT NULL,
        total INTEGER NOT NULL,
        passed INTEGER NOT NULL,
        failed INTEGER NOT NULL,
        setup_errors INTEGER NOT NULL,
        intentional_incompatibilities INTEGER NOT NULL,
        coverage_json TEXT NOT NULL,
        execution_engine TEXT NOT NULL DEFAULT 'IN_PROCESS',
        playwright_report_path TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL,
        FOREIGN KEY (spec_id) REFERENCES specs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS test_results (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        test_case_id TEXT NOT NULL,
        stable_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        verdict TEXT NOT NULL,
        failure_reason TEXT,
        setup_trace_json TEXT NOT NULL,
        target_trace_json TEXT,
        teardown_trace_json TEXT NOT NULL,
        assertion_outcomes_json TEXT NOT NULL,
        resolved_variables_json TEXT NOT NULL,
        total_latency_ms REAL NOT NULL,
        executed_at TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES test_runs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS baselines (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        notes TEXT NOT NULL,
        spec_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        version_label TEXT NOT NULL,
        locked_at TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        FOREIGN KEY (spec_id) REFERENCES specs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS ai_generation_cache (
        cache_key TEXT PRIMARY KEY,
        operation_hash TEXT NOT NULL,
        response_json TEXT NOT NULL,
        model_used TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS impact_forecasts (
        id TEXT PRIMARY KEY,
        locked_at TEXT NOT NULL,
        snapshot_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS regression_comparisons (
        forecast_id TEXT PRIMARY KEY REFERENCES impact_forecasts(id),
        comparison_json TEXT NOT NULL
      );
    `);

    // Non-destructive column migrations for existing platform.sqlite databases
    this.ensureColumn('test_cases', 'lifecycle_status', "TEXT NOT NULL DEFAULT 'VALIDATED'");
    this.ensureColumn('test_cases', 'validation_json', 'TEXT');
    this.ensureColumn('test_cases', 'operation_schema_hash', 'TEXT');
    this.ensureColumn('test_runs', 'execution_engine', "TEXT NOT NULL DEFAULT 'IN_PROCESS'");
    this.ensureColumn('test_runs', 'execution_inputs_json', 'TEXT');
    this.ensureColumn('test_runs', 'playwright_report_path', 'TEXT');
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
    }
  }

  close(): void {
    this.db.close();
  }

  // AI Cache (0-Token SHA-256 Operation Schema Cache)
  getAiCache(cacheKey: string): { responseJson: string; modelUsed: string; createdAt: string } | undefined {
    const row = this.db
      .prepare('SELECT response_json, model_used, created_at FROM ai_generation_cache WHERE cache_key = ?')
      .get(cacheKey) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      responseJson: String(row.response_json),
      modelUsed: String(row.model_used),
      createdAt: String(row.created_at),
    };
  }

  setAiCache(cacheKey: string, operationHash: string, responseJson: string, modelUsed: string): void {
    this.db
      .prepare(`
        INSERT INTO ai_generation_cache (cache_key, operation_hash, response_json, model_used, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET
          operation_hash = excluded.operation_hash,
          response_json = excluded.response_json,
          model_used = excluded.model_used,
          created_at = excluded.created_at
      `)
      .run(cacheKey, operationHash, responseJson, modelUsed, new Date().toISOString());
  }

  countAiCache(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM ai_generation_cache').get() as
      | { cnt?: number }
      | undefined;
    return Number(row?.cnt ?? 0);
  }

  clearAiCache(): void {
    this.db.prepare('DELETE FROM ai_generation_cache').run();
  }

  // Runtime AI Settings (secret keys masked in API responses and persisted only to gitignored .env)
  getAiSettings(): AiSettingsSummary {
    const primary = this.runtimeGeminiKeys[0] || '';
    const hasGemini = this.runtimeGeminiKeys.length > 0;
    const hasOpenAi = Boolean(this.runtimeOpenAiBaseUrl);
    return {
      hasApiKey: hasGemini || (this.runtimeProvider === 'openai-compatible' && hasOpenAi),
      maskedKey: primary
        ? `${primary.slice(0, 4)}...${primary.slice(-4)}`
        : this.runtimeOpenAiBaseUrl
          ? this.runtimeOpenAiBaseUrl
          : '',
      keyPoolSize: this.runtimeGeminiKeys.length,
      model: this.runtimeGeminiModel,
      provider: this.runtimeProvider,
      openAiBaseUrl: this.runtimeOpenAiBaseUrl || undefined,
      openAiModel: this.runtimeOpenAiModel || undefined,
      hasOpenAiKey: Boolean(this.runtimeOpenAiApiKey),
      cacheEntriesCount: this.countAiCache(),
    };
  }

  getRawGeminiConfig(): RawAiConfig {
    return {
      provider: this.runtimeProvider,
      apiKey: this.runtimeGeminiKeys[0] || '',
      apiKeys: [...this.runtimeGeminiKeys],
      model: this.runtimeGeminiModel,
      openAiBaseUrl: this.runtimeOpenAiBaseUrl,
      openAiApiKey: this.runtimeOpenAiApiKey,
      openAiModel: this.runtimeOpenAiModel,
    };
  }

  setAiSettings(params: {
    apiKey?: string;
    apiKeys?: string;
    model?: string;
    clearKey?: boolean;
    provider?: AiProvider;
    openAiBaseUrl?: string;
    openAiApiKey?: string;
    openAiModel?: string;
  }): void {
    if (params.clearKey) {
      this.runtimeGeminiKeys = [];
    } else {
      const incomingRaw =
        typeof params.apiKeys === 'string' && params.apiKeys.trim()
          ? params.apiKeys
          : typeof params.apiKey === 'string' && params.apiKey.trim()
            ? params.apiKey
            : '';
      if (incomingRaw) {
        this.runtimeGeminiKeys = parseKeyPool(incomingRaw);
      }
    }

    if (typeof params.model === 'string' && params.model.trim()) {
      this.runtimeGeminiModel = normalizeGeminiModel(params.model);
    }
    if (params.provider === 'gemini' || params.provider === 'openai-compatible') {
      this.runtimeProvider = params.provider;
    }
    if (typeof params.openAiBaseUrl === 'string') {
      this.runtimeOpenAiBaseUrl = params.openAiBaseUrl.trim();
    }
    if (typeof params.openAiApiKey === 'string' && params.openAiApiKey.trim()) {
      this.runtimeOpenAiApiKey = params.openAiApiKey.trim();
    }
    if (typeof params.openAiModel === 'string' && params.openAiModel.trim()) {
      this.runtimeOpenAiModel = params.openAiModel.trim();
    }

    if (this.envFilePath) {
      this.persistEnvSettings();
    }
  }

  private persistEnvSettings(): void {
    if (!this.envFilePath) return;
    try {
      const lines: string[] = [
        `PORT=${process.env.PORT || 3001}`,
        `GEMINI_API_KEY=${this.runtimeGeminiKeys[0] || ''}`,
        `GEMINI_API_KEYS=${this.runtimeGeminiKeys.join(',')}`,
        `GEMINI_MODEL=${this.runtimeGeminiModel}`,
        `AI_PROVIDER=${this.runtimeProvider}`,
      ];
      if (this.runtimeOpenAiBaseUrl) {
        lines.push(`OPENAI_COMPAT_BASE_URL=${this.runtimeOpenAiBaseUrl}`);
      }
      if (this.runtimeOpenAiApiKey) {
        lines.push(`OPENAI_COMPAT_API_KEY=${this.runtimeOpenAiApiKey}`);
      }
      if (this.runtimeOpenAiModel) {
        lines.push(`OPENAI_COMPAT_MODEL=${this.runtimeOpenAiModel}`);
      }
      fs.writeFileSync(this.envFilePath, `${lines.join('\n')}\n`, 'utf-8');
    } catch {
      // Ignore filesystem write errors in read-only environments
    }
  }

  // Specs (uses ON CONFLICT DO UPDATE so child foreign keys are NEVER cascade-deleted)
  saveSpec(spec: SpecRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO specs (
        id, title, version_label, openapi_version, spec_version,
        base_url, source_url, operations_json, raw_spec_json, imported_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        version_label = excluded.version_label,
        openapi_version = excluded.openapi_version,
        spec_version = excluded.spec_version,
        base_url = excluded.base_url,
        source_url = excluded.source_url,
        operations_json = excluded.operations_json,
        raw_spec_json = excluded.raw_spec_json,
        imported_at = excluded.imported_at
    `);
    stmt.run(
      spec.id,
      spec.title,
      spec.versionLabel,
      spec.openApiVersion,
      spec.specVersion,
      spec.baseUrl,
      spec.sourceUrl ?? null,
      JSON.stringify(spec.operations),
      JSON.stringify(spec.rawSpec),
      spec.importedAt,
    );
  }

  listSpecs(): SpecRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM specs ORDER BY imported_at DESC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapSpecRow(r));
  }

  getSpec(specId: string): SpecRecord | undefined {
    const row = this.db
      .prepare('SELECT * FROM specs WHERE id = ?')
      .get(specId) as Record<string, unknown> | undefined;
    return row ? this.mapSpecRow(row) : undefined;
  }

  listSrsRequirements(specId: string): SrsRequirement[] {
    const rows = this.db.prepare(`
      SELECT * FROM srs_requirements WHERE spec_id = ? ORDER BY requirement_key COLLATE NOCASE, created_at
    `).all(specId) as Record<string, unknown>[];
    return rows.map((row) => this.mapSrsRequirementRow(row));
  }

  importSrsRequirements(
    specId: string,
    requirements: Array<Pick<SrsRequirement, 'requirementKey' | 'title' | 'description' | 'sourceText'>>,
  ): SrsRequirement[] {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO srs_requirements (
        id, spec_id, requirement_key, title, description, source_text,
        mapped_operation_ids_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?)
      ON CONFLICT(spec_id, requirement_key) DO UPDATE SET
        title = excluded.title,
        description = excluded.description,
        source_text = excluded.source_text,
        updated_at = excluded.updated_at
    `);
    this.transaction(() => {
      for (const requirement of requirements) {
        stmt.run(
          `req_${crypto.randomUUID().slice(0, 12)}`,
          specId,
          requirement.requirementKey,
          requirement.title,
          requirement.description,
          requirement.sourceText,
          now,
          now,
        );
      }
    });
    return this.listSrsRequirements(specId);
  }

  updateSrsRequirementMapping(id: string, operationIds: string[]): SrsRequirement | undefined {
    this.db.prepare(`
      UPDATE srs_requirements SET mapped_operation_ids_json = ?, updated_at = ? WHERE id = ?
    `).run(JSON.stringify(Array.from(new Set(operationIds))), new Date().toISOString(), id);
    const row = this.db.prepare('SELECT * FROM srs_requirements WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapSrsRequirementRow(row) : undefined;
  }

  deleteSrsRequirement(id: string): boolean {
    return this.db.prepare('DELETE FROM srs_requirements WHERE id = ?').run(id).changes > 0;
  }

  private mapSrsRequirementRow(row: Record<string, unknown>): SrsRequirement {
    return {
      id: String(row.id),
      specId: String(row.spec_id),
      requirementKey: String(row.requirement_key),
      title: String(row.title),
      description: String(row.description),
      sourceText: String(row.source_text),
      mappedOperationIds: JSON.parse(String(row.mapped_operation_ids_json || '[]')),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  updateSpec(specId: string, patch: { baseUrl?: string; versionLabel?: string }): SpecRecord | undefined {
    const existing = this.getSpec(specId);
    if (!existing) return undefined;
    const updated: SpecRecord = {
      ...existing,
      baseUrl: patch.baseUrl?.trim() ? patch.baseUrl.trim().replace(/\/+$/, '') : existing.baseUrl,
      versionLabel: patch.versionLabel?.trim() || existing.versionLabel,
    };
    this.saveSpec(updated);
    return updated;
  }

  deleteSpec(specId: string): void {
    this.transaction(() => {
      // Forecasts store their spec IDs in the snapshot rather than foreign keys.
      // Remove dependent comparisons first to keep the workspace consistent.
      const related = this.listForecasts().filter((forecast) =>
        forecast.baseSpecId === specId || forecast.targetSpecId === specId);
      const deleteComparison = this.db.prepare('DELETE FROM regression_comparisons WHERE forecast_id = ?');
      const deleteForecast = this.db.prepare('DELETE FROM impact_forecasts WHERE id = ?');
      for (const forecast of related) {
        deleteComparison.run(forecast.id);
        deleteForecast.run(forecast.id);
      }
      this.db.prepare('DELETE FROM specs WHERE id = ?').run(specId);
    });
  }

  private mapSpecRow(r: Record<string, unknown>): SpecRecord {
    return {
      id: String(r.id),
      title: String(r.title),
      versionLabel: String(r.version_label),
      openApiVersion: String(r.openapi_version),
      specVersion: String(r.spec_version),
      baseUrl: String(r.base_url),
      sourceUrl: r.source_url ? String(r.source_url) : undefined,
      operations: JSON.parse(String(r.operations_json)),
      rawSpec: JSON.parse(String(r.raw_spec_json)),
      importedAt: String(r.imported_at),
    };
  }

  // Prerequisite Recipes
  saveRecipes(recipes: PrerequisiteRecipe[]): void {
    const stmt = this.db.prepare(`
      INSERT INTO prerequisite_recipes (
        id, spec_id, operation_id, version_label, name, description,
        steps_json, teardown_steps_json, source, verified_status,
        last_verified_at, last_verify_log_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        version_label = excluded.version_label,
        name = excluded.name,
        description = excluded.description,
        steps_json = excluded.steps_json,
        teardown_steps_json = excluded.teardown_steps_json,
        source = excluded.source,
        verified_status = excluded.verified_status,
        last_verified_at = excluded.last_verified_at,
        last_verify_log_json = excluded.last_verify_log_json
    `);
    for (const r of recipes) {
      stmt.run(
        r.id,
        r.specId,
        r.operationId,
        r.versionLabel,
        r.name,
        r.description,
        JSON.stringify(r.steps),
        JSON.stringify(r.teardownSteps),
        r.source,
        r.verifiedStatus,
        r.lastVerifiedAt ?? null,
        r.lastVerifyLog ? JSON.stringify(r.lastVerifyLog) : null,
      );
    }
  }

  listRecipes(specId: string): PrerequisiteRecipe[] {
    const rows = this.db
      .prepare('SELECT * FROM prerequisite_recipes WHERE spec_id = ?')
      .all(specId) as Record<string, unknown>[];
    return rows.map((r) => this.mapRecipeRow(r));
  }

  getRecipe(recipeId: string): PrerequisiteRecipe | undefined {
    const row = this.db
      .prepare('SELECT * FROM prerequisite_recipes WHERE id = ?')
      .get(recipeId) as Record<string, unknown> | undefined;
    return row ? this.mapRecipeRow(row) : undefined;
  }

  private mapRecipeRow(r: Record<string, unknown>): PrerequisiteRecipe {
    return {
      id: String(r.id),
      specId: String(r.spec_id),
      operationId: String(r.operation_id),
      versionLabel: String(r.version_label),
      name: String(r.name),
      description: String(r.description),
      steps: JSON.parse(String(r.steps_json)),
      teardownSteps: JSON.parse(String(r.teardown_steps_json)),
      source: String(r.source) as PrerequisiteRecipe['source'],
      verifiedStatus: String(r.verified_status) as PrerequisiteRecipe['verifiedStatus'],
      lastVerifiedAt: r.last_verified_at ? String(r.last_verified_at) : undefined,
      lastVerifyLog: r.last_verify_log_json ? JSON.parse(String(r.last_verify_log_json)) : undefined,
    };
  }

  // Test Cases (protects MANUAL and APPROVED lifecycle tests from regeneration drift)
  replaceGeneratedTests(
    specId: string,
    testCases: TestCase[],
    operationIds?: string[],
    preserveExistingAi = false,
  ): void {
    const keepFilter = preserveExistingAi
      ? "AND source NOT IN ('MANUAL', 'AI', 'HYBRID') AND lifecycle_status != 'APPROVED'"
      : "AND source != 'MANUAL' AND lifecycle_status != 'APPROVED'";
    if (operationIds && operationIds.length > 0) {
      const delStmt = this.db.prepare(
        `DELETE FROM test_cases WHERE spec_id = ? AND operation_id = ? ${keepFilter}`,
      );
      for (const opId of operationIds) {
        delStmt.run(specId, opId);
      }
    } else {
      this.db.prepare(`DELETE FROM test_cases WHERE spec_id = ? ${keepFilter}`).run(specId);
    }

    const protectedStableIds = new Set(
      this.listTestCases(specId)
        .filter((t) => t.lifecycleStatus === 'APPROVED' || t.source === 'MANUAL')
        .map((t) => t.stableId),
    );

    for (const tc of testCases) {
      if (protectedStableIds.has(tc.stableId)) {
        continue;
      }
      this.upsertTestCase(tc);
    }
  }

  approveTestCases(specId: string, testCaseIds?: string[]): TestCase[] {
    const all = this.listTestCases(specId);
    const idSet = testCaseIds?.length ? new Set(testCaseIds) : null;
    const now = new Date().toISOString();
    for (const tc of all) {
      if (idSet && !idSet.has(tc.id)) continue;
      if (tc.validation && !tc.validation.valid) continue;
      if (tc.lifecycleStatus !== 'APPROVED') {
        this.upsertTestCase({
          ...tc,
          lifecycleStatus: 'APPROVED',
          updatedAt: now,
        });
      }
    }
    return this.listTestCases(specId);
  }

  upsertTestCase(tc: TestCase): void {
    const stmt = this.db.prepare(`
      INSERT INTO test_cases (
        id, spec_id, stable_id, operation_id, recipe_id, use_recipe_setup,
        title, description, category, variant, enabled,
        setup_steps_json, request_json, assertions_json, teardown_steps_json,
        dependency_footprint_json, source, lifecycle_status, validation_json,
        operation_schema_hash, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        stable_id = excluded.stable_id,
        operation_id = excluded.operation_id,
        recipe_id = excluded.recipe_id,
        use_recipe_setup = excluded.use_recipe_setup,
        title = excluded.title,
        description = excluded.description,
        category = excluded.category,
        variant = excluded.variant,
        enabled = excluded.enabled,
        setup_steps_json = excluded.setup_steps_json,
        request_json = excluded.request_json,
        assertions_json = excluded.assertions_json,
        teardown_steps_json = excluded.teardown_steps_json,
        dependency_footprint_json = excluded.dependency_footprint_json,
        source = excluded.source,
        lifecycle_status = excluded.lifecycle_status,
        validation_json = excluded.validation_json,
        operation_schema_hash = excluded.operation_schema_hash,
        updated_at = excluded.updated_at
    `);
    stmt.run(
      tc.id,
      tc.specId,
      tc.stableId,
      tc.operationId,
      tc.recipeId ?? null,
      tc.useRecipeSetup ? 1 : 0,
      tc.title,
      tc.description,
      tc.category,
      tc.variant,
      tc.enabled ? 1 : 0,
      JSON.stringify(tc.setupSteps),
      JSON.stringify(tc.request),
      JSON.stringify(tc.assertions),
      JSON.stringify(tc.teardownSteps),
      JSON.stringify(tc.dependencyFootprint),
      tc.source,
      tc.lifecycleStatus ?? 'VALIDATED',
      tc.validation ? JSON.stringify(tc.validation) : null,
      tc.operationSchemaHash ?? null,
      tc.createdAt,
      tc.updatedAt,
    );
  }

  listTestCases(specId: string): TestCase[] {
    const rows = this.db
      .prepare('SELECT * FROM test_cases WHERE spec_id = ? ORDER BY stable_id ASC')
      .all(specId) as Record<string, unknown>[];
    return rows.map((r) => this.mapTestCaseRow(r));
  }

  getTestCase(testId: string): TestCase | undefined {
    const row = this.db
      .prepare('SELECT * FROM test_cases WHERE id = ?')
      .get(testId) as Record<string, unknown> | undefined;
    return row ? this.mapTestCaseRow(row) : undefined;
  }

  deleteTestCase(testId: string): void {
    this.db.prepare('DELETE FROM test_cases WHERE id = ?').run(testId);
  }

  importTestSuiteByStableId(specId: string, incoming: TestCase[]): number {
    const existing = this.listTestCases(specId);
    const byStable = new Map(existing.map((t) => [t.stableId, t]));
    const now = new Date().toISOString();
    let count = 0;

    for (const item of incoming) {
      if (!item.stableId || !item.operationId) continue;
      const prev = byStable.get(item.stableId);
      const merged: TestCase = {
        ...item,
        id: prev ? prev.id : item.id || `tc_${crypto.randomUUID().slice(0, 10)}`,
        specId,
        title: item.title || item.stableId,
        description: item.description ?? '',
        category: item.category || 'POSITIVE',
        variant: item.variant || 'V1_ORIGINAL',
        enabled: item.enabled ?? true,
        useRecipeSetup: item.useRecipeSetup ?? false,
        setupSteps: Array.isArray(item.setupSteps) ? item.setupSteps : [],
        teardownSteps: Array.isArray(item.teardownSteps) ? item.teardownSteps : [],
        assertions: Array.isArray(item.assertions) ? item.assertions : [],
        source: item.source || 'MANUAL',
        lifecycleStatus: item.lifecycleStatus || prev?.lifecycleStatus || 'VALIDATED',
        validation: item.validation || prev?.validation,
        operationSchemaHash: item.operationSchemaHash || prev?.operationSchemaHash,
        createdAt: prev ? prev.createdAt : item.createdAt || now,
        updatedAt: now,
      };
      this.upsertTestCase(merged);
      count += 1;
    }
    return count;
  }

  private mapTestCaseRow(r: Record<string, unknown>): TestCase {
    return {
      id: String(r.id),
      specId: String(r.spec_id),
      stableId: String(r.stable_id),
      operationId: String(r.operation_id),
      recipeId: r.recipe_id ? String(r.recipe_id) : undefined,
      useRecipeSetup: Boolean(r.use_recipe_setup),
      title: String(r.title),
      description: String(r.description),
      category: String(r.category) as TestCase['category'],
      variant: String(r.variant) as TestCase['variant'],
      enabled: Boolean(r.enabled),
      setupSteps: JSON.parse(String(r.setup_steps_json)),
      request: JSON.parse(String(r.request_json)),
      assertions: JSON.parse(String(r.assertions_json)),
      teardownSteps: JSON.parse(String(r.teardown_steps_json)),
      dependencyFootprint: JSON.parse(String(r.dependency_footprint_json)),
      source: String(r.source) as TestCase['source'],
      lifecycleStatus: (r.lifecycle_status ? String(r.lifecycle_status) : 'VALIDATED') as TestLifecycleStatus,
      validation: r.validation_json ? (JSON.parse(String(r.validation_json)) as ValidationReport) : undefined,
      operationSchemaHash: r.operation_schema_hash ? String(r.operation_schema_hash) : undefined,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  // Test Runs & Results
  saveTestRun(run: TestRunRecord, results: TestResultRecord[], playwrightReportPath?: string, inputs?: RunInputs): void {
    this.db
      .prepare(`
        INSERT INTO test_runs (
          id, spec_id, target_base_url, total, passed, failed,
          setup_errors, intentional_incompatibilities, coverage_json,
          execution_engine, playwright_report_path, started_at, finished_at, execution_inputs_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        run.id,
        run.specId,
        run.targetBaseUrl,
        run.total,
        run.passed,
        run.failed,
        run.setupErrors,
        run.intentionalIncompatibilities,
        JSON.stringify(run.coverage),
        run.executionEngine ?? 'IN_PROCESS',
        playwrightReportPath ?? null,
        run.startedAt,
        run.finishedAt,
        inputs ? JSON.stringify(inputs) : null,
      );

    const resStmt = this.db.prepare(`
      INSERT INTO test_results (
        id, run_id, test_case_id, stable_id, operation_id, category, title,
        verdict, failure_reason, setup_trace_json, target_trace_json,
        teardown_trace_json, assertion_outcomes_json, resolved_variables_json,
        total_latency_ms, executed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const res of results) {
      resStmt.run(
        res.id,
        res.runId,
        res.testCaseId,
        res.stableId,
        res.operationId,
        res.category,
        res.title,
        res.verdict,
        res.failureReason ?? null,
        JSON.stringify(res.setupTrace),
        res.targetTrace ? JSON.stringify(res.targetTrace) : null,
        JSON.stringify(res.teardownTrace),
        JSON.stringify(res.assertionOutcomes),
        JSON.stringify(res.resolvedVariables),
        res.totalLatencyMs,
        res.executedAt,
      );
    }
  }

  getRunInputs(runId: string): RunInputs | undefined {
    const row = this.db.prepare('SELECT execution_inputs_json FROM test_runs WHERE id = ?').get(runId);
    return row?.execution_inputs_json ? JSON.parse(String(row.execution_inputs_json)) : undefined;
  }

  saveForecast(snapshot: StoredForecast): void {
    this.db.prepare('INSERT INTO impact_forecasts VALUES (?, ?, ?)').run(
      snapshot.forecast.id, snapshot.forecast.lockedAt, JSON.stringify(snapshot),
    );
  }

  listForecasts(): ImpactForecast[] {
    return this.db.prepare('SELECT snapshot_json FROM impact_forecasts ORDER BY locked_at DESC').all()
      .map((row) => (JSON.parse(String(row.snapshot_json)) as StoredForecast).forecast);
  }

  getForecast(id: string): StoredForecast | undefined {
    const row = this.db.prepare('SELECT snapshot_json FROM impact_forecasts WHERE id = ?').get(id);
    return row ? JSON.parse(String(row.snapshot_json)) : undefined;
  }

  getRegression(id: string): StoredRegression | undefined {
    const row = this.db.prepare('SELECT comparison_json FROM regression_comparisons WHERE forecast_id = ?').get(id);
    return row ? JSON.parse(String(row.comparison_json)) : undefined;
  }

  saveRegression(id: string, state: StoredRegression): void {
    this.db.prepare(`INSERT INTO regression_comparisons VALUES (?, ?)
      ON CONFLICT(forecast_id) DO UPDATE SET comparison_json = excluded.comparison_json`)
      .run(id, JSON.stringify(state));
  }

  transaction<T>(operation: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  getPlaywrightReportPath(runId: string): string | undefined {
    const row = this.db
      .prepare('SELECT playwright_report_path FROM test_runs WHERE id = ?')
      .get(runId) as { playwright_report_path?: string | null } | undefined;
    return row?.playwright_report_path ? String(row.playwright_report_path) : undefined;
  }

  listTestRuns(specId: string): TestRunRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM test_runs WHERE spec_id = ? ORDER BY started_at DESC')
      .all(specId) as Record<string, unknown>[];
    return rows.map((r) => this.mapRunRow(r));
  }

  deleteTestRunsForSpec(specId: string): number {
    const result = this.db.prepare('DELETE FROM test_runs WHERE spec_id = ?').run(specId);
    return Number(result.changes);
  }

  getTestRunWithResults(runId: string): { run: TestRunRecord; results: TestResultRecord[] } | undefined {
    const rRow = this.db
      .prepare('SELECT * FROM test_runs WHERE id = ?')
      .get(runId) as Record<string, unknown> | undefined;
    if (!rRow) return undefined;

    const resRows = this.db
      .prepare('SELECT * FROM test_results WHERE run_id = ? ORDER BY stable_id ASC')
      .all(runId) as Record<string, unknown>[];

    return {
      run: this.mapRunRow(rRow),
      results: resRows.map((row) => ({
        id: String(row.id),
        runId: String(row.run_id),
        testCaseId: String(row.test_case_id),
        stableId: String(row.stable_id),
        operationId: String(row.operation_id),
        category: String(row.category) as TestResultRecord['category'],
        title: String(row.title),
        verdict: String(row.verdict) as TestResultRecord['verdict'],
        failureReason: row.failure_reason ? String(row.failure_reason) : undefined,
        setupTrace: JSON.parse(String(row.setup_trace_json)),
        targetTrace: row.target_trace_json ? JSON.parse(String(row.target_trace_json)) : undefined,
        teardownTrace: JSON.parse(String(row.teardown_trace_json)),
        assertionOutcomes: JSON.parse(String(row.assertion_outcomes_json)),
        resolvedVariables: JSON.parse(String(row.resolved_variables_json)),
        totalLatencyMs: Number(row.total_latency_ms),
        executedAt: String(row.executed_at),
      })),
    };
  }

  private mapRunRow(r: Record<string, unknown>): TestRunRecord {
    const reportPath = r.playwright_report_path ? String(r.playwright_report_path) : '';
    return {
      id: String(r.id),
      specId: String(r.spec_id),
      targetBaseUrl: String(r.target_base_url),
      total: Number(r.total),
      passed: Number(r.passed),
      failed: Number(r.failed),
      setupErrors: Number(r.setup_errors),
      intentionalIncompatibilities: Number(r.intentional_incompatibilities),
      coverage: JSON.parse(String(r.coverage_json)),
      executionEngine: (r.execution_engine === 'PLAYWRIGHT' ? 'PLAYWRIGHT' : 'IN_PROCESS'),
      playwrightReportAvailable: Boolean(reportPath && fs.existsSync(path.join(reportPath, 'index.html'))),
      startedAt: String(r.started_at),
      finishedAt: String(r.finished_at),
    };
  }

  // Baselines
  lockBaseline(params: {
    specId: string;
    runId: string;
    name: string;
    notes?: string;
  }): BaselineRecord {
    const spec = this.getSpec(params.specId);
    if (!spec) throw new Error(`Spec ${params.specId} not found`);
    const runBundle = this.getTestRunWithResults(params.runId);
    if (!runBundle) throw new Error(`Run ${params.runId} not found`);
    if (runBundle.run.specId !== spec.id) throw new Error('The run belongs to another specification.');

    const inputs = this.getRunInputs(params.runId);
    const recipes = inputs?.recipes ?? this.listRecipes(params.specId);
    const testCases = inputs?.tests ?? this.listTestCases(params.specId);
    const { rawSpec: _omit, ...specMeta } = inputs?.spec ?? spec;

    const baseline: BaselineRecord = {
      id: `bl_${crypto.randomUUID().slice(0, 10)}`,
      name: params.name.trim() || `${spec.versionLabel} Baseline`,
      notes: params.notes?.trim() || '',
      specId: spec.id,
      runId: runBundle.run.id,
      versionLabel: spec.versionLabel,
      lockedAt: new Date().toISOString(),
      snapshot: {
        spec: specMeta,
        recipes,
        testCases,
        run: runBundle.run,
        results: runBundle.results,
      },
    };

    this.db
      .prepare(`
        INSERT INTO baselines (
          id, name, notes, spec_id, run_id, version_label, locked_at, snapshot_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        baseline.id,
        baseline.name,
        baseline.notes,
        baseline.specId,
        baseline.runId,
        baseline.versionLabel,
        baseline.lockedAt,
        JSON.stringify(baseline.snapshot),
      );

    return baseline;
  }

  listBaselines(specId?: string): BaselineRecord[] {
    const rows = (
      specId
        ? this.db.prepare('SELECT * FROM baselines WHERE spec_id = ? ORDER BY locked_at DESC').all(specId)
        : this.db.prepare('SELECT * FROM baselines ORDER BY locked_at DESC').all()
    ) as Record<string, unknown>[];
    return rows.map((r) => this.mapBaselineRow(r));
  }

  getBaseline(baselineId: string): BaselineRecord | undefined {
    const row = this.db
      .prepare('SELECT * FROM baselines WHERE id = ?')
      .get(baselineId) as Record<string, unknown> | undefined;
    return row ? this.mapBaselineRow(row) : undefined;
  }

  private mapBaselineRow(r: Record<string, unknown>): BaselineRecord {
    return {
      id: String(r.id),
      name: String(r.name),
      notes: String(r.notes),
      specId: String(r.spec_id),
      runId: String(r.run_id),
      versionLabel: String(r.version_label),
      lockedAt: String(r.locked_at),
      snapshot: JSON.parse(String(r.snapshot_json)),
    };
  }
}
