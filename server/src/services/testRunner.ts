import crypto from 'node:crypto';
import { evaluateResponseRule } from '../../../playwright-suite/helpers/responseRules.ts';
import { validatePayloadAgainstSchema } from './contractValidator.ts';
import type {
  AssertionOutcome,
  CoverageMetrics,
  ExecutionStep,
  HttpMethod,
  PrerequisiteRecipe,
  SpecRecord,
  StepExecutionTrace,
  TestAssertion,
  TestCase,
  TestCategory,
  TestResultRecord,
  TestRunRecord,
  TestVerdict,
} from '../../../shared/types.ts';

export function extractByJsonPath(payload: unknown, jsonPath: string): unknown {
  if (!jsonPath) return undefined;
  const clean = jsonPath.trim().replace(/^\$\.?/, '');
  if (!clean) return payload;

  const tokens: Array<string | number> = [];
  const tokenRegex = /([^[.\]]+)|\[(\d+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(clean)) !== null) {
    if (match[1] !== undefined) tokens.push(match[1]);
    else if (match[2] !== undefined) tokens.push(Number(match[2]));
  }

  let current: unknown = payload;
  for (const tok of tokens) {
    if (current === null || current === undefined) return undefined;
    if (typeof tok === 'number') {
      if (!Array.isArray(current)) return undefined;
      current = current[tok];
    } else {
      if (typeof current !== 'object') return undefined;
      current = (current as Record<string, unknown>)[tok];
    }
  }
  return current;
}

export function createInitialVariables(): Record<string, unknown> {
  const shortRun = `${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`;
  return {
    $runId: shortRun,
    $uniqueEmail: `test.${shortRun}@example.com`,
    $timestamp: new Date().toISOString(),
  };
}

export function resolveTemplate(
  input: unknown,
  variables: Record<string, unknown>,
): { value: unknown; unresolved: string[] } {
  const unresolved = new Set<string>();

  const resolveNode = (node: unknown): unknown => {
    if (typeof node === 'string') {
      const fullMatch = node.match(/^\{\{([^}]+)\}\}$/);
      if (fullMatch) {
        const key = fullMatch[1].trim();
        if (key === '$randomUuid') return crypto.randomUUID();
        if (key === '$randomInt') return 100000 + Math.floor(Math.random() * 900000);
        if (key === '$freshEmail') return `fresh.${crypto.randomUUID().slice(0, 8)}@example.com`;
        if (key in variables && variables[key] !== undefined) {
          return variables[key];
        }
        unresolved.add(key);
        return node;
      }

      return node.replace(/\{\{([^}]+)\}\}/g, (raw, rawKey: string) => {
        const key = rawKey.trim();
        if (key === '$randomUuid') return crypto.randomUUID();
        if (key === '$randomInt') return String(100000 + Math.floor(Math.random() * 900000));
        if (key === '$freshEmail') return `fresh.${crypto.randomUUID().slice(0, 8)}@example.com`;
        if (key in variables && variables[key] !== undefined && variables[key] !== null) {
          return String(variables[key]);
        }
        unresolved.add(key);
        return raw;
      });
    }

    if (Array.isArray(node)) {
      return node.map(resolveNode);
    }

    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        out[k] = resolveNode(v);
      }
      return out;
    }

    return node;
  };

  return {
    value: resolveNode(input),
    unresolved: Array.from(unresolved),
  };
}

