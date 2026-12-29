import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { PlatformStore } from '../db/sqlite.ts';
import {
  fetchOpenApiSpecFromUrl,
  parseOpenApiSpec,
} from '../services/openapiParser.ts';
import {
  buildDependencyFootprint,
  computeOperationSchemaHash,
  generateHybridTestSuite,
  generateSchemaTestCases,
  refineRecipesWithAi,
  synthesizePrerequisiteRecipes,
} from '../services/testGenerator.ts';
import {
  validateSuiteContracts,
  validateTestCaseContract,
} from '../services/contractValidator.ts';
import {
  compileTestCasePlaywrightCode,
  exportPlaywrightSuiteZip,
} from '../services/playwrightCompiler.ts';
import { executeTestSuiteWithPlaywright } from '../services/playwrightRunner.ts';
import { parseSrsRequirements } from '../services/srsRequirements.ts';
import {
  analyzeMaintenanceImpact,
  healSuiteToTargetSpec,
} from '../services/maintenanceEngine.ts';
import {
  analyzeRegression, applyAdaptation, lockForecast, previewAdaptation, probeTarget,
  RegressionError, regressionHtml, regressionMarkdown, runAdaptation,
} from '../services/regressionWorkflow.ts';
import {
  executeTestSuite,
  normalizeTargetBaseUrl,
  verifyPrerequisiteRecipe,
} from '../services/testRunner.ts';
import {
  exportCsvReport,
  exportExcelReport,
  exportMarkdownReport,
  exportStandaloneHtmlReport,
} from '../services/exporter.ts';
import type { PrerequisiteRecipe, TestCase } from '../../../shared/types.ts';

