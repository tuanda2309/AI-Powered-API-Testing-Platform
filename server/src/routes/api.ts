import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { Router } from 'express';
import type { PlatformStore } from '../db/sqlite.ts';
import {
  fetchOpenApiSpecFromUrl,
  parseOpenApiSpec,
} from '../services/openapiParser.ts';
import {
  buildDependencyFootprint,
  generateHybridTestSuite,
  generateSchemaTestCases,
  refineRecipesWithAi,
  synthesizePrerequisiteRecipes,
} from '../services/testGenerator.ts';
import {
  executeTestSuite,
  verifyPrerequisiteRecipe,
} from '../services/testRunner.ts';
import {
  exportCsvReport,
  exportExcelReport,
  exportMarkdownReport,
  exportStandaloneHtmlReport,
} from '../services/exporter.ts';
import type { PrerequisiteRecipe, TestCase } from '../../../shared/types.ts';

export function createApiRouter(store: PlatformStore): Router {
  const router = Router();
  const accessPassword = process.env.APP_ACCESS_PASSWORD?.trim() || '';
  const sessionSecret = process.env.APP_SESSION_SECRET?.trim() || accessPassword;
  const securityTestsDisabled = process.env.DISABLE_SECURITY_TESTS === 'true';
  const cookieName = 'api_studio_session';
  const sessionDurationMs = 14 * 24 * 60 * 60 * 1000;
  const failedLogins = new Map<string, { count: number; resetAt: number }>();

  const sessionSignature = (expiresAt: number) =>
    crypto.createHmac('sha256', sessionSecret).update(String(expiresAt)).digest('base64url');

  const hasValidSession = (req: Request): boolean => {
    const cookieHeader = req.headers.cookie || '';
    const item = cookieHeader.split(';').map((value) => value.trim())
      .find((value) => value.startsWith(cookieName + '='));
    if (!item || !sessionSecret) return false;
    let token: string;
    try {
      token = decodeURIComponent(item.slice(cookieName.length + 1));
    } catch {
      return false;
    }
    const separator = token.indexOf('.');
    if (separator < 1) return false;
    const expiresAt = Number(token.slice(0, separator));
    const actual = token.slice(separator + 1);
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return false;
    const expected = sessionSignature(expiresAt);
    const actualBytes = Buffer.from(actual);
    const expectedBytes = Buffer.from(expected);
    return actualBytes.length === expectedBytes.length && crypto.timingSafeEqual(actualBytes, expectedBytes);
  };

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  router.get('/auth/session', (req, res) => {
    res.json({ required: Boolean(accessPassword), authenticated: !accessPassword || hasValidSession(req) });
  });

  router.post('/auth/login', (req, res) => {
    if (!accessPassword) {
      res.json({ authenticated: true });
      return;
    }
    const clientIp = req.ip || 'unknown';
    const now = Date.now();
    const previous = failedLogins.get(clientIp);
    if (previous && previous.resetAt > now && previous.count >= 30) {
      res.status(429).json({ error: 'Thử đăng nhập lại sau 15 phút.' });
      return;
    }
    const provided = typeof req.body?.password === 'string' ? req.body.password : '';
    const providedBytes = Buffer.from(provided);
    const expectedBytes = Buffer.from(accessPassword);
    if (providedBytes.length !== expectedBytes.length || !crypto.timingSafeEqual(providedBytes, expectedBytes)) {
      const current = previous && previous.resetAt > now ? previous : { count: 0, resetAt: now + 15 * 60 * 1000 };
      failedLogins.set(clientIp, { count: current.count + 1, resetAt: current.resetAt });
      res.status(401).json({ error: 'Mật khẩu nhóm chưa đúng.' });
      return;
    }
    failedLogins.delete(clientIp);
    const expiresAt = Date.now() + sessionDurationMs;
    const token = `${expiresAt}.${sessionSignature(expiresAt)}`;
    res.cookie(cookieName, token, {
      httpOnly: true,
      secure: req.secure,
      sameSite: 'lax',
      path: '/',
      maxAge: sessionDurationMs,
    });
    res.json({ authenticated: true });
  });

  router.post('/auth/logout', (req, res) => {
    res.clearCookie(cookieName, { httpOnly: true, secure: req.secure, sameSite: 'lax', path: '/' });
    res.json({ authenticated: false });
  });

  router.use((req: Request, res: Response, next: NextFunction) => {
    if (!accessPassword || hasValidSession(req)) {
      next();
      return;
    }
    res.status(401).json({ error: 'Hãy đăng nhập bằng mật khẩu nhóm để tiếp tục.' });
  });

  // AI Settings
  router.get('/settings', (_req, res) => {
    res.json(store.getAiSettings());
  });

  router.post('/settings', (req, res) => {
    const { apiKey, model, clearKey } = req.body ?? {};
    const current = store.getAiSettings();
    const hasIncomingKey = typeof apiKey === 'string' && apiKey.trim().length > 0;
    if (!clearKey && !current.hasApiKey && !hasIncomingKey) {
      res.status(400).json({
        error: 'Please enter a valid Gemini API Key before saving a Gemini model configuration.',
      });
      return;
    }
    store.setAiSettings({ apiKey, model, clearKey });
    res.json(store.getAiSettings());
  });

  // Specs
  router.get('/specs', (_req, res) => {
    const specs = store.listSpecs().map(({ rawSpec: _omit, ...rest }) => rest);
    res.json({ specs });
  });

  router.post('/specs/import', async (req, res) => {
    try {
      const { url, rawContent, baseUrlOverride, versionLabel } = req.body ?? {};
      let specText = rawContent;
      let resolvedUrl = url;

      if (!specText && typeof url === 'string' && url.trim()) {
        const fetched = await fetchOpenApiSpecFromUrl(url.trim());
        specText = fetched.rawText;
        resolvedUrl = fetched.resolvedSpecUrl;
      }

      if (!specText) {
        res.status(400).json({ error: 'Provide either a Swagger/OpenAPI URL or raw JSON/YAML content.' });
        return;
      }

      const spec = parseOpenApiSpec(specText, {
        sourceUrl: resolvedUrl,
        baseUrlOverride,
        versionLabel: versionLabel || 'V1',
      });
      store.saveSpec(spec);

      const recipes = synthesizePrerequisiteRecipes(spec);
      store.saveRecipes(recipes);

      const { rawSpec: _omit, ...cleanSpec } = spec;
      res.json({ spec: cleanSpec, recipes });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.patch('/specs/:specId', (req, res) => {
    const updated = store.updateSpec(req.params.specId, req.body ?? {});
    if (!updated) {
      res.status(404).json({ error: 'Spec not found' });
      return;
    }
    const { rawSpec: _omit, ...cleanSpec } = updated;
    res.json({ spec: cleanSpec });
  });

  router.delete('/specs/:specId', (req, res) => {
    store.deleteSpec(req.params.specId);
    res.json({ deleted: true });
  });

  // Prerequisite Recipes & Live Chain Verification Probe
  router.get('/specs/:specId/recipes', (req, res) => {
    const spec = store.getSpec(req.params.specId);
    let recipes = store.listRecipes(req.params.specId);
    if (recipes.length === 0 && spec && spec.operations.length > 0) {
      recipes = synthesizePrerequisiteRecipes(spec);
      store.saveRecipes(recipes);
    }
    res.json({ recipes });
  });

  router.put('/recipes/:recipeId', (req, res) => {
    const existing = store.getRecipe(req.params.recipeId);
    if (!existing) {
      res.status(404).json({ error: 'Recipe not found' });
      return;
    }
    const patch = req.body ?? {};
    const updated: PrerequisiteRecipe = {
      ...existing,
      name: typeof patch.name === 'string' ? patch.name : existing.name,
      description: typeof patch.description === 'string' ? patch.description : existing.description,
      steps: Array.isArray(patch.steps) ? patch.steps : existing.steps,
      teardownSteps: Array.isArray(patch.teardownSteps) ? patch.teardownSteps : existing.teardownSteps,
      source: 'MANUAL',
      verifiedStatus: 'UNVERIFIED',
    };
    store.saveRecipes([updated]);

    // Refresh dependencyFootprint on linked tests using useRecipeSetup
    const spec = store.getSpec(existing.specId);
    const linkedTests = store
      .listTestCases(existing.specId)
      .filter((t) => t.operationId === existing.operationId && t.useRecipeSetup);
    for (const tc of linkedTests) {
      const nextTc: TestCase = {
        ...tc,
        setupSteps: updated.steps,
        dependencyFootprint: buildDependencyFootprint(
          { ...tc, setupSteps: updated.steps, teardownSteps: tc.teardownSteps.length ? tc.teardownSteps : updated.teardownSteps },
          spec,
        ),
        updatedAt: new Date().toISOString(),
      };
      store.upsertTestCase(nextTc);
    }

    res.json({ recipe: updated });
  });

  router.post('/recipes/:recipeId/verify', async (req, res) => {
    try {
      const recipe = store.getRecipe(req.params.recipeId);
      if (!recipe) {
        res.status(404).json({ error: 'Recipe not found' });
        return;
      }
      const spec = store.getSpec(recipe.specId);
      const targetBaseUrl = req.body?.targetBaseUrl || spec?.baseUrl || 'http://localhost:3000';
      const probe = await verifyPrerequisiteRecipe(recipe, targetBaseUrl);

      const updated: PrerequisiteRecipe = {
        ...recipe,
        verifiedStatus: probe.verified ? 'VERIFIED' : 'FAILED',
        lastVerifiedAt: new Date().toISOString(),
        lastVerifyLog: probe.traces,
      };
      store.saveRecipes([updated]);
      res.json({ recipe: updated, probe });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/specs/:specId/recipes/ai-refine', async (req, res) => {
    try {
      const spec = store.getSpec(req.params.specId);
      if (!spec) {
        res.status(404).json({ error: 'Spec not found' });
        return;
      }
      const existing = store.listRecipes(spec.id);
      const base = existing.length > 0 ? existing : synthesizePrerequisiteRecipes(spec);
      const aiCfg = store.getRawGeminiConfig();
      const refined = await refineRecipesWithAi(spec, base, {
        apiKey: aiCfg.apiKey,
        model: aiCfg.model,
      });
      const merged = refined.recipes.map((r) => {
        const prev = existing.find((e) => e.operationId === r.operationId);
        return prev && (prev.source === 'MANUAL' || prev.verifiedStatus === 'VERIFIED') ? prev : r;
      });
      store.saveRecipes(merged);
      res.json({ recipes: merged, usedAi: refined.usedAi, note: refined.note });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Test Cases
  router.get('/specs/:specId/tests', (req, res) => {
    res.json({ testCases: store.listTestCases(req.params.specId) });
  });

  router.post('/specs/:specId/tests/generate', async (req, res) => {
    try {
      let spec = store.getSpec(req.params.specId);
      if (!spec) {
        res.status(404).json({ error: 'Spec not found' });
        return;
      }
      const { mode, operationIds, preserveExistingAi } = req.body ?? {};
      const keepAi = Boolean(preserveExistingAi);
      const existingRecipes = store.listRecipes(spec.id);
      let recipes = existingRecipes;
      const aiCfg = store.getRawGeminiConfig();

      // On full suite regeneration, re-analyze rawSpec so parser/recipe upgrades heal existing specs
      // while preserving any MANUAL or VERIFIED user recipes.
      if (!Array.isArray(operationIds) && spec.rawSpec && (spec.rawSpec.openapi || spec.rawSpec.swagger)) {
        spec = parseOpenApiSpec(spec.rawSpec, {
          id: spec.id,
          sourceUrl: spec.sourceUrl,
          baseUrlOverride: spec.baseUrl,
          versionLabel: spec.versionLabel,
        });
        store.saveSpec(spec);

        const existingMap = new Map(existingRecipes.map((r) => [r.operationId, r]));
        let freshRecipes = synthesizePrerequisiteRecipes(spec);
        if ((mode || 'HYBRID') !== 'SCHEMA_ONLY' && aiCfg.apiKey) {
          const aiRefined = await refineRecipesWithAi(spec, freshRecipes, {
            apiKey: aiCfg.apiKey,
            model: aiCfg.model,
          });
          freshRecipes = aiRefined.recipes;
        }
        const mergedRecipes = freshRecipes.map((fresh) => {
          const prev = existingMap.get(fresh.operationId);
          return prev && (prev.source === 'MANUAL' || prev.verifiedStatus === 'VERIFIED') ? prev : fresh;
        });
        store.saveRecipes(mergedRecipes);
        recipes = mergedRecipes;
      } else if (recipes.length === 0 && spec.operations.length > 0) {
        recipes = synthesizePrerequisiteRecipes(spec);
        store.saveRecipes(recipes);
      }

      const targetOpIds = Array.isArray(operationIds) ? operationIds : undefined;

      if (keepAi && (mode || 'HYBRID') !== 'AI_ONLY') {
        // Refresh deterministic Schema tests and only invoke Gemini for operations lacking AI tests
        const existingTests = store.listTestCases(spec.id);
        const opsWithAi = new Set(
          existingTests
            .filter((t) => t.source === 'AI' || t.source === 'HYBRID')
            .map((t) => t.operationId),
        );
        const schemaOnlyTests = generateSchemaTestCases(spec, recipes, targetOpIds);
        const candidateOpsForAi = (targetOpIds ?? spec.operations.map((o) => o.operationId)).filter(
          (opId) => !opsWithAi.has(opId),
        );

        let newAiTests: TestCase[] = [];
        let usedAi = false;
        let aiNote = `Refreshed ${schemaOnlyTests.length} Schema-Rule tests and preserved existing AI/Manual tests.`;

        if ((mode || 'HYBRID') === 'HYBRID' && aiCfg.apiKey && candidateOpsForAi.length > 0) {
          const aiRes = await generateHybridTestSuite(spec, recipes, {
            apiKey: aiCfg.apiKey,
            model: aiCfg.model,
            mode: 'HYBRID',
            operationIds: candidateOpsForAi,
          });
          newAiTests = aiRes.testCases.filter((t) => t.source === 'AI' || t.source === 'HYBRID');
          usedAi = aiRes.usedAi;
          aiNote = aiRes.aiNote || aiNote;
        }

        store.replaceGeneratedTests(
          spec.id,
          [...schemaOnlyTests, ...newAiTests],
          targetOpIds,
          true,
        );

        res.json({
          testCases: store.listTestCases(spec.id),
          recipes,
          usedAi,
          aiNote,
        });
        return;
      }

      const result = await generateHybridTestSuite(spec, recipes, {
        apiKey: aiCfg.apiKey,
        model: aiCfg.model,
        mode: mode || 'HYBRID',
        operationIds: targetOpIds,
      });

      store.replaceGeneratedTests(spec.id, result.testCases, targetOpIds, false);

      res.json({
        testCases: store.listTestCases(spec.id),
        recipes,
        usedAi: result.usedAi,
        aiNote: result.aiNote,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/specs/:specId/tests', (req, res) => {
    const spec = store.getSpec(req.params.specId);
    if (!spec) {
      res.status(404).json({ error: 'Spec not found' });
      return;
    }
    const body = req.body ?? {};
    if (securityTestsDisabled && body.category === 'SECURITY') {
      res.status(400).json({ error: 'Nhóm SECURITY hiện đang tắt.' });
      return;
    }
    const now = new Date().toISOString();
    const partial = {
      operationId: String(body.operationId || spec.operations[0]?.operationId || 'customOp'),
      recipeId: body.recipeId,
      useRecipeSetup: body.useRecipeSetup ?? false,
      title: String(body.title || 'Custom Test Case'),
      description: String(body.description || ''),
      category: (body.category || 'POSITIVE') as TestCase['category'],
      setupSteps: Array.isArray(body.setupSteps) ? body.setupSteps : [],
      request: body.request || { method: 'GET', path: '/' },
      assertions: Array.isArray(body.assertions)
        ? body.assertions
        : [{ id: 'asrt_1', type: 'STATUS_CODE', expected: 200, description: 'HTTP 200' }],
      teardownSteps: Array.isArray(body.teardownSteps) ? body.teardownSteps : [],
      source: 'MANUAL' as const,
    };
    const tc: TestCase = {
      ...partial,
      id: `tc_${crypto.randomUUID().slice(0, 10)}`,
      specId: spec.id,
      stableId:
        typeof body.stableId === 'string' && body.stableId.trim()
          ? body.stableId.trim()
          : `TC-${partial.operationId}-MAN-${Date.now().toString().slice(-4)}`,
      variant: body.variant || 'V1_ORIGINAL',
      enabled: body.enabled ?? true,
      dependencyFootprint: buildDependencyFootprint(partial, spec),
      createdAt: now,
      updatedAt: now,
    };
    store.upsertTestCase(tc);
    res.json({ testCase: tc });
  });

  router.put('/tests/:testId', (req, res) => {
    const existing = store.getTestCase(req.params.testId);
    if (!existing) {
      res.status(404).json({ error: 'Test case not found' });
      return;
    }
    const spec = store.getSpec(existing.specId);
    const patch = req.body ?? {};
    if (securityTestsDisabled && patch.category === 'SECURITY') {
      res.status(400).json({ error: 'Nhóm SECURITY hiện đang tắt.' });
      return;
    }
    const next: TestCase = {
      ...existing,
      ...patch,
      id: existing.id,
      specId: existing.specId,
      stableId: typeof patch.stableId === 'string' && patch.stableId.trim() ? patch.stableId.trim() : existing.stableId,
      updatedAt: new Date().toISOString(),
    };
    next.dependencyFootprint = buildDependencyFootprint(next, spec);
    store.upsertTestCase(next);
    res.json({ testCase: next });
  });

  router.delete('/tests/:testId', (req, res) => {
    store.deleteTestCase(req.params.testId);
    res.json({ deleted: true });
  });

  // Export & Import JSON Test Suite for 6-member Git teamwork
  router.get('/specs/:specId/tests/export', (req, res) => {
    const spec = store.getSpec(req.params.specId);
    if (!spec) {
      res.status(404).json({ error: 'Spec not found' });
      return;
    }
    const payload = {
      exportedAt: new Date().toISOString(),
      specTitle: spec.title,
      versionLabel: spec.versionLabel,
      recipes: store.listRecipes(spec.id),
      testCases: store.listTestCases(spec.id),
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="test-suite-${spec.versionLabel.toLowerCase()}.json"`,
    );
    res.send(JSON.stringify(payload, null, 2));
  });

  router.post('/specs/:specId/tests/import', (req, res) => {
    const spec = store.getSpec(req.params.specId);
    if (!spec) {
      res.status(404).json({ error: 'Spec not found' });
      return;
    }
    const incomingTests = Array.isArray(req.body?.testCases) ? (req.body.testCases as TestCase[]) : [];
    if (securityTestsDisabled && incomingTests.some((test) => test.category === 'SECURITY')) {
      res.status(400).json({ error: 'Không nhập được test case thuộc nhóm SECURITY khi nhóm này đang tắt.' });
      return;
    }
    const normalized = incomingTests.map((t) => {
      const withArrays: TestCase = {
        ...t,
        setupSteps: Array.isArray(t.setupSteps) ? t.setupSteps : [],
        teardownSteps: Array.isArray(t.teardownSteps) ? t.teardownSteps : [],
        assertions: Array.isArray(t.assertions) ? t.assertions : [],
      };
      return {
        ...withArrays,
        dependencyFootprint: t.dependencyFootprint || buildDependencyFootprint(withArrays, spec),
      };
    });
    const count = store.importTestSuiteByStableId(spec.id, normalized);
    res.json({ importedCount: count, testCases: store.listTestCases(spec.id) });
  });

  // Execution Runs & Reports
  router.post('/specs/:specId/runs', async (req, res) => {
    try {
      const spec = store.getSpec(req.params.specId);
      if (!spec) {
        res.status(404).json({ error: 'Spec not found' });
        return;
      }
      const { targetBaseUrl, testCaseIds, operationIds } = req.body ?? {};
      let tests = store.listTestCases(spec.id);
      if (Array.isArray(testCaseIds) && testCaseIds.length > 0) {
        const set = new Set(testCaseIds);
        tests = tests.filter((t) => set.has(t.id));
      } else if (Array.isArray(operationIds) && operationIds.length > 0) {
        const opSet = new Set(operationIds);
        tests = tests.filter((t) => opSet.has(t.operationId));
      }

      let recipes = store.listRecipes(spec.id);
      if (recipes.length === 0 && spec.operations.length > 0) {
        recipes = synthesizePrerequisiteRecipes(spec);
        store.saveRecipes(recipes);
      }
      const { run, results } = await executeTestSuite(spec, tests, recipes, {
        targetBaseUrl: targetBaseUrl || spec.baseUrl,
      });
      store.saveTestRun(run, results);
      res.json({ run, results });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/specs/:specId/runs', (req, res) => {
    res.json({ runs: store.listTestRuns(req.params.specId) });
  });

  router.delete('/specs/:specId/runs', (req, res) => {
    const spec = store.getSpec(req.params.specId);
    if (!spec) {
      res.status(404).json({ error: 'Spec not found' });
      return;
    }
    res.json({ deletedRuns: store.deleteTestRunsForSpec(spec.id) });
  });

  router.get('/runs/:runId', (req, res) => {
    const bundle = store.getTestRunWithResults(req.params.runId);
    if (!bundle) {
      res.status(404).json({ error: 'Run not found' });
      return;
    }
    res.json(bundle);
  });

  router.get('/runs/:runId/export/:format', (req, res) => {
    const bundle = store.getTestRunWithResults(req.params.runId);
    if (!bundle) {
      res.status(404).json({ error: 'Run not found' });
      return;
    }
    const spec = store.getSpec(bundle.run.specId);
    if (!spec) {
      res.status(404).json({ error: 'Spec not found' });
      return;
    }

    const fmt = req.params.format.toLowerCase();
    const lang = req.query.lang === 'vi' ? 'vi' : 'en';
    if (fmt === 'html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="evidence-${bundle.run.id}.html"`);
      res.send(exportStandaloneHtmlReport(spec, bundle.run, bundle.results));
      return;
    }
    if (fmt === 'xlsx') {
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', `attachment; filename="evidence-${bundle.run.id}-${lang}.xlsx"`);
      res.send(exportExcelReport(spec, bundle.run, bundle.results, lang));
      return;
    }
    if (fmt === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="evidence-${bundle.run.id}-${lang}.csv"`);
      res.send(exportCsvReport(spec, bundle.run, bundle.results, lang));
      return;
    }
    if (fmt === 'md') {
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="evidence-${bundle.run.id}.md"`);
      res.send(exportMarkdownReport(spec, bundle.run, bundle.results));
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="evidence-${bundle.run.id}.json"`);
    res.send(JSON.stringify(bundle, null, 2));
  });

  // Baselines (QG2 Freeze & Part 02 Handoff)
  router.get('/baselines', (req, res) => {
    const specId = typeof req.query.specId === 'string' ? req.query.specId : undefined;
    res.json({ baselines: store.listBaselines(specId) });
  });

  router.post('/baselines', (req, res) => {
    try {
      const { specId, runId, name, notes } = req.body ?? {};
      if (!specId || !runId) {
        res.status(400).json({ error: 'specId and runId are required to lock a baseline.' });
        return;
      }
      const baseline = store.lockBaseline({
        specId,
        runId,
        name: name || 'V1 Official Baseline',
        notes,
      });
      res.json({ baseline });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/baselines/:baselineId/export', (req, res) => {
    const bl = store.getBaseline(req.params.baselineId);
    if (!bl) {
      res.status(404).json({ error: 'Baseline not found' });
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="baseline-${bl.versionLabel.toLowerCase()}-${bl.id}.json"`);
    res.send(JSON.stringify(bl, null, 2));
  });

  return router;
}
