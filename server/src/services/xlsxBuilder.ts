import zlib from 'node:zlib';
import type {
  SpecRecord,
  TestCategory,
  TestResultRecord,
  TestRunRecord,
} from '../../../shared/types.ts';

interface ZipEntry {
  name: string;
  data: Buffer;
}

function buildZip(entries: ZipEntry[]): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  // Valid DOS date: 1980-01-01 (0x0021) avoids Excel/Windows repair prompts
  const dosTime = 0x0000;
  const dosDate = 0x0021;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf-8');
    const raw = entry.data;
    const compressed = zlib.deflateRawSync(raw);
    const crc = zlib.crc32(raw) >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localChunks.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralChunks.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, centralDir, eocd]);
}

function xmlEsc(val: unknown): string {
  // Strip illegal XML 1.0 control chars (e.g. \u0000 from null-byte security test cases)
  return String(val ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(idx: number): string {
  let n = idx;
  let out = '';
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

interface CellSpec {
  value: string | number;
  style: number;
}

interface RowSpec {
  cells: CellSpec[];
  height?: number;
}

function renderWorksheetXml(params: {
  rows: RowSpec[];
  colWidths: number[];
  merges?: string[];
  freezeRows?: number;
  autoFilterRef?: string;
}): string {
  const sheetViews =
    params.freezeRows && params.freezeRows > 0
      ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${params.freezeRows}" topLeftCell="A${params.freezeRows + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;

  const colsXml = `<cols>${params.colWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('')}</cols>`;

  const rowsXml = params.rows
    .map((row, rIdx) => {
      const rNum = rIdx + 1;
      const htAttr = row.height ? ` ht="${row.height}" customHeight="1"` : '';
      const cellsXml = row.cells
        .map((c, cIdx) => {
          const ref = `${colLetter(cIdx)}${rNum}`;
          if (typeof c.value === 'number' && Number.isFinite(c.value)) {
            return `<c r="${ref}" s="${c.style}"><v>${c.value}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr" s="${c.style}"><is><t xml:space="preserve">${xmlEsc(c.value)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rNum}"${htAttr}>${cellsXml}</row>`;
    })
    .join('');

  const autoFilterXml = params.autoFilterRef
    ? `<autoFilter ref="${params.autoFilterRef}"/>`
    : '';

  const mergesXml =
    params.merges && params.merges.length > 0
      ? `<mergeCells count="${params.merges.length}">${params.merges
          .map((m) => `<mergeCell ref="${m}"/>`)
          .join('')}</mergeCells>`
      : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${sheetViews}
  <sheetFormatPr defaultRowHeight="20"/>
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
  ${autoFilterXml}
  ${mergesXml}
</worksheet>`;
}

function buildStylesXml(): string {
  // OOXML requires fills 0 ("none") and 1 ("gray125") before custom solid fills (starting at index 2)
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="10">
    <font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="13"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF065F46"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF991B1B"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF92400E"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF1E40AF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF9A3412"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1E3A8A"/><name val="Calibri"/></font>
  </fonts>
  <fills count="11">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E3A8A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFD1FAE5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFEDD5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="12">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="6" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="7" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="8" fillId="9" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="9" fillId="10" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;
}

function methodStyle(method: string): number {
  switch (method.toUpperCase()) {
    case 'GET':
      return 8;
    case 'POST':
      return 5;
    case 'PUT':
    case 'PATCH':
      return 7;
    case 'DELETE':
      return 6;
    default:
      return 4;
  }
}

function categoryStyle(cat: TestCategory): number {
  switch (cat) {
    case 'POSITIVE':
      return 5;
    case 'NEGATIVE':
      return 6;
    case 'BOUNDARY':
      return 7;
    case 'STATEFUL':
      return 8;
    case 'SECURITY':
      return 9;
  }
}

function verdictStyle(verdict: TestResultRecord['verdict']): number {
  if (verdict === 'PASS') return 5;
  if (verdict === 'FAIL') return 6;
  if (verdict === 'SETUP_ERROR') return 7;
  return 8;
}

function makeBannerRow(title: string, colCount: number): RowSpec {
  const cells: CellSpec[] = [{ value: title, style: 1 }];
  for (let i = 1; i < colCount; i++) cells.push({ value: '', style: 1 });
  return { cells, height: 30 };
}

function makeSubBannerRow(subtitle: string, colCount: number): RowSpec {
  const cells: CellSpec[] = [{ value: subtitle, style: 11 }];
  for (let i = 1; i < colCount; i++) cells.push({ value: '', style: 11 });
  return { cells, height: 22 };
}

export function buildThreeSheetXlsx(
  spec: SpecRecord,
  run: TestRunRecord,
  results: TestResultRecord[],
  lang: 'en' | 'vi' = 'en',
): Buffer {
  const isVi = lang === 'vi';
  const cov = run.coverage;

  const sheetNames = isVi
    ? ['1. Tổng Quan', '2. Độ Phủ API', '3. Chi Tiết Test']
    : ['1. Summary', '2. API Coverage', '3. Test Details'];

  // ==================== SHEET 1: EXECUTIVE SUMMARY ====================
  const s1Rows: RowSpec[] = [
    makeBannerRow(
      isVi
        ? `BÁO CÁO KẾT QUẢ KIỂM THỬ API — ${spec.title} (${spec.versionLabel})`
        : `API TESTING EVIDENCE REPORT — ${spec.title} (${spec.versionLabel})`,
      3,
    ),
    makeSubBannerRow(
      isVi
        ? `Target: ${run.targetBaseUrl}  |  Run ID: ${run.id}  |  Hoàn tất: ${run.finishedAt}`
        : `Target: ${run.targetBaseUrl}  |  Run ID: ${run.id}  |  Executed: ${run.finishedAt}`,
      3,
    ),
    {
      height: 24,
      cells: [
        { value: isVi ? 'Chỉ số đánh giá (KPI)' : 'Metric / KPI', style: 2 },
        { value: isVi ? 'Giá trị ghi nhận' : 'Observed Value', style: 2 },
        { value: isVi ? 'Trạng thái / Ghi chú' : 'Status / Notes', style: 2 },
      ],
    },
    {
      cells: [
        { value: isVi ? 'Tài liệu OpenAPI (Spec)' : 'OpenAPI Specification', style: 4 },
        { value: `${spec.title} (${spec.versionLabel} • OpenAPI ${spec.openApiVersion})`, style: 0 },
        { value: `${cov.totalOperationsInSpec} operations`, style: 10 },
      ],
    },
    {
      cells: [
        { value: isVi ? 'Máy chủ kiểm thử (Target URL)' : 'Target Backend URL', style: 4 },
        { value: run.targetBaseUrl, style: 0 },
        { value: 'Live HTTP', style: 8 },
      ],
    },
    {
      cells: [
        { value: isVi ? 'Tổng số kịch bản đã chạy' : 'Total Tests Executed', style: 4 },
        { value: run.total, style: 10 },
        { value: isVi ? 'Toàn bộ kịch bản kích hoạt' : 'Enabled test cases', style: 0 },
      ],
    },
    {
      cells: [
        { value: isVi ? 'Đạt (PASS)' : 'Passed (PASS)', style: 4 },
        { value: run.passed, style: 5 },
        { value: `${cov.passRatePct}%`, style: 5 },
      ],
    },
    {
      cells: [
        { value: isVi ? 'Thất bại do API (FAIL)' : 'Failed — API Defect (FAIL)', style: 4 },
        { value: run.failed, style: run.failed > 0 ? 6 : 10 },
        {
          value: run.failed === 0 ? (isVi ? 'Không có lỗi hợp đồng' : 'Zero contract failures') : 'Needs triage',
          style: run.failed > 0 ? 6 : 5,
        },
      ],
    },
    {
      cells: [
        { value: isVi ? 'Lỗi tạo dữ liệu chuẩn bị (SETUP_ERROR)' : 'Setup Errors (SETUP_ERROR)', style: 4 },
        { value: run.setupErrors, style: run.setupErrors > 0 ? 7 : 10 },
        {
          value: `${isVi ? 'Tỷ lệ thực thi' : 'Executable Rate'}: ${cov.executableTestRatePct}%`,
          style: run.setupErrors > 0 ? 7 : 5,
        },
      ],
    },
    {
      cells: [
        { value: isVi ? 'Độ bao phủ API (Operation Coverage)' : 'API Operation Coverage', style: 4 },
        { value: `${cov.testedOperationsCount} / ${cov.totalOperationsInSpec} (${cov.operationCoveragePct}%)`, style: 8 },
        {
          value: cov.operationCoveragePct === 100 ? '100% COVERED' : `${cov.operationCoveragePct}%`,
          style: cov.operationCoveragePct === 100 ? 5 : 7,
        },
      ],
    },
    {
      cells: [
        { value: isVi ? 'Các mã HTTP thực tế đã phủ' : 'Observed HTTP Status Codes', style: 4 },
        { value: cov.observedStatusCodes.join(', ') || '-', style: 0 },
        { value: `${cov.observedStatusCodes.length} codes`, style: 10 },
      ],
    },
    { cells: [{ value: '', style: 0 }, { value: '', style: 0 }, { value: '', style: 0 }], height: 10 },
    {
      height: 24,
      cells: [
        { value: isVi ? 'Phân bổ theo Nhóm Kiểm Thử' : 'Test Category Breakdown', style: 2 },
        { value: isVi ? 'Số lượng bài test' : 'Test Count', style: 2 },
        { value: isVi ? 'Mục tiêu kiểm thử' : 'Testing Purpose', style: 2 },
      ],
    },
    ...(
      [
        ['POSITIVE', isVi ? 'Luồng hợp lệ (Happy path, tạo dữ liệu động)' : 'Valid happy path with dynamic setup'],
        ['NEGATIVE', isVi ? 'Dữ liệu sai, thiếu trường, 404 & xung đột 409' : 'Invalid payload, 404 & 409 conflicts'],
        ['BOUNDARY', isVi ? 'Giá trị sát biên min / max / độ dài chuỗi' : 'Min/max numeric & string length limits'],
        ['STATEFUL', isVi ? 'Tính lũy đẳng (Idempotency) & chuyển trạng thái' : 'Idempotency & multi-step state invariants'],
        ['SECURITY', isVi ? 'Chặn Null-Byte (\\u0000) & SQL Injection probe' : 'Null-byte & SQLi input hardening'],
      ] as Array<[TestCategory, string]>
    ).map(([cat, desc]) => ({
      cells: [
        { value: cat, style: categoryStyle(cat) },
        { value: cov.categoryCounts[cat] ?? 0, style: 10 },
        { value: desc, style: 0 },
      ],
    })),
  ];

  const sheet1Xml = renderWorksheetXml({
    rows: s1Rows,
    colWidths: [36, 44, 38],
    merges: ['A1:C1', 'A2:C2'],
  });

  // ==================== SHEET 2: API COVERAGE MATRIX ====================
  const s2Rows: RowSpec[] = [
    makeBannerRow(
      isVi
        ? `ĐỘ BAO PHỦ THEO TỪNG API (${cov.testedOperationsCount}/${cov.totalOperationsInSpec} — ${cov.operationCoveragePct}%)`
        : `PER-OPERATION API COVERAGE MATRIX (${cov.testedOperationsCount}/${cov.totalOperationsInSpec} — ${cov.operationCoveragePct}%)`,
      9,
    ),
    makeSubBannerRow(
      isVi
        ? 'Thống kê số lượng kịch bản, kết quả PASS/FAIL/SETUP_ERROR và mã HTTP ghi nhận trên từng endpoint'
        : 'Breakdown of executed tests, PASS/FAIL/SETUP_ERROR counts, and observed HTTP status codes per endpoint',
      9,
    ),
    {
      height: 26,
      cells: (
        isVi
          ? ['#', 'Phương thức', 'Đường dẫn Endpoint', 'Operation ID', 'Tổng Test', 'PASS', 'FAIL', 'SETUP_ERROR', 'Mã HTTP thu được']
          : ['#', 'Method', 'Endpoint Path', 'Operation ID', 'Total Tests', 'PASS', 'FAIL', 'SETUP_ERROR', 'Observed HTTP Codes']
      ).map((h) => ({ value: h, style: 2 })),
    },
    ...cov.operationsBreakdown.map((op, idx) => {
      const rowStyle = idx % 2 === 1 ? 3 : 0;
      return {
        cells: [
          { value: idx + 1, style: 10 },
          { value: op.method, style: methodStyle(op.method) },
          { value: op.path, style: 4 },
          { value: op.operationId, style: rowStyle },
          { value: op.totalTests, style: 10 },
          { value: op.passed, style: op.passed > 0 ? 5 : 10 },
          { value: op.failed, style: op.failed > 0 ? 6 : 10 },
          { value: op.setupErrors, style: op.setupErrors > 0 ? 7 : 10 },
          { value: op.observedStatuses.join(', ') || '-', style: rowStyle },
        ],
      };
    }),
  ];

  const sheet2Xml = renderWorksheetXml({
    rows: s2Rows,
    colWidths: [6, 12, 38, 22, 13, 11, 11, 15, 24],
    merges: ['A1:I1', 'A2:I2'],
    freezeRows: 3,
    autoFilterRef: `A3:I${Math.max(3, s2Rows.length)}`,
  });

  // ==================== SHEET 3: DETAILED TEST EVIDENCE ====================
  const opMap = new Map(spec.operations.map((o) => [o.operationId, o]));
  const s3Rows: RowSpec[] = [
    makeBannerRow(
      isVi
        ? `CHI TIẾT BẰNG CHỨNG THỰC THI (${results.length} KỊCH BẢN — ${run.passed} PASS / ${run.failed} FAIL / ${run.setupErrors} SETUP_ERROR)`
        : `DETAILED TEST EXECUTION EVIDENCE (${results.length} SCENARIOS — ${run.passed} PASS / ${run.failed} FAIL / ${run.setupErrors} SETUP_ERROR)`,
      12,
    ),
    makeSubBannerRow(
      isVi
        ? 'Mẹo: Bấm mũi tên lọc ở dòng tiêu đề số 3 để lọc nhanh theo Phân loại, Kết quả (PASS/FAIL/SETUP_ERROR) hoặc Endpoint'
        : 'Tip: Use AutoFilter dropdowns on Row 3 to filter by Category, Verdict (PASS/FAIL/SETUP_ERROR), Method, or Endpoint',
      12,
    ),
    {
      height: 28,
      cells: (
        isVi
          ? [
              'STT',
              'Mã Test (Stable ID)',
              'Phân loại',
              'Method',
              'Endpoint đích',
              'Kịch bản kiểm thử',
              'Kết quả',
              'HTTP',
              'Độ trễ (ms)',
              'Chuỗi Setup đã chạy',
              'Tóm tắt Assertions',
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
              'HTTP',
              'Latency (ms)',
              'Setup Chain Executed',
              'Assertions Summary',
              'Notes / Failure Reason',
            ]
      ).map((h) => ({ value: h, style: 2 })),
    },
    ...results.map((r, idx) => {
      const rowStyle = idx % 2 === 1 ? 3 : 0;
      const op = opMap.get(r.operationId);
      const method = r.targetTrace?.resolvedRequest.method ?? op?.method ?? '';
      const endpoint = op?.path ?? r.targetTrace?.resolvedRequest.url ?? '';
      const httpStatus: string | number =
        typeof r.targetTrace?.response?.status === 'number' ? r.targetTrace.response.status : 'ERR';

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
            ? 'Chưa chấm (dừng ở Setup)'
            : 'Not evaluated (halted at setup)'
          : `${passedAsrt}/${totalAsrt}: ${r.assertionOutcomes.map((a) => a.message).join(' | ')}`;

      const verdictLabel =
        r.verdict === 'PASS'
          ? isVi
            ? 'PASS (Đạt)'
            : 'PASS'
          : r.verdict === 'SETUP_ERROR'
            ? isVi
              ? 'SETUP_ERROR'
              : 'SETUP_ERROR'
            : r.verdict;

      return {
        cells: [
          { value: idx + 1, style: 10 },
          { value: r.stableId, style: 4 },
          { value: r.category, style: categoryStyle(r.category) },
          { value: method, style: methodStyle(method) },
          { value: endpoint, style: rowStyle },
          { value: r.title, style: rowStyle },
          { value: verdictLabel, style: verdictStyle(r.verdict) },
          { value: httpStatus, style: 10 },
          { value: r.totalLatencyMs, style: 10 },
          { value: setupSummary, style: rowStyle },
          { value: asrtSummary, style: rowStyle },
          {
            value: r.failureReason || (isVi ? 'OK — Khớp toàn bộ điều kiện' : 'OK — All assertions matched'),
            style: r.failureReason ? 6 : rowStyle,
          },
        ],
      };
    }),
  ];

  const sheet3Xml = renderWorksheetXml({
    rows: s3Rows,
    colWidths: [6, 26, 14, 10, 34, 42, 16, 10, 14, 44, 48, 34],
    merges: ['A1:L1', 'A2:L2'],
    freezeRows: 3,
    autoFilterRef: `A3:L${Math.max(3, s3Rows.length)}`,
  });

  // ==================== PACKAGE FILES ====================
  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="${xmlEsc(sheetNames[0])}" sheetId="1" r:id="rId1"/>
    <sheet name="${xmlEsc(sheetNames[1])}" sheetId="2" r:id="rId2"/>
    <sheet name="${xmlEsc(sheetNames[2])}" sheetId="3" r:id="rId3"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  return buildZip([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypesXml, 'utf-8') },
    { name: '_rels/.rels', data: Buffer.from(rootRelsXml, 'utf-8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbookXml, 'utf-8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRelsXml, 'utf-8') },
    { name: 'xl/styles.xml', data: Buffer.from(buildStylesXml(), 'utf-8') },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheet1Xml, 'utf-8') },
    { name: 'xl/worksheets/sheet2.xml', data: Buffer.from(sheet2Xml, 'utf-8') },
    { name: 'xl/worksheets/sheet3.xml', data: Buffer.from(sheet3Xml, 'utf-8') },
  ]);
}
