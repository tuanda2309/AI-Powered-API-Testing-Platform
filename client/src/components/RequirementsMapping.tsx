import { useEffect, useMemo, useState } from 'react';
import { Check, FileText, Link2, LoaderCircle, Sparkles, Upload } from 'lucide-react';
import { api, type CleanSpec } from '../api';
import type { SrsRequirement, TestCase } from '../../../shared/types';
import type { Lang } from '../i18n';

interface Props {
  spec: CleanSpec | null;
  testCases: TestCase[];
  lang: Lang;
}

const labels = {
  en: {
    heading: 'SRS ↔ Swagger: requirement-to-API traceability', noSpec: 'Import Swagger first, then paste SRS requirements to map them.',
    help: 'Paste plain text or Markdown SRS. Use IDs such as FR-001 or REQ-002; without IDs, each bullet becomes a requirement. Keyword matches are suggestions only; the team confirms each link.',
    placeholder: 'FR-001: A user can log in with email and password.\nFR-002: A user can view the product list.',
    choose: 'Choose .txt/.md file', import: 'Import requirements', mapped: 'SRS requirements linked to APIs',
    unmapped: 'APIs without a linked requirement', addSuggestions: 'Add keyword suggestions', suggested: 'Suggested',
    review: 'review before confirming.', linked: 'Saved links', noSuggestion: 'No keyword suggestion found; map APIs manually.',
    imported: (count: number) => `Imported ${count} requirements. Existing mappings were kept.`,
    summary: (mapped: number, total: number) => `${mapped}/${total} requirements linked`,
    linkedTests: (count: number) => `${count} test cases belong to these APIs`,
  },
  vi: {
    heading: 'SRS ↔ Swagger: truy vết yêu cầu với API', noSpec: 'Import Swagger trước, sau đó dán yêu cầu SRS để đối chiếu.',
    help: 'Dán nội dung SRS dạng văn bản hoặc Markdown. Dùng mã như FR-001, REQ-002; nếu chưa có mã, mỗi dòng gạch đầu dòng được xem là một yêu cầu. Gợi ý từ khóa cần được nhóm xác nhận.',
    placeholder: 'FR-001: Người dùng có thể đăng nhập bằng email và mật khẩu.\nFR-002: Người dùng có thể xem danh sách sản phẩm.',
    choose: 'Chọn file .txt/.md', import: 'Nhập yêu cầu', mapped: 'Yêu cầu SRS đã nối API',
    unmapped: 'API chưa được nối với yêu cầu', addSuggestions: 'Thêm gợi ý từ khóa', suggested: 'Gợi ý',
    review: 'hãy kiểm tra trước khi chốt.', linked: 'Đã lưu liên kết', noSuggestion: 'Chưa có gợi ý từ khóa; có thể nối API bằng tay.',
    imported: (count: number) => `Đã nhập ${count} yêu cầu. Các liên kết đã lưu vẫn được giữ lại.`,
    summary: (mapped: number, total: number) => `${mapped}/${total} yêu cầu đã nối API`,
    linkedTests: (count: number) => `${count} test case thuộc các API đã nối`,
  },
} as const;

const stopWords = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'user', 'system', 'must',
  'shall', 'should', 'can', 'api', 'when', 'then', 'into', 'each', 'all',
  'của', 'và', 'cho', 'khi', 'phải', 'được', 'người', 'dùng', 'hệ', 'thống', 'api', 'một',
]);

function tokens(value: string): Set<string> {
  return new Set(value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/).filter((word) => word.length > 2 && !stopWords.has(word)));
}

function suggestOperations(requirement: SrsRequirement, spec: CleanSpec): string[] {
  const requirementTokens = tokens(`${requirement.requirementKey} ${requirement.title} ${requirement.description}`);
  const ranked = spec.operations.map((operation) => {
    const operationTokens = tokens([
      operation.operationId, operation.path, operation.summary, operation.description,
      ...operation.bodyFields.map((field) => `${field.name} ${field.description || ''}`),
      ...operation.queryParams.map((field) => `${field.name} ${field.description || ''}`),
    ].join(' '));
    const overlap = [...requirementTokens].filter((word) => operationTokens.has(word)).length;
    const score = overlap / Math.max(1, Math.min(requirementTokens.size, 5));
    return { id: operation.operationId, score, overlap };
  }).filter((item) => item.overlap > 0).sort((a, b) => b.score - a.score);
  if (!ranked.length) return [];
  const topScore = ranked[0].score;
  return ranked.filter((item) => item.score >= Math.max(0.2, topScore * 0.7)).slice(0, 4).map((item) => item.id);
}

