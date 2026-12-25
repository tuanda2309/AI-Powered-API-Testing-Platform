export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type TestCategory = 'POSITIVE' | 'NEGATIVE' | 'BOUNDARY' | 'STATEFUL' | 'SECURITY';
export type TestVariant = 'V1_ORIGINAL' | 'V2_ADJUSTED';
export type TestVerdict = 'PASS' | 'FAIL' | 'SETUP_ERROR' | 'INTENTIONAL_INCOMPATIBILITY';

export interface FieldConstraint {
  name: string;
  in: 'body' | 'path' | 'query' | 'header';
  type: string;
  required: boolean;
  nullable?: boolean;
  format?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  pattern?: string;
  enum?: unknown[];
  constValue?: unknown;
  example?: unknown;
  description?: string;
  itemsSchema?: Record<string, unknown>;
  propertiesSchema?: Record<string, Record<string, unknown>>;
}

export interface CandidateLink {
  paramName: string;
  sourceOperationId: string;
  sourceMethod: HttpMethod;
  sourcePath: string;
  responseJsonPath: string;
  confidence: 'HIGH' | 'MEDIUM';
  reason: string;
}

export interface ParsedOperation {
  operationId: string;
  method: HttpMethod;
  path: string;
  tags: string[];
  summary: string;
  description: string;
  pathParams: FieldConstraint[];
  queryParams: FieldConstraint[];
  requestContentType?: string;
  requestBodySchema?: Record<string, unknown>;
  bodyFields: FieldConstraint[];
  disallowAdditionalProperties: boolean;
  responseStatuses: string[];
  responseSchemas: Record<string, Record<string, unknown>>;
  hasConflict409: boolean;
  stateHints: string[];
  candidateLinks: CandidateLink[];
  exampleBody?: unknown;
  exampleParams?: Record<string, unknown>;
}

export interface SpecRecord {
  id: string;
  title: string;
  versionLabel: string;
  openApiVersion: string;
  specVersion: string;
  baseUrl: string;
  sourceUrl?: string;
  operations: ParsedOperation[];
  rawSpec: Record<string, unknown>;
  importedAt: string;
}

export interface VariableExtraction {
  variableName: string;
  jsonPath: string;
}

export interface ExecutionStep {
  id: string;
  label: string;
  operationId?: string;
  method: HttpMethod;
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
  expectedStatus?: number;
  extractions: VariableExtraction[];
}

export interface PrerequisiteRecipe {
  id: string;
  specId: string;
  operationId: string;
  versionLabel: string;
  name: string;
  description: string;
  steps: ExecutionStep[];
  teardownSteps: ExecutionStep[];
  source: 'AI' | 'HYBRID' | 'SCHEMA' | 'MANUAL';
  verifiedStatus: 'UNVERIFIED' | 'VERIFIED' | 'FAILED';
  lastVerifiedAt?: string;
  lastVerifyLog?: StepExecutionTrace[];
}

export type AssertionType =
  | 'STATUS_CODE'
  | 'STATUS_IN'
  | 'JSON_PATH_EXISTS'
  | 'JSON_PATH_EQUALS'
  | 'JSON_PATH_NOT_EMPTY'
  | 'JSON_PATH_TYPE'
  | 'JSON_PATH_GT'
  | 'JSON_PATH_GTE'
  | 'RESPONSE_TIME_MS_LT';

export interface TestAssertion {
  id: string;
  type: AssertionType;
  target?: string;
  expected?: unknown;
  description: string;
}

export interface OperationTouchpoint {
  operationId: string;
  method: HttpMethod;
  path: string;
  sentFields: string[];
  params: string[];
  extractedPaths?: string[];
  assertedResponseFields?: string[];
  expectedStatuses?: number[];
}

export interface DependencyFootprint {
  targetTouchpoints: OperationTouchpoint;
  setupTouchpoints: OperationTouchpoint[];
  teardownTouchpoints: OperationTouchpoint[];
}

export interface TestCase {
  id: string;
  specId: string;
  stableId: string;
  operationId: string;
  recipeId?: string;
  useRecipeSetup: boolean;
  title: string;
  description: string;
  category: TestCategory;
  variant: TestVariant;
  enabled: boolean;
  setupSteps: ExecutionStep[];
  request: {
    method: HttpMethod;
    path: string;
    query?: Record<string, string>;
    headers?: Record<string, string>;
    body?: unknown;
  };
  assertions: TestAssertion[];
  teardownSteps: ExecutionStep[];
  dependencyFootprint: DependencyFootprint;
  source: 'AI' | 'SCHEMA' | 'HYBRID' | 'MANUAL';
  createdAt: string;
  updatedAt: string;
}

export interface StepExecutionTrace {
  stepId: string;
  phase: 'SETUP' | 'TARGET' | 'TEARDOWN';
  label: string;
  operationId?: string;
  resolvedRequest: {
    method: HttpMethod;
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

export interface AssertionOutcome {
  assertionId: string;
  description: string;
  passed: boolean;
  actual?: unknown;
  expected?: unknown;
  message: string;
}

export interface TestResultRecord {
  id: string;
  runId: string;
  testCaseId: string;
  stableId: string;
  operationId: string;
  category: TestCategory;
  title: string;
  verdict: TestVerdict;
  failureReason?: string;
  setupTrace: StepExecutionTrace[];
  targetTrace?: StepExecutionTrace;
  teardownTrace: StepExecutionTrace[];
  assertionOutcomes: AssertionOutcome[];
  resolvedVariables: Record<string, unknown>;
  totalLatencyMs: number;
  executedAt: string;
}

export interface CoverageMetrics {
  totalOperationsInSpec: number;
  testedOperationsCount: number;
  operationCoveragePct: number;
  operationsBreakdown: {
    operationId: string;
    method: HttpMethod;
    path: string;
    totalTests: number;
    passed: number;
    failed: number;
    setupErrors: number;
    observedStatuses: number[];
  }[];
  observedStatusCodes: number[];
  categoryCounts: Record<TestCategory, number>;
  executableTestRatePct: number;
  passRatePct: number;
}

export interface TestRunRecord {
  id: string;
  specId: string;
  targetBaseUrl: string;
  total: number;
  passed: number;
  failed: number;
  setupErrors: number;
  intentionalIncompatibilities: number;
  coverage: CoverageMetrics;
  startedAt: string;
  finishedAt: string;
  results?: TestResultRecord[];
}

export interface BaselineRecord {
  id: string;
  name: string;
  notes: string;
  specId: string;
  runId: string;
  versionLabel: string;
  lockedAt: string;
  snapshot: {
    spec: Omit<SpecRecord, 'rawSpec'>;
    recipes: PrerequisiteRecipe[];
    testCases: TestCase[];
    run: TestRunRecord;
    results: TestResultRecord[];
  };
}