async function performHttpStep(
  phase: StepExecutionTrace['phase'],
  step: {
    id: string;
    label: string;
    operationId?: string;
    method: HttpMethod;
    path: string;
    query?: Record<string, string>;
    headers?: Record<string, string>;
    body?: unknown;
    expectedStatus?: number;
    extractions?: { variableName: string; jsonPath: string }[];
  },
  targetBaseUrl: string,
  variables: Record<string, unknown>,
  timeoutMs = 15000,
): Promise<{ trace: StepExecutionTrace; unresolvedVars: string[] }> {
  const pathRes = resolveTemplate(step.path, variables);
  const queryRes = resolveTemplate(step.query ?? {}, variables);
  const headerRes = resolveTemplate(step.headers ?? {}, variables);
  const bodyRes = resolveTemplate(step.body, variables);

  const unresolvedVars = Array.from(
    new Set([
      ...pathRes.unresolved,
      ...queryRes.unresolved,
      ...headerRes.unresolved,
      ...bodyRes.unresolved,
    ]),
  );

  const cleanBase = targetBaseUrl.replace(/\/+$/, '');
  const resolvedPath = String(pathRes.value);
  const urlObj = new URL(
    resolvedPath.startsWith('http://') || resolvedPath.startsWith('https://')
      ? resolvedPath
      : `${cleanBase}${resolvedPath.startsWith('/') ? '' : '/'}${resolvedPath}`,
  );

  const qObj = (queryRes.value ?? {}) as Record<string, unknown>;
  for (const [qk, qv] of Object.entries(qObj)) {
    if (qv !== undefined && qv !== null) {
      urlObj.searchParams.set(qk, String(qv));
    }
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...((headerRes.value ?? {}) as Record<string, string>),
  };
  if (bodyRes.value !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  if (unresolvedVars.length > 0) {
    return {
      unresolvedVars,
      trace: {
        stepId: step.id,
        phase,
        label: step.label,
        operationId: step.operationId,
        resolvedRequest: {
          method: step.method,
          url: urlObj.toString(),
          headers,
          body: bodyRes.value,
        },
        extractedVariables: {},
        latencyMs: 0,
        success: false,
        error: `Unresolved dynamic variable(s): ${unresolvedVars.map((v) => `{{${v}}}`).join(', ')}`,
      },
    };
  }

  const start = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const contentType = headers['Content-Type'] || headers['content-type'] || '';
    let wireBody: string | undefined;
    if (bodyRes.value !== undefined) {
      if (
        contentType.includes('application/x-www-form-urlencoded') &&
        bodyRes.value &&
        typeof bodyRes.value === 'object' &&
        !Array.isArray(bodyRes.value)
      ) {
        wireBody = new URLSearchParams(
          Object.entries(bodyRes.value as Record<string, unknown>)
            .filter(([, v]) => v !== undefined && v !== null)
            .map(([k, v]) => [k, String(v)]),
        ).toString();
      } else if (!contentType.includes('json') && typeof bodyRes.value === 'string') {
        wireBody = bodyRes.value;
      } else {
        wireBody = JSON.stringify(bodyRes.value);
      }
    }
    const resp = await fetch(urlObj.toString(), {
      method: step.method,
      headers,
      body: wireBody,
      signal: controller.signal,
    });
    const latencyMs = Math.round((performance.now() - start) * 100) / 100;
    const rawText = await resp.text();
    let parsedBody: unknown = rawText;
    try {
      parsedBody = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsedBody = rawText;
    }

    const respHeaders: Record<string, string> = {};
    resp.headers.forEach((v, k) => {
      respHeaders[k] = v;
    });

    const extractedVariables: Record<string, unknown> = {};
    let extractionError: string | undefined;

    if (step.extractions && step.extractions.length > 0) {
      for (const ext of step.extractions) {
        const val = extractByJsonPath(parsedBody, ext.jsonPath);
        if (val !== undefined && val !== null) {
          extractedVariables[ext.variableName] = val;
          variables[ext.variableName] = val;
        } else if (phase === 'SETUP') {
          extractionError = `Failed to extract variable "${ext.variableName}" at ${ext.jsonPath}`;
        }
      }
    }

    // Auto-capture top-level *Id fields on 2xx responses for downstream teardown convenience
    if (resp.status >= 200 && resp.status < 300 && parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)) {
      for (const [k, v] of Object.entries(parsedBody as Record<string, unknown>)) {
        if (/id$/i.test(k) && (typeof v === 'string' || typeof v === 'number')) {
          if (!(k in variables)) {
            variables[k] = v;
            extractedVariables[k] = v;
          }
        }
      }
    }

    const statusOk =
      step.expectedStatus !== undefined
        ? resp.status === step.expectedStatus
        : resp.status >= 200 && resp.status < 300;

    const success = phase === 'TARGET' ? true : statusOk && !extractionError;
    const error =
      phase !== 'TARGET' && !statusOk
        ? `Expected HTTP ${step.expectedStatus ?? '2xx'} in ${phase}, got HTTP ${resp.status}`
        : extractionError;

    return {
      unresolvedVars: [],
      trace: {
        stepId: step.id,
        phase,
        label: step.label,
        operationId: step.operationId,
        resolvedRequest: {
          method: step.method,
          url: urlObj.toString(),
          headers,
          body: bodyRes.value,
        },
        response: {
          status: resp.status,
          headers: respHeaders,
          body: parsedBody,
          rawText,
        },
        extractedVariables,
        latencyMs,
        success,
        error,
      },
    };
  } catch (err) {
    const latencyMs = Math.round((performance.now() - start) * 100) / 100;
    const message = err instanceof Error ? err.message : String(err);
    return {
      unresolvedVars: [],
      trace: {
        stepId: step.id,
        phase,
        label: step.label,
        operationId: step.operationId,
        resolvedRequest: {
          method: step.method,
          url: urlObj.toString(),
          headers,
          body: bodyRes.value,
        },
        extractedVariables: {},
        latencyMs,
        success: false,
        error: `Network/Transport failure: ${message}`,
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

export function evaluateAssertion(
  assertion: TestAssertion,
  trace: StepExecutionTrace,
): AssertionOutcome {
  const status = trace.response?.status;
  const body = trace.response?.body;

  switch (assertion.type) {
    case 'PATH_ID_EQUALS':
    case 'QUERY_LTE':
    case 'PRODUCT_EQUALS':
    case 'SUM_EQUALS':
      return {
        assertionId: assertion.id,
        description: assertion.description,
        ...evaluateResponseRule(assertion, trace, extractByJsonPath),
      };
    case 'STATUS_CODE': {
      const passed = status === assertion.expected;
      return {
        assertionId: assertion.id,
        description: assertion.description,
        passed,
        actual: status,
        expected: assertion.expected,
        message: passed
          ? `HTTP status matched ${status}`
          : `Expected HTTP ${String(assertion.expected)}, received HTTP ${String(status)}`,
      };
    }
    case 'STATUS_IN': {
      const allowed = Array.isArray(assertion.expected) ? assertion.expected : [assertion.expected];
      const passed = status !== undefined && allowed.includes(status);
      return {
        assertionId: assertion.id,
        description: assertion.description,
        passed,
        actual: status,
        expected: allowed,
        message: passed
          ? `HTTP status ${status} is in [${allowed.join(', ')}]`
          : `Expected HTTP in [${allowed.join(', ')}], received ${String(status)}`,
      };
    }
    case 'JSON_PATH_EXISTS': {
      const val = extractByJsonPath(body, assertion.target || '$');
      const passed = val !== undefined;
      return {
        assertionId: assertion.id,
        description: assertion.description,
        passed,
        actual: val !== undefined ? 'present' : 'missing',
        expected: 'present',
        message: passed
          ? `Field ${assertion.target} exists`
          : `Field ${assertion.target} is missing in response JSON`,
      };
    }
    case 'JSON_PATH_EQUALS': {
      const val = extractByJsonPath(body, assertion.target || '$');
      const passed = JSON.stringify(val) === JSON.stringify(assertion.expected);
      return {
        assertionId: assertion.id,
        description: assertion.description,
        passed,
        actual: val,
        expected: assertion.expected,
        message: passed
          ? `${assertion.target} == ${JSON.stringify(val)}`
          : `Expected ${assertion.target} to equal ${JSON.stringify(assertion.expected)}, got ${JSON.stringify(val)}`,
      };
    }
    case 'JSON_PATH_NOT_EMPTY': {
      const val = extractByJsonPath(body, assertion.target || '$');
      const passed =
        val !== undefined &&
        val !== null &&
        val !== '' &&
        (!Array.isArray(val) || val.length > 0);
      return {
        assertionId: assertion.id,
        description: assertion.description,
        passed,
        actual: val,
        expected: 'non-empty',
        message: passed
          ? `${assertion.target} is non-empty`
          : `Expected ${assertion.target} to be non-empty`,
      };
    }
    case 'JSON_PATH_TYPE': {
      const val = extractByJsonPath(body, assertion.target || '$');
      const actualType = Array.isArray(val) ? 'array' : val === null ? 'null' : typeof val;
      const passed = actualType === assertion.expected;
      return {
        assertionId: assertion.id,
        description: assertion.description,
        passed,
        actual: actualType,
        expected: assertion.expected,
        message: passed
          ? `${assertion.target} has type ${actualType}`
          : `Expected ${assertion.target} type ${String(assertion.expected)}, got ${actualType}`,
      };
    }
    case 'JSON_PATH_GT': {
      const val = extractByJsonPath(body, assertion.target || '$');
      const passed = typeof val === 'number' && typeof assertion.expected === 'number' && val > assertion.expected;
      return {
        assertionId: assertion.id,
        description: assertion.description,
        passed,
        actual: val,
        expected: `> ${String(assertion.expected)}`,
        message: passed
          ? `${assertion.target} (${val}) > ${String(assertion.expected)}`
          : `Expected ${assertion.target} > ${String(assertion.expected)}, got ${String(val)}`,
      };
    }
    case 'JSON_PATH_GTE': {
      const val = extractByJsonPath(body, assertion.target || '$');
      const passed = typeof val === 'number' && typeof assertion.expected === 'number' && val >= assertion.expected;
      return {
        assertionId: assertion.id,
        description: assertion.description,
        passed,
        actual: val,
        expected: `>= ${String(assertion.expected)}`,
        message: passed
          ? `${assertion.target} (${val}) >= ${String(assertion.expected)}`
          : `Expected ${assertion.target} >= ${String(assertion.expected)}, got ${String(val)}`,
      };
    }
    case 'RESPONSE_TIME_MS_LT': {
      const limit = Number(assertion.expected || 10000);
      const passed = trace.latencyMs < limit;
      return {
        assertionId: assertion.id,
        description: assertion.description,
        passed,
        actual: trace.latencyMs,
        expected: `< ${limit}ms`,
        message: passed
          ? `Latency ${trace.latencyMs}ms < ${limit}ms`
          : `Latency ${trace.latencyMs}ms exceeded ${limit}ms`,
      };
    }
    case 'JSON_SCHEMA': {
      const targetVal = extractByJsonPath(body, assertion.target || '$');
      const schema =
        assertion.expected && typeof assertion.expected === 'object'
          ? (assertion.expected as Record<string, unknown>)
          : {};
      const check = validatePayloadAgainstSchema(schema, targetVal);
      return {
        assertionId: assertion.id,
        description: assertion.description,
        passed: check.valid,
        actual: check.valid ? 'valid' : check.errors.join('; '),
        expected: 'OpenAPI JSON Schema',
        message: check.valid
          ? 'Response JSON matched OpenAPI JSON Schema (Ajv)'
          : `JSON Schema mismatch: ${check.errors.join('; ')}`,
      };
    }
  }
}

export async function verifyPrerequisiteRecipe(
  recipe: PrerequisiteRecipe,
  targetBaseUrl: string,
): Promise<{
  verified: boolean;
  traces: StepExecutionTrace[];
  extractedVariables: Record<string, unknown>;
  error?: string;
}> {
  const variables = createInitialVariables();
  const traces: StepExecutionTrace[] = [];

  for (const step of recipe.steps) {
    const { trace } = await performHttpStep('SETUP', step, targetBaseUrl, variables);
    traces.push(trace);
    if (!trace.success) {
      // Run best-effort teardown for any resources already created
      for (const td of recipe.teardownSteps) {
        const check = resolveTemplate(td.path, variables);
        if (check.unresolved.length === 0) {
          const { trace: tdTrace } = await performHttpStep('TEARDOWN', td, targetBaseUrl, variables);
          traces.push(tdTrace);
        }
      }
      return {
        verified: false,
        traces,
        extractedVariables: variables,
        error: trace.error || `Setup step "${step.label}" failed`,
      };
    }
  }

  for (const td of recipe.teardownSteps) {
    const check = resolveTemplate(td.path, variables);
    if (check.unresolved.length === 0) {
      const { trace: tdTrace } = await performHttpStep('TEARDOWN', td, targetBaseUrl, variables);
      traces.push(tdTrace);
    }
  }

  return {
    verified: true,
    traces,
    extractedVariables: variables,
  };
}

export function computeCoverageMetrics(
  spec: SpecRecord,
  results: TestResultRecord[],
): CoverageMetrics {
  const observedStatuses = new Set<number>();
  const categoryCounts: Record<TestCategory, number> = {
    POSITIVE: 0,
    NEGATIVE: 0,
    BOUNDARY: 0,
    STATEFUL: 0,
    SECURITY: 0,
  };

  for (const r of results) {
    categoryCounts[r.category] = (categoryCounts[r.category] || 0) + 1;
    if (r.targetTrace?.response?.status !== undefined) {
      observedStatuses.add(r.targetTrace.response.status);
    }
  }

  const operationsBreakdown = spec.operations.map((op) => {
    const opResults = results.filter((r) => r.operationId === op.operationId);
    const opStatuses = new Set<number>();
    for (const r of opResults) {
      if (r.targetTrace?.response?.status !== undefined) {
        opStatuses.add(r.targetTrace.response.status);
      }
    }
    return {
      operationId: op.operationId,
      method: op.method,
      path: op.path,
      totalTests: opResults.length,
      passed: opResults.filter((r) => r.verdict === 'PASS').length,
      failed: opResults.filter((r) => r.verdict === 'FAIL').length,
      setupErrors: opResults.filter((r) => r.verdict === 'SETUP_ERROR').length,
      observedStatuses: Array.from(opStatuses).sort((a, b) => a - b),
    };
  });

  const testedOperationsCount = operationsBreakdown.filter(
    (b) => b.totalTests > 0 && b.totalTests > b.setupErrors,
  ).length;
  const totalOperationsInSpec = spec.operations.length;
  const operationCoveragePct =
    totalOperationsInSpec > 0
      ? Math.round((testedOperationsCount / totalOperationsInSpec) * 1000) / 10
      : 0;

  const totalResults = results.length;
  const setupErrCount = results.filter((r) => r.verdict === 'SETUP_ERROR').length;
  const passCount = results.filter((r) => r.verdict === 'PASS').length;

  return {
    totalOperationsInSpec,
    testedOperationsCount,
    operationCoveragePct,
    operationsBreakdown,
    observedStatusCodes: Array.from(observedStatuses).sort((a, b) => a - b),
    categoryCounts,
    executableTestRatePct:
      totalResults > 0 ? Math.round(((totalResults - setupErrCount) / totalResults) * 1000) / 10 : 0,
    passRatePct: totalResults > 0 ? Math.round((passCount / totalResults) * 1000) / 10 : 0,
  };
}

export function normalizeTargetBaseUrl(value: string): string {
  const url = new URL(value.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Use an HTTP(S) API base URL without credentials, query parameters or fragments.');
  }
  return url.href.replace(/\/+$/, '');
}

export async function executeTestSuite(
  spec: SpecRecord,
  testCases: TestCase[],
  recipes: PrerequisiteRecipe[],
  options: { targetBaseUrl?: string; runId?: string } = {},
): Promise<{ run: TestRunRecord; results: TestResultRecord[] }> {
  const targetBaseUrl = normalizeTargetBaseUrl(options.targetBaseUrl?.trim() || spec.baseUrl);
  const runId = options.runId || `run_${crypto.randomUUID().slice(0, 10)}`;
  const startedAt = new Date().toISOString();
  const recipeMap = new Map<string, PrerequisiteRecipe>(recipes.map((r) => [r.operationId, r]));

  const enabledTests = testCases.filter((tc) => tc.enabled !== false);
  const results: TestResultRecord[] = [];

  for (const tc of enabledTests) {
    const variables = createInitialVariables();
    const setupTrace: StepExecutionTrace[] = [];
    const teardownTrace: StepExecutionTrace[] = [];
    let targetTrace: StepExecutionTrace | undefined;
    let assertionOutcomes: AssertionOutcome[] = [];
    let verdict: TestVerdict = 'PASS';
    let failureReason: string | undefined;

    const recipe = recipeMap.get(tc.operationId);
    const activeSetupSteps: ExecutionStep[] =
      tc.useRecipeSetup && recipe ? recipe.steps : tc.setupSteps;
    const activeTeardownSteps: ExecutionStep[] =
      tc.teardownSteps.length > 0
        ? tc.teardownSteps
        : recipe
          ? recipe.teardownSteps
          : [];

    // When inheriting recipe setup, only execute setup if the target request actually references setup variables;
    // when useRecipeSetup=false (custom stateful setup like duplicate-seed 409), always run custom setupSteps.
    const reqVarProbe = resolveTemplate(tc.request, variables);
    const needsSetup =
      !tc.useRecipeSetup
        ? activeSetupSteps.length > 0
        : reqVarProbe.unresolved.length > 0 || (tc.category === 'POSITIVE' && activeSetupSteps.length > 0);

    if (needsSetup) {
      for (const step of activeSetupSteps) {
        const { trace } = await performHttpStep('SETUP', step, targetBaseUrl, variables);
        setupTrace.push(trace);
        if (!trace.success) {
          verdict = 'SETUP_ERROR';
          failureReason = `Prerequisite step "${step.label}" failed: ${trace.error || 'Non-2xx response'}`;
          break;
        }
      }
    }

    if (verdict !== 'SETUP_ERROR') {
      const { trace, unresolvedVars } = await performHttpStep(
        'TARGET',
        {
          id: `target_${tc.id}`,
          label: `Target: ${tc.request.method} ${tc.request.path}`,
          operationId: tc.operationId,
          method: tc.request.method,
          path: tc.request.path,
          query: tc.request.query,
          headers: tc.request.headers,
          body: tc.request.body,
        },
        targetBaseUrl,
        variables,
      );
      targetTrace = trace;

      if (unresolvedVars.length > 0 || !trace.response) {
        verdict = 'SETUP_ERROR';
        failureReason = trace.error || 'Target request could not be dispatched';
      } else {
        assertionOutcomes = tc.assertions.map((a) => evaluateAssertion(a, trace));
        const failedAssertions = assertionOutcomes.filter((o) => !o.passed);
        if (failedAssertions.length > 0) {
          verdict = 'FAIL';
          failureReason = failedAssertions.map((f) => f.message).join('; ');
        } else {
          verdict = 'PASS';
        }
      }
    }

    // Best-effort Teardown (only dispatches steps whose path/body variables were actually created)
    for (const td of activeTeardownSteps) {
      const checkPath = resolveTemplate(td.path, variables);
      const checkBody = resolveTemplate(td.body, variables);
      if (checkPath.unresolved.length === 0 && checkBody.unresolved.length === 0) {
        const { trace } = await performHttpStep('TEARDOWN', td, targetBaseUrl, variables);
        teardownTrace.push(trace);
      }
    }

    const totalLatencyMs =
      Math.round(
        (setupTrace.reduce((acc, s) => acc + s.latencyMs, 0) +
          (targetTrace?.latencyMs ?? 0) +
          teardownTrace.reduce((acc, s) => acc + s.latencyMs, 0)) *
          100,
      ) / 100;

    results.push({
      id: `res_${crypto.randomUUID().slice(0, 10)}`,
      runId,
      testCaseId: tc.id,
      stableId: tc.stableId,
      operationId: tc.operationId,
      category: tc.category,
      title: tc.title,
      verdict,
      failureReason,
      setupTrace,
      targetTrace,
      teardownTrace,
      assertionOutcomes,
      resolvedVariables: variables,
      totalLatencyMs,
      executedAt: new Date().toISOString(),
    });
  }

  const finishedAt = new Date().toISOString();
  const coverage = computeCoverageMetrics(spec, results);

  const run: TestRunRecord = {
    id: runId,
    specId: spec.id,
    targetBaseUrl,
    total: results.length,
    passed: results.filter((r) => r.verdict === 'PASS').length,
    failed: results.filter((r) => r.verdict === 'FAIL').length,
    setupErrors: results.filter((r) => r.verdict === 'SETUP_ERROR').length,
    intentionalIncompatibilities: results.filter((r) => r.verdict === 'INTENTIONAL_INCOMPATIBILITY').length,
    coverage,
    startedAt,
    finishedAt,
  };

  return { run, results };
}
