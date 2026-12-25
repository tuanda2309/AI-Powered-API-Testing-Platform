import type {
  BaselineRecord,
  PrerequisiteRecipe,
  SpecRecord,
  StepExecutionTrace,
  TestCase,
  TestResultRecord,
  TestRunRecord,
} from '../../shared/types';

export type CleanSpec = Omit<SpecRecord, 'rawSpec'>;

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

  getSettings: () =>
    requestJson<{ hasApiKey: boolean; maskedKey: string; model: string }>('/api/settings'),

  saveSettings: (payload: { apiKey?: string; model?: string; clearKey?: boolean }) =>
    requestJson<{ hasApiKey: boolean; maskedKey: string; model: string }>('/api/settings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listSpecs: () => requestJson<{ specs: CleanSpec[] }>('/api/specs'),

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
    },
  ) =>
    requestJson<{
      testCases: TestCase[];
      recipes?: PrerequisiteRecipe[];
      usedAi: boolean;
      aiNote?: string;
    }>(
      `/api/specs/${specId}/tests/generate`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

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
    payload: { targetBaseUrl?: string; testCaseIds?: string[]; operationIds?: string[] },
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
