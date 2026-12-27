import React, { useState, useEffect } from 'react';
import {
  Play,
  Lock,
  Download,
  CheckCircle2,
  XCircle,
  AlertOctagon,
  Activity,
  ExternalLink,
  Trash2,
} from 'lucide-react';
import { api, type CleanSpec } from '../api';
import { normalizeTargetBaseUrl } from '../../../shared/targetUrl';
import { dict, type Lang } from '../i18n';
import type {
  BaselineRecord,
  TestResultRecord,
  TestRunRecord,
  TestVerdict,
} from '../../../shared/types';

const VERDICT_STYLES: Record<TestVerdict, string> = {
  PASS: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  FAIL: 'bg-rose-100 text-rose-800 border-rose-200',
  SETUP_ERROR: 'bg-amber-100 text-amber-800 border-amber-200',
  INTENTIONAL_INCOMPATIBILITY: 'bg-blue-100 text-blue-800 border-blue-200',
};

interface Props {
  lang: Lang;
  activeSpec: CleanSpec | null;
  runs: TestRunRecord[];
  activeRun: TestRunRecord | null;
  activeResults: TestResultRecord[];
  running: boolean;
  runError: string | null;
  onDismissRunError: () => void;
  onExecuteSuite: (targetBaseUrl: string, operationIds?: string[]) => void;
  onSelectRun: (runId: string) => void;
  onClearRuns: () => Promise<number>;
  onBaselineLocked: (baseline: BaselineRecord) => void;
}

