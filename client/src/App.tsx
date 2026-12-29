import React, { useState, useEffect, useCallback } from 'react';
import {
  Compass,
  ShieldCheck,
  Sparkles,
  Activity,
  GitCompare,
  Settings,
  X,
  Globe,
  CheckCircle2,
  AlertTriangle,
  KeyRound,
  Trash2,
} from 'lucide-react';
import { api, specLabel, type CleanSpec } from './api';
import { dict, type Lang } from './i18n';
import type {
  AiProvider,
  AiSettingsSummary,
  BaselineRecord,
  PrerequisiteRecipe,
  TestCase,
  TestResultRecord,
  TestRunRecord,
} from '../../shared/types';
import { ApiExplorer } from './components/ApiExplorer';
import { TestCaseStudio } from './components/TestCaseStudio';
import { ExecutionDashboard } from './components/ExecutionDashboard';
import { ChangeRegression } from './components/ChangeRegression';

type TabKey = 'EXPLORER' | 'STUDIO' | 'DASHBOARD' | 'REGRESSION';

export function App() {
  const [lang, setLang] = useState<Lang>(() => {
    const saved = localStorage.getItem('api-test-lang');
    return saved === 'vi' ? 'vi' : 'en';
  });
  const t = dict[lang];

  const [activeTab, setActiveTab] = useState<TabKey>('EXPLORER');
  const [specs, setSpecs] = useState<CleanSpec[]>([]);
  const [activeSpecId, setActiveSpecId] = useState<string>('');
  const [importUrlInput, setImportUrlInput] = useState<string>('');
  const [deleteCandidate, setDeleteCandidate] = useState<CleanSpec | null>(null);
  const [deletingSpec, setDeletingSpec] = useState(false);
  const [deleteSpecError, setDeleteSpecError] = useState('');

  const [recipes, setRecipes] = useState<PrerequisiteRecipe[]>([]);
  const [testCases, setTestCases] = useState<TestCase[]>([]);
  const [runs, setRuns] = useState<TestRunRecord[]>([]);
  const [activeRun, setActiveRun] = useState<TestRunRecord | null>(null);
  const [activeResults, setActiveResults] = useState<TestResultRecord[]>([]);
  const [baselines, setBaselines] = useState<BaselineRecord[]>([]);

  const [studioOpFilter, setStudioOpFilter] = useState<string | undefined>(undefined);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  // Zero-Cost Hybrid AI Pool Settings Modal
  const [showSettings, setShowSettings] = useState(false);
  const [aiStatus, setAiStatus] = useState<AiSettingsSummary>({
    hasApiKey: false,
    maskedKey: '',
    keyPoolSize: 0,
    model: 'gemini-3.5-flash-lite',
    provider: 'gemini',
    cacheEntriesCount: 0,
  });
  const [providerInput, setProviderInput] = useState<AiProvider>('gemini');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [changingKey, setChangingKey] = useState(false);
  const [modelInput, setModelInput] = useState('gemini-3.5-flash-lite');
  const [openAiBaseUrlInput, setOpenAiBaseUrlInput] = useState('');
  const [openAiKeyInput, setOpenAiKeyInput] = useState('');
  const [openAiModelInput, setOpenAiModelInput] = useState('llama-3.3-70b-versatile');
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [accessPassword, setAccessPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  const toggleLanguage = (next: Lang) => {
    setLang(next);
    localStorage.setItem('api-test-lang', next);
  };

  const activeSpec = specs.find((s) => s.id === activeSpecId) ?? null;

  const loadSpecData = useCallback(async (specId: string) => {
    if (!specId) return;
    const [rcpRes, tcRes, runRes, blRes] = await Promise.all([
      api.listRecipes(specId),
      api.listTests(specId),
      api.listRuns(specId),
      api.listBaselines(),
    ]);
    setRecipes(rcpRes.recipes);
    setTestCases(tcRes.testCases);
    setRuns(runRes.runs);
    setBaselines(blRes.baselines);

    if (runRes.runs.length > 0) {
      const detail = await api.getRun(runRes.runs[0].id);
      setActiveRun(detail.run);
      setActiveResults(detail.results);
    } else {
      setActiveRun(null);
      setActiveResults([]);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const auth = await api.getAuthSession();
        setAuthRequired(auth.required);
        setAuthenticated(auth.authenticated);
        if (auth.authenticated) {
          const [specRes, cfgRes, blRes] = await Promise.all([
            api.listSpecs(),
            api.getSettings(),
            api.listBaselines(),
          ]);
          setSpecs(specRes.specs);
          setAiStatus(cfgRes);
          setModelInput(cfgRes.model || 'gemini-3.5-flash-lite');
          setProviderInput(cfgRes.provider || 'gemini');
          setOpenAiBaseUrlInput(cfgRes.openAiBaseUrl || '');
          setOpenAiModelInput(cfgRes.openAiModel || 'llama-3.3-70b-versatile');
          setBaselines(blRes.baselines);
          if (specRes.specs.length > 0) {
            setActiveSpecId(specRes.specs[0].id);
            setImportUrlInput(specRes.specs[0].sourceUrl || '');
          }
        }
      } catch (err) {
        setAuthRequired(true);
        setAuthError(err instanceof Error ? err.message : String(err));
      } finally {
        setAuthChecking(false);
      }
    })();
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      await api.login(accessPassword);
      setAuthenticated(true);
      const [specRes, cfgRes, blRes] = await Promise.all([
        api.listSpecs(),
        api.getSettings(),
        api.listBaselines(),
      ]);
      setSpecs(specRes.specs);
      setAiStatus(cfgRes);
      setModelInput(cfgRes.model || 'gemini-3.5-flash-lite');
      setProviderInput(cfgRes.provider || 'gemini');
      setOpenAiBaseUrlInput(cfgRes.openAiBaseUrl || '');
      setOpenAiModelInput(cfgRes.openAiModel || 'llama-3.3-70b-versatile');
      setBaselines(blRes.baselines);
      if (specRes.specs.length > 0) {
        setActiveSpecId(specRes.specs[0].id);
        setImportUrlInput(specRes.specs[0].sourceUrl || '');
      }
      setAccessPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : String(err));
      setAuthenticated(false);
    }
  };

  useEffect(() => {
    if (activeSpecId) {
      loadSpecData(activeSpecId);
    }
  }, [activeSpecId, loadSpecData]);

  useEffect(() => {
    if (!deleteCandidate || deletingSpec) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDeleteCandidate(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteCandidate, deletingSpec]);

  const handleDeleteSpec = async () => {
    if (!deleteCandidate || deletingSpec) return;
    setDeletingSpec(true);
    setDeleteSpecError('');
    try {
      await api.deleteSpec(deleteCandidate.id);
      const remaining = specs.filter((spec) => spec.id !== deleteCandidate.id);
      const next = remaining[0];
      setSpecs(remaining);
      setBaselines((items) => items.filter((item) => item.specId !== deleteCandidate.id));
      setRecipes([]);
      setTestCases([]);
      setRuns([]);
      setActiveRun(null);
      setActiveResults([]);
      setActiveSpecId(next?.id ?? '');
      setImportUrlInput(next?.sourceUrl ?? '');
      setActiveTab('EXPLORER');
      setDeleteCandidate(null);
    } catch (err) {
      setDeleteSpecError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingSpec(false);
    }
  };

  const openSettingsModal = async () => {
    setSettingsError(null);
    const fresh = await api.getSettings();
    setAiStatus(fresh);
    setModelInput(fresh.model || 'gemini-3.5-flash-lite');
    setProviderInput(fresh.provider || 'gemini');
    setOpenAiBaseUrlInput(fresh.openAiBaseUrl || '');
    setOpenAiModelInput(fresh.openAiModel || 'llama-3.3-70b-versatile');
    setOpenAiKeyInput('');
    setApiKeyInput('');
    setChangingKey(fresh.keyPoolSize === 0);
    setShowSettings(true);
  };

  const handleExecuteSuite = async (
    targetBaseUrl?: string,
    operationIds?: string[],
    testCaseIds?: string[],
    overrideSpecId?: string,
  ) => {
    const specId = overrideSpecId || activeSpec?.id;
    const targetSpec = specs.find((s) => s.id === specId) || activeSpec;
    if (!specId) return;
    if (overrideSpecId && overrideSpecId !== activeSpecId) {
      setActiveSpecId(overrideSpecId);
    }
    setRunning(true);
    setRunError(null);
    setActiveTab('DASHBOARD');
    try {
      const res = await api.runTests(specId, {
        targetBaseUrl: targetBaseUrl || targetSpec?.baseUrl,
        operationIds,
        testCaseIds,
        engine: 'PLAYWRIGHT',
      });
      setRuns((prev) => [res.run, ...prev.filter((r) => r.id !== res.run.id)]);
      setActiveRun(res.run);
      setActiveResults(res.results);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleSelectRun = async (runId: string) => {
    const detail = await api.getRun(runId);
    setActiveRun(detail.run);
    setActiveResults(detail.results);
  };

  const handleClearRuns = async () => {
    if (!activeSpec) return 0;
    const result = await api.clearRuns(activeSpec.id);
    setRuns([]);
    setActiveRun(null);
    setActiveResults([]);
    return result.deletedRuns;
  };

  const handleSaveAiSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsError(null);
    const trimmedKey = apiKeyInput.trim();

    if (providerInput === 'gemini' && (aiStatus.keyPoolSize === 0 || changingKey) && !trimmedKey) {
      setSettingsError(t.aiKeyRequiredError);
      return;
    }

    try {
      const updated = await api.saveSettings({
        provider: providerInput,
        apiKeys: changingKey ? trimmedKey : undefined,
        model: modelInput,
        openAiBaseUrl: openAiBaseUrlInput,
        openAiApiKey: openAiKeyInput || undefined,
        openAiModel: openAiModelInput,
      });
      setAiStatus(updated);
      setApiKeyInput('');
      setOpenAiKeyInput('');
      setChangingKey(false);
      setShowSettings(false);
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleClearAiKey = async () => {
    setSettingsError(null);
    const updated = await api.saveSettings({ clearKey: true, model: modelInput });
    setAiStatus(updated);
    setApiKeyInput('');
    setChangingKey(true);
  };

  const handleClearAiCache = async () => {
    setSettingsError(null);
    const updated = await api.saveSettings({ clearCache: true });
    setAiStatus(updated);
  };

  const tabs: Array<{ key: TabKey; label: string; badge?: string | number; icon: React.ReactNode }> = [
    {
      key: 'EXPLORER',
      label: t.tabExplorer,
      badge: activeSpec ? activeSpec.operations.length : undefined,
      icon: <Compass className="w-4 h-4" />,
    },
    {
      key: 'STUDIO',
      label: t.tabStudio,
      badge: testCases.length || undefined,
      icon: <Sparkles className="w-4 h-4" />,
    },
    {
      key: 'DASHBOARD',
      label: t.tabDashboard,
      badge: activeRun ? `${activeRun.passed}/${activeRun.total}` : undefined,
      icon: <Activity className="w-4 h-4" />,
    },
    {
      key: 'REGRESSION',
      label: t.tabRegression,
      icon: <GitCompare className="w-4 h-4" />,
    },
  ];

  if (authChecking || (authRequired && !authenticated)) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-lg shadow-sm max-w-sm w-full p-6">
          <div className="w-9 h-9 rounded-md bg-blue-600 text-white flex items-center justify-center font-bold text-sm mb-4">AT</div>
          <h1 className="text-lg font-bold text-slate-900">{t.authTitle}</h1>
          <p className="text-sm text-slate-600 mt-2">{t.authPrompt}</p>
          {authChecking ? (
            <p className="text-xs text-slate-500 mt-5">{t.authLoading}</p>
          ) : (
            <form onSubmit={handleLogin} className="mt-5 space-y-3">
              <label htmlFor="team-access-password" className="block text-xs font-semibold text-slate-700">{t.authPassword}</label>
              <input
                id="team-access-password"
                type="password"
                autoComplete="current-password"
                required
                value={accessPassword}
                onChange={(e) => setAccessPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
              {authError && <div role="alert" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2">{authError}</div>}
              <button type="submit" className="w-full px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-md">{t.authSubmit}</button>
            </form>
          )}
          <p className="text-[11px] text-slate-500 mt-5">{t.authSharedNote}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Workbench Header */}
      <header className="bg-slate-900 text-white border-b border-slate-800">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <ShieldCheck aria-hidden="true" className="h-6 w-6 text-blue-300" />
            <h1 className="text-sm font-bold tracking-tight">{t.appTitle}</h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {specs.length > 0 && (
              <select
                aria-label="Active OpenAPI specification"
                value={activeSpecId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setActiveSpecId(nextId);
                  const chosen = specs.find((s) => s.id === nextId);
                  if (chosen?.sourceUrl) {
                    setImportUrlInput(chosen.sourceUrl);
                  }
                }}
                className="px-2.5 py-1.5 text-xs font-medium bg-slate-800 border border-slate-700 rounded-md text-slate-100"
              >
                {specs.map((s) => (
                  <option key={s.id} value={s.id}>
                    {specLabel(s)} ({s.operations.length})
                    {specs.some((other) => other.id !== s.id && specLabel(other) === specLabel(s))
                      ? ` · ${s.id.slice(-6)}` : ''}
                  </option>
                ))}
              </select>
            )}

            {activeSpec && (
              <button
                type="button"
                disabled={running}
                onClick={() => { setDeleteSpecError(''); setDeleteCandidate(activeSpec); }}
                className="inline-flex items-center gap-1.5 rounded-md border border-rose-700 bg-rose-950/60 px-2.5 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-900 disabled:opacity-50"
              >
                <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                {lang === 'vi' ? 'Xóa API' : 'Delete API'}
              </button>
            )}

            {activeSpec && (
              <span className="hidden md:inline-block px-2.5 py-1 text-xs font-mono bg-slate-800 border border-slate-700 rounded text-emerald-300">
                {activeSpec.baseUrl}
              </span>
            )}

            {/* EN / VI Bilingual Language Toggle */}
            <div
              role="group"
              aria-label="Language switcher"
              className="inline-flex items-center bg-slate-800 border border-slate-700 rounded-md p-0.5 text-xs"
            >
              <Globe className="w-3.5 h-3.5 text-slate-400 mx-1.5" />
              <button
                type="button"
                onClick={() => toggleLanguage('en')}
                className={`px-2 py-1 rounded font-semibold cursor-pointer ${
                  lang === 'en' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => toggleLanguage('vi')}
                className={`px-2 py-1 rounded font-semibold cursor-pointer ${
                  lang === 'vi' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                VI
              </button>
            </div>

            <button
              type="button"
              onClick={openSettingsModal}
              className={`px-3 py-1.5 text-xs font-medium border rounded-md flex items-center gap-1.5 cursor-pointer ${
                aiStatus.hasApiKey
                  ? 'bg-emerald-950/60 hover:bg-emerald-900/70 border-emerald-700 text-emerald-200'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>
                {aiStatus.hasApiKey
                  ? `${t.aiActivePrefix}: ${
                      aiStatus.provider === 'openai-compatible'
                        ? aiStatus.openAiModel || 'OpenAI-Compat'
                        : `${aiStatus.model}${aiStatus.keyPoolSize > 1 ? ` (${aiStatus.keyPoolSize} keys)` : ''}`
                    }`
                  : t.aiInactiveLabel}
              </span>
            </button>
          </div>
        </div>

        {/* 4 Mandatory Module Navigation Tabs */}
        <div className="max-w-7xl mx-auto px-4">
          <nav role="tablist" aria-label="Platform modules" className="flex overflow-x-auto gap-1">
            {tabs.map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  role="tab"
                  type="button"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.key)}
                  className={`px-4 py-2.5 text-xs font-semibold border-b-2 flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'border-blue-400 text-white bg-slate-800/70'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                  {tab.badge !== undefined && (
                    <span
                      className={`px-1.5 py-0.5 text-[10px] rounded-full font-mono ${
                        active ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-5">
        {activeTab === 'EXPLORER' && (
          <ApiExplorer
            lang={lang}
            activeSpec={activeSpec}
            recipes={recipes}
            testCases={testCases}
            urlInput={importUrlInput}
            onUrlInputChange={setImportUrlInput}
            onSpecImported={(spec, newRecipes) => {
              setSpecs((prev) => [spec, ...prev.filter((s) => s.id !== spec.id)]);
              setActiveSpecId(spec.id);
              setRecipes(newRecipes);
              setImportUrlInput(spec.sourceUrl || '');
            }}
            onSpecUpdated={(updated) => {
              setSpecs((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
            }}
            onRecipeUpdated={(updatedRecipe) => {
              setRecipes((prev) =>
                prev.map((r) => (r.id === updatedRecipe.id ? updatedRecipe : r)),
              );
              if (activeSpecId) {
                api.listTests(activeSpecId).then((r) => setTestCases(r.testCases));
              }
            }}
            onNavigateToStudio={(opId) => {
              setStudioOpFilter(opId || 'ALL');
              setActiveTab('STUDIO');
            }}
          />
        )}

        {activeTab === 'STUDIO' && (
          <TestCaseStudio
            lang={lang}
            activeSpec={activeSpec}
            testCases={testCases}
            initialOperationFilter={studioOpFilter}
            onTestsChanged={setTestCases}
            onRecipesChanged={setRecipes}
            onRunSubset={(ids) => handleExecuteSuite(activeSpec?.baseUrl, undefined, ids)}
          />
        )}

        {activeTab === 'DASHBOARD' && (
          <ExecutionDashboard
            lang={lang}
            activeSpec={activeSpec}
            runs={runs}
            activeRun={activeRun}
            activeResults={activeResults}
            running={running}
            runError={runError}
            onDismissRunError={() => setRunError(null)}
            onExecuteSuite={(url, opIds) => handleExecuteSuite(url, opIds)}
            onSelectRun={handleSelectRun}
            onClearRuns={handleClearRuns}
            onBaselineLocked={(bl) => setBaselines((prev) => [bl, ...prev])}
          />
        )}

        {activeTab === 'REGRESSION' && (
          <ChangeRegression
            lang={lang}
            specs={specs}
            baselines={baselines}
            onTestChanges={() => activeSpecId ? loadSpecData(activeSpecId) : Promise.resolve()}
          />
        )}
      </main>

      {deleteCandidate && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-spec-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-md space-y-4 rounded-lg border border-slate-200 bg-white p-5 text-slate-900 shadow-lg">
            <h2 id="delete-spec-title" className="text-lg font-bold">
              {lang === 'vi' ? 'Xóa đặc tả API?' : 'Delete API specification?'}
            </h2>
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm">
              <p className="font-semibold">{specLabel(deleteCandidate)}</p>
              <p className="mt-1 break-all font-mono text-xs text-slate-600">{deleteCandidate.id}</p>
              <p className="mt-1 text-xs text-slate-600">{new Date(deleteCandidate.importedAt).toLocaleString(lang)}</p>
            </div>
            <p className="text-sm text-rose-800">
              {lang === 'vi'
                ? 'Thao tác này xóa đặc tả, bài test, lịch sử chạy, mốc Baseline và các dự báo liên quan trong workspace dùng chung. Không thể hoàn tác.'
                : 'This deletes the specification, its tests, run history, baselines and related forecasts from the shared workspace. This cannot be undone.'}
            </p>
            {deleteSpecError && <p role="alert" className="text-sm text-rose-700">{deleteSpecError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" autoFocus disabled={deletingSpec} onClick={() => setDeleteCandidate(null)}
                className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50">
                {lang === 'vi' ? 'Hủy' : 'Cancel'}
              </button>
              <button type="button" disabled={deletingSpec} onClick={() => void handleDeleteSpec()}
                className="rounded-md bg-rose-700 px-3 py-2 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-50">
                {deletingSpec ? (lang === 'vi' ? 'Đang xóa…' : 'Deleting…') : (lang === 'vi' ? 'Xác nhận xóa API' : 'Confirm delete API')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Zero-Cost Hybrid AI Pool Settings Dialog */}
      {showSettings && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ai-settings-title"
          className="fixed inset-0 bg-slate-950/60 flex items-center justify-center p-4 z-50"
        >
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 id="ai-settings-title" className="text-sm font-bold text-slate-900">
                {t.aiModalTitle}
              </h2>
              <button
                type="button"
                aria-label="Close AI settings"
                onClick={() => setShowSettings(false)}
                className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Active Status Pill */}
            <div
              className={`text-xs px-3 py-2 rounded-md border flex items-center justify-between gap-2 ${
                aiStatus.hasApiKey
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <div className="flex items-center gap-2">
                {aiStatus.hasApiKey ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      <strong>{t.aiKeyActiveBadge}</strong> ({aiStatus.maskedKey} • {aiStatus.keyPoolSize} key
                      {aiStatus.keyPoolSize > 1 ? 's' : ''})
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>{t.aiKeyNoneBadge}</span>
                  </>
                )}
              </div>
              <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                Cache: {aiStatus.cacheEntriesCount ?? 0}
              </span>
            </div>

            <form onSubmit={handleSaveAiSettings} className="space-y-3">
              <p className="text-xs text-slate-600">
                {lang === 'vi'
                  ? 'Cấu hình AI dùng chung cho nhóm. Trên Render Free, bạn có thể cần nhập lại sau khi dịch vụ khởi động lại.'
                  : 'AI settings are shared with the group. On Render Free, you may need to enter them again after a restart.'}
              </p>
              <div>
                <label htmlFor="ai-provider" className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.aiProviderLabel}
                </label>
                <select
                  id="ai-provider"
                  value={providerInput}
                  onChange={(e) => setProviderInput(e.target.value as AiProvider)}
                  className="w-full px-3 py-1.5 text-xs font-medium border border-slate-300 rounded bg-white"
                >
                  <option value="gemini">Google Gemini Free-Tier Pool (Auto-Failover)</option>
                  <option value="openai-compatible">OpenAI-Compatible Local/Free (Ollama / Groq)</option>
                </select>
              </div>

              <div>
                <label htmlFor="gemini-model" className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.aiModelLabel} (<code>@google/genai</code>)
                </label>
                <select
                  id="gemini-model"
                  value={modelInput}
                  onChange={(e) => setModelInput(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                >
                  <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (High-Quota Free — Recommended)</option>
                  <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (High-Quota Free Backup)</option>
                  <option value="gemini-4-hydrogen">gemini-4-hydrogen (Balanced Free Tier)</option>
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="gemini-key" className="block text-xs font-semibold text-slate-700">
                    {t.aiKeyLabel}
                  </label>
                  {aiStatus.keyPoolSize > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setChangingKey((v) => !v);
                        setApiKeyInput('');
                        setSettingsError(null);
                      }}
                      className="text-xs text-blue-600 hover:underline font-medium flex items-center gap-1 cursor-pointer"
                    >
                      <KeyRound className="w-3 h-3" />
                      {changingKey ? t.aiCancelChangeBtn : t.aiChangeKeyBtn}
                    </button>
                  )}
                </div>

                {aiStatus.keyPoolSize > 0 && !changingKey ? (
                  <input
                    id="gemini-key"
                    type="text"
                    readOnly
                    value={`•••••••••••••••• (${aiStatus.maskedKey} • ${aiStatus.keyPoolSize} key pool)`}
                    className="w-full px-3 py-1.5 text-xs font-mono border border-emerald-300 bg-emerald-50/40 text-slate-700 rounded select-none"
                  />
                ) : (
                  <textarea
                    id="gemini-key"
                    rows={2}
                    autoComplete="off"
                    value={apiKeyInput}
                    onChange={(e) => {
                      setApiKeyInput(e.target.value);
                      if (settingsError) setSettingsError(null);
                    }}
                    placeholder="key_1, key_2, key_3 (paste 1 key or multiple free keys separated by commas)"
                    className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                )}

                <p className="text-[11px] text-slate-500 mt-1">{t.aiKeyHint}</p>
              </div>

              {/* Optional OpenAI-Compatible Zero-Cost Local/Free Fallback (Ollama / Groq) */}
              <div className="border border-slate-200 rounded-md p-3 bg-slate-50 space-y-2">
                <div className="text-xs font-semibold text-slate-800">{t.aiOpenAiSection}</div>
                <div className="grid grid-cols-1 gap-2">
                  <input
                    type="text"
                    value={openAiBaseUrlInput}
                    onChange={(e) => setOpenAiBaseUrlInput(e.target.value)}
                    placeholder="Base URL (e.g. http://localhost:11434/v1 or https://api.groq.com/openai/v1)"
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={openAiModelInput}
                      onChange={(e) => setOpenAiModelInput(e.target.value)}
                      placeholder="Model (e.g. qwen2.5-coder:7b)"
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                    />
                    <input
                      type="password"
                      value={openAiKeyInput}
                      onChange={(e) => setOpenAiKeyInput(e.target.value)}
                      placeholder={aiStatus.hasOpenAiKey ? '•••••• (saved)' : 'API Key (blank for Ollama)'}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                    />
                  </div>
                </div>
              </div>

              {settingsError && (
                <div
                  role="alert"
                  className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2"
                >
                  {settingsError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <div className="flex items-center gap-3">
                  {aiStatus.keyPoolSize > 0 && (
                    <button
                      type="button"
                      onClick={handleClearAiKey}
                      className="text-xs text-rose-600 hover:underline font-medium cursor-pointer"
                    >
                      {t.aiClearKeyBtn}
                    </button>
                  )}
                  {(aiStatus.cacheEntriesCount ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={handleClearAiCache}
                      className="text-xs text-slate-600 hover:text-slate-900 hover:underline font-medium flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      {t.aiClearCacheBtn}
                    </button>
                  )}
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setShowSettings(false)}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                  >
                    {t.cancel}
                  </button>
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded cursor-pointer"
                  >
                    {t.saveConfig}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
