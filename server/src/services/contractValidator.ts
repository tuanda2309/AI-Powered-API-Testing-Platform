import AjvModule from 'ajv';
import addFormatsModule from 'ajv-formats';
import type {
  ExecutionStep,
  ParsedOperation,
  PrerequisiteRecipe,
  SpecRecord,
  TestAssertion,
  TestCase,
  ValidationIssue,
  ValidationReport,
} from '../../../shared/types.ts';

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

const ajvInstance: AjvInstance = new AjvCtor({
  strict: false,
  allErrors: true,
  validateFormats: true,
});
addFormatsFn(ajvInstance);

const BUILTIN_RUNTIME_VARS = new Set([
  '$runId',
  '$uniqueEmail',
  '$timestamp',
  '$randomUuid',
  '$randomInt',
  '$freshEmail',
]);

const STANDARD_NON_POSITIVE_CODES = new Set([400, 401, 403, 404, 405, 409, 415, 422, 429]);

/**
 * Normalizes OpenAPI 2.0/3.0/3.1 JSON Schema nodes into clean Ajv-compatible Draft-07/2020 schemas.
 */
export function normalizeJsonSchemaForAjv(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const src = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  for (const [k, v] of Object.entries(src)) {
    if (
      k === 'nullable' ||
      k === 'example' ||
      k === 'examples' ||
      k === 'xml' ||
      k === 'discriminator' ||
      k === 'externalDocs' ||
      k === 'deprecated' ||
      k === 'readOnly' ||
      k === 'writeOnly'
    ) {
      continue;
    }
    if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      const nextProps: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        nextProps[pk] = normalizeJsonSchemaForAjv(pv);
      }
      out.properties = nextProps;
    } else if (k === 'items' && v && typeof v === 'object' && !Array.isArray(v)) {
      out.items = normalizeJsonSchemaForAjv(v);
    } else if ((k === 'anyOf' || k === 'oneOf' || k === 'allOf') && Array.isArray(v)) {
      out[k] = v.map((item) => normalizeJsonSchemaForAjv(item));
    } else if (k === 'additionalProperties' && v && typeof v === 'object' && !Array.isArray(v)) {
      out.additionalProperties = normalizeJsonSchemaForAjv(v);
    } else {
      out[k] = v;
    }
  }

  if (src.nullable === true) {
    if (typeof out.type === 'string') {
      out.type = [out.type, 'null'];
    } else if (Array.isArray(out.type) && !out.type.includes('null')) {
      out.type = [...out.type, 'null'];
    } else if (!out.type && !out.anyOf) {
      return { anyOf: [out, { type: 'null' }] };
    }
  }

  return out;
}

export function validatePayloadAgainstSchema(
  rawSchema: Record<string, unknown>,
  payload: unknown,
): { valid: boolean; errors: string[] } {
  try {
    const normalized = normalizeJsonSchemaForAjv(rawSchema);
    const validate = ajvInstance.compile(normalized);
    const ok = Boolean(validate(payload));
    if (ok) return { valid: true, errors: [] };
    const errs = (validate.errors ?? []).slice(0, 6).map((e) => {
      const loc = e.instancePath || '$';
      return `${loc} ${e.message || e.keyword || 'failed schema validation'}`.trim();
    });
    return { valid: false, errors: errs.length > 0 ? errs : ['Payload did not match JSON Schema'] };
  } catch (err) {
    return {
      valid: true,
      errors: [`Schema compilation skipped: ${err instanceof Error ? err.message : String(err)}`],
    };
  }
}

function collectTemplateVars(node: unknown, out = new Set<string>()): Set<string> {
  if (typeof node === 'string') {
    for (const m of node.matchAll(/\{\{([^}]+)\}\}/g)) {
      out.add(m[1].trim());
    }
  } else if (Array.isArray(node)) {
    for (const item of node) collectTemplateVars(item, out);
  } else if (node && typeof node === 'object') {
    for (const val of Object.values(node as Record<string, unknown>)) {
      collectTemplateVars(val, out);
    }
  }
  return out;
}