export function ExecutionDashboard({
  lang,
  activeSpec,
  runs,
  activeRun,
  activeResults,
  running,
  runError,
  onDismissRunError,
  onExecuteSuite,
  onSelectRun,
  onClearRuns,
  onBaselineLocked,
}: Props) {
  const t = dict[lang];
  const [targetUrl, setTargetUrl] = useState('');
  const [opFilter, setOpFilter] = useState('ALL');
  const [verdictFilter, setVerdictFilter] = useState<'ALL' | TestVerdict>('ALL');
  const [selectedResultId, setSelectedResultId] = useState<string | null>(null);

  const [showLockModal, setShowLockModal] = useState(false);
  const [baselineName, setBaselineName] = useState('');
  const [baselineNotes, setBaselineNotes] = useState('');
  const [lockMsg, setLockMsg] = useState<string | null>(null);
  const [clearingRuns, setClearingRuns] = useState(false);
  const [runHistoryMsg, setRunHistoryMsg] = useState<string | null>(null);
  const [targetError, setTargetError] = useState<string | null>(null);

  useEffect(() => {
    if (activeSpec) {
      setTargetUrl(activeSpec.baseUrl);
      setTargetError(null);
    }
  }, [activeSpec?.id, activeSpec?.baseUrl]);

  useEffect(() => {
    if (
      activeResults.length > 0 &&
      (!selectedResultId || !activeResults.some((r) => r.id === selectedResultId))
    ) {
      setSelectedResultId(activeResults[0].id);
    }
  }, [activeResults, selectedResultId]);

  if (!activeSpec) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-sm text-slate-600">
        {t.dashNeedSpec}
      </div>
    );
  }

  const targetChanged = targetUrl.trim().replace(/\/+$/, '') !== activeSpec.baseUrl.replace(/\/+$/, '');
  const handleLockBaseline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRun) return;
    try {
      const res = await api.lockBaseline({
        specId: activeSpec.id,
        runId: activeRun.id,
        name: baselineName.trim() || t.defaultBaselineName,
        notes: baselineNotes,
      });
      onBaselineLocked(res.baseline);
      setShowLockModal(false);
      setLockMsg(t.baselineSaved);
    } catch (err) {
      setLockMsg(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleClearRuns = async () => {
    if (runs.length === 0 || running || clearingRuns) return;
    const confirmed = window.confirm(
      t.clearRunsConfirm
        .replace('{count}', String(runs.length))
        .replace('{spec}', activeSpec.title),
    );
    if (!confirmed) return;

    setClearingRuns(true);
    setRunHistoryMsg(null);
    try {
      const deletedRuns = await onClearRuns();
      setRunHistoryMsg(t.runsCleared.replace('{count}', String(deletedRuns)));
    } catch (err) {
      setRunHistoryMsg(`${t.clearRunsError}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setClearingRuns(false);
    }
  };

  const filteredResults = activeResults.filter((r) => {
    if (opFilter !== 'ALL' && r.operationId !== opFilter) return false;
    if (verdictFilter !== 'ALL' && r.verdict !== verdictFilter) return false;
    return true;
  });

  const selectedResult = activeResults.find((r) => r.id === selectedResultId) ?? null;
  const cov = activeRun?.coverage;

  return (
    <div className="space-y-4">
      {/* Execution Control Bar */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <label htmlFor="exec-target-url" className="text-xs font-semibold text-slate-700">
              {t.liveTargetUrl}
            </label>
            <input
              id="exec-target-url"
              type="url"
              value={targetUrl}
              onChange={(e) => {
                setTargetUrl(e.target.value);
                setTargetError(null);
                onDismissRunError();
              }}
              aria-invalid={Boolean(targetError)}
              placeholder="https://example.com"
              className="px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md min-w-[250px]"
            />

            <select
              aria-label="Filter operation to execute"
              value={opFilter}
              onChange={(e) => setOpFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="ALL">{t.allOperations} ({activeSpec.operations.length})</option>
              {activeSpec.operations.map((op) => (
                <option key={op.operationId} value={op.operationId}>
                  {op.method} {op.path}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={running || !targetUrl.trim()}
              onClick={() => {
                let normalized: string;
                try {
                  normalized = normalizeTargetBaseUrl(targetUrl);
                } catch {
                  setTargetError(lang === 'vi'
                    ? 'Nhập địa chỉ API bắt đầu bằng https:// hoặc http://. Ví dụ https://api-studio-live.onrender.com. ST04-V1 là nhãn phiên bản.'
                    : 'Enter an API base URL starting with https:// or http://. ST04-V1 is a version label.');
                  return;
                }
                setTargetError(null);
                if (targetChanged && !window.confirm(lang === 'vi'
                  ? `Đích chạy khác đặc tả (${activeSpec.baseUrl}). Kiểm tra máy chủ và tiền tố đường dẫn trước khi chạy trên ${targetUrl}.`
                  : `The target differs from the specification (${activeSpec.baseUrl}). Check the host and path prefix before running against ${targetUrl}.`)) return;
                onExecuteSuite(normalized, opFilter === 'ALL' ? undefined : [opFilter]);
              }}
              className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {running
                ? t.runningLive
                : opFilter === 'ALL'
                  ? t.runFullSuite
                  : `Run ${opFilter}`}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {runs.length > 0 && (
              <>
                <select
                  aria-label="Select historical test run"
                  value={activeRun?.id || ''}
                  onChange={(e) => onSelectRun(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                >
                  {runs.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.id} • {r.passed}/{r.total} PASS ({new Date(r.finishedAt).toLocaleTimeString()})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={running || clearingRuns}
                  onClick={handleClearRuns}
                  title={t.clearRunsHint}
                  className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 border border-rose-200 text-rose-700 text-xs font-semibold rounded-md flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {clearingRuns ? t.clearingRunsBtn : t.clearRunsBtn}
                </button>
              </>
            )}

            {activeRun && (
              <button
                type="button"
                onClick={() => setShowLockModal((v) => !v)}
                className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-md flex items-center gap-1.5 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                {t.lockBaselineBtn}
              </button>
            )}
          </div>
        </div>

        {(targetError || runError) && (
          <div role="alert" className="text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded px-3 py-2">
            {targetError || runError}
          </div>
        )}

        {runHistoryMsg && (
          <div role="status" className="text-xs bg-slate-50 border border-slate-200 text-slate-700 rounded px-3 py-2">
            {runHistoryMsg}
          </div>
        )}

        {/* Report Export Bar */}
        {activeRun && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
            <div className="text-slate-500 flex flex-wrap items-center gap-1.5">
              <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-indigo-100 text-indigo-800 border border-indigo-200">
                {activeRun.executionEngine === 'PLAYWRIGHT' ? '@playwright/test' : 'In-Process'}
              </span>
              <span>
                Run <code className="text-slate-800">{activeRun.id}</code> &bull;{' '}
                <code className="text-slate-800">{activeRun.targetBaseUrl}</code> &bull; {t.observedHttpCodes}
              </span>
              {cov?.observedStatusCodes.map((code) => (
                <span
                  key={code}
                  className="inline-block px-1.5 py-0.5 font-mono text-[11px] bg-slate-100 border border-slate-200 rounded text-slate-800"
                >
                  {code}
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-slate-500 font-medium">{t.exportEvidence}</span>
              {activeRun.playwrightReportAvailable && (
                <a
                  href={`/api/runs/${activeRun.id}/playwright-report/index.html`}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-semibold rounded flex items-center gap-1 text-[11px]"
                >
                  <ExternalLink className="w-3 h-3" />
                  {t.openPlaywrightReport}
                </a>
              )}
              <a
                href={`/api/specs/${activeSpec.id}/playwright/export`}
                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold rounded flex items-center gap-1 text-[11px]"
              >
                <Download className="w-3 h-3" />
                Playwright (.zip)
              </a>
              {(['xlsx', 'html', 'json', 'csv', 'md'] as const).map((fmt) => (
                <a
                  key={fmt}
                  href={`/api/runs/${activeRun.id}/export/${fmt}?lang=${lang}`}
                  title={
                    fmt === 'xlsx'
                      ? lang === 'vi'
                        ? 'Tải Excel 3 sheet có định dạng (Tổng Quan, Độ Phủ API, Chi Tiết Test)'
                        : 'Download formatted 3-sheet Excel workbook (Summary, API Coverage, Test Details)'
                      : undefined
                  }
                  className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold uppercase rounded flex items-center gap-1 text-[11px]"
                >
                  <Download className="w-3 h-3" />
                  {fmt === 'xlsx' ? 'EXCEL' : fmt}
                </a>
              ))}
            </div>
          </div>
        )}

        {lockMsg && (
          <div className="text-xs bg-blue-50 border border-blue-200 text-blue-900 rounded px-3 py-2">
            {lockMsg}
          </div>
        )}

        {showLockModal && activeRun && (
          <form
            onSubmit={handleLockBaseline}
            className="bg-slate-50 border border-slate-300 rounded-md p-3 space-y-2"
          >
            <div className="text-xs font-bold text-slate-900">{t.freezeTitle}</div>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
              <input
                type="text"
                value={baselineName}
                placeholder={t.defaultBaselineName}
                onChange={(e) => setBaselineName(e.target.value)}
                className="md:col-span-4 px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
              />
              <input
                type="text"
                value={baselineNotes}
                onChange={(e) => setBaselineNotes(e.target.value)}
                placeholder="Notes..."
                className="md:col-span-6 px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
              />
              <button
                type="submit"
                className="md:col-span-2 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded cursor-pointer"
              >
                {t.confirmFreeze}
              </button>
            </div>
          </form>
        )}
      </section>

      {!activeRun || !cov ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
          <Activity className="w-9 h-9 text-slate-400 mx-auto mb-2" />
          <h3 className="text-sm font-semibold text-slate-900">{t.noRunsTitle}</h3>
          <p className="text-xs text-slate-500 mt-1">{t.noRunsDesc}</p>
        </div>
      ) : (
        <>
          {/* 5 KPI Summary Cards */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-[11px] font-semibold uppercase text-slate-500">{t.kpiTotal}</div>
              <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{activeRun.total}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                POS:{cov.categoryCounts.POSITIVE ?? 0} • NEG:{cov.categoryCounts.NEGATIVE ?? 0} • BND:{cov.categoryCounts.BOUNDARY ?? 0}
                {((cov.categoryCounts.STATEFUL ?? 0) > 0 || (cov.categoryCounts.SECURITY ?? 0) > 0) &&
                  ` • STF:${cov.categoryCounts.STATEFUL ?? 0} • SEC:${cov.categoryCounts.SECURITY ?? 0}`}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-[11px] font-semibold uppercase text-slate-500">{t.kpiPassed}</div>
              <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
                {activeRun.passed} <span className="text-sm font-semibold">({cov.passRatePct}%)</span>
              </div>
              <div className="text-[11px] text-emerald-700 mt-0.5">{t.kpiPassedSub}</div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-[11px] font-semibold uppercase text-slate-500">{t.kpiFailed}</div>
              <div className="text-2xl font-bold text-rose-700 mt-1 tabular-nums">{activeRun.failed}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">{t.kpiFailedSub}</div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-[11px] font-semibold uppercase text-slate-500">{t.kpiSetupErr}</div>
              <div className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">{activeRun.setupErrors}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {t.kpiExecRate} <strong>{cov.executableTestRatePct}%</strong>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-[11px] font-semibold uppercase text-slate-500">{t.kpiCoverage}</div>
              <div className="text-2xl font-bold text-blue-700 mt-1 tabular-nums">
                {cov.testedOperationsCount}/{cov.totalOperationsInSpec}{' '}
                <span className="text-sm font-semibold">({cov.operationCoveragePct}%)</span>
              </div>
              <div className="w-full bg-slate-100 h-1.5 rounded-full mt-1.5 overflow-hidden">
                <div
                  className="bg-blue-600 h-full"
                  style={{ width: `${Math.min(100, cov.operationCoveragePct)}%` }}
                />
              </div>
            </div>
          </div>

          {/* Per-Operation Coverage Matrix */}
          <details className="bg-white border border-slate-200 rounded-lg p-4">
            <summary className="text-xs font-semibold uppercase tracking-wider text-slate-800 cursor-pointer">
              {t.coverageMatrixSummary} ({cov.testedOperationsCount}/{cov.totalOperationsInSpec} {t.endpointsExercised})
            </summary>
            <div className="overflow-x-auto mt-3">
              <table className="w-full text-xs border border-slate-200">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-1.5 text-left">Method</th>
                    <th className="px-3 py-1.5 text-left">Endpoint Path</th>
                    <th className="px-3 py-1.5 text-left">Operation ID</th>
                    <th className="px-3 py-1.5 text-center">Tests</th>
                    <th className="px-3 py-1.5 text-center">PASS</th>
                    <th className="px-3 py-1.5 text-center">FAIL</th>
                    <th className="px-3 py-1.5 text-center">SETUP_ERROR</th>
                    <th className="px-3 py-1.5 text-left">Observed HTTP Statuses</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cov.operationsBreakdown.map((op) => (
                    <tr key={op.operationId}>
                      <td className="px-3 py-1.5 font-mono font-bold">{op.method}</td>
                      <td className="px-3 py-1.5 font-mono">{op.path}</td>
                      <td className="px-3 py-1.5 font-mono text-slate-600">{op.operationId}</td>
                      <td className="px-3 py-1.5 text-center font-semibold">{op.totalTests}</td>
                      <td className="px-3 py-1.5 text-center text-emerald-700 font-bold">{op.passed}</td>
                      <td className="px-3 py-1.5 text-center text-rose-700 font-bold">{op.failed}</td>
                      <td className="px-3 py-1.5 text-center text-amber-700 font-bold">{op.setupErrors}</td>
                      <td className="px-3 py-1.5 font-mono text-[11px]">
                        {op.observedStatuses.join(', ') || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>

          {/* Split Results & Step-by-Step Evidence Inspector */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <aside className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
              <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase text-slate-600">
                  {t.resultsHeading} ({filteredResults.length})
                </span>
                <div className="flex gap-1">
                  {(['ALL', 'PASS', 'FAIL', 'SETUP_ERROR'] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setVerdictFilter(v)}
                      className={`px-2 py-0.5 text-[10px] font-bold rounded cursor-pointer ${
                        verdictFilter === v
                          ? 'bg-slate-900 text-white'
                          : 'bg-white border border-slate-200 text-slate-600'
                      }`}
                    >
                      {v}
                    </button>
                  ))}
                </div>
              </div>

              <ul role="list" className="divide-y divide-slate-100 max-h-[640px] overflow-y-auto">
                {filteredResults.map((res) => {
                  const isSelected = res.id === selectedResultId;
                  return (
                    <li key={res.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedResultId(res.id)}
                        className={`w-full text-left px-3 py-2.5 cursor-pointer ${
                          isSelected ? 'bg-blue-50/80 border-l-4 border-blue-600' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <code className="text-[11px] font-bold text-slate-900">{res.stableId}</code>
                          <span
                            className={`px-2 py-0.5 text-[10px] font-bold rounded border inline-flex items-center gap-1 ${VERDICT_STYLES[res.verdict]}`}
                          >
                            {res.verdict === 'PASS' && <CheckCircle2 className="w-3 h-3" />}
                            {res.verdict === 'FAIL' && <XCircle className="w-3 h-3" />}
                            {res.verdict === 'SETUP_ERROR' && <AlertOctagon className="w-3 h-3" />}
                            {res.verdict}
                          </span>
                        </div>
                        <div className="text-xs font-medium text-slate-800 mt-0.5 truncate">{res.title}</div>
                        <div className="text-[11px] text-slate-500 flex justify-between mt-0.5 font-mono">
                          <span>HTTP {res.targetTrace?.response?.status ?? 'ERR'}</span>
                          <span>{res.totalLatencyMs} ms</span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </aside>

            {/* Right Deep Evidence Inspector */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-4 space-y-4 max-h-[700px] overflow-y-auto">
              {selectedResult && (
                <>
                  <div className="border-b border-slate-200 pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <code className="text-xs font-bold bg-slate-100 px-2 py-0.5 rounded">
                        {selectedResult.stableId}
                      </code>
                      <span
                        className={`px-2.5 py-0.5 text-xs font-bold rounded border ${VERDICT_STYLES[selectedResult.verdict]}`}
                      >
                        {selectedResult.verdict} • {selectedResult.totalLatencyMs} ms
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 mt-1.5">{selectedResult.title}</h3>
                    {selectedResult.failureReason && (
                      <div className="mt-2 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded px-3 py-2">
                        <strong>{t.reasonLabel}</strong> {selectedResult.failureReason}
                      </div>
                    )}
                  </div>

                  {/* Dynamically Captured Variables */}
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                      {t.runVarsHeading}
                    </h4>
                    <pre className="text-[11px] bg-slate-50 border border-slate-200 rounded p-2.5 overflow-x-auto text-slate-800">
                      {JSON.stringify(selectedResult.resolvedVariables, null, 2)}
                    </pre>
                  </div>

                  {/* Setup Steps Trace */}
                  {selectedResult.setupTrace.length > 0 && (
                    <div className="space-y-1.5">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                        {t.setupStepsHeading} ({selectedResult.setupTrace.length})
                      </h4>
                      {selectedResult.setupTrace.map((st, idx) => (
                        <details
                          key={st.stepId}
                          className="border border-slate-200 rounded bg-slate-50 px-3 py-2 text-xs"
                        >
                          <summary className="cursor-pointer font-mono flex justify-between items-center">
                            <span>
                              #{idx + 1} {st.resolvedRequest.method} {st.resolvedRequest.url}
                            </span>
                            <span className={st.success ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                              HTTP {st.response?.status ?? 'ERR'} ({st.latencyMs}ms)
                            </span>
                          </summary>
                          <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-2">
                            <pre className="bg-slate-900 text-slate-100 p-2 rounded text-[11px] overflow-x-auto">
                              {JSON.stringify(st.resolvedRequest.body ?? null, null, 2)}
                            </pre>
                            <pre className="bg-slate-900 text-emerald-200 p-2 rounded text-[11px] overflow-x-auto">
                              {JSON.stringify(st.response?.body ?? st.error, null, 2)}
                            </pre>
                          </div>
                        </details>
                      ))}
                    </div>
                  )}

                  {/* Target Request & Response */}
                  {selectedResult.targetTrace && (
                    <div className="space-y-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                        {t.targetHttpHeading} ({selectedResult.targetTrace.latencyMs} ms)
                      </h4>
                      <div className="text-xs font-mono bg-slate-100 px-3 py-1.5 rounded border border-slate-200">
                        {selectedResult.targetTrace.resolvedRequest.method}{' '}
                        {selectedResult.targetTrace.resolvedRequest.url} &rarr;{' '}
                        <strong>HTTP {selectedResult.targetTrace.response?.status ?? 'ERR'}</strong>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        <div>
                          <div className="text-[11px] font-semibold text-slate-500 mb-1">{t.sentPayload}</div>
                          <pre className="bg-slate-900 text-slate-100 p-2.5 rounded text-[11px] overflow-x-auto max-h-56">
                            {JSON.stringify(selectedResult.targetTrace.resolvedRequest.body ?? null, null, 2)}
                          </pre>
                        </div>
                        <div>
                          <div className="text-[11px] font-semibold text-slate-500 mb-1">{t.receivedBody}</div>
                          <pre className="bg-slate-900 text-emerald-200 p-2.5 rounded text-[11px] overflow-x-auto max-h-56">
                            {JSON.stringify(selectedResult.targetTrace.response?.body ?? null, null, 2)}
                          </pre>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Assertions Evaluation */}
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                      {t.assertionOutcomesHeading} ({selectedResult.assertionOutcomes.length})
                    </h4>
                    <ul className="space-y-1 text-xs">
                      {selectedResult.assertionOutcomes.map((ao) => (
                        <li
                          key={ao.assertionId}
                          className={`px-3 py-1.5 rounded border flex items-center justify-between gap-2 ${
                            ao.passed
                              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                              : 'bg-rose-50 border-rose-200 text-rose-900'
                          }`}
                        >
                          <span className="font-medium">{ao.description}</span>
                          <span className="font-mono text-[11px]">{ao.message}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Teardown Cleanup Trace */}
                  {selectedResult.teardownTrace.length > 0 && (
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                        {t.teardownTraceHeading}
                      </h4>
                      {selectedResult.teardownTrace.map((td) => (
                        <div
                          key={td.stepId}
                          className="text-xs font-mono bg-amber-50 border border-amber-200 rounded px-3 py-1.5 flex justify-between"
                        >
                          <span>
                            {td.resolvedRequest.method} {td.resolvedRequest.url}
                          </span>
                          <span className="font-bold text-amber-900">
                            HTTP {td.response?.status ?? 'ERR'} ({td.latencyMs}ms)
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
