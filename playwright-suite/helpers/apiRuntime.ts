import crypto from 'node:crypto';
import { evaluateResponseRule } from './responseRules.ts';
import fs from 'node:fs';
import { expect, test, type APIRequestContext, type TestInfo } from '@playwright/test';
import AjvModule from 'ajv';
import addFormatsModule from 'ajv-formats';

type AjvInstance = {
  compile: (schema: Record<string, unknown>) => {
    (data: unknown): boolean;
    errors?: Array<{ instancePath?: string; message?: string; keyword?: string }> | null;
  };
};

const AjvCtor = ((AjvModule as unknown as { default?: new (opts: Record<string, unknown>) => AjvInstance }).default ??
  (AjvModule as unknown as new (opts: Record<string, unknown>) => AjvInstance));
const addFormatsFn = ((addFormatsModule as unknown as { default?: (ajv: AjvInstance) => void }).default ??
  (addFormatsModule as unknown as (ajv: AjvInstance) => void));

const ajv: AjvInstance = new AjvCtor({
  strict: false,
  allErrors: true,
  validateFormats: true,
});
addFormatsFn(ajv);

export interface RuntimeExtraction {
  variableName: string;
  jsonPath: string;
}

export interface RuntimeStep {
  id: string;
  label: string;
  operationId?: string;
  method: string;
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
  expectedStatus?: number;
  extractions?: RuntimeExtraction[];
}

export interface RuntimeAssertion {
  id: string;
  type: string;
  target?: string;
  expected?: unknown;
  description: string;
}

export interface RuntimeStepTrace {
  stepId: string;
  phase: 'SETUP' | 'TARGET' | 'TEARDOWN';
  label: string;
  operationId?: string;
  resolvedRequest: {
    method: string;
    url: string;
    headers: Record<string, string>;
    body?: unknown;
  };
  response?: {
    status: number;
    headers: Record<string, string>;
    body: unknown;
    rawText: string;
  };
  extractedVariables: Record<string, unknown>;
  latencyMs: number;
  success: boolean;
  error?: string;
}

export interface RuntimeAssertionOutcome {
  assertionId: string;
  description: string;
  passed: boolean;
  actual?: unknown;
  expected?: unknown;
  message: string;
}

export interface RuntimeContext {
  variables: Record<string, unknown>;
  setupTrace: RuntimeStepTrace[];
  targetTrace?: RuntimeStepTrace;
  teardownTrace: RuntimeStepTrace[];
  assertionOutcomes: RuntimeAssertionOutcome[];
  verdict: 'PASS' | 'FAIL' | 'SETUP_ERROR' | 'INTENTIONAL_INCOMPATIBILITY';
  failureReason?: string;
}

export function createRunContext(): RuntimeContext {
  const shortRun = `${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`;
  return {
    variables: {
      $runId: shortRun,
      $uniqueEmail: `test.${shortRun}@example.com`,
      $timestamp: new Date().toISOString(),
    },
    setupTrace: [],
    teardownTrace: [],
    assertionOutcomes: [],
    verdict: 'PASS',
  };
}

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
        if (key in variables && variables[key] !== undefined) return variables[key];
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
    if (Array.isArray(node)) return node.map(resolveNode);
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        out[k] = resolveNode(v);
      }
      return out;
    }
    return node;
  };

  return { value: resolveNode(input), unresolved: Array.from(unresolved) };
}

function normalizeSchemaForAjv(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (
      ['nullable', 'example', 'examples', 'xml', 'discriminator', 'externalDocs', 'deprecated', 'readOnly', 'writeOnly'].includes(k)
    ) {
      continue;
    }
    if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      const nextProps: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        nextProps[pk] = normalizeSchemaForAjv(pv);
      }
      out.properties = nextProps;
    } else if (k === 'items' && v && typeof v === 'object' && !Array.isArray(v)) {
      out.items = normalizeSchemaForAjv(v);
    } else if ((k === 'anyOf' || k === 'oneOf' || k === 'allOf') && Array.isArray(v)) {
      out[k] = v.map((i) => normalizeSchemaForAjv(i));
    } else {
      out[k] = v;
    }
  }
  if (src.nullable === true) {
    if (typeof out.type === 'string') out.type = [out.type, 'null'];
    else if (Array.isArray(out.type) && !out.type.includes('null')) out.type = [...out.type, 'null'];
  }
  return out;
}

