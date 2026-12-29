import React, { useState, useEffect } from 'react';
import {
  Sparkles,
  Plus,
  Download,
  Upload,
  Trash2,
  Save,
  Play,
  Layers,
  ShieldCheck,
  Lock,
  Copy,
  AlertTriangle,
} from 'lucide-react';
import { api, type CleanSpec } from '../api';
import { dict, type Lang } from '../i18n';
import type {
  AssertionType,
  HttpMethod,
  PrerequisiteRecipe,
  TestAssertion,
  TestCase,
  TestCategory,
} from '../../../shared/types';

const CAT_BADGES: Record<TestCategory, string> = {
  POSITIVE: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  NEGATIVE: 'bg-rose-100 text-rose-800 border-rose-200',
  BOUNDARY: 'bg-amber-100 text-amber-800 border-amber-200',
  STATEFUL: 'bg-sky-100 text-sky-800 border-sky-200',
  SECURITY: 'bg-orange-100 text-orange-900 border-orange-300',
};

const TEST_CATEGORY_FILTERS: Array<'ALL' | TestCategory> = import.meta.env.VITE_DISABLE_SECURITY_TESTS === 'true'
  ? ['ALL', 'POSITIVE', 'NEGATIVE', 'BOUNDARY', 'STATEFUL']
  : ['ALL', 'POSITIVE', 'NEGATIVE', 'BOUNDARY', 'STATEFUL', 'SECURITY'];

const ruleExamples: Partial<Record<AssertionType, string>> = {
  PATH_ID_EQUALS: '1 (last segment)',
  QUERY_LTE: 'limit',
  PRODUCT_EQUALS: '["$.price","$.units"]',
  SUM_EQUALS: '["$.items","$.amount"]',
};

const ASSERTION_TYPES: AssertionType[] = [
  'PATH_ID_EQUALS', 'QUERY_LTE', 'PRODUCT_EQUALS', 'SUM_EQUALS',
  'STATUS_CODE',
  'STATUS_IN',
  'JSON_SCHEMA',
  'JSON_PATH_EXISTS',
  'JSON_PATH_EQUALS',
  'JSON_PATH_NOT_EMPTY',
  'JSON_PATH_TYPE',
  'JSON_PATH_GT',
  'JSON_PATH_GTE',
  'RESPONSE_TIME_MS_LT',
];

const LIFECYCLE_BADGES: Record<string, string> = {
  VALIDATED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  APPROVED: 'bg-indigo-100 text-indigo-800 border-indigo-300',
  NEEDS_UPDATE: 'bg-amber-100 text-amber-900 border-amber-300',
  DRAFT: 'bg-rose-50 text-rose-700 border-rose-200',
  DEPRECATED: 'bg-slate-200 text-slate-600 border-slate-300',
};

interface Props {
  lang: Lang;
  activeSpec: CleanSpec | null;
  testCases: TestCase[];
  initialOperationFilter?: string;
  onTestsChanged: (tests: TestCase[]) => void;
  onRecipesChanged?: (recipes: PrerequisiteRecipe[]) => void;
  onRunSubset: (testCaseIds: string[]) => void;
}

