import type {
  BaselineRecord, HttpMethod, ParsedOperation, PrerequisiteRecipe,
  SpecRecord, TestCase, TestResultRecord, TestRunRecord,
} from '../shared/types';

// Fictional records for rendering the original screens in the static demo.
const rows: Array<[string, HttpMethod, string, string, number]> = [
  ['listProducts', 'GET', '/products', 'List products', 200],
  ['createProduct', 'POST', '/products', 'Create product', 201],
  ['getProduct', 'GET', '/products/{id}', 'Get product details', 200],
  ['updateProduct', 'PATCH', '/products/{id}', 'Update product', 200],
  ['deleteProduct', 'DELETE', '/products/{id}', 'Delete product', 204],
  ['listCustomers', 'GET', '/customers', 'List customers', 200],
  ['createCustomer', 'POST', '/customers', 'Create customer', 201],
  ['listOrders', 'GET', '/orders', 'List orders', 200],
  ['createOrder', 'POST', '/orders', 'Create order', 201],
  ['getOrder', 'GET', '/orders/{id}', 'Get order details', 200],
];
const date = '2026-12-25T09:00:00.000Z';
const baseUrl = 'https://minishop.example/api';
const specId = 'demo-spec-v1';

const operations: ParsedOperation[] = rows.map(([operationId, method, path, summary, status]) => ({
  operationId, method, path, summary,
  tags: [path.split('/')[1]],
  description: summary + ' in the Mini Shop example.',
  pathParams: path.includes('{id}') ? [{ name: 'id', in: 'path', type: 'integer', required: true, minimum: 1 }] : [],
  queryParams: method === 'GET' && !path.includes('{id}')
    ? [{ name: 'limit', in: 'query', type: 'integer', required: false, minimum: 1, maximum: 100 }] : [],
  bodyFields: method === 'POST' || method === 'PATCH'
    ? [{ name: 'name', in: 'body', type: 'string', required: true, minLength: 1, maxLength: 100 }] : [],
  disallowAdditionalProperties: false,
  responseStatuses: [String(status), '400'],
  responseSchemas: {},
  hasConflict409: false,
  stateHints: [],
  candidateLinks: [],
  ...(method === 'POST' || method === 'PATCH' ? { exampleBody: { name: 'Notebook' } } : {}),
}));

export const spec: Omit<SpecRecord, 'rawSpec'> = {
  id: specId,
  title: 'Mini Shop API',
  versionLabel: 'V1',
  openApiVersion: '3.1.0',
  specVersion: '1.0.0',
  baseUrl,
  sourceUrl: 'https://minishop.example/openapi.json',
  operations,
  importedAt: date,
};

export const recipes: PrerequisiteRecipe[] = operations.map(op => ({
  id: 'recipe-' + op.operationId,
  specId,
  operationId: op.operationId,
  versionLabel: 'V1',
  name: 'Setup for ' + op.operationId,
  description: 'Example setup recipe for the Mini Shop workspace.',
  steps: [],
  teardownSteps: [],
  source: 'SCHEMA',
  verifiedStatus: 'UNVERIFIED',
}));

export const testCases: TestCase[] = operations.flatMap((op, i) =>
  (['POSITIVE', 'NEGATIVE', 'BOUNDARY'] as const).map((category, j) => ({
    id: 'demo-case-' + (i * 3 + j + 1),
    specId,
    stableId: 'TC-' + op.operationId + '-' + category + '-001',
    operationId: op.operationId,
    recipeId: 'recipe-' + op.operationId,
    useRecipeSetup: true,
    title: ['Valid request', 'Missing required field', 'Boundary value'][j] + ' — ' + op.summary,
    description: 'Illustrative ' + category.toLowerCase() + ' example for ' + op.operationId + '.',
    category,
    variant: 'V1_ORIGINAL' as const,
    enabled: true,
    setupSteps: [],
    request: { method: op.method, path: op.path, ...(op.exampleBody ? { body: op.exampleBody } : {}) },
    assertions: [{ id: 'assert-' + i + '-' + j, type: 'STATUS_CODE' as const,
      expected: j === 1 ? 400 : Number(op.responseStatuses[0]), description: 'Expected HTTP status' }],
    teardownSteps: [],
    dependencyFootprint: {
      targetTouchpoints: {
        operationId: op.operationId, method: op.method, path: op.path,
        sentFields: op.bodyFields.map(f => f.name), params: op.pathParams.map(f => f.name),
        assertedResponseFields: [], expectedStatuses: [j === 1 ? 400 : Number(op.responseStatuses[0])],
      },
      setupTouchpoints: [],
      teardownTouchpoints: [],
    },
    source: 'SCHEMA' as const,
    createdAt: date,
    updatedAt: date,
  }))
);

export const results: TestResultRecord[] = testCases.map((tc, i) => {
  const status = Number(tc.assertions[0].expected);
  const failed = i === testCases.length - 1;
  const actualStatus = failed ? 200 : status;
  return {
    id: 'demo-result-' + (i + 1), runId: 'demo-run-v1', testCaseId: tc.id,
    stableId: tc.stableId, operationId: tc.operationId, category: tc.category, title: tc.title,
    verdict: failed ? 'FAIL' : 'PASS',
    ...(failed ? { failureReason: 'Example response differs from the expected status.' } : {}),
    setupTrace: [], teardownTrace: [],
    targetTrace: {
      stepId: 'demo-step-' + i, phase: 'TARGET', label: tc.title, operationId: tc.operationId,
      resolvedRequest: { method: tc.request.method, url: baseUrl + tc.request.path.replace('{id}', '1'), headers: {}, body: tc.request.body },
      response: { status: actualStatus, headers: {}, body: { example: true }, rawText: '{"example":true}' },
      extractedVariables: {}, latencyMs: 32 + i, success: !failed,
    },
    assertionOutcomes: [{ assertionId: tc.assertions[0].id, description: 'Expected HTTP status',
      passed: !failed, actual: actualStatus, expected: status, message: failed ? 'Status differs' : 'Status matches' }],
    resolvedVariables: {}, totalLatencyMs: 32 + i, executedAt: date,
  };
});

export const run: TestRunRecord = {
  id: 'demo-run-v1', specId, targetBaseUrl: baseUrl,
  total: results.length, passed: results.length - 1, failed: 1, setupErrors: 0,
  intentionalIncompatibilities: 0,
  startedAt: date, finishedAt: date,
  coverage: {
    totalOperationsInSpec: operations.length, testedOperationsCount: operations.length, operationCoveragePct: 100,
    operationsBreakdown: operations.map((op, i) => ({
      operationId: op.operationId, method: op.method, path: op.path, totalTests: 3,
      passed: i === operations.length - 1 ? 2 : 3, failed: i === operations.length - 1 ? 1 : 0,
      setupErrors: 0, observedStatuses: [Number(op.responseStatuses[0]), 400],
    })),
    observedStatusCodes: [200, 201, 204, 400],
    categoryCounts: { POSITIVE: 10, NEGATIVE: 10, BOUNDARY: 10, STATEFUL: 0, SECURITY: 0 },
    executableTestRatePct: 100, passRatePct: Math.round((results.length - 1) / results.length * 100),
  },
};

export const baseline: BaselineRecord = {
  id: 'demo-baseline-v1', name: 'QG2 Official V1 Baseline', notes: 'Illustrative Mini Shop baseline.',
  specId, runId: run.id, versionLabel: 'V1', lockedAt: date,
  snapshot: { spec, recipes, testCases, run, results },
};