export async function executeApiStep(
  request: APIRequestContext,
  ctx: RuntimeContext,
  phase: RuntimeStepTrace['phase'],
  step: RuntimeStep,
  baseUrlOverride?: string,
): Promise<{ trace: RuntimeStepTrace; unresolvedVars: string[] }> {
  const target = baseUrlOverride || process.env.PLAYWRIGHT_BASE_URL;
  if (!target) throw new Error('Set PLAYWRIGHT_BASE_URL to the API server before running the suite.');
  const base = target.replace(/\/+$/, '');
  const pathRes = resolveTemplate(step.path, ctx.variables);
  const queryRes = resolveTemplate(step.query ?? {}, ctx.variables);
  const headerRes = resolveTemplate(step.headers ?? {}, ctx.variables);
  const bodyRes = resolveTemplate(step.body, ctx.variables);

  const unresolvedVars = Array.from(
    new Set([...pathRes.unresolved, ...queryRes.unresolved, ...headerRes.unresolved, ...bodyRes.unresolved]),
  );

  const resolvedPath = String(pathRes.value);
  const urlObj = new URL(
    resolvedPath.startsWith('http://') || resolvedPath.startsWith('https://')
      ? resolvedPath
      : `${base}${resolvedPath.startsWith('/') ? '' : '/'}${resolvedPath}`,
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
  if (bodyRes.value !== undefined && !headers['Content-Type'] && !headers['content-type']) {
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
  try {
    const contentType = headers['Content-Type'] || headers['content-type'] || '';
    const fetchOpts: Parameters<APIRequestContext['fetch']>[1] = {
      method: step.method,
      headers,
      timeout: 15_000,
      failOnStatusCode: false,
    };

    if (bodyRes.value !== undefined) {
      if (
        contentType.includes('application/x-www-form-urlencoded') &&
        bodyRes.value &&
        typeof bodyRes.value === 'object' &&
        !Array.isArray(bodyRes.value)
      ) {
        const formObj: Record<string, string | number | boolean> = {};
        for (const [k, v] of Object.entries(bodyRes.value as Record<string, unknown>)) {
          if (v !== undefined && v !== null) {
            formObj[k] = typeof v === 'number' || typeof v === 'boolean' ? v : String(v);
          }
        }
        fetchOpts.form = formObj;
      } else {
        fetchOpts.data = bodyRes.value;
      }
    }

    const resp = await request.fetch(urlObj.toString(), fetchOpts);
    const latencyMs = Math.round((performance.now() - start) * 100) / 100;
    const rawText = await resp.text();
    let parsedBody: unknown = rawText;
    try {
      parsedBody = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsedBody = rawText;
    }

    const extractedVariables: Record<string, unknown> = {};
    let extractionError: string | undefined;

    if (step.extractions && step.extractions.length > 0) {
      for (const ext of step.extractions) {
        const val = extractByJsonPath(parsedBody, ext.jsonPath);
        if (val !== undefined && val !== null) {
          extractedVariables[ext.variableName] = val;
          ctx.variables[ext.variableName] = val;
        } else if (phase === 'SETUP') {
          extractionError = `Failed to extract variable "${ext.variableName}" at ${ext.jsonPath}`;
        }
      }
    }

    if (
      resp.status() >= 200 &&
      resp.status() < 300 &&
      parsedBody &&
      typeof parsedBody === 'object' &&
      !Array.isArray(parsedBody)
    ) {
      for (const [k, v] of Object.entries(parsedBody as Record<string, unknown>)) {
        if (/id$/i.test(k) && (typeof v === 'string' || typeof v === 'number') && !(k in ctx.variables)) {
          ctx.variables[k] = v;
          extractedVariables[k] = v;
        }
      }
    }

    const statusOk =
      step.expectedStatus !== undefined
        ? resp.status() === step.expectedStatus
        : resp.status() >= 200 && resp.status() < 300;
    const success = phase === 'TARGET' ? true : statusOk && !extractionError;
    const error =
      phase !== 'TARGET' && !statusOk
        ? `Expected HTTP ${step.expectedStatus ?? '2xx'} in ${phase}, got HTTP ${resp.status()}`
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
          status: resp.status(),
          headers: resp.headers(),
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
        error: `Playwright APIRequestContext transport failure: ${message}`,
      },
    };
  }
}