export function TestCaseStudio({
  lang,
  activeSpec,
  testCases,
  initialOperationFilter,
  onTestsChanged,
  onRecipesChanged,
  onRunSubset,
}: Props) {
  const t = dict[lang];
  const [genMode, setGenMode] = useState<'HYBRID' | 'SCHEMA_ONLY' | 'AI_ONLY'>('HYBRID');
  const [preserveExistingAi, setPreserveExistingAi] = useState<boolean>(false);
  const [opScope, setOpScope] = useState<string>('ALL');
  const [catFilter, setCatFilter] = useState<'ALL' | TestCategory>('ALL');
  const [search, setSearch] = useState('');
  const [generating, setGenerating] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<'FORM' | 'JSON' | 'PLAYWRIGHT'>('FORM');
  const [playwrightCode, setPlaywrightCode] = useState('');
  const [playwrightFileName, setPlaywrightFileName] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [validating, setValidating] = useState(false);

  // Form editor state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<TestCategory>('POSITIVE');
  const [useRecipeSetup, setUseRecipeSetup] = useState(true);
  const [reqMethod, setReqMethod] = useState<HttpMethod>('GET');
  const [reqPath, setReqPath] = useState('');
  const [reqBodyStr, setReqBodyStr] = useState('');
  const [assertions, setAssertions] = useState<TestAssertion[]>([]);
  const [rawJsonStr, setRawJsonStr] = useState('');

  useEffect(() => {
    if (initialOperationFilter) {
      setOpScope(initialOperationFilter);
    }
  }, [initialOperationFilter]);

  useEffect(() => {
    if (testCases.length > 0 && (!selectedId || !testCases.some((t) => t.id === selectedId))) {
      setSelectedId(testCases[0].id);
    }
  }, [testCases, selectedId]);

  const selectedTest = testCases.find((t) => t.id === selectedId) ?? null;

  useEffect(() => {
    if (selectedTest) {
      setTitle(selectedTest.title);
      setDescription(selectedTest.description);
      setCategory(selectedTest.category);
      setUseRecipeSetup(selectedTest.useRecipeSetup);
      setReqMethod(selectedTest.request.method);
      setReqPath(selectedTest.request.path);
      setReqBodyStr(
        selectedTest.request.body !== undefined
          ? JSON.stringify(selectedTest.request.body, null, 2)
          : '',
      );
      setAssertions(selectedTest.assertions);
      setRawJsonStr(JSON.stringify(selectedTest, null, 2));
      setCopiedCode(false);
    }
  }, [selectedTest?.id, selectedTest?.updatedAt]);

  useEffect(() => {
    if (editorMode === 'PLAYWRIGHT' && selectedTest) {
      setPlaywrightCode('// Compiling Playwright API spec...');
      api
        .getPlaywrightCode(selectedTest.id)
        .then((res) => {
          setPlaywrightCode(res.code);
          setPlaywrightFileName(res.fileName);
        })
        .catch((err) => {
          setPlaywrightCode(`// Failed to compile Playwright code: ${err instanceof Error ? err.message : String(err)}`);
        });
    }
  }, [editorMode, selectedTest?.id, selectedTest?.updatedAt]);

  if (!activeSpec) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-sm text-slate-600">
        {t.studioNeedSpec}
      </div>
    );
  }

  const handleGenerate = async () => {
    const hasExistingAi = testCases.some((tc) => tc.source === 'AI' || tc.source === 'HYBRID');
    if (hasExistingAi && !preserveExistingAi) {
      if (!window.confirm(t.overwriteConfirm)) {
        return;
      }
    }
    setGenerating(true);
    setError(null);
    setBanner(null);
    try {
      const res = await api.generateTests(activeSpec.id, {
        mode: genMode,
        operationIds: opScope === 'ALL' ? undefined : [opScope],
        preserveExistingAi,
      });
      onTestsChanged(res.testCases);
      if (res.recipes && onRecipesChanged) {
        onRecipesChanged(res.recipes);
      }
      setBanner(res.aiNote || `Generated ${res.testCases.length} test cases.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const handleValidateSuite = async () => {
    setValidating(true);
    setError(null);
    setBanner(null);
    try {
      const res = await api.validateTests(activeSpec.id, true);
      onTestsChanged(res.testCases);
      setBanner(
        `Stage 2 Ajv & DAG Validation complete: ${res.summary.validCount}/${res.summary.total} VALIDATED (${res.summary.invalidCount} invalid, ${res.summary.warningCount} warning).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setValidating(false);
    }
  };

  const handleApproveSuite = async () => {
    setError(null);
    setBanner(null);
    try {
      const res = await api.approveTests(activeSpec.id);
      onTestsChanged(res.testCases);
      setBanner(`Approved & locked ${res.approvedCount} validated test cases (protected from AI regeneration drift).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCopyPlaywrightCode = async () => {
    try {
      await navigator.clipboard.writeText(playwrightCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleDownloadPlaywrightCode = () => {
    if (!playwrightCode || playwrightCode.startsWith('// Failed to compile')) return;
    const blob = new Blob([playwrightCode], { type: 'text/typescript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = (playwrightFileName || `${selectedTest?.operationId || 'api'}.api.spec.ts`)
      .replace(/[^a-zA-Z0-9._-]+/g, '_');
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateManual = async () => {
    setError(null);
    const op =
      activeSpec.operations.find((o) => o.operationId === opScope) || activeSpec.operations[0];
    try {
      const res = await api.createTest(activeSpec.id, {
        operationId: op?.operationId || 'customOp',
        title: `Manual Test — ${op?.summary || 'Endpoint'}`,
        description: 'Custom manually authored contract test case.',
        category: 'POSITIVE',
        useRecipeSetup: true,
        request: {
          method: op?.method || 'GET',
          path: (op?.path || '/').replace(/\{([^}]+)\}/g, '{{$1}}'),
        },
        assertions: [
          {
            id: `asrt_${Date.now()}`,
            type: 'STATUS_CODE',
            expected: op?.responseStatuses.includes('201') ? 201 : 200,
            description: 'Expected success HTTP status',
          },
        ],
      });
      const next = [...testCases, res.testCase];
      onTestsChanged(next);
      setSelectedId(res.testCase.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleEnabled = async (tc: TestCase) => {
    const res = await api.updateTest(tc.id, { enabled: !tc.enabled });
    onTestsChanged(testCases.map((item) => (item.id === tc.id ? res.testCase : item)));
  };

  const handleDeleteTest = async (id: string) => {
    await api.deleteTest(id);
    onTestsChanged(testCases.filter((t) => t.id !== id));
  };

  const handleSaveForm = async () => {
    if (!selectedTest) return;
    setError(null);
    setBanner(null);
    try {
      let parsedBody: unknown = undefined;
      if (reqBodyStr.trim()) {
        parsedBody = JSON.parse(reqBodyStr);
      }
      const res = await api.updateTest(selectedTest.id, {
        title,
        description,
        category,
        useRecipeSetup,
        request: {
          ...selectedTest.request,
          method: reqMethod,
          path: reqPath,
          body: parsedBody,
        },
        assertions,
      });
      onTestsChanged(testCases.map((t) => (t.id === selectedTest.id ? res.testCase : t)));
      setBanner(`Saved changes to ${res.testCase.stableId} and recomputed 3-Zone Dependency Footprint.`);
    } catch (err) {
      setError(`Failed to save test case: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleSaveRawJson = async () => {
    if (!selectedTest) return;
    setError(null);
    setBanner(null);
    try {
      const parsed = JSON.parse(rawJsonStr) as Partial<TestCase>;
      const res = await api.updateTest(selectedTest.id, parsed);
      onTestsChanged(testCases.map((t) => (t.id === selectedTest.id ? res.testCase : t)));
      setBanner(`Saved raw JSON for ${res.testCase.stableId}.`);
    } catch (err) {
      setError(`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleImportJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const raw = JSON.parse(await file.text()) as { testCases?: TestCase[] } | TestCase[];
      const incoming = Array.isArray(raw) ? raw : raw.testCases || [];
      const res = await api.importTestsJson(activeSpec.id, incoming);
      onTestsChanged(res.testCases);
      setBanner(`Merged ${res.importedCount} test cases by stableId.`);
    } catch (err) {
      setError(`JSON import failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const filteredTests = testCases.filter((tc) => {
    if (opScope !== 'ALL' && tc.operationId !== opScope) return false;
    if (catFilter !== 'ALL' && tc.category !== catFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      tc.stableId.toLowerCase().includes(q) ||
      tc.title.toLowerCase().includes(q) ||
      tc.operationId.toLowerCase().includes(q)
    );
  });
  const operationOrder = new Map(activeSpec.operations.map((operation, index) => [operation.operationId, index]));
  const displayTests = [...filteredTests].sort((a, b) =>
    (operationOrder.get(a.operationId) ?? Number.MAX_SAFE_INTEGER) -
    (operationOrder.get(b.operationId) ?? Number.MAX_SAFE_INTEGER),
  );
  const visibleCountsByOperation = new Map<string, number>();
  for (const test of displayTests) {
    visibleCountsByOperation.set(test.operationId, (visibleCountsByOperation.get(test.operationId) ?? 0) + 1);
  }

  const updateAssertion = (idx: number, patch: Partial<TestAssertion>) => {
    setAssertions((prev) => prev.map((a, i) => (i === idx ? { ...a, ...patch } : a)));
  };

  return (
    <div className="space-y-4">
      {/* Studio Action Toolbar */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Target operation scope"
              value={opScope}
              onChange={(e) => setOpScope(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-md bg-white"
            >
              <option value="ALL">{t.allOperations} ({activeSpec.operations.length})</option>
              {activeSpec.operations.map((op) => (
                <option key={op.operationId} value={op.operationId}>
                  {op.method} {op.path} ({op.operationId})
                </option>
              ))}
            </select>

            <select
              aria-label="Generation engine mode"
              value={genMode}
              onChange={(e) => setGenMode(e.target.value as typeof genMode)}
              className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-md bg-white"
            >
              <option value="HYBRID">{t.modeHybrid}</option>
              <option value="SCHEMA_ONLY">{t.modeSchema}</option>
              <option value="AI_ONLY">{t.modeAi}</option>
            </select>

            {genMode !== 'SCHEMA_ONLY' && (
              <label className="inline-flex items-center gap-1.5 px-2 py-1 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={preserveExistingAi}
                  onChange={(e) => setPreserveExistingAi(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>{t.keepAiTestsLabel}</span>
              </label>
            )}

            <button
              type="button"
              disabled={generating}
              onClick={handleGenerate}
              className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {generating ? t.generatingBtn : t.generateBtn}
            </button>

            <button
              type="button"
              disabled={validating || testCases.length === 0}
              onClick={handleValidateSuite}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold rounded-md flex items-center gap-1 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {t.validateSuiteBtn}
            </button>

            <button
              type="button"
              disabled={testCases.length === 0}
              onClick={handleApproveSuite}
              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold rounded-md flex items-center gap-1 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              {t.approveSuiteBtn}
            </button>

            <button
              type="button"
              onClick={handleCreateManual}
              className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-medium rounded-md flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {t.newTestBtn}
            </button>
          </div>

          {/* Git Collaboration & Playwright Project Export */}
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={`/api/specs/${activeSpec.id}/playwright/export`}
              className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-md flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              {t.exportPlaywrightZip}
            </a>
            <a
              href={`/api/specs/${activeSpec.id}/tests/export`}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-medium rounded-md flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              {t.exportSuiteJson}
            </a>
            <label className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-medium rounded-md flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>{t.importSuiteJson}</span>
              <input
                type="file"
                accept=".json"
                onChange={handleImportJsonFile}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {banner && (
          <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-3 py-2">
            {banner}
          </div>
        )}
        {error && (
          <div role="alert" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2">
            {error}
          </div>
        )}
      </section>

      <section className="rounded-md border border-blue-100 bg-blue-50/70 px-3 py-2.5 text-xs text-slate-700">
        <span className="font-semibold text-blue-900">{lang === 'vi' ? 'Quy tắc thiết kế test:' : 'Test design rules:'}</span>{' '}
        {lang === 'vi'
          ? 'Phân vùng tương đương, giá trị biên, trường bắt buộc và enum; kiểm tra chuyển trạng thái khi Swagger mô tả. Bộ test theo quy tắc luôn chạy qua kiểm định hợp đồng. AI chỉ bổ sung tình huống và bị loại nếu sai hợp đồng.'
          : 'Equivalence partitions, boundary values, required fields and enums; state transitions when Swagger describes them. Rule-generated cases pass the contract gate. AI only adds scenarios and invalid cases are rejected.'}
      </section>

      {testCases.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
          <Sparkles className="w-9 h-9 text-slate-400 mx-auto mb-2" />
          <h3 className="text-sm font-semibold text-slate-900">{t.noTestsTitle}</h3>
          <p className="text-xs text-slate-500 mt-1">{t.noTestsDesc}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left Test Catalog */}
          <aside className="lg:col-span-5 bg-white border border-slate-200 rounded-lg flex flex-col overflow-hidden">
            <div className="p-3 border-b border-slate-200 bg-slate-50 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                  {t.testCatalog} ({filteredTests.length}/{testCases.length})
                </span>
                {filteredTests.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onRunSubset(filteredTests.map((t) => t.id))}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded flex items-center gap-1 cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    {t.runShown} ({filteredTests.length})
                  </button>
                )}
              </div>

              <input
                type="search"
                aria-label="Search test cases"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t.searchTestsPlaceholder}
                className="w-full px-2.5 py-1 text-xs border border-slate-300 rounded bg-white"
              />

              <div className="flex flex-wrap gap-1">
                {TEST_CATEGORY_FILTERS.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCatFilter(cat)}
                    className={`px-2 py-0.5 text-[11px] font-semibold rounded cursor-pointer ${
                      catFilter === cat
                        ? 'bg-slate-900 text-white'
                        : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <ul role="list" className="divide-y divide-slate-100 max-h-[680px] overflow-y-auto">
              {displayTests.map((tc, index) => {
                const isSelected = tc.id === selectedId;
                const operation = activeSpec.operations.find((item) => item.operationId === tc.operationId);
                const startsApiGroup = opScope === 'ALL' &&
                  (index === 0 || displayTests[index - 1]?.operationId !== tc.operationId);
                return (
                  <React.Fragment key={tc.id}>
                    {startsApiGroup && (
                      <li className="sticky top-0 z-[1] border-y border-slate-200 bg-slate-100 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                        {operation ? `${operation.method} ${operation.path} · ${operation.operationId}` : tc.operationId}
                        <span className="ml-1 normal-case tracking-normal">· {visibleCountsByOperation.get(tc.operationId)} {lang === 'vi' ? 'test' : 'tests'}</span>
                      </li>
                    )}
                    <li
                      className={`px-3 py-2.5 flex items-start gap-2.5 ${
                        isSelected ? 'bg-blue-50/80 border-l-4 border-blue-600' : 'hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Enable ${tc.stableId}`}
                        checked={tc.enabled}
                        onChange={() => handleToggleEnabled(tc)}
                        className="mt-1 cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() => setSelectedId(tc.id)}
                        className="flex-1 text-left min-w-0 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <code className="text-[11px] font-bold text-blue-800">{tc.stableId}</code>
                          <div className="flex items-center gap-1">
                            <span
                              className={`px-1.5 py-0.5 text-[9px] font-bold rounded border ${
                                LIFECYCLE_BADGES[tc.lifecycleStatus || 'VALIDATED'] || LIFECYCLE_BADGES.VALIDATED
                              }`}
                            >
                              {tc.validation && !tc.validation.valid
                                ? 'INVALID'
                                : tc.lifecycleStatus || 'VALIDATED'}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-bold rounded border ${CAT_BADGES[tc.category]}`}
                            >
                              {tc.category}
                            </span>
                          </div>
                        </div>
                        <div className="text-xs font-medium text-slate-900 mt-0.5 truncate">
                          {tc.title}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                          {tc.request.method} {tc.request.path}
                        </div>
                      </button>
                    </li>
                  </React.Fragment>
                );
              })}
            </ul>
          </aside>

          {/* Right Visual Form + Raw JSON Editor */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-4 space-y-4">
            {selectedTest && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <code className="text-xs font-bold bg-slate-100 px-2 py-0.5 rounded text-slate-900">
                        {selectedTest.stableId}
                      </code>
                      <span className="text-xs font-mono text-slate-500">
                        Source: {selectedTest.source} • Variant: {selectedTest.variant === 'V2_ADJUSTED' ? t.adaptedTest : t.originalTest}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="inline-flex rounded border border-slate-200 p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setEditorMode('FORM')}
                        className={`px-2.5 py-1 rounded cursor-pointer ${
                          editorMode === 'FORM' ? 'bg-slate-900 text-white font-medium' : 'text-slate-600'
                        }`}
                      >
                        {t.visualForm}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditorMode('JSON')}
                        className={`px-2.5 py-1 rounded cursor-pointer ${
                          editorMode === 'JSON' ? 'bg-slate-900 text-white font-medium' : 'text-slate-600'
                        }`}
                      >
                        {t.rawJsonEditor}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditorMode('PLAYWRIGHT')}
                        className={`px-2.5 py-1 rounded cursor-pointer ${
                          editorMode === 'PLAYWRIGHT' ? 'bg-slate-900 text-white font-medium' : 'text-slate-600'
                        }`}
                      >
                        {t.playwrightCodeTab}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => onRunSubset([selectedTest.id])}
                      className="px-2.5 py-1 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded flex items-center gap-1 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      {t.runTestBtn}
                    </button>

                    <button
                      type="button"
                      aria-label="Delete test case"
                      onClick={() => handleDeleteTest(selectedTest.id)}
                      className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Stage 2 Validation Report Banner */}
                {selectedTest.validation && selectedTest.validation.issues.length > 0 && (
                  <div
                    className={`rounded-md border px-3 py-2 text-xs space-y-1 ${
                      selectedTest.validation.valid
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    <div className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>Stage 2 Contract Gate ({selectedTest.validation.status})</span>
                    </div>
                    <ul className="list-disc list-inside space-y-0.5 text-[11px]">
                      {selectedTest.validation.issues.map((iss, i) => (
                        <li key={i}>
                          <code>[{iss.code}]</code> {iss.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {editorMode === 'PLAYWRIGHT' ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <code className="text-slate-600 font-mono">{playwrightFileName || `${selectedTest.operationId}.api.spec.ts`}</code>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={handleDownloadPlaywrightCode}
                          disabled={!playwrightCode || playwrightCode.startsWith('// Failed to compile')}
                          className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium rounded flex items-center gap-1 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download .spec.ts
                        </button>
                        <button
                          type="button"
                          onClick={handleCopyPlaywrightCode}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium rounded flex items-center gap-1 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          {copiedCode ? t.copiedCodeBtn : t.copyCodeBtn}
                        </button>
                      </div>
                    </div>
                    <pre className="w-full p-3.5 text-[11px] font-mono bg-slate-950 text-emerald-200 rounded-md overflow-x-auto max-h-[540px] leading-relaxed">
                      {playwrightCode}
                    </pre>
                    <p className="text-[11px] text-slate-500">
                      {lang === 'vi'
                        ? 'File .spec.ts dùng helper của project; tải Playwright ZIP nếu muốn có đủ cấu hình và chạy ngay ở local.'
                        : 'The .spec.ts file uses project helpers; download the Playwright ZIP for the full runnable local project.'}
                    </p>
                  </div>
                ) : editorMode === 'JSON' ? (
                  <div className="space-y-3">
                    <textarea
                      rows={22}
                      aria-label="Test Case Raw JSON"
                      value={rawJsonStr}
                      onChange={(e) => setRawJsonStr(e.target.value)}
                      className="w-full p-3 text-xs font-mono bg-slate-900 text-slate-100 rounded-md"
                    />
                    <button
                      type="button"
                      onClick={handleSaveRawJson}
                      className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-md flex items-center gap-1.5 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {t.saveRawJson}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                      <div className="md:col-span-8">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          {t.testTitleLabel}
                        </label>
                        <input
                          type="text"
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                        />
                      </div>
                      <div className="md:col-span-4">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          {t.categoryLabel}
                        </label>
                        <select
                          value={category}
                          onChange={(e) => setCategory(e.target.value as TestCategory)}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                        >
                          <option value="POSITIVE">POSITIVE</option>
                          <option value="NEGATIVE">NEGATIVE</option>
                          <option value="BOUNDARY">BOUNDARY</option>
                          <option value="STATEFUL">STATEFUL</option>
                          {import.meta.env.VITE_DISABLE_SECURITY_TESTS !== 'true' && <option value="SECURITY">SECURITY</option>}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {t.intentDescLabel}
                      </label>
                      <input
                        type="text"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                      />
                    </div>

                    <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded px-3 py-2">
                      <input
                        id="use-recipe"
                        type="checkbox"
                        checked={useRecipeSetup}
                        onChange={(e) => setUseRecipeSetup(e.target.checked)}
                      />
                      <label htmlFor="use-recipe" className="text-xs text-slate-700">
                        {t.inheritRecipeLabel} ({selectedTest.setupSteps.length})
                      </label>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
                      <div className="md:col-span-3">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          {t.httpMethodLabel}
                        </label>
                        <select
                          value={reqMethod}
                          onChange={(e) => setReqMethod(e.target.value as HttpMethod)}
                          className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                        >
                          {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
                            <option key={m} value={m}>{m}</option>
                          ))}
                        </select>
                      </div>
                      <div className="md:col-span-9">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          {t.templatedPathLabel} (<code>{'{{customerId}}'}</code>, <code>{'{{$randomUuid}}'}</code>)
                        </label>
                        <input
                          type="text"
                          value={reqPath}
                          onChange={(e) => setReqPath(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {t.requestBodyLabel}
                      </label>
                      <textarea
                        rows={4}
                        value={reqBodyStr}
                        onChange={(e) => setReqBodyStr(e.target.value)}
                        placeholder='{ "quantity": 2 }'
                        className="w-full p-2.5 text-xs font-mono border border-slate-300 rounded"
                      />
                    </div>

                    {/* Assertions Editor */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                          {t.assertionsHeading} ({assertions.length})
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setAssertions((prev) => [
                              ...prev,
                              {
                                id: `asrt_${Date.now()}`,
                                type: 'JSON_PATH_EXISTS',
                                target: '$.id',
                                description: 'Field exists',
                              },
                            ])
                          }
                          className="text-xs text-blue-600 hover:underline font-medium cursor-pointer"
                        >
                          {t.addAssertion}
                        </button>
                      </div>

                      {assertions.map((a, idx) => (
                        <div
                          key={a.id}
                          className="grid grid-cols-1 md:grid-cols-12 gap-1.5 items-center bg-slate-50 border border-slate-200 rounded p-2"
                        >
                          <select
                            aria-label="Assertion type"
                            value={a.type}
                            onChange={(e) => updateAssertion(idx, { type: e.target.value as AssertionType, expected: undefined, description: e.target.value })}
                            className="md:col-span-4 px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
                          >
                            {ASSERTION_TYPES.map((t) => (
                              <option key={t} value={t}>{t}</option>
                            ))}
                          </select>
                          <input
                            type="text"
                            placeholder="JSONPath (e.g. $.status)"
                            value={a.target ?? ''}
                            onChange={(e) => updateAssertion(idx, { target: e.target.value || undefined })}
                            className="md:col-span-3 px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
                          />
                          <input
                            type="text"
                            placeholder={ruleExamples[a.type] ?? 'Expected value'}
                            value={
                              typeof a.expected === 'object'
                                ? JSON.stringify(a.expected)
                                : String(a.expected ?? '')
                            }
                            onChange={(e) => {
                              const raw = e.target.value;
                              let parsed: unknown = raw;
                              if (/^-?\d+(\.\d+)?$/.test(raw)) parsed = Number(raw);
                              else if (raw.startsWith('[') || raw.startsWith('{')) {
                                try {
                                  parsed = JSON.parse(raw);
                                } catch {
                                  parsed = raw;
                                }
                              }
                              updateAssertion(idx, { expected: parsed });
                            }}
                            className="md:col-span-4 px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
                          />
                          <button
                            type="button"
                            aria-label="Remove assertion"
                            onClick={() => setAssertions((prev) => prev.filter((_, i) => i !== idx))}
                            className="md:col-span-1 text-rose-600 hover:bg-rose-100 p-1 rounded flex justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>

                    {/* 3-Zone Dependency Footprint Inspector */}
                    <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                        <Layers className="w-3.5 h-3.5 text-blue-600" />
                        <span>{t.footprintHeading}</span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-700 space-y-1">
                        <div>
                          <strong className="text-blue-800">{t.fpTarget}</strong>{' '}
                          {selectedTest.dependencyFootprint.targetTouchpoints.operationId} • fields=[
                          {selectedTest.dependencyFootprint.targetTouchpoints.sentFields.join(', ')}] • asserted=[
                          {(selectedTest.dependencyFootprint.targetTouchpoints.assertedResponseFields || []).join(', ')}]
                        </div>
                        <div>
                          <strong className="text-amber-800">{t.fpSetup}</strong>{' '}
                          {selectedTest.dependencyFootprint.setupTouchpoints.length === 0
                            ? 'none'
                            : selectedTest.dependencyFootprint.setupTouchpoints
                                .map((s) => `${s.operationId}(${s.sentFields.join(',')})`)
                                .join(' -> ')}
                        </div>
                        <div>
                          <strong className="text-slate-600">{t.fpTeardown}</strong>{' '}
                          {selectedTest.dependencyFootprint.teardownTouchpoints.length === 0
                            ? 'none'
                            : selectedTest.dependencyFootprint.teardownTouchpoints
                                .map((s) => s.operationId)
                                .join(', ')}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleSaveForm}
                      className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-md flex items-center gap-1.5 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {t.saveTestCase}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
