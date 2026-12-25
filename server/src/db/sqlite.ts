import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type {
  BaselineRecord,
  PrerequisiteRecipe,
  SpecRecord,
  TestCase,
  TestResultRecord,
  TestRunRecord,
} from '../../../shared/types.ts';

const SUPPORTED_GEMINI_MODELS = new Set(['gemini-4-hydrogen']);

function normalizeGeminiModel(model?: string): string {
  const trimmed = model?.trim() || '';
  return SUPPORTED_GEMINI_MODELS.has(trimmed) ? trimmed : 'gemini-4-hydrogen';
}

export class PlatformStore {
  private db: DatabaseSync;
  private runtimeGeminiKey: string;
  private runtimeGeminiModel: string;
  private envFilePath?: string;

  constructor(dbPath: string, envFilePath?: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.envFilePath = envFilePath;
    this.runtimeGeminiKey = process.env.GEMINI_API_KEY?.trim() || '';
    this.runtimeGeminiModel = normalizeGeminiModel(process.env.GEMINI_MODEL);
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
    `);
  }

  close(): void {
    this.db.close();
  }

  // Runtime AI Settings (kept in memory + env so secret keys are never leaked to disk)
  getAiSettings(): { hasApiKey: boolean; maskedKey: string; model: string } {
    const key = this.runtimeGeminiKey;
    return {
      hasApiKey: Boolean(key),
      maskedKey: key ? `${key.slice(0, 4)}...${key.slice(-4)}` : '',
      model: this.runtimeGeminiModel,
    };
  }

  getRawGeminiConfig(): { apiKey: string; model: string } {
    return {
      apiKey: this.runtimeGeminiKey,
      model: this.runtimeGeminiModel,
    };
  }

  setAiSettings(params: { apiKey?: string; model?: string; clearKey?: boolean }): void {
    if (params.clearKey) {
      this.runtimeGeminiKey = '';
    } else if (typeof params.apiKey === 'string' && params.apiKey.trim()) {
      this.runtimeGeminiKey = params.apiKey.trim();
    }
    if (typeof params.model === 'string' && params.model.trim()) {
      this.runtimeGeminiModel = normalizeGeminiModel(params.model);
    }
    if (this.envFilePath) {
      this.persistEnvSettings();
    }
  }

  private persistEnvSettings(): void {
    if (!this.envFilePath) return;
    try {
      const portLine = `PORT=${process.env.PORT || 3001}`;
      const content = `${portLine}\nGEMINI_API_KEY=${this.runtimeGeminiKey}\nGEMINI_MODEL=${this.runtimeGeminiModel}\n`;
      fs.writeFileSync(this.envFilePath, content, 'utf-8');
    } catch {
      // Ignore filesystem write errors in read-only environments
    }
  }

  // Specs (uses ON CONFLICT DO UPDATE instead of INSERT OR REPLACE so child foreign keys are NEVER cascade-deleted)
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
    this.db.prepare('DELETE FROM specs WHERE id = ?').run(specId);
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

  // Test Cases
  replaceGeneratedTests(
    specId: string,
    testCases: TestCase[],
    operationIds?: string[],
    preserveExistingAi = false,
  ): void {
    const keepFilter = preserveExistingAi
      ? "AND source NOT IN ('MANUAL', 'AI', 'HYBRID')"
      : "AND source != 'MANUAL'";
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
    for (const tc of testCases) {
      this.upsertTestCase(tc);
    }
  }

  upsertTestCase(tc: TestCase): void {
    const stmt = this.db.prepare(`
      INSERT INTO test_cases (
        id, spec_id, stable_id, operation_id, recipe_id, use_recipe_setup,
        title, description, category, variant, enabled,
        setup_steps_json, request_json, assertions_json, teardown_steps_json,
        dependency_footprint_json, source, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  // Test Runs & Results
  saveTestRun(run: TestRunRecord, results: TestResultRecord[]): void {
    this.db
      .prepare(`
        INSERT INTO test_runs (
          id, spec_id, target_base_url, total, passed, failed,
          setup_errors, intentional_incompatibilities, coverage_json,
          started_at, finished_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        run.startedAt,
        run.finishedAt,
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

    const recipes = this.listRecipes(params.specId);
    const testCases = this.listTestCases(params.specId);
    const { rawSpec: _omit, ...specMeta } = spec;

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