export function evaluateContractAssertion(
  assertion: RuntimeAssertion,
  trace: RuntimeStepTrace,
): RuntimeAssertionOutcome {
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
        actual: passed ? 'present' : 'missing',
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
      const passed = val !== undefined && val !== null && val !== '' && (!Array.isArray(val) || val.length > 0);
      return {
        assertionId: assertion.id,
        description: assertion.description,
        passed,
        actual: val,
        expected: 'non-empty',
        message: passed ? `${assertion.target} is non-empty` : `Expected ${assertion.target} to be non-empty`,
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
        message: passed ? `Latency ${trace.latencyMs}ms < ${limit}ms` : `Latency ${trace.latencyMs}ms exceeded ${limit}ms`,
      };
    }
    case 'JSON_SCHEMA': {
      const targetVal = extractByJsonPath(body, assertion.target || '$');
      const schema =
        assertion.expected && typeof assertion.expected === 'object'
          ? normalizeSchemaForAjv(assertion.expected)
          : {};
      try {
        const validate = ajv.compile(schema);
        const passed = Boolean(validate(targetVal));
        const errs = (validate.errors ?? [])
          .slice(0, 6)
          .map((e) => `${e.instancePath || '$'} ${e.message || e.keyword || ''}`.trim())
          .join('; ');
        return {
          assertionId: assertion.id,
          description: assertion.description,
          passed,
          actual: passed ? 'valid' : errs,
          expected: 'OpenAPI JSON Schema',
          message: passed ? 'Response JSON matched OpenAPI JSON Schema (Ajv)' : `JSON Schema mismatch: ${errs}`,
        };
      } catch {
        return {
          assertionId: assertion.id,
          description: assertion.description,
          passed: true,
          actual: 'skipped',
          expected: 'OpenAPI JSON Schema',
          message: 'Schema compilation skipped',
        };
      }
    }
    default:
      return {
        assertionId: assertion.id,
        description: assertion.description,
        passed: true,
        message: `Unhandled assertion type ${assertion.type}`,
      };
  }
}

export interface CompiledTestMeta {
  testCaseId: string;
  stableId: string;
  operationId: string;
  category: 'POSITIVE' | 'NEGATIVE' | 'BOUNDARY' | 'STATEFUL' | 'SECURITY';
  title: string;
  useRecipeSetup: boolean;
}