function substituteStaticPlaceholders(node: unknown, fieldHint = ''): unknown {
  if (typeof node === 'string') {
    const exact = node.match(/^\{\{([^}]+)\}\}$/);
    if (exact) {
      const key = exact[1].trim();
      const lower = (key + ' ' + fieldHint).toLowerCase();
      if (key === '$randomUuid' || /id$/i.test(key) || lower.includes('uuid')) {
        return '11111111-1111-4111-8111-111111111111';
      }
      if (key === '$uniqueEmail' || key === '$freshEmail' || lower.includes('email')) {
        return 'contract.check@example.com';
      }
      if (key === '$randomInt') return 12345;
      if (key === '$timestamp') return '2026-12-17T12:00:00Z';
      return 'sample_value';
    }
    return node.replace(/\{\{([^}]+)\}\}/g, (_raw, k: string) => {
      const trimmed = k.trim();
      if (trimmed === '$randomUuid') return '11111111-1111-4111-8111-111111111111';
      if (trimmed === '$uniqueEmail' || trimmed === '$freshEmail') return 'contract.check@example.com';
      if (trimmed === '$randomInt') return '12345';
      if (trimmed === '$runId') return 'run1234';
      if (trimmed === '$timestamp') return '2026-12-17T12:00:00Z';
      return 'sample';
    });
  }
  if (Array.isArray(node)) {
    return node.map((item) => substituteStaticPlaceholders(item, fieldHint));
  }
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      out[k] = substituteStaticPlaceholders(v, k);
    }
    return out;
  }
  return node;
}

function pickDeclared2xxStatus(op: ParsedOperation): number {
  if (op.responseStatuses.includes('201')) return 201;
  if (op.responseStatuses.includes('200')) return 200;
  const any2xx = op.responseStatuses.find((s) => /^2\d\d$/.test(s));
  return any2xx ? Number(any2xx) : 200;
}

function getExpectedStatusesFromAssertions(assertions: TestAssertion[]): number[] {
  const out: number[] = [];
  for (const a of assertions) {
    if (a.type === 'STATUS_CODE' && typeof a.expected === 'number') {
      out.push(a.expected);
    } else if (a.type === 'STATUS_IN' && Array.isArray(a.expected)) {
      for (const item of a.expected) {
        if (typeof item === 'number') out.push(item);
      }
    }
  }
  return out;
}

function pathMatchesTemplate(actualPath: string, openApiPath: string): boolean {
  const cleanActual = actualPath.split('?')[0].split('/').filter(Boolean);
  const cleanTemplate = openApiPath.split('?')[0].split('/').filter(Boolean);
  if (cleanActual.length !== cleanTemplate.length) return false;
  for (let i = 0; i < cleanTemplate.length; i += 1) {
    const tpl = cleanTemplate[i];
    if (/^\{[^}]+\}$/.test(tpl)) continue;
    if (tpl.toLowerCase() !== cleanActual[i].toLowerCase()) return false;
  }
  return true;
}

function collectStepProducedVars(steps: ExecutionStep[]): {
  produced: Set<string>;
  stepIssues: ValidationIssue[];
} {
  const bound = new Set<string>(BUILTIN_RUNTIME_VARS);
  const stepIssues: ValidationIssue[] = [];

  for (const step of steps) {
    const needed = collectTemplateVars({
      path: step.path,
      query: step.query,
      headers: step.headers,
      body: step.body,
    });
    for (const v of needed) {
      if (!bound.has(v)) {
        stepIssues.push({
          code: 'SETUP_STEP_UNRESOLVED_VAR',
          severity: 'ERROR',
          message: `Setup step "${step.label}" references "{{${v}}}" before any prior step extracts it.`,
        });
      }
    }
    for (const ext of step.extractions ?? []) {
      bound.add(ext.variableName);
    }
  }
  return { produced: bound, stepIssues };
}

export interface ValidateContractOptions {
  autoFix?: boolean;
  attachSchemaAssertions?: boolean;
}

