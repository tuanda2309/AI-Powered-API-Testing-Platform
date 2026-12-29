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
  authHeader?: {
    headerName: string;
    valueTemplate: string;
  };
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

/** A functional requirement traced to one or more OpenAPI operations. */
export interface SrsRequirement {
  id: string;
  specId: string;
  requirementKey: string;
  title: string;
  description: string;
  sourceText: string;
  mappedOperationIds: string[];
  createdAt: string;
  updatedAt: string;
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
  | 'PATH_ID_EQUALS'
  | 'QUERY_LTE'
  | 'PRODUCT_EQUALS'
  | 'SUM_EQUALS'
  | 'RESPONSE_TIME_MS_LT'
  | 'JSON_SCHEMA';

export type TestLifecycleStatus =
  | 'DRAFT'
  | 'VALIDATED'
  | 'APPROVED'
  | 'NEEDS_UPDATE'
  | 'DEPRECATED';

export type ValidationSeverity = 'ERROR' | 'WARNING';

export interface ValidationIssue {
  code: string;
  severity: ValidationSeverity;
  message: string;
  autoFixable?: boolean;
}

export interface ValidationReport {
  valid: boolean;
  status: 'VALIDATED' | 'INVALID_CONTRACT';
  checkedAt: string;
  issues: ValidationIssue[];
}

export type AiProvider = 'gemini' | 'openai-compatible';

export interface AiSettingsSummary {
  hasApiKey: boolean;
  maskedKey: string;
  keyPoolSize: number;
  model: string;
  provider: AiProvider;
  openAiBaseUrl?: string;
  openAiModel?: string;
  hasOpenAiKey?: boolean;
  cacheEntriesCount?: number;
}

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
  lifecycleStatus?: TestLifecycleStatus;
  validation?: ValidationReport;
  operationSchemaHash?: string;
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
  executionEngine?: 'PLAYWRIGHT' | 'IN_PROCESS';
  playwrightReportAvailable?: boolean;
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

export interface OperationFieldChange {
  field: string;
  location: 'path' | 'query' | 'body' | 'response' | 'status' | 'auth' | 'requestContentType';
  changeType: 'ADDED_REQUIRED' | 'ADDED_OPTIONAL' | 'REMOVED' | 'CONSTRAINT_CHANGED';
  breaking: boolean;
  summary: string;
  responseStatus?: string;
}

export interface ModifiedOperationDiff {
  operationId: string;
  baseOperationId?: string;
  method: HttpMethod;
  path: string;
  breaking: boolean;
  changes: OperationFieldChange[];
}

export interface OpenApiDiffReport {
  baseSpecId: string;
  targetSpecId: string;
  addedOperations: {
    operationId: string;
    method: HttpMethod;
    path: string;
    summary: string;
  }[];
  removedOperations: {
    operationId: string;
    method: HttpMethod;
    path: string;
  }[];
  modifiedOperations: ModifiedOperationDiff[];
  breakingCount: number;
  nonBreakingCount: number;
}

export type TestImpactClassification =
  | 'UNAFFECTED'
  | 'DIRECT_CONTRACT_IMPACT'
  | 'TRANSITIVE_SETUP_IMPACT'
  | 'DEPRECATED_ENDPOINT';

export interface ImpactedTestRecord {
  testCaseId: string;
  stableId: string;
  operationId: string;
  title: string;
  category: TestCategory;
  classification: TestImpactClassification;
  reasons: string[];
  recommendedAction: string;
}

export interface MaintenanceAnalysisReport {
  diff: OpenApiDiffReport;
  impacts: ImpactedTestRecord[];
  changeImpacts: {
    operationId: string;
    field: string;
    location: OperationFieldChange['location'] | 'endpoint';
    summary: string;
    direct: string[];
    setup: string[];
    teardown: string[];
  }[];
  summary: {
    totalBaseTests: number;
    unaffected: number;
    directImpact: number;
    transitiveSetupImpact: number;
    deprecated: number;
  };
}

export interface ImpactForecast {
  id: string;
  baselineId: string;
  baselineRunId: string;
  baseSpecId: string;
  targetSpecId: string;
  baseTitle: string;
  targetTitle: string;
  targetBaseUrl: string;
  analysis: MaintenanceAnalysisReport;
  selectedTestIds: string[];
  selectionMode: 'AFFECTED_ONLY' | 'CUSTOM' | 'FULL_REGRESSION';
  notes: string;
  lockedAt: string;
  specDiffHash: string;
  probeTestCount: number;
  baselineInputsRecorded: boolean;
}

export type RegressionOutcome =
  | 'UNCHANGED_PASS'
  | 'HEALED_PASS'
  | 'INTENTIONAL_BREAKING'
  | 'TRUE_REGRESSION'
  | 'NEW_ENDPOINT_PASS'
  | 'NEW_ENDPOINT_FAIL'
  | 'DEPRECATED'
  | 'UNVERIFIED';

export interface RegressionComparisonRow {
  stableId: string;
  title: string;
  selected: boolean;
  forecastImpact: boolean;
  observedImpact: boolean | null;
  baselineVerdict?: TestVerdict;
  probeVerdict?: TestVerdict;
  adaptedVerdict?: TestVerdict;
  outcome: RegressionOutcome;
  evidence?: string;
}

export interface RegressionComparison {
  forecastId: string;
  targetBaseUrl: string;
  probeRunId: string;
  adaptedRunId?: string;
  generatedAt: string;
  rows: RegressionComparisonRow[];
  accuracy: {
    truePositives: number;
    falsePositives: number;
    falseNegatives: number;
    trueNegatives: number;
    unverified: number;
    precision: number | null;
    recall: number | null;
    f1: number | null;
  };
}

export interface HealSuiteResult {
  targetSpecId: string;
  migratedCount: number;
  autoHealedDirectCount: number;
  autoHealedSetupCount: number;
  newOperationsTestsCount: number;
  deprecatedSkippedCount: number;
  validatedCount: number;
  testCases: TestCase[];
  recipes: PrerequisiteRecipe[];
}