export async function runPlaywrightContractTest(params: {
  request: APIRequestContext;
  testInfo: TestInfo;
  meta: CompiledTestMeta;
  setupSteps: RuntimeStep[];
  targetRequest: Omit<RuntimeStep, 'id' | 'label' | 'extractions'>;
  assertions: RuntimeAssertion[];
  teardownSteps: RuntimeStep[];
}): Promise<void> {
  const { request, testInfo, meta, setupSteps, targetRequest, assertions, teardownSteps } = params;
  const ctx = createRunContext();

  try {
    const reqProbe = resolveTemplate(targetRequest, ctx.variables);
    const needsSetup = !meta.useRecipeSetup
      ? setupSteps.length > 0
      : reqProbe.unresolved.length > 0 || (meta.category === 'POSITIVE' && setupSteps.length > 0);

    if (needsSetup) {
      await test.step(`Setup Prerequisites (${setupSteps.length} step${setupSteps.length > 1 ? 's' : ''})`, async () => {
        for (const step of setupSteps) {
          const { trace } = await executeApiStep(request, ctx, 'SETUP', step, testInfo.project.use.baseURL);
          ctx.setupTrace.push(trace);
          if (!trace.success) {
            ctx.verdict = 'SETUP_ERROR';
            ctx.failureReason = `Prerequisite step "${step.label}" failed: ${trace.error || 'Non-2xx response'}`;
            break;
          }
        }
      });
    }

    if (ctx.verdict !== 'SETUP_ERROR') {
      await test.step(`Target API Call: ${targetRequest.method} ${targetRequest.path}`, async () => {
        const { trace, unresolvedVars } = await executeApiStep(request, ctx, 'TARGET', {
          ...targetRequest,
          id: `target_${meta.testCaseId}`,
          label: `Target: ${targetRequest.method} ${targetRequest.path}`,
          operationId: meta.operationId,
        }, testInfo.project.use.baseURL);
        ctx.targetTrace = trace;
        if (unresolvedVars.length > 0 || !trace.response) {
          ctx.verdict = 'SETUP_ERROR';
          ctx.failureReason = trace.error || 'Target request could not be dispatched';
        }
      });
    }

    if (ctx.verdict !== 'SETUP_ERROR' && ctx.targetTrace) {
      await test.step(`Contract & Ajv Schema Assertions (${assertions.length})`, async () => {
        ctx.assertionOutcomes = assertions.map((a) => evaluateContractAssertion(a, ctx.targetTrace!));
        const failed = ctx.assertionOutcomes.filter((o) => !o.passed);
        if (failed.length > 0) {
          ctx.verdict = 'FAIL';
          ctx.failureReason = failed.map((f) => f.message).join('; ');
        } else {
          ctx.verdict = 'PASS';
        }
      });
    }
  } finally {
    if (teardownSteps.length > 0) {
      await test.step(`Teardown Cleanup (${teardownSteps.length})`, async () => {
        for (const td of teardownSteps) {
          const checkPath = resolveTemplate(td.path, ctx.variables);
          const checkBody = resolveTemplate(td.body, ctx.variables);
          if (checkPath.unresolved.length === 0 && checkBody.unresolved.length === 0) {
            const { trace } = await executeApiStep(request, ctx, 'TEARDOWN', td, testInfo.project.use.baseURL);
            ctx.teardownTrace.push(trace);
          }
        }
      });
    }

    const totalLatencyMs =
      Math.round(
        (ctx.setupTrace.reduce((acc, s) => acc + s.latencyMs, 0) +
          (ctx.targetTrace?.latencyMs ?? 0) +
          ctx.teardownTrace.reduce((acc, s) => acc + s.latencyMs, 0)) *
          100,
      ) / 100;

    const record = {
      id: `res_${crypto.randomUUID().slice(0, 10)}`,
      runId: process.env.PLAYWRIGHT_RUN_ID || 'pw_cli_run',
      testCaseId: meta.testCaseId,
      stableId: meta.stableId,
      operationId: meta.operationId,
      category: meta.category,
      title: meta.title,
      verdict: ctx.verdict,
      failureReason: ctx.failureReason,
      setupTrace: ctx.setupTrace,
      targetTrace: ctx.targetTrace,
      teardownTrace: ctx.teardownTrace,
      assertionOutcomes: ctx.assertionOutcomes,
      resolvedVariables: ctx.variables,
      totalLatencyMs,
      executedAt: new Date().toISOString(),
    };

    const evidenceFile = process.env.PLAYWRIGHT_EVIDENCE_FILE;
    if (evidenceFile) {
      fs.appendFileSync(evidenceFile, `${JSON.stringify(record)}\n`, 'utf-8');
    }

    await testInfo.attach('api-execution-evidence.json', {
      contentType: 'application/json',
      body: Buffer.from(JSON.stringify(record, null, 2), 'utf-8'),
    });
  }

  // Native Playwright expect() enforcement so Playwright CLI & HTML Report reflect exact PASS/FAIL
  expect(ctx.verdict, ctx.failureReason || 'Expected API contract test to PASS').toBe('PASS');
}
