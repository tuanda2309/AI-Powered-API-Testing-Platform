import { displaySpecVersion } from '../../../shared/specVersion.ts';
import { buildThreeSheetXlsx, formatLocalDateTime } from './xlsxBuilder.ts';
import type {
  SpecRecord,
  TestCase,
  TestResultRecord,
  TestRunRecord,
} from '../../../shared/types.ts';

export function exportExcelReport(
  spec: SpecRecord,
  run: TestRunRecord,
  results: TestResultRecord[],
  lang: 'en' | 'vi' = 'en',
  testCases: TestCase[] = [],
): Buffer {
  return buildThreeSheetXlsx(spec, run, results, lang, testCases);
}

function esc(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function exportStandaloneHtmlReport(
  spec: SpecRecord,
  run: TestRunRecord,
  results: TestResultRecord[],
): string {
  const cov = run.coverage;
  const rowsHtml = results
    .map((r) => {
      const status = r.targetTrace?.response?.status ?? 'N/A';
      const badgeClass =
        r.verdict === 'PASS'
          ? 'b-pass'
          : r.verdict === 'SETUP_ERROR'
            ? 'b-setup'
            : 'b-fail';

      const setupSummary =
        r.setupTrace.length === 0
          ? '<em>None</em>'
          : r.setupTrace
              .map(
                (s) =>
                  `<div><code>${esc(s.resolvedRequest.method)} ${esc(s.resolvedRequest.url)}</code> &rarr; <strong>${esc(s.response?.status ?? 'ERR')}</strong> (${s.latencyMs}ms)</div>`,
              )
              .join('');

      const assertionsSummary = r.assertionOutcomes
        .map(
          (a) =>
            `<div>${a.passed ? '&#9989;' : '&#10060;'} ${esc(a.description)} <span style="color:#64748b;">(${esc(a.message)})</span></div>`,
        )
        .join('');

      return `
      <tr>
        <td><code>${esc(r.stableId)}</code></td>
        <td><code>${esc(r.operationId)}</code></td>
        <td><span class="cat">${esc(r.category)}</span></td>
        <td><strong>${esc(r.title)}</strong>${r.failureReason ? `<div style="color:#b91c1c;font-size:12px;margin-top:4px;">${esc(r.failureReason)}</div>` : ''}</td>
        <td><span class="badge ${badgeClass}">${esc(r.verdict)}</span></td>
        <td><code>${esc(status)}</code></td>
        <td>${r.totalLatencyMs} ms</td>
      </tr>
      <tr class="detail-row">
        <td colspan="7">
          <details>
            <summary>Inspect Full Runtime Evidence (Setup Chain, Actual Request, Response &amp; Assertions)</summary>
            <div class="evidence-grid">
              <div>
                <strong>Setup Prerequisite Steps (${r.setupTrace.length}):</strong>
                ${setupSummary}
                <div style="margin-top:8px;"><strong>Target Request:</strong></div>
                <pre>${esc(JSON.stringify(r.targetTrace?.resolvedRequest ?? {}, null, 2))}</pre>
              </div>
              <div>
                <strong>Target Response (HTTP ${esc(status)}):</strong>
                <pre>${esc(JSON.stringify(r.targetTrace?.response?.body ?? null, null, 2))}</pre>
                <strong>Assertions:</strong>
                ${assertionsSummary || '<em>No assertions evaluated</em>'}
              </div>
            </div>
          </details>
        </td>
      </tr>`;
    })
    .join('\n');

  const opRowsHtml = cov.operationsBreakdown
    .map(
      (op) => `
      <tr>
        <td><code>${esc(op.method)}</code></td>
        <td><code>${esc(op.path)}</code></td>
        <td><code>${esc(op.operationId)}</code></td>
        <td>${op.totalTests}</td>
        <td style="color:#047857;font-weight:700;">${op.passed}</td>
        <td style="color:#b91c1c;font-weight:700;">${op.failed}</td>
        <td style="color:#b45309;font-weight:700;">${op.setupErrors}</td>
        <td><code>${esc(op.observedStatuses.join(', ') || '-')}</code></td>
      </tr>`,
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>API Testing Evidence Report — ${esc(spec.title)} (${esc(displaySpecVersion(spec))})</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 28px; font-size: 13.5px; }
    .wrap { max-width: 1180px; margin: 0 auto; }
    .header { background: #0f172a; color: #fff; padding: 24px 28px; border-radius: 12px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: center; }
    .header h1 { margin: 0 0 6px; font-size: 21px; }
    .kpis { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; margin-bottom: 20px; }
    .kpi { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px 16px; }
    .kpi .lbl { font-size: 11.5px; text-transform: uppercase; color: #64748b; font-weight: 700; }
    .kpi .val { font-size: 22px; font-weight: 800; margin-top: 4px; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 18px 20px; margin-bottom: 20px; }
    .card h2 { margin: 0 0 12px; font-size: 16px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #e2e8f0; padding: 8px 10px; text-align: left; vertical-align: top; }
    th { background: #f1f5f9; font-size: 12px; text-transform: uppercase; color: #334155; }
    .detail-row td { background: #f8fafc; padding: 6px 12px; }
    details summary { cursor: pointer; font-size: 12px; font-weight: 600; color: #1d4ed8; }
    .evidence-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 8px; }
    pre { background: #0f172a; color: #e2e8f0; padding: 10px; border-radius: 6px; font-size: 11.5px; overflow-x: auto; max-height: 220px; }
    code { background: #f1f5f9; padding: 1px 5px; border-radius: 4px; font-family: Consolas, monospace; font-size: 12px; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-weight: 700; font-size: 11px; }
    .b-pass { background: #d1fae5; color: #047857; }
    .b-fail { background: #fee2e2; color: #b91c1c; }
    .b-setup { background: #fef3c7; color: #b45309; }
    .cat { font-size: 11px; font-weight: 700; color: #334155; background: #e2e8f0; padding: 2px 6px; border-radius: 4px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <div>
        <h1>AI-Powered API Testing Platform — Live Execution Evidence</h1>
        <div style="color:#cbd5e1;font-size:13px;">
          Spec: <strong>${esc(spec.title)} (${esc(displaySpecVersion(spec))})</strong> &bull;
          Target Backend: <strong>${esc(run.targetBaseUrl)}</strong> &bull;
          Run ID: <code>${esc(run.id)}</code> &bull;
          Executed: ${esc(formatLocalDateTime(run.finishedAt))}
        </div>
      </div>
    </div>

    <div class="kpis">
      <div class="kpi"><div class="lbl">Total Tests</div><div class="val">${run.total}</div></div>
      <div class="kpi"><div class="lbl">Passed</div><div class="val" style="color:#047857;">${run.passed} (${cov.passRatePct}%)</div></div>
      <div class="kpi"><div class="lbl">Failed / Setup Err</div><div class="val" style="color:#b91c1c;">${run.failed} / ${run.setupErrors}</div></div>
      <div class="kpi"><div class="lbl">Executable Rate</div><div class="val" style="color:#1d4ed8;">${cov.executableTestRatePct}%</div></div>
      <div class="kpi"><div class="lbl">Operation Coverage</div><div class="val" style="color:#047857;">${cov.testedOperationsCount}/${cov.totalOperationsInSpec} (${cov.operationCoveragePct}%)</div></div>
    </div>

    <div class="card">
      <h2>API Operation Coverage &amp; Observed HTTP Statuses (${esc(cov.observedStatusCodes.join(', '))})</h2>
      <table>
        <thead>
          <tr><th>Method</th><th>Path</th><th>Operation ID</th><th>Tests</th><th>PASS</th><th>FAIL</th><th>SETUP_ERROR</th><th>Observed HTTP Codes</th></tr>
        </thead>
        <tbody>${opRowsHtml}</tbody>
      </table>
    </div>

    <div class="card">
      <h2>Detailed Test Case Results &amp; Request/Response Evidence</h2>
      <table>
        <thead>
          <tr><th>Stable ID</th><th>Operation</th><th>Category</th><th>Test Title</th><th>Verdict</th><th>HTTP</th><th>Latency</th></tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  </div>
</body>
</html>`;
}

export function exportCsvReport(
  spec: SpecRecord,
  run: TestRunRecord,
  results: TestResultRecord[],
  lang: 'en' | 'vi' = 'en',
): string {
  const csvEsc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const row = (cells: unknown[]) => cells.map(csvEsc).join(',');
  const cov = run.coverage;
  const isVi = lang === 'vi';

  const lines: string[] = [];

  // Block 1: Executive Summary
  lines.push(row([isVi ? '=== 1. TỔNG QUAN BÁO CÁO KIỂM THỬ API ===' : '=== 1. API TEST EXECUTION SUMMARY ===']));
  lines.push(row([isVi ? 'Chỉ số' : 'Metric', isVi ? 'Giá trị' : 'Value']));
  lines.push(row([isVi ? 'Tài liệu API (Spec)' : 'OpenAPI Specification', `${spec.title} (${displaySpecVersion(spec)})`]));
  lines.push(row([isVi ? 'Máy chủ kiểm thử (Target URL)' : 'Target Backend URL', run.targetBaseUrl]));
  lines.push(row([isVi ? 'Mã lượt chạy (Run ID)' : 'Run ID', run.id]));
  lines.push(row([isVi ? 'Thời điểm hoàn tất' : 'Executed At', formatLocalDateTime(run.finishedAt)]));
  lines.push(row([isVi ? 'Tổng số bài test' : 'Total Tests Executed', run.total]));
  lines.push(row([isVi ? 'Đạt (PASS)' : 'Passed (PASS)', `${run.passed} (${cov.passRatePct}%)`]));
  lines.push(row([isVi ? 'Thất bại do API (FAIL)' : 'Failed - API Defect (FAIL)', run.failed]));
  lines.push(row([isVi ? 'Lỗi chuẩn bị dữ liệu (SETUP_ERROR)' : 'Setup Errors (SETUP_ERROR)', run.setupErrors]));
  lines.push(row([isVi ? 'Tỷ lệ thực thi (Executable Rate)' : 'Executable Test Rate', `${cov.executableTestRatePct}%`]));
  lines.push(row([
    isVi ? 'Độ bao phủ API (Operation Coverage)' : 'API Operation Coverage',
    `${cov.testedOperationsCount}/${cov.totalOperationsInSpec} (${cov.operationCoveragePct}%)`,
  ]));
  lines.push(row([isVi ? 'Các mã HTTP đã ghi nhận' : 'Observed HTTP Status Codes', cov.observedStatusCodes.join(', ')]));
  lines.push('');

  // Block 2: Operations Coverage Matrix
  lines.push(row([isVi ? '=== 2. ĐỘ BAO PHỦ THEO TỪNG API ===' : '=== 2. PER-OPERATION COVERAGE MATRIX ===']));
  lines.push(
    row(
      isVi
        ? ['Phương thức', 'Đường dẫn API', 'Mã Operation', 'Tổng Test', 'Đạt (PASS)', 'Lỗi API (FAIL)', 'Lỗi Setup', 'Mã HTTP thu được']
        : ['Method', 'Endpoint Path', 'Operation ID', 'Total Tests', 'PASS', 'FAIL', 'SETUP_ERROR', 'Observed HTTP Codes'],
    ),
  );
  for (const op of cov.operationsBreakdown) {
    lines.push(
      row([
        op.method,
        op.path,
        op.operationId,
        op.totalTests,
        op.passed,
        op.failed,
        op.setupErrors,
        op.observedStatuses.join(', ') || '-',
      ]),
    );
  }
  lines.push('');

  // Block 3: Human-Readable Test Case Evidence Table
  lines.push(row([isVi ? '=== 3. CHI TIẾT KẾT QUẢ TỪNG BÀI TEST ===' : '=== 3. DETAILED TEST EXECUTION EVIDENCE ===']));
  lines.push(
    row(
      isVi
        ? [
            'STT',
            'Mã Test (Stable ID)',
            'Phân loại',
            'Phương thức',
            'Endpoint đích',
            'Kịch bản kiểm thử',
            'Kết quả',
            'Mã HTTP',
            'Thời gian (ms)',
            'Chuỗi bước chuẩn bị (Setup)',
            'Tiêu chí chấm điểm (Assertions)',
            'Ghi chú / Nguyên nhân lỗi',
          ]
        : [
            '#',
            'Stable ID',
            'Category',
            'Method',
            'Target Endpoint',
            'Test Scenario',
            'Verdict',
            'HTTP Status',
            'Latency (ms)',
            'Setup Chain Executed',
            'Assertions Summary',
            'Notes / Failure Reason',
          ],
    ),
  );

  const opMap = new Map(spec.operations.map((o) => [o.operationId, o]));
  results.forEach((r, idx) => {
    const op = opMap.get(r.operationId);
    const setupSummary =
      r.setupTrace.length === 0
        ? isVi
          ? 'Không cần (API độc lập)'
          : 'None (Standalone)'
        : r.setupTrace
            .map((s) => `${s.resolvedRequest.method} ${s.operationId || s.label} (${s.response?.status ?? 'ERR'})`)
            .join(' -> ');

    const passedAsrt = r.assertionOutcomes.filter((a) => a.passed).length;
    const totalAsrt = r.assertionOutcomes.length;
    const asrtSummary =
      totalAsrt === 0
        ? isVi
          ? 'Chưa chấm (dừng ở bước Setup)'
          : 'Not evaluated (halted at setup)'
        : `${passedAsrt}/${totalAsrt}: ${r.assertionOutcomes.map((a) => a.message).join(' | ')}`;

    const verdictText =
      r.verdict === 'PASS'
        ? isVi
          ? 'PASS (Đạt)'
          : 'PASS'
        : r.verdict === 'SETUP_ERROR'
          ? isVi
            ? 'SETUP_ERROR (Lỗi chuẩn bị)'
            : 'SETUP_ERROR'
          : isVi
            ? 'FAIL (Lỗi API)'
            : 'FAIL';

    lines.push(
      row([
        idx + 1,
        r.stableId,
        r.category,
        r.targetTrace?.resolvedRequest.method ?? op?.method ?? '',
        op?.path ?? r.targetTrace?.resolvedRequest.url ?? '',
        r.title,
        verdictText,
        r.targetTrace?.response?.status ?? 'ERR',
        r.totalLatencyMs,
        setupSummary,
        asrtSummary,
        r.failureReason || (isVi ? 'OK - Khớp toàn bộ điều kiện' : 'OK - All assertions matched'),
      ]),
    );
  });

  // Prepend UTF-8 BOM (\uFEFF) so Microsoft Excel renders Vietnamese text accurately
  return '\uFEFF' + lines.join('\r\n');
}

export function exportMarkdownReport(
  spec: SpecRecord,
  run: TestRunRecord,
  results: TestResultRecord[],
): string {
  const cov = run.coverage;
  const lines = [
    `# Live Execution Evidence Report — ${spec.title} (${displaySpecVersion(spec)})`,
    ``,
    `- **Run ID:** \`${run.id}\``,
    `- **Target Backend:** \`${run.targetBaseUrl}\``,
    `- **Executed At:** \`${formatLocalDateTime(run.finishedAt)}\``,
    `- **Summary:** **${run.passed}/${run.total} PASS** (${cov.passRatePct}%), **${run.failed} FAIL**, **${run.setupErrors} SETUP_ERROR**`,
    `- **Executable Test Rate:** **${cov.executableTestRatePct}%**`,
    `- **API Operation Coverage:** **${cov.testedOperationsCount}/${cov.totalOperationsInSpec} (${cov.operationCoveragePct}%)**`,
    `- **Observed HTTP Status Codes:** \`${cov.observedStatusCodes.join(', ')}\``,
    ``,
    `## Operations Breakdown`,
    `| Method | Path | Operation ID | Total | PASS | FAIL | SETUP_ERROR | HTTP Codes |`,
    `| :--- | :--- | :--- | :-: | :-: | :-: | :-: | :--- |`,
    ...cov.operationsBreakdown.map(
      (o) =>
        `| \`${o.method}\` | \`${o.path}\` | \`${o.operationId}\` | ${o.totalTests} | ${o.passed} | ${o.failed} | ${o.setupErrors} | \`${o.observedStatuses.join(', ')}\` |`,
    ),
    ``,
    `## Test Execution Results`,
    `| Stable ID | Operation | Category | Verdict | HTTP | Latency (ms) | Title |`,
    `| :--- | :--- | :--- | :---: | :---: | :---: | :--- |`,
    ...results.map(
      (r) =>
        `| \`${r.stableId}\` | \`${r.operationId}\` | \`${r.category}\` | **${r.verdict}** | \`${r.targetTrace?.response?.status ?? '-'}\` | ${r.totalLatencyMs} | ${r.title} |`,
    ),
  ];
  return lines.join('\n');
}
