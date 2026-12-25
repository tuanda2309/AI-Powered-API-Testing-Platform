import React from 'react';
import { Lock, Download, GitCompare, ShieldCheck } from 'lucide-react';
import { dict, type Lang } from '../i18n';
import type { BaselineRecord } from '../../../shared/types';

interface Props {
  lang: Lang;
  baselines: BaselineRecord[];
}

export function ChangeRegression({ lang, baselines }: Props) {
  const t = dict[lang];

  return (
    <div className="space-y-4">
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-slate-800" />
            <h2 className="text-sm font-semibold text-slate-900">{t.baselinesHeading}</h2>
          </div>
          <span className="px-2.5 py-0.5 text-xs font-semibold bg-emerald-100 text-emerald-800 rounded-full">
            {t.part1ReadyPill}
          </span>
        </div>

        {baselines.length === 0 ? (
          <div className="bg-slate-50 border border-slate-200 rounded-md p-6 text-center text-xs text-slate-600">
            {t.noBaselinesDesc}
          </div>
        ) : (
          <div className="space-y-3">
            {baselines.map((bl) => {
              const tests = bl.snapshot.testCases || [];
              const aiCount = tests.filter((tc) => tc.source === 'AI' || tc.source === 'HYBRID').length;
              const schemaCount = tests.filter((tc) => tc.source === 'SCHEMA').length;
              const withTransitive = tests.filter(
                (tc) => tc.dependencyFootprint?.setupTouchpoints?.length > 0,
              ).length;
              const cov = bl.snapshot.run.coverage;

              return (
                <div
                  key={bl.id}
                  className="border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4 bg-slate-50/60"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 text-[11px] font-bold bg-slate-900 text-white rounded">
                        {bl.versionLabel}
                      </span>
                      <h3 className="text-sm font-bold text-slate-900">{bl.name}</h3>
                      <code className="text-xs text-slate-500">({bl.id})</code>
                    </div>
                    {bl.notes && <p className="text-xs text-slate-600">{bl.notes}</p>}
                    <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1 pt-1">
                      <span>
                        <strong>{t.lockedAt}</strong> {new Date(bl.lockedAt).toLocaleString()}
                      </span>
                      <span>
                        <strong>{t.suiteSize}</strong> {tests.length} (Schema: {schemaCount} &bull; AI: {aiCount} &bull; {withTransitive} setup footprints)
                      </span>
                      <span>
                        <strong>{t.executionStat}</strong> {bl.snapshot.run.passed}/{bl.snapshot.run.total} PASS
                      </span>
                      <span>
                        <strong>{t.apiCoverageStat}</strong> {cov.testedOperationsCount}/{cov.totalOperationsInSpec} (
                        {cov.operationCoveragePct}%)
                      </span>
                    </div>
                  </div>

                  <a
                    href={`/api/baselines/${bl.id}/export`}
                    className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-md flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {t.downloadBaselineJson}
                  </a>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Part 02 Extension Blueprint Panel */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="flex items-center gap-2">
          <GitCompare className="w-4 h-4 text-blue-600" />
          <h2 className="text-sm font-semibold text-slate-900">{t.part2Heading}</h2>
        </div>
        <div className="text-xs bg-blue-50 border border-blue-200 text-blue-900 rounded-md px-3 py-2">
          {t.part2ScopeNotice}
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">{t.part2Intro}</p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="border border-slate-200 rounded-md p-3 bg-slate-50">
            <div className="font-semibold text-slate-900 flex items-center gap-1.5 mb-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              {t.hook1Title}
            </div>
            <p className="text-slate-600">{t.hook1Desc}</p>
          </div>

          <div className="border border-slate-200 rounded-md p-3 bg-slate-50">
            <div className="font-semibold text-slate-900 flex items-center gap-1.5 mb-1">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
              {t.hook2Title}
            </div>
            <p className="text-slate-600">{t.hook2Desc}</p>
          </div>

          <div className="border border-slate-200 rounded-md p-3 bg-slate-50">
            <div className="font-semibold text-slate-900 flex items-center gap-1.5 mb-1">
              <ShieldCheck className="w-3.5 h-3.5 text-amber-600" />
              {t.hook3Title}
            </div>
            <p className="text-slate-600">{t.hook3Desc}</p>
          </div>
        </div>
      </section>
    </div>
  );
}