export function RequirementsMapping({ spec, testCases, lang }: Props) {
  const t = labels[lang];
  const [requirements, setRequirements] = useState<SrsRequirement[]>([]);
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let alive = true;
    if (!spec) {
      setRequirements([]);
      return;
    }
    void api.listSrsRequirements(spec.id).then((result) => {
      if (alive) setRequirements(result.requirements);
    }).catch((err) => {
      if (alive) setError(err instanceof Error ? err.message : String(err));
    });
    return () => { alive = false; };
  }, [spec?.id]);

  const mappedCount = requirements.filter((item) => item.mappedOperationIds.length > 0).length;
  const mappedOperations = useMemo(
    () => new Set(requirements.flatMap((item) => item.mappedOperationIds)),
    [requirements],
  );
  const unmappedOperations = (spec?.operations ?? []).filter((item) => !mappedOperations.has(item.operationId));

  const importRequirements = async () => {
    if (!spec || !content.trim()) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api.importSrsRequirements(spec.id, content);
      setRequirements(result.requirements);
      setMessage(t.imported(result.importedCount));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const saveMapping = async (requirement: SrsRequirement, operationIds: string[]) => {
    if (!spec) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.updateRequirementMapping(spec.id, requirement.id, operationIds);
      setRequirements((rows) => rows.map((row) => row.id === requirement.id ? result.requirement : row));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="bg-white border border-slate-200 rounded-lg">
      <summary className="p-4 cursor-pointer list-none flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <FileText className="w-4 h-4 text-blue-600" />
          {t.heading}
        </span>
        {spec && <span className="text-xs text-slate-500">{t.summary(mappedCount, requirements.length)}</span>}
      </summary>
      {!spec ? (
        <p className="px-4 pb-4 text-xs text-slate-500">{t.noSpec}</p>
      ) : (
        <div className="border-t border-slate-200 p-4 space-y-4">
          <p className="text-xs text-slate-600">
            {t.help}
          </p>
          <div className="space-y-2">
            <textarea
              aria-label="SRS requirements"
              rows={5}
              value={content}
              onChange={(event) => setContent(event.target.value)}
              placeholder={t.placeholder}
              className="w-full rounded-md border border-slate-300 p-3 text-xs font-mono"
            />
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-xs cursor-pointer hover:bg-slate-50">
                <Upload className="w-3.5 h-3.5" /> {t.choose}
                <input type="file" accept=".txt,.md,text/plain,text/markdown" className="sr-only" onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (file) setContent(await file.text());
                  event.target.value = '';
                }} />
              </label>
              <button type="button" disabled={busy || !content.trim()} onClick={() => void importRequirements()}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
                {busy ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                {t.import}
              </button>
              {message && <span role="status" className="text-xs text-emerald-700">{message}</span>}
            </div>
          </div>

          {error && <p role="alert" className="rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">{error}</p>}
          {requirements.length > 0 && (
            <>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div className="font-semibold">{t.mapped}</div>
                  <div className="mt-1 text-lg font-bold text-blue-700">{mappedCount}/{requirements.length}</div>
                </div>
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div className="font-semibold">{t.unmapped}</div>
                  <div className="mt-1 text-lg font-bold text-amber-700">{unmappedOperations.length}/{spec.operations.length}</div>
                </div>
              </div>
              <div className="space-y-3">
                {requirements.map((requirement) => {
                  const suggestions = suggestOperations(requirement, spec);
                  const linkedTestCount = testCases.filter((testCase) =>
                    requirement.mappedOperationIds.includes(testCase.operationId),
                  ).length;
                  return (
                    <section key={requirement.id} className="rounded-md border border-slate-200 p-3 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-bold">{requirement.requirementKey}</code>
                            <span className="text-xs font-semibold text-slate-900">{requirement.title}</span>
                          </div>
                          {requirement.description && <p className="mt-1 text-xs text-slate-600">{requirement.description}</p>}
                        </div>
                        {suggestions.length > 0 && (
                          <button type="button" disabled={busy} onClick={() => void saveMapping(requirement, Array.from(new Set([...requirement.mappedOperationIds, ...suggestions])))}
                            className="inline-flex items-center gap-1 rounded border border-blue-200 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-50">
                            <Sparkles className="w-3 h-3" /> {t.addSuggestions}
                          </button>
                        )}
                      </div>
                      {suggestions.length > 0 && <p className="text-[11px] text-slate-500">{t.suggested}: {suggestions.join(', ')} · {t.review}</p>}
                      <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                        {spec.operations.map((operation) => {
                          const checked = requirement.mappedOperationIds.includes(operation.operationId);
                          return (
                            <label key={operation.operationId} className={`flex items-start gap-2 rounded border px-2 py-1.5 text-[11px] ${checked ? 'border-blue-200 bg-blue-50' : 'border-slate-100 hover:bg-slate-50'}`}>
                              <input type="checkbox" checked={checked} disabled={busy} onChange={(event) => {
                                const next = event.target.checked
                                  ? [...requirement.mappedOperationIds, operation.operationId]
                                  : requirement.mappedOperationIds.filter((id) => id !== operation.operationId);
                                void saveMapping(requirement, next);
                              }} />
                              <span><code className="font-bold">{operation.method}</code> {operation.path}<span className="block text-slate-500">{operation.operationId}</span></span>
                            </label>
                          );
                        })}
                      </div>
                      {requirement.mappedOperationIds.length > 0 && <div className="flex items-center gap-1 text-[11px] font-medium text-emerald-700"><Check className="w-3 h-3" /> {t.linked}: {requirement.mappedOperationIds.join(', ')}</div>}
                      {requirement.mappedOperationIds.length > 0 && <div className="text-[11px] text-slate-500">{t.linkedTests(linkedTestCount)}</div>}
                      {suggestions.length === 0 && <div className="text-[11px] text-slate-500"><Link2 className="mr-1 inline h-3 w-3" />{t.noSuggestion}</div>}
                    </section>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </details>
  );
}
