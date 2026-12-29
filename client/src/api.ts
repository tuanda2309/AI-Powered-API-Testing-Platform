import type {
  AiProvider,
  AiSettingsSummary,
  BaselineRecord,
  HealSuiteResult,
  ImpactForecast,
  MaintenanceAnalysisReport,
  PrerequisiteRecipe,
  RegressionComparison,
  SpecRecord,
  SrsRequirement,
  StepExecutionTrace,
  TestCase,
  TestResultRecord,
  TestRunRecord,
} from '../../shared/types';
import { displaySpecVersion } from '../../shared/specVersion';

export type CleanSpec = Omit<SpecRecord, 'rawSpec'>;
export type AdaptationPreview = { id: string; plan: HealSuiteResult };
export type ForecastDetail = {
  forecast: ImpactForecast;
  comparison?: RegressionComparison;
  preview?: AdaptationPreview;
  applied: boolean;
};

export function specLabel(spec: Pick<SpecRecord, 'title' | 'versionLabel' | 'specVersion'>): string {
  const label = displaySpecVersion(spec);
  return label ? `${spec.title} · ${label}` : spec.title;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${resp.status})`);
  }
  return data as T;
}

export const api = {
  getAuthSession: () =>
    requestJson<{ required: boolean; authenticated: boolean }>('/api/auth/session'),

  login: (password: string) =>
    requestJson<{ authenticated: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  getSettings: () => requestJson<AiSettingsSummary>('/api/settings'),

  saveSettings: (payload: {
    apiKey?: string;
    apiKeys?: string;
    model?: string;
    clearKey?: boolean;
    provider?: AiProvider;
    openAiBaseUrl?: string;
    openAiApiKey?: string;
    openAiModel?: string;
    clearCache?: boolean;
  }) =>
    requestJson<AiSettingsSummary>('/api/settings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listSpecs: () => requestJson<{ specs: CleanSpec[] }>('/api/specs'),

  listSrsRequirements: (specId: string) =>
    requestJson<{ requirements: SrsRequirement[] }>(`/api/specs/${specId}/requirements`),

  importSrsRequirements: (specId: string, content: string) =>
    requestJson<{ requirements: SrsRequirement[]; importedCount: number }>(
      `/api/specs/${specId}/requirements/import`,
      { method: 'POST', body: JSON.stringify({ content }) },
    ),

  updateRequirementMapping: (specId: string, requirementId: string, operationIds: string[]) =>
    requestJson<{ requirement: SrsRequirement }>(
      `/api/specs/${specId}/requirements/${requirementId}/mapping`,
      { method: 'PUT', body: JSON.stringify({ operationIds }) },
    ),

  deleteSrsRequirement: (specId: string, requirementId: string) =>
    requestJson<{ deleted: boolean }>(`/api/specs/${specId}/requirements/${requirementId}`, { method: 'DELETE' }),

  importSpec: (payload: {
    url?: string;
    rawContent?: string;
    baseUrlOverride?: string;
    versionLabel?: string;
  }) =>
    requestJson<{ spec: CleanSpec; recipes: PrerequisiteRecipe[] }>('/api/specs/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSpec: (specId: string, payload: { baseUrl?: string; versionLabel?: string }) =>
    requestJson<{ spec: CleanSpec }>(`/api/specs/${specId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteSpec: (specId: string) =>
    requestJson<{ deleted: boolean }>(`/api/specs/${specId}`, { method: 'DELETE' }),

  listRecipes: (specId: string) =>
    requestJson<{ recipes: PrerequisiteRecipe[] }>(`/api/specs/${specId}/recipes`),

  updateRecipe: (recipeId: string, payload: Partial<PrerequisiteRecipe>) =>
    requestJson<{ recipe: PrerequisiteRecipe }>(`/api/recipes/${recipeId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  verifyRecipe: (recipeId: string, targetBaseUrl?: string) =>
    requestJson<{
      recipe: PrerequisiteRecipe;
      probe: {
        verified: boolean;
        traces: StepExecutionTrace[];
        extractedVariables: Record<string, unknown>;
        error?: string;
      };
    }>(`/api/recipes/${recipeId}/verify`, {
      method: 'POST',
      body: JSON.stringify({ targetBaseUrl }),
    }),

  listTests: (specId: string) =>
    requestJson<{ testCases: TestCase[] }>(`/api/specs/${specId}/tests`),

  generateTests: (
    specId: string,
    payload: {
      mode: 'HYBRID' | 'SCHEMA_ONLY' | 'AI_ONLY';
      operationIds?: string[];
      preserveExistingAi?: boolean;
      forceRefreshAi?: boolean;
    },
  ) =>
    requestJson<{
      testCases: TestCase[];
      recipes?: PrerequisiteRecipe[];
      usedAi: boolean;
      aiNote?: string;
    }>(`/api/specs/${specId}/tests/generate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  validateTests: (specId: string, autoFix = true) =>
    requestJson<{
      summary: { total: number; validCount: number; invalidCount: number; warningCount: number };
      testCases: TestCase[];
    }>(`/api/specs/${specId}/tests/validate`, {
      method: 'POST',
      body: JSON.stringify({ autoFix }),
    }),

  approveTests: (specId: string, testCaseIds?: string[]) =>
    requestJson<{ approvedCount: number; testCases: TestCase[] }>(
      `/api/specs/${specId}/tests/approve`,
      {
        method: 'POST',
        body: JSON.stringify({ testCaseIds }),
      },
    ),

  getPlaywrightCode: (testId: string) =>
    requestJson<{ fileName: string; code: string }>(`/api/tests/${testId}/playwright-code`),

  createTest: (specId: string, payload: Partial<TestCase>) =>
    requestJson<{ testCase: TestCase }>(`/api/specs/${specId}/tests`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateTest: (testId: string, payload: Partial<TestCase>) =>
    requestJson<{ testCase: TestCase }>(`/api/tests/${testId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteTest: (testId: string) =>
    requestJson<{ deleted: boolean }>(`/api/tests/${testId}`, { method: 'DELETE' }),

  importTestsJson: (specId: string, testCases: TestCase[]) =>
    requestJson<{ importedCount: number; testCases: TestCase[] }>(
      `/api/specs/${specId}/tests/import`,
      {
        method: 'POST',
        body: JSON.stringify({ testCases }),
      },
    ),

  runTests: (
    specId: string,
    payload: {
      targetBaseUrl?: string;
      testCaseIds?: string[];
      operationIds?: string[];
      engine?: 'PLAYWRIGHT' | 'IN_PROCESS';
    },
  ) =>
    requestJson<{ run: TestRunRecord; results: TestResultRecord[] }>(
      `/api/specs/${specId}/runs`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  listRuns: (specId: string) =>
    requestJson<{ runs: TestRunRecord[] }>(`/api/specs/${specId}/runs`),

  clearRuns: (specId: string) =>
    requestJson<{ deletedRuns: number }>(`/api/specs/${specId}/runs`, { method: 'DELETE' }),

  getRun: (runId: string) =>
    requestJson<{ run: TestRunRecord; results: TestResultRecord[] }>(`/api/runs/${runId}`),

  analyzeForecast: (baselineId: string, targetSpecId: string) =>
    requestJson<MaintenanceAnalysisReport>('/api/maintain/forecast-analysis', {
      method: 'POST',
      body: JSON.stringify({ baselineId, targetSpecId }),
    }),

  lockForecast: (baselineId: string, targetSpecId: string, selectedTestIds: string[], notes: string) =>
    requestJson<{ forecast: ImpactForecast }>('/api/maintain/forecasts', {
      method: 'POST',
      body: JSON.stringify({ baselineId, targetSpecId, selectedTestIds, notes }),
    }),

  listForecasts: () => requestJson<{ forecasts: ImpactForecast[] }>('/api/maintain/forecasts'),
  getForecast: (id: string) => requestJson<ForecastDetail>(`/api/maintain/forecasts/${id}`),
  probeForecast: (id: string, targetBaseUrl: string) =>
    requestJson<{ comparison: RegressionComparison }>(`/api/maintain/forecasts/${id}/probe`, {
      method: 'POST', body: JSON.stringify({ targetBaseUrl }),
    }),
  previewAdaptation: (id: string) =>
    requestJson<{ preview: AdaptationPreview }>(`/api/maintain/forecasts/${id}/preview`, { method: 'POST' }),
  applyAdaptation: (id: string, previewId: string) =>
    requestJson<{ applied: boolean }>(`/api/maintain/forecasts/${id}/apply`, {
      method: 'POST', body: JSON.stringify({ previewId }),
    }),
  runAdaptation: (id: string) =>
    requestJson<{ comparison: RegressionComparison }>(`/api/maintain/forecasts/${id}/run`, { method: 'POST' }),

  listBaselines: (specId?: string) =>
    requestJson<{ baselines: BaselineRecord[] }>(
      specId ? `/api/baselines?specId=${encodeURIComponent(specId)}` : '/api/baselines',
    ),

  lockBaseline: (payload: { specId: string; runId: string; name: string; notes?: string }) =>
    requestJson<{ baseline: BaselineRecord }>('/api/baselines', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