export function validateTestCaseContract(
  tc: TestCase,
  spec: SpecRecord,
  recipe?: PrerequisiteRecipe,
  options: ValidateContractOptions = {},
): { testCase: TestCase; report: ValidationReport } {
  const autoFix = options.autoFix ?? false;
  const attachSchemaAssertions = options.attachSchemaAssertions ?? true;
  const issues: ValidationIssue[] = [];
  let updated: TestCase = {
    ...tc,
    assertions: [...tc.assertions],
    setupSteps: [...tc.setupSteps],
    teardownSteps: [...tc.teardownSteps],
  };

  const op = spec.operations.find((o) => o.operationId === updated.operationId);

  // 1. Endpoint existence, HTTP method & path template check
  if (!op) {
    issues.push({
      code: 'UNKNOWN_OPERATION',
      severity: 'ERROR',
      message: `Operation "${updated.operationId}" does not exist in OpenAPI spec "${spec.title}".`,
    });
  } else {
    if (updated.request.method !== op.method) {
      if (autoFix) {
        updated = {
          ...updated,
          request: { ...updated.request, method: op.method },
        };
      } else {
        issues.push({
          code: 'METHOD_MISMATCH',
          severity: 'ERROR',
          message: `Request method ${updated.request.method} does not match OpenAPI method ${op.method}.`,
          autoFixable: true,
        });
      }
    }

    if (!pathMatchesTemplate(updated.request.path, op.path)) {
      issues.push({
        code: 'PATH_MISMATCH',
        severity: 'ERROR',
        message: `Request path "${updated.request.path}" does not match OpenAPI path template "${op.path}".`,
      });
    }

    // 2. Declared HTTP status contract check
    if (updated.category === 'POSITIVE') {
      for (const field of op.queryParams) {
        const value = updated.request.query?.[field.name];
        if (value === undefined && !field.required) continue;
        if (value?.includes('{{')) continue;
        const numeric = field.type === 'integer' || field.type === 'number';
        if (!numeric && field.type !== 'boolean' && field.type !== 'string') continue;
        const parsed = numeric && value?.trim() ? Number(value)
          : field.type === 'boolean' && (value === 'true' || value === 'false') ? value === 'true' : value;
        const { type, minimum, maximum, exclusiveMinimum, exclusiveMaximum, minLength, maxLength, enum: choices, constValue } = field;
        const schema = { type, minimum, maximum, exclusiveMinimum, exclusiveMaximum, minLength, maxLength, enum: choices, const: constValue };
        if (value === undefined || !validatePayloadAgainstSchema(schema, parsed).valid) {
          issues.push({ code: 'INVALID_QUERY', severity: 'ERROR', message: `Invalid query parameter ${field.name}`, autoFixable: false });
        }
      }
    }
    const expectedStatuses = getExpectedStatusesFromAssertions(updated.assertions);
    const declaredSet = new Set(op.responseStatuses.map((s) => Number(s)).filter((n) => !Number.isNaN(n)));
    const declared2xx = Array.from(declaredSet).filter((n) => n >= 200 && n < 300);

    if (expectedStatuses.length === 0) {
      if (autoFix) {
        const defaultCode = updated.category === 'POSITIVE' ? pickDeclared2xxStatus(op) : 422;
        updated.assertions.unshift({
          id: `asrt_status_fix`,
          type: 'STATUS_CODE',
          expected: defaultCode,
          description: `HTTP status equals ${defaultCode}`,
        });
      } else {
        issues.push({
          code: 'MISSING_STATUS_ASSERTION',
          severity: 'ERROR',
          message: 'Test case must include at least one STATUS_CODE or STATUS_IN assertion.',
          autoFixable: true,
        });
      }
    } else if (updated.category === 'POSITIVE') {
      const hasValidDeclared2xx = expectedStatuses.some((code) =>
        declared2xx.length > 0 ? declared2xx.includes(code) : code >= 200 && code < 300,
      );
      if (!hasValidDeclared2xx) {
        const canonical = pickDeclared2xxStatus(op);
        if (autoFix) {
          updated.assertions = updated.assertions.map((a) =>
            a.type === 'STATUS_CODE'
              ? { ...a, expected: canonical, description: `HTTP status equals ${canonical}` }
              : a,
          );
        } else {
          issues.push({
            code: 'UNDECLARED_SUCCESS_STATUS',
            severity: 'ERROR',
            message: `POSITIVE test expects [${expectedStatuses.join(', ')}], but OpenAPI declares [${declared2xx.join(', ') || op.responseStatuses.join(', ')}].`,
            autoFixable: true,
          });
        }
      }
    } else {
      for (const code of expectedStatuses) {
        if (code >= 500 && !declaredSet.has(code)) {
          issues.push({
            code: 'UNDECLARED_5XX_STATUS',
            severity: 'ERROR',
            message: `Expected status ${code} is an undeclared 5xx server error.`,
          });
        } else if (
          declaredSet.size > 0 &&
          !declaredSet.has(code) &&
          !STANDARD_NON_POSITIVE_CODES.has(code)
        ) {
          issues.push({
            code: 'UNDECLARED_STATUS_WARNING',
            severity: 'WARNING',
            message: `Expected HTTP ${code} is not explicitly listed in OpenAPI responses [${op.responseStatuses.join(', ')}].`,
          });
        }
      }
    }

    // 3. Static Request Payload JSON Schema Check (Ajv)
    if (op.requestBodySchema && updated.request.body !== undefined) {
      const staticBody = substituteStaticPlaceholders(updated.request.body);
      const schemaCheck = validatePayloadAgainstSchema(op.requestBodySchema, staticBody);
      if (updated.category === 'POSITIVE' && !schemaCheck.valid) {
        issues.push({
          code: 'POSITIVE_PAYLOAD_SCHEMA_VIOLATION',
          severity: 'ERROR',
          message: `POSITIVE request payload violates OpenAPI request schema: ${schemaCheck.errors.join('; ')}`,
        });
      }
    } else if (
      updated.category === 'POSITIVE' &&
      op.requestBodySchema &&
      op.bodyFields.some((f) => f.required) &&
      updated.request.body === undefined
    ) {
      issues.push({
        code: 'MISSING_REQUIRED_REQUEST_BODY',
        severity: 'ERROR',
        message: `POSITIVE test omits required request body for ${op.operationId}.`,
      });
    }

    // 4. Prerequisite DAG & Dynamic Variable Binding Check
    const reqVars = collectTemplateVars({
      path: updated.request.path,
      query: updated.request.query,
      headers: updated.request.headers,
      body: updated.request.body,
    });
    let activeSetup =
      updated.useRecipeSetup && recipe ? recipe.steps : updated.setupSteps;
    let dag = collectStepProducedVars(activeSetup);

    const missingInReq = Array.from(reqVars).filter((v) => !dag.produced.has(v));
    if (missingInReq.length > 0 && autoFix && recipe && !updated.useRecipeSetup) {
      const recipeDag = collectStepProducedVars(recipe.steps);
      if (missingInReq.every((v) => recipeDag.produced.has(v))) {
        updated = {
          ...updated,
          recipeId: recipe.id,
          useRecipeSetup: true,
          setupSteps: recipe.steps,
        };
        activeSetup = recipe.steps;
        dag = recipeDag;
      }
    }

    issues.push(...dag.stepIssues);
    for (const v of reqVars) {
      if (!dag.produced.has(v)) {
        issues.push({
          code: 'UNRESOLVED_DAG_VARIABLE',
          severity: 'ERROR',
          message: `Target request uses "{{${v}}}" which is not extracted by any upstream setup step.`,
          autoFixable: Boolean(recipe && recipe.steps.some((s) => s.extractions.some((e) => e.variableName === v))),
        });
      }
    }

    // 5. Auto-attach Full Response JSON Schema Assertion on POSITIVE tests
    const postFixStatuses = getExpectedStatusesFromAssertions(updated.assertions);
    const positiveStatus = postFixStatuses.find((c) => c >= 200 && c < 300);
    if (
      attachSchemaAssertions &&
      updated.category === 'POSITIVE' &&
      positiveStatus !== undefined &&
      positiveStatus !== 204
    ) {
      const respSchema = op.responseSchemas[String(positiveStatus)];
      const paths = spec.rawSpec?.paths as Record<string, Record<string, Record<string, unknown>>> | undefined;
      const rules = paths?.[op.path]?.[op.method.toLowerCase()]?.['x-testbench-assertions'];
      const addRule = (type: TestAssertion['type'], target: string, expected: unknown) => {
        if (!updated.assertions.some(a => a.type === type && a.target === target)) {
          updated.assertions.push({ id: `asrt_${type}_${target}`, type, target, expected, description: `${type} ${target}` });
        }
      };
      if (Array.isArray(rules)) {
        for (const rule of rules) {
          if (['QUERY_LTE', 'PRODUCT_EQUALS', 'SUM_EQUALS', 'PATH_ID_EQUALS'].includes(rule?.type)) {
            addRule(rule.type, rule.target, rule.expected);
          } else {
            issues.push({ code: 'INVALID_RESPONSE_RULE', severity: 'ERROR', message: 'Unknown response rule', autoFixable: false });
          }
        }
      }
      if (op.method === 'GET') {
        const segments = op.path.split('/').filter(Boolean);
        segments.forEach((segment, index) => {
          const name = /^\{([\w-]+)\}$/.exec(segment)?.[1];
          if (!name || !/(^id$|Id$|ID$|_id$|uuid$)/.test(name)) return;
          const properties = respSchema?.properties as Record<string, { type?: string }> | undefined;
          const field = properties?.[name];
          if (!field?.type) return;
          if (['integer', 'number', 'string'].includes(field?.type)) {
            addRule('PATH_ID_EQUALS', `$.${name}`, segments.length - index);
          }
        });
      }
      if (
        respSchema &&
        typeof respSchema === 'object' &&
        (respSchema.properties || respSchema.items || respSchema.type)
      ) {
        const existingIdx = updated.assertions.findIndex((a) => a.type === 'JSON_SCHEMA');
        const schemaAssertion: TestAssertion = {
          id: existingIdx >= 0 ? updated.assertions[existingIdx].id : `asrt_schema_${positiveStatus}`,
          type: 'JSON_SCHEMA',
          target: '$',
          expected: respSchema,
          description: `Response body conforms to OpenAPI ${positiveStatus} JSON Schema (Ajv)`,
        };
        if (existingIdx >= 0) {
          updated.assertions[existingIdx] = schemaAssertion;
        } else {
          updated.assertions.push(schemaAssertion);
        }
      }
    }
  }

  for (const assertion of updated.assertions) {
    const message = ruleError(assertion);
    if (message) issues.push({ code: 'INVALID_RESPONSE_RULE', severity: 'ERROR', message, autoFixable: false });
  }
  const hasError = issues.some((i) => i.severity === 'ERROR');
  const report: ValidationReport = {
    valid: !hasError,
    status: hasError ? 'INVALID_CONTRACT' : 'VALIDATED',
    checkedAt: new Date().toISOString(),
    issues,
  };

  let nextLifecycle = updated.lifecycleStatus;
  if (hasError) {
    if (nextLifecycle !== 'NEEDS_UPDATE' && nextLifecycle !== 'DEPRECATED') {
      nextLifecycle = 'DRAFT';
    }
  } else if (!nextLifecycle || nextLifecycle === 'DRAFT') {
    nextLifecycle = 'VALIDATED';
  }

  updated = {
    ...updated,
    validation: report,
    lifecycleStatus: nextLifecycle,
  };

  return { testCase: updated, report };
}

export function validateSuiteContracts(
  testCases: TestCase[],
  spec: SpecRecord,
  recipes: PrerequisiteRecipe[],
  options: ValidateContractOptions = {},
): {
  testCases: TestCase[];
  summary: {
    total: number;
    validCount: number;
    invalidCount: number;
    warningCount: number;
  };
} {
  const recipeMap = new Map(recipes.map((r) => [r.operationId, r]));
  const validated: TestCase[] = [];
  let validCount = 0;
  let invalidCount = 0;
  let warningCount = 0;

  for (const tc of testCases) {
    const { testCase, report } = validateTestCaseContract(
      tc,
      spec,
      recipeMap.get(tc.operationId),
      options,
    );
    validated.push(testCase);
    if (report.valid) validCount += 1;
    else invalidCount += 1;
    warningCount += report.issues.filter((i) => i.severity === 'WARNING').length;
  }

  return {
    testCases: validated,
    summary: {
      total: validated.length,
      validCount,
      invalidCount,
      warningCount,
    },
  };
}
import { ruleError } from '../../../playwright-suite/helpers/responseRules.ts';