function mimeTypeForAsset(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.html') return 'text/html; charset=utf-8';
  if (ext === '.js') return 'application/javascript; charset=utf-8';
  if (ext === '.css') return 'text/css; charset=utf-8';
  if (ext === '.json') return 'application/json; charset=utf-8';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.png') return 'image/png';
  if (ext === '.zip') return 'application/zip';
  return 'application/octet-stream';
}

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

  const visibleTestCases = (testCases: TestCase[]) =>
    securityTestsDisabled ? testCases.filter((test) => test.category !== 'SECURITY') : testCases;

  const buildAiCallOptions = () => {
    const aiCfg = store.getRawGeminiConfig();
    return {
      provider: aiCfg.provider,
      apiKey: aiCfg.apiKey,
      apiKeys: aiCfg.apiKeys,
      model: aiCfg.model,
      openAiBaseUrl: aiCfg.openAiBaseUrl,
      openAiApiKey: aiCfg.openAiApiKey,
      openAiModel: aiCfg.openAiModel,
      cacheLookup: (k: string) => store.getAiCache(k),
      cacheSave: (k: string, h: string, json: string, m: string) => store.setAiCache(k, h, json, m),
    };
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

  router.post('/auth/logout', (_req, res) => {
    res.clearCookie(cookieName, { httpOnly: true, secure: _req.secure, sameSite: 'lax', path: '/' });
    res.json({ authenticated: false });
  });

  router.use((req: Request, res: Response, next: NextFunction) => {
    if (!accessPassword || hasValidSession(req)) {
      next();
      return;
    }
    res.status(401).json({ error: 'Hãy đăng nhập bằng mật khẩu nhóm để tiếp tục.' });
  });

  // Zero-Cost Multi-Model / Multi-Key / Local OpenAI-Compatible AI Settings
  router.get('/settings', (_req, res) => {
    res.json(store.getAiSettings());
  });

  router.post('/settings', (req, res) => {
    const {
      apiKey,
      apiKeys,
      model,
      clearKey,
      provider,
      openAiBaseUrl,
      openAiApiKey,
      openAiModel,
      clearCache,
    } = req.body ?? {};

    if (clearCache) {
      store.clearAiCache();
    }

    const current = store.getAiSettings();
    const effectiveProvider =
      provider === 'openai-compatible' || provider === 'gemini' ? provider : current.provider;
    const hasIncomingKey =
      (typeof apiKey === 'string' && apiKey.trim().length > 0) ||
      (typeof apiKeys === 'string' && apiKeys.trim().length > 0);
    const hasOpenAiUrl =
      (typeof openAiBaseUrl === 'string' && openAiBaseUrl.trim().length > 0) ||
      Boolean(current.openAiBaseUrl);

    if (
      effectiveProvider === 'gemini' &&
      !clearKey &&
      !clearCache &&
      current.keyPoolSize === 0 &&
      !hasIncomingKey
    ) {
      res.status(400).json({
        error: 'Please enter at least one valid Gemini API Key before saving a Gemini model configuration.',
      });
      return;
    }

    if (effectiveProvider === 'openai-compatible' && !hasOpenAiUrl) {
      res.status(400).json({
        error: 'Please provide an OpenAI-compatible Base URL (e.g. http://localhost:11434/v1 for Ollama or https://api.groq.com/openai/v1 for Groq).',
      });
      return;
    }

    store.setAiSettings({
      apiKey,
      apiKeys,
      model,
      clearKey,
      provider: effectiveProvider,
      openAiBaseUrl,
      openAiApiKey,
      openAiModel,
    });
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

      if (typeof specText === 'string' && /^https?:\/\/\S+$/i.test(specText.trim()) && !url) {
        resolvedUrl = specText.trim();
        specText = undefined;
      }

      if (!specText && typeof resolvedUrl === 'string' && resolvedUrl.trim()) {
        const fetched = await fetchOpenApiSpecFromUrl(resolvedUrl.trim());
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
        versionLabel: typeof versionLabel === 'string' ? versionLabel.trim() : undefined,
      });
      spec.baseUrl = normalizeTargetBaseUrl(spec.baseUrl);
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
    const patch = { ...(req.body ?? {}) };
    if (patch.baseUrl !== undefined) {
      try {
        if (typeof patch.baseUrl !== 'string') throw new Error('Invalid base URL');
        patch.baseUrl = normalizeTargetBaseUrl(patch.baseUrl);
      } catch {
        res.status(400).json({ error: 'Enter an HTTP(S) API base URL without credentials, query parameters or fragments.' });
        return;
      }
    }
    const updated = store.updateSpec(req.params.specId, patch);
    if (!updated) {
      res.status(404).json({ error: 'Spec not found' });
      return;
    }
    const { rawSpec: _omit, ...cleanSpec } = updated;
    res.json({ spec: cleanSpec });
  });

  router.delete('/specs/:specId', (req, res) => {
    if (!store.getSpec(req.params.specId)) {
      res.status(404).json({ error: 'Spec not found' });
      return;
    }
    try {
      store.deleteSpec(req.params.specId);
      res.json({ deleted: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // SRS-to-OpenAPI traceability. Requirement IDs and API links are saved with the imported spec.
  router.get('/specs/:specId/requirements', (req, res) => {
    if (!store.getSpec(req.params.specId)) {
      res.status(404).json({ error: 'Spec not found' });
      return;
    }
    res.json({ requirements: store.listSrsRequirements(req.params.specId) });
  });

  router.post('/specs/:specId/requirements/import', (req, res) => {
    const spec = store.getSpec(req.params.specId);
    if (!spec) {
      res.status(404).json({ error: 'Spec not found' });
      return;
    }
    try {
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      const parsed = parseSrsRequirements(content);
      const requirements = store.importSrsRequirements(spec.id, parsed);
      res.json({ requirements, importedCount: parsed.length });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.put('/specs/:specId/requirements/:requirementId/mapping', (req, res) => {
    const spec = store.getSpec(req.params.specId);
    if (!spec) {
      res.status(404).json({ error: 'Spec not found' });
      return;
    }
    const requirement = store.listSrsRequirements(spec.id).find((item) => item.id === req.params.requirementId);
    if (!requirement) {
      res.status(404).json({ error: 'Requirement not found' });
      return;
    }
    const operationIds = req.body?.operationIds;
    if (!Array.isArray(operationIds) || operationIds.some((id) => typeof id !== 'string')) {
      res.status(400).json({ error: 'operationIds must be an array of operation IDs.' });
      return;
    }
    const allowed = new Set(spec.operations.map((operation) => operation.operationId));
    if (operationIds.some((id: string) => !allowed.has(id))) {
      res.status(400).json({ error: 'A mapping references an operation that is not in this Swagger spec.' });
      return;
    }
    const updated = store.updateSrsRequirementMapping(requirement.id, operationIds);
    res.json({ requirement: updated });
  });

  router.delete('/specs/:specId/requirements/:requirementId', (req, res) => {
    const requirement = store.listSrsRequirements(req.params.specId).find((item) => item.id === req.params.requirementId);
    if (!requirement) {
      res.status(404).json({ error: 'Requirement not found' });
      return;
    }
    store.deleteSrsRequirement(requirement.id);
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

    // Single-point maintenance: refresh dependencyFootprint & validation on all linked tests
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
      const finalTc = spec
        ? validateTestCaseContract(nextTc, spec, updated, { autoFix: false, attachSchemaAssertions: true }).testCase
        : nextTc;
      store.upsertTestCase(finalTc);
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
      const targetBaseUrl = req.body?.targetBaseUrl || spec?.baseUrl || 'http://localhost:3001';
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
      const refined = await refineRecipesWithAi(spec, base, buildAiCallOptions());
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

  // Stage 1: GENERATE & Stage 2: VALIDATE Test Cases
  router.get('/specs/:specId/tests', (req, res) => {
    res.json({ testCases: visibleTestCases(store.listTestCases(req.params.specId)) });
  });

  router.post('/specs/:specId/tests/generate', async (req, res) => {
    try {
      let spec = store.getSpec(req.params.specId);
      if (!spec) {
        res.status(404).json({ error: 'Spec not found' });
        return;
      }
      const { mode, operationIds, preserveExistingAi, forceRefreshAi } = req.body ?? {};
      if (Array.isArray(operationIds) && !operationIds.length) {
        res.status(400).json({ error: 'Select at least one operation.' });
        return;
      }
      const keepAi = Boolean(preserveExistingAi);
      const existingRecipes = store.listRecipes(spec.id);
      let recipes = existingRecipes;
      const aiOpts = { ...buildAiCallOptions(), forceRefreshAi: Boolean(forceRefreshAi) };
      const hasAi = aiOpts.apiKeys.length > 0 || Boolean(aiOpts.openAiBaseUrl);
      if (mode === 'AI_ONLY' && !hasAi) {
        res.status(400).json({ error: 'AI_ONLY requires an AI provider.' });
        return;
      }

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
        if ((mode || 'HYBRID') !== 'SCHEMA_ONLY' && hasAi) {
          const aiRefined = await refineRecipesWithAi(spec, freshRecipes, aiOpts);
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
        const existingTests = store.listTestCases(spec.id);
        const opsWithAi = new Set(
          existingTests
            .filter((t) => t.category !== 'SECURITY' && (t.source === 'AI' || t.source === 'HYBRID'))
            .map((t) => t.operationId),
        );
        const schemaOnlyTests = visibleTestCases(generateSchemaTestCases(spec, recipes, targetOpIds));
        const candidateOpsForAi = (targetOpIds ?? spec.operations.map((o) => o.operationId)).filter(
          (opId) => !opsWithAi.has(opId),
        );

        let newAiTests: TestCase[] = [];
        let usedAi = false;
        let aiNote = `Refreshed ${schemaOnlyTests.length} validated Schema-Rule tests and preserved existing AI/Approved/Manual tests.`;

        if ((mode || 'HYBRID') === 'HYBRID' && hasAi && candidateOpsForAi.length > 0) {
          const aiRes = await generateHybridTestSuite(spec, recipes, {
            ...aiOpts,
            mode: 'HYBRID',
            operationIds: candidateOpsForAi,
          });
          newAiTests = visibleTestCases(aiRes.testCases).filter((t) => t.source === 'AI' || t.source === 'HYBRID');
          usedAi = aiRes.usedAi;
          aiNote = aiRes.aiNote || aiNote;
        }

        store.replaceGeneratedTests(
          spec.id,
          visibleTestCases([...schemaOnlyTests, ...newAiTests]),
          targetOpIds,
          true,
        );

        res.json({
          testCases: visibleTestCases(store.listTestCases(spec.id)),
          recipes,
          usedAi,
          aiNote,
        });
        return;
      }

      const result = await generateHybridTestSuite(spec, recipes, {
        ...aiOpts,
        mode: mode || 'HYBRID',
        operationIds: targetOpIds,
      });

      const failed = new Set(result.failedOperationIds);
      const retained = visibleTestCases(store.listTestCases(spec.id)).filter(tc =>
        failed.has(tc.operationId) && (tc.source === 'AI' || tc.source === 'HYBRID'),
      );
      store.transaction(() => store.replaceGeneratedTests(
        spec.id, [...visibleTestCases(result.testCases), ...retained], targetOpIds, false,
      ));

      res.json({
        testCases: visibleTestCases(store.listTestCases(spec.id)),
        recipes,
        usedAi: result.usedAi,
        aiNote: retained.length ? `${result.aiNote} Retained ${retained.length} previous AI tests.` : result.aiNote,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Stage 2: Pre-Execution Contract & DAG Validation Gate
  router.post('/specs/:specId/tests/validate', (req, res) => {
    const spec = store.getSpec(req.params.specId);
    if (!spec) {
      res.status(404).json({ error: 'Spec not found' });
      return;
    }
    const autoFix = Boolean(req.body?.autoFix);
    const recipes = store.listRecipes(spec.id);
    const tests = visibleTestCases(store.listTestCases(spec.id));
    const validated = validateSuiteContracts(tests, spec, recipes, {
      autoFix,
      attachSchemaAssertions: true,
    });
    for (const tc of validated.testCases) {
      store.upsertTestCase(tc);
    }
    res.json({
      summary: validated.summary,
      testCases: visibleTestCases(store.listTestCases(spec.id)),
    });
  });

  // Stage 4 Lifecycle Governance: Approve & Lock Validated Tests
  router.post('/specs/:specId/tests/approve', (req, res) => {
    const spec = store.getSpec(req.params.specId);
    if (!spec) {
      res.status(404).json({ error: 'Spec not found' });
      return;
    }
    let testCaseIds = Array.isArray(req.body?.testCaseIds) ? (req.body.testCaseIds as string[]) : undefined;
    if (securityTestsDisabled) {
      const allowedIds = new Set(visibleTestCases(store.listTestCases(spec.id)).map((test) => test.id));
      testCaseIds = (testCaseIds ?? [...allowedIds]).filter((id) => allowedIds.has(id));
    }
    const updated = store.approveTestCases(spec.id, testCaseIds);
    res.json({
      approvedCount: visibleTestCases(updated).filter((t) => t.lifecycleStatus === 'APPROVED').length,
      testCases: visibleTestCases(updated),
    });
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
    const opId = String(body.operationId || spec.operations[0]?.operationId || 'customOp');
    const op = spec.operations.find((o) => o.operationId === opId);
    const recipes = store.listRecipes(spec.id);
    const recipe = recipes.find((r) => r.operationId === opId);

    const partial = {
      operationId: opId,
      recipeId: body.recipeId ?? recipe?.id,
      useRecipeSetup: body.useRecipeSetup ?? false,
      title: String(body.title || 'Custom Test Case'),
      description: String(body.description || ''),
      category: (body.category || 'POSITIVE') as TestCase['category'],
      setupSteps: Array.isArray(body.setupSteps) ? body.setupSteps : [],
      request: body.request || { method: 'GET', path: '/' },
      assertions: Array.isArray(body.assertions)
        ? body.assertions
        : [{ id: 'asrt_1', type: 'STATUS_CODE' as const, expected: 200, description: 'HTTP 200' }],
      teardownSteps: Array.isArray(body.teardownSteps) ? body.teardownSteps : [],
      source: 'MANUAL' as const,
    };
    const rawTc: TestCase = {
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
      operationSchemaHash: op ? computeOperationSchemaHash(op) : undefined,
      lifecycleStatus: 'DRAFT',
      createdAt: now,
      updatedAt: now,
    };
    const { testCase: tc } = validateTestCaseContract(rawTc, spec, recipe, {
      autoFix: false,
      attachSchemaAssertions: false,
    });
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
    let next: TestCase = {
      ...existing,
      ...patch,
      id: existing.id,
      specId: existing.specId,
      stableId: typeof patch.stableId === 'string' && patch.stableId.trim() ? patch.stableId.trim() : existing.stableId,
      updatedAt: new Date().toISOString(),
    };
    if (securityTestsDisabled && next.category === 'SECURITY') {
      res.status(400).json({ error: 'Nhóm SECURITY hiện đang tắt.' });
      return;
    }
    next.dependencyFootprint = buildDependencyFootprint(next, spec);
    if (spec) {
      const recipe = store.listRecipes(spec.id).find((r) => r.operationId === next.operationId);
      next = validateTestCaseContract(next, spec, recipe, {
        autoFix: false,
        attachSchemaAssertions: false,
      }).testCase;
    }
    store.upsertTestCase(next);
    res.json({ testCase: next });
  });

  router.delete('/tests/:testId', (req, res) => {
    store.deleteTestCase(req.params.testId);
    res.json({ deleted: true });
  });

  // Stage 3 Playwright Code Inspection & Standalone Project ZIP Export
  router.get('/tests/:testId/playwright-code', (req, res) => {
    const tc = store.getTestCase(req.params.testId);
    if (!tc) {
      res.status(404).json({ error: 'Test case not found' });
      return;
    }
    if (securityTestsDisabled && tc.category === 'SECURITY') {
      res.status(404).json({ error: 'Nhóm SECURITY hiện đang tắt.' });
      return;
    }
    const spec = store.getSpec(tc.specId);
    if (!spec) {
      res.status(404).json({ error: 'Spec not found' });
      return;
    }
    const recipe = store.listRecipes(spec.id).find((r) => r.operationId === tc.operationId);
    const code = compileTestCasePlaywrightCode(tc, spec, recipe);
    res.json({
      fileName: `${tc.operationId}.api.spec.ts`,
      code,
    });
  });

  router.get('/specs/:specId/playwright/export', (req, res) => {
    const spec = store.getSpec(req.params.specId);
    if (!spec) {
      res.status(404).json({ error: 'Spec not found' });
      return;
    }
    const tests = visibleTestCases(store.listTestCases(spec.id));
    const recipes = store.listRecipes(spec.id);
    const zipBuf = exportPlaywrightSuiteZip(spec, tests, recipes);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="playwright-api-suite-${spec.id}.zip"`,
    );
    res.send(zipBuf);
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
      testCases: visibleTestCases(store.listTestCases(spec.id)),
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="test-suite-${spec.id}.json"`,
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
    res.json({ importedCount: count, testCases: visibleTestCases(store.listTestCases(spec.id)) });
  });

  // Stage 3: EXECUTE (Defaults to @playwright/test APIRequestContext Engine!)
  router.post('/specs/:specId/runs', async (req, res) => {
    try {
      const spec = store.getSpec(req.params.specId);
      if (!spec) {
        res.status(404).json({ error: 'Spec not found' });
        return;
      }
      const { targetBaseUrl, testCaseIds, operationIds, engine } = req.body ?? {};
      let target: string;
      try {
        target = normalizeTargetBaseUrl(targetBaseUrl?.trim() || spec.baseUrl);
      } catch {
        res.status(400).json({ error: 'Enter an HTTP(S) API base URL without credentials, query parameters or fragments.' });
        return;
      }
      const selectedEngine = engine === 'IN_PROCESS' ? 'IN_PROCESS' : 'PLAYWRIGHT';

      let tests = visibleTestCases(store.listTestCases(spec.id));
      if (Array.isArray(testCaseIds) && testCaseIds.length > 0) {
        const set = new Set(testCaseIds);
        tests = tests.filter((t) => set.has(t.id));
      } else if (Array.isArray(operationIds) && operationIds.length > 0) {
        const opSet = new Set(operationIds);
        tests = tests.filter((t) => opSet.has(t.operationId));
      }

      if (tests.length === 0) {
        res.status(400).json({ error: 'Không có bài test khả dụng để chạy.' });
        return;
      }

      let recipes = store.listRecipes(spec.id);
      if (recipes.length === 0 && spec.operations.length > 0) {
        recipes = synthesizePrerequisiteRecipes(spec);
        store.saveRecipes(recipes);
      }

      if (selectedEngine === 'PLAYWRIGHT') {
        const { run, results, htmlReportDir } = await executeTestSuiteWithPlaywright(
          spec,
          tests,
          recipes,
          { targetBaseUrl: target },
        );
        store.transaction(() => store.saveTestRun(run, results, htmlReportDir, { spec, tests, recipes }));
        res.json({ run, results });
        return;
      }

      const { run, results } = await executeTestSuite(spec, tests, recipes, {
        targetBaseUrl: target,
      });
      run.executionEngine = 'IN_PROCESS';
      store.transaction(() => store.saveTestRun(run, results, undefined, { spec, tests, recipes }));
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

  // Official Playwright HTML Report Viewer per Run
  const servePlaywrightReport = (runId: string, relPath: string, res: Parameters<Parameters<Router['get']>[1]>[1]) => {
    const reportRoot = store.getPlaywrightReportPath(runId);
    if (!reportRoot || !fs.existsSync(reportRoot)) {
      res.status(404).json({ error: 'Playwright HTML report not available for this run.' });
      return;
    }
    const cleanRel = (relPath || 'index.html').replace(/^\/+/, '');
    const targetFile = path.resolve(reportRoot, cleanRel);
    const resolvedRoot = path.resolve(reportRoot);
    if (!targetFile.startsWith(resolvedRoot) || !fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
      res.status(404).json({ error: 'Playwright report asset not found.' });
      return;
    }
    res.setHeader('Content-Type', mimeTypeForAsset(targetFile));
    res.sendFile(targetFile);
  };

  router.get('/runs/:runId/playwright-report', (req, res) => {
    res.redirect(`/api/runs/${encodeURIComponent(req.params.runId)}/playwright-report/index.html`);
  });

  router.get('/runs/:runId/playwright-report/{*assetPath}', (req, res) => {
    const raw = (req.params as Record<string, string | string[]>).assetPath;
    const rel = Array.isArray(raw) ? raw.join('/') : String(raw || 'index.html');
    servePlaywrightReport(req.params.runId, rel, res);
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
      const testCases = store.listTestCases(spec.id);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', `attachment; filename="evidence-${bundle.run.id}-${lang}.xlsx"`);
      res.send(exportExcelReport(spec, bundle.run, bundle.results, lang, testCases));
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

  router.post('/maintain/analyze-diff', (req, res) => {
    const { baseSpecId, targetSpecId } = req.body ?? {};
    if (!baseSpecId || !targetSpecId) {
      res.status(400).json({ error: 'baseSpecId and targetSpecId are required.' });
      return;
    }
    const baseSpec = store.getSpec(String(baseSpecId));
    const targetSpec = store.getSpec(String(targetSpecId));
    if (!baseSpec || !targetSpec) {
      res.status(404).json({ error: 'Base or Target specification not found.' });
      return;
    }
    const baseTests = store.listTestCases(baseSpec.id);
    const analysis = analyzeMaintenanceImpact(baseSpec, targetSpec, baseTests);
    res.json(analysis);
  });

  const activeRegressions = new Set<string>();
  const sendRegressionError = (res: Response, error: unknown) => {
    res.status(error instanceof RegressionError ? error.status : 500)
      .json({ error: error instanceof Error ? error.message : String(error) });
  };
  const forecastFor = (req: Request) => {
    const snapshot = store.getForecast(String(req.params.forecastId));
    if (!snapshot) throw new RegressionError('Forecast not found.', 404);
    return snapshot;
  };
  const regressionFor = (id: string) => {
    const state = store.getRegression(id);
    if (!state) throw new RegressionError('Run the original suite on the target first.', 409);
    return state;
  };
  const withRegressionMutation = (action: (req: Request, res: Response,
    snapshot: ReturnType<typeof forecastFor>) => unknown) => async (req: Request, res: Response) => {
    const id = String(req.params.forecastId);
    if (activeRegressions.has(id)) {
      sendRegressionError(res, new RegressionError('This forecast already has an operation in progress.', 409));
      return;
    }
    activeRegressions.add(id);
    try {
      await action(req, res, forecastFor(req));
    } catch (error) {
      sendRegressionError(res, error);
    } finally {
      activeRegressions.delete(id);
    }
  };

  router.post('/maintain/forecast-analysis', (req, res) => {
    try {
      res.json(analyzeRegression(store, req.body?.baselineId, req.body?.targetSpecId));
    } catch (error) {
      sendRegressionError(res, error);
    }
  });

  router.post('/maintain/forecasts', (req, res) => {
    try {
      res.status(201).json({ forecast: lockForecast(store, req.body ?? {}) });
    } catch (error) {
      sendRegressionError(res, error);
    }
  });

  router.get('/maintain/forecasts', (_req, res) => {
    res.json({ forecasts: store.listForecasts() });
  });

  router.get('/maintain/forecasts/:forecastId', (req, res) => {
    try {
      const { forecast } = forecastFor(req);
      const state = store.getRegression(forecast.id);
      res.json({ forecast, comparison: state?.comparison,
        preview: state?.preview && { id: state.preview.id, plan: state.preview.plan },
        applied: Boolean(state?.appliedPreviewId) });
    } catch (error) {
      sendRegressionError(res, error);
    }
  });

  router.get('/maintain/forecasts/:forecastId/export', (req, res) => {
    try {
      const { forecast } = forecastFor(req);
      res.attachment(`forecast-${forecast.id}.json`).json(forecast);
    } catch (error) {
      sendRegressionError(res, error);
    }
  });

  router.post('/maintain/forecasts/:forecastId/probe', withRegressionMutation(async (req, res, snapshot) => {
    res.json({ comparison: await probeTarget(store, snapshot, req.body?.targetBaseUrl) });
  }));

  router.post('/maintain/forecasts/:forecastId/preview', withRegressionMutation((_req, res, snapshot) => {
    const { id, plan } = previewAdaptation(store, snapshot, regressionFor(snapshot.forecast.id));
    res.json({ preview: { id, plan } });
  }));

  router.post('/maintain/forecasts/:forecastId/apply', withRegressionMutation((req, res, snapshot) => {
    applyAdaptation(store, snapshot, regressionFor(snapshot.forecast.id), req.body?.previewId);
    res.json({ applied: true });
  }));

  router.post('/maintain/forecasts/:forecastId/run', withRegressionMutation(async (_req, res, snapshot) => {
    res.json({ comparison: await runAdaptation(store, snapshot, regressionFor(snapshot.forecast.id)) });
  }));

  router.get('/maintain/forecasts/:forecastId/report', (req, res) => {
    try {
      const { forecast } = forecastFor(req);
      const { comparison } = regressionFor(forecast.id);
      const name = `regression-${forecast.id}`;
      if (req.query.format === 'md') {
        res.attachment(`${name}.md`).type('text/plain').send(regressionMarkdown(forecast, comparison));
      } else if (req.query.format === 'html') {
        res.attachment(`${name}.html`).type('html').send(regressionHtml(forecast, comparison));
      } else {
        res.attachment(`${name}.json`).json({ forecast, comparison });
      }
    } catch (error) {
      sendRegressionError(res, error);
    }
  });

  router.post('/maintain/heal-to-target', (req, res) => {
    try {
      const { baseSpecId, targetSpecId } = req.body ?? {};
      if (!baseSpecId || !targetSpecId) {
        res.status(400).json({ error: 'baseSpecId and targetSpecId are required.' });
        return;
      }
      const baseSpec = store.getSpec(String(baseSpecId));
      const targetSpec = store.getSpec(String(targetSpecId));
      if (!baseSpec || !targetSpec) {
        res.status(404).json({ error: 'Base or Target specification not found.' });
        return;
      }
      const healed = healSuiteToTargetSpec(store, baseSpec, targetSpec);
      res.json(healed);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Baseline evidence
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
        name: name || 'Baseline snapshot',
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
    res.attachment(`baseline-${bl.id}.json`);
    res.send(JSON.stringify(bl, null, 2));
  });

  return router;
}
