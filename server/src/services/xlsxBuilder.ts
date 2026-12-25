import { displaySpecVersion } from '../../../shared/specVersion.ts';
import zlib from 'node:zlib';
import type {
  ParsedOperation,
  SpecRecord,
  TestCase,
  TestCategory,
  TestResultRecord,
  TestRunRecord,
} from '../../../shared/types.ts';

export interface ZipEntry {
  name: string;
  data: Buffer;
}

export function buildZip(entries: ZipEntry[]): Buffer {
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
  col?: number; // 0-based explicit column index (defaults to sequential)
  value?: string | number | null;
  formula?: string;
  formulaResultType?: 'n' | 'str';
  emptyNumeric?: boolean; // emits <c r="..." s="..." t="n"/> for styled merged/border continuation cells
  style: number;
}

interface RowSpec {
  r?: number;
  cells: CellSpec[];
  height?: number;
  rowStyle?: number;
}

function renderWorksheetXml(params: {
  rows: RowSpec[];
  cols: Array<{ min: number; max: number; width: number }>;
  merges?: string[];
  sheetViewsXml: string;
  autoFilterRef?: string;
  conditionalFormattingsXml?: string;
  dataValidationsXml?: string;
  drawingRelId?: string;
}): string {
  const colsXml = `<cols>${params.cols
    .map((c) => `<col min="${c.min}" max="${c.max}" width="${c.width}" customWidth="1"/>`)
    .join('')}</cols>`;

  const rowsXml = params.rows
    .map((row, idx) => {
      const rNum = row.r ?? idx + 1;
      const htAttr = row.height !== undefined ? ` ht="${row.height}" customHeight="1"` : '';
      const sAttr = row.rowStyle !== undefined ? ` s="${row.rowStyle}"` : '';
      const cellsXml = row.cells
        .map((c, cIdx) => {
          const ref = `${colLetter(c.col ?? cIdx)}${rNum}`;
          if (c.emptyNumeric) {
            return `<c r="${ref}" s="${c.style}" t="n"/>`;
          }
          if (c.formula !== undefined) {
            const tAttr = c.formulaResultType === 'str' ? ' t="str"' : '';
            const vXml =
              c.value !== undefined && c.value !== null ? `<v>${xmlEsc(c.value)}</v>` : '<v></v>';
            return `<c r="${ref}" s="${c.style}"${tAttr}><f>${xmlEsc(c.formula)}</f>${vXml}</c>`;
          }
          if (typeof c.value === 'number' && Number.isFinite(c.value)) {
            return `<c r="${ref}" s="${c.style}"><v>${c.value}</v></c>`;
          }
          return `<c r="${ref}" s="${c.style}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(c.value ?? '')}</t></is></c>`;
        })
        .join('');
      return `<row r="${rNum}"${htAttr}${sAttr}>${cellsXml}</row>`;
    })
    .join('');

  const autoFilterXml = params.autoFilterRef ? `<autoFilter ref="${params.autoFilterRef}"/>` : '';
  const mergesXml =
    params.merges && params.merges.length > 0
      ? `<mergeCells count="${params.merges.length}">${params.merges
          .map((m) => `<mergeCell ref="${m}"/>`)
          .join('')}</mergeCells>`
      : '';
  const condXml = params.conditionalFormattingsXml || '';
  const dvXml = params.dataValidationsXml || '';
  const drawingXml = params.drawingRelId
    ? `<drawing xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${params.drawingRelId}"/>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${params.sheetViewsXml}
  <sheetFormatPr baseColWidth="8" defaultRowHeight="15"/>
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
  ${autoFilterXml}
  ${mergesXml}
  ${condXml}
  ${dvXml}
  <pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5"/>
  <pageSetup orientation="landscape" paperSize="9" fitToHeight="0"/>
  ${drawingXml}
</worksheet>`;
}

// Exact 96-cellXf stylesheet from the approved v3 template (v1-baseline-evidence-formatted-v3.xlsx)
function buildTemplateStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.0%"/></numFmts><fonts count="34"><font><name val="Calibri"/><family val="2"/><color theme="1"/><sz val="11"/><scheme val="minor"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FFFFFFFF"/><sz val="14"/></font><font><name val="Calibri"/><color rgb="FF1E293B"/><sz val="9.5"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF64748B"/><sz val="8.5"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF1B2A4A"/><sz val="18"/></font><font><name val="Calibri"/><color rgb="FF64748B"/><sz val="9"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF166534"/><sz val="18"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF1E40AF"/><sz val="18"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF1F4E5F"/><sz val="18"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FFFFFFFF"/><sz val="10"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF1E293B"/><sz val="10"/></font><font><name val="Calibri"/><color rgb="FF1E293B"/><sz val="10"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF1E40AF"/><sz val="10"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF166534"/><sz val="10"/></font><font><name val="Calibri"/><color rgb="FF64748B"/><sz val="10"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF991B1B"/><sz val="10"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF92400E"/><sz val="10"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF6B21A8"/><sz val="10"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF1B2A4A"/><sz val="10"/></font><font><name val="Calibri"/><i val="1"/><color rgb="FF64748B"/><sz val="9.5"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF1E40AF"/><sz val="9.5"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF166534"/><sz val="9.5"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF92400E"/><sz val="9.5"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF1B2A4A"/><sz val="9.5"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF3730A3"/><sz val="9.5"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF1E293B"/><sz val="9.5"/></font><font><name val="Calibri"/><color rgb="FF64748B"/><sz val="9.5"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF9F1239"/><sz val="9"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF1E40AF"/><sz val="9"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF065F46"/><sz val="9"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF6B21A8"/><sz val="9"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF475569"/><sz val="9.5"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF166534"/><sz val="9"/></font><font><name val="Calibri"/><b val="1"/><color rgb="FF92400E"/><sz val="9"/></font></fonts><fills count="21"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1B2A4A"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDF2F7"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF0FDF4"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F4E5F"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF3E8FF"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF334155"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE0E7FF"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF1F2"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFECFDF5"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFAF5FF"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFBEB"/></patternFill></fill></fills><borders count="22"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFE2E8F0"/></bottom><diagonal/></border><border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="medium"><color rgb="FF1B2A4A"/></top><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top/><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border><border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="medium"><color rgb="FF166534"/></top><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="medium"><color rgb="FF1E40AF"/></top><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="medium"><color rgb="FF1F4E5F"/></top><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFE2E8F0"/></left><right style="thin"><color rgb="FFE2E8F0"/></right><top style="thin"><color rgb="FFE2E8F0"/></top><bottom style="medium"><color rgb="FF1B2A4A"/></bottom><diagonal/></border><border><left style="thin"><color rgb="FFE2E8F0"/></left><right style="thin"><color rgb="FFE2E8F0"/></right><top style="thin"><color rgb="FFE2E8F0"/></top><bottom style="thin"><color rgb="FFE2E8F0"/></bottom><diagonal/></border><border><left style="thin"><color rgb="FFE2E8F0"/></left><right style="thin"><color rgb="FFE2E8F0"/></right><top style="medium"><color rgb="FF94A3B8"/></top><bottom style="medium"><color rgb="FF1B2A4A"/></bottom><diagonal/></border><border><left style="medium"><color rgb="FF94A3B8"/></left><right style="thin"><color rgb="FFE2E8F0"/></right><top style="thin"><color rgb="FFE2E8F0"/></top><bottom style="medium"><color rgb="FF1B2A4A"/></bottom><diagonal/></border><border><left style="medium"><color rgb="FF94A3B8"/></left><right style="thin"><color rgb="FFE2E8F0"/></right><top style="thin"><color rgb="FFE2E8F0"/></top><bottom style="thin"><color rgb="FFE2E8F0"/></bottom><diagonal/></border><border><left/><right style="thin"><color rgb="FFE2E8F0"/></right><top style="thin"><color rgb="FFE2E8F0"/></top><bottom style="thin"><color rgb="FFE2E8F0"/></bottom><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFE2E8F0"/></bottom><diagonal/></border><border><left/><right style="thin"><color rgb="FFE2E8F0"/></right><top style="thin"><color rgb="FFE2E8F0"/></top><bottom style="medium"><color rgb="FF1B2A4A"/></bottom><diagonal/></border><border><left/><right/><top style="medium"><color rgb="FF94A3B8"/></top><bottom style="medium"><color rgb="FF1B2A4A"/></bottom><diagonal/></border><border><left/><right style="thin"><color rgb="FFE2E8F0"/></right><top style="medium"><color rgb="FF94A3B8"/></top><bottom style="medium"><color rgb="FF1B2A4A"/></bottom><diagonal/></border><border><left/><right/><top style="thin"><color rgb="FFE2E8F0"/></top><bottom/><diagonal/></border><border><left/><right style="thin"><color rgb="FFE2E8F0"/></right><top style="thin"><color rgb="FFE2E8F0"/></top><bottom/><diagonal/></border><border><left/><right/><top style="medium"><color rgb="FF94A3B8"/></top><bottom/><diagonal/></border><border><left/><right style="thin"><color rgb="FFE2E8F0"/></right><top style="medium"><color rgb="FF94A3B8"/></top><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="96"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" pivotButton="0" quotePrefix="0" xfId="0"/><xf numFmtId="1" fontId="4" fillId="4" borderId="3" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="164" fontId="6" fillId="5" borderId="3" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="9" fontId="7" fillId="6" borderId="3" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="49" fontId="8" fillId="4" borderId="3" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="9" fillId="2" borderId="8" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" indent="1"/></xf><xf numFmtId="0" fontId="9" fillId="2" borderId="8" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="10" fillId="7" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf><xf numFmtId="0" fontId="11" fillId="7" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf><xf numFmtId="0" fontId="10" fillId="4" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf><xf numFmtId="0" fontId="11" fillId="4" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf><xf numFmtId="0" fontId="12" fillId="8" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="164" fontId="13" fillId="9" borderId="9" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="13" fillId="9" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="9" fillId="10" borderId="8" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf><xf numFmtId="0" fontId="9" fillId="10" borderId="8" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="13" fillId="9" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="3" fontId="10" fillId="7" borderId="9" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="164" fontId="14" fillId="7" borderId="9" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="2" fillId="7" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf><xf numFmtId="0" fontId="15" fillId="11" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="3" fontId="10" fillId="4" borderId="9" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="164" fontId="14" fillId="4" borderId="9" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="2" fillId="4" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf><xf numFmtId="0" fontId="16" fillId="12" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="12" fillId="8" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="17" fillId="13" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="18" fillId="3" borderId="10" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="3" fontId="18" fillId="3" borderId="10" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="164" fontId="18" fillId="3" borderId="10" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="18" fillId="3" borderId="10" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" indent="1"/></xf><xf numFmtId="0" fontId="9" fillId="2" borderId="8" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf><xf numFmtId="0" fontId="14" fillId="7" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="20" fillId="8" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="10" fillId="7" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" indent="1"/></xf><xf numFmtId="0" fontId="14" fillId="7" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" indent="1"/></xf><xf numFmtId="3" fontId="18" fillId="7" borderId="9" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="3" fontId="13" fillId="7" borderId="9" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="3" fontId="14" fillId="7" borderId="9" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="164" fontId="13" fillId="9" borderId="9" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="11" fillId="7" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" indent="1"/></xf><xf numFmtId="0" fontId="14" fillId="4" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="10" fillId="4" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" indent="1"/></xf><xf numFmtId="0" fontId="14" fillId="4" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" indent="1"/></xf><xf numFmtId="3" fontId="18" fillId="4" borderId="9" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="3" fontId="13" fillId="4" borderId="9" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="3" fontId="14" fillId="4" borderId="9" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="11" fillId="4" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" indent="1"/></xf><xf numFmtId="0" fontId="21" fillId="9" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="22" fillId="12" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="164" fontId="13" fillId="9" borderId="10" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="23" fillId="7" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="7" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="24" fillId="15" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="25" fillId="7" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="7" borderId="12" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="26" fillId="7" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="27" fillId="16" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="23" fillId="4" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="4" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="25" fillId="4" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="4" borderId="12" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="26" fillId="4" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="28" fillId="6" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="29" fillId="17" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="30" fillId="18" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="31" fillId="19" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="32" fillId="5" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="33" fillId="20" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="4" borderId="2" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="5" borderId="5" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="6" borderId="6" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="4" borderId="7" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" wrapText="1"/></xf><xf numFmtId="0" fontId="5" fillId="4" borderId="4" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="5" fillId="5" borderId="4" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="5" fillId="6" borderId="4" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="top" wrapText="1"/></xf><xf numFmtId="3" fontId="10" fillId="4" borderId="9" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="13" applyBorder="1" pivotButton="0" quotePrefix="0" xfId="0"/><xf numFmtId="0" fontId="11" fillId="7" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf><xf numFmtId="0" fontId="2" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" indent="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="14" applyBorder="1" pivotButton="0" quotePrefix="0" xfId="0"/><xf numFmtId="0" fontId="11" fillId="4" borderId="9" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" pivotButton="0" quotePrefix="0" xfId="0"/><xf numFmtId="3" fontId="10" fillId="7" borderId="9" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="9" fillId="2" borderId="8" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="15" applyBorder="1" pivotButton="0" quotePrefix="0" xfId="0"/><xf numFmtId="0" fontId="18" fillId="3" borderId="10" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" indent="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="16" applyBorder="1" pivotButton="0" quotePrefix="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="17" applyBorder="1" pivotButton="0" quotePrefix="0" xfId="0"/><xf numFmtId="0" fontId="19" fillId="0" borderId="0" applyFont="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" indent="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center"/></xf><xf numFmtId="0" fontId="2" fillId="3" borderId="0" applyFont="1" applyFill="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="9" fillId="10" borderId="11" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="9" fillId="14" borderId="8" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="3" borderId="14" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="left" vertical="center" indent="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="9"><dxf><font><name val="Calibri"/><b val="1"/><color rgb="FF475569"/><sz val="10"/></font><fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill></dxf><dxf><font><name val="Calibri"/><b val="1"/><color rgb="FF92400E"/><sz val="10"/></font><fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill></dxf><dxf><font><name val="Calibri"/><b val="1"/><color rgb="FF991B1B"/><sz val="10"/></font><fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill></dxf><dxf><font><name val="Calibri"/><b val="1"/><color rgb="FF166534"/><sz val="10"/></font><fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill></dxf><dxf><font><name val="Calibri"/><b val="1"/><color rgb="FF991B1B"/><sz val="10"/></font><fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill></dxf><dxf><font><name val="Calibri"/><b val="1"/><color rgb="FF92400E"/><sz val="10"/></font><fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill></dxf><dxf><font><name val="Calibri"/><b val="1"/><color rgb="FF991B1B"/><sz val="10"/></font><fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill></dxf><dxf><font><name val="Calibri"/><b val="1"/><color rgb="FF92400E"/><sz val="10"/></font><fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill></dxf><dxf><font><name val="Calibri"/><b val="1"/><color rgb="FF991B1B"/><sz val="10"/></font><fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill></dxf></dxfs><tableStyles count="0" defaultTableStyle="TableStyleMedium9" defaultPivotStyle="PivotStyleLight16"/></styleSheet>`;
}

function buildThemeXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F497D"/></a:dk2><a:lt2><a:srgbClr val="EEECE1"/></a:lt2><a:accent1><a:srgbClr val="4F81BD"/></a:accent1><a:accent2><a:srgbClr val="C0504D"/></a:accent2><a:accent3><a:srgbClr val="9BBB59"/></a:accent3><a:accent4><a:srgbClr val="8064A2"/></a:accent4><a:accent5><a:srgbClr val="4BACC6"/></a:accent5><a:accent6><a:srgbClr val="F79646"/></a:accent6><a:hlink><a:srgbClr val="0000FF"/></a:hlink><a:folHlink><a:srgbClr val="800080"/></a:folHlink></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Cambria"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"><a:tint val="50000"/><a:satMod val="300000"/></a:schemeClr></a:gs><a:gs pos="35000"><a:schemeClr val="phClr"><a:tint val="37000"/><a:satMod val="300000"/></a:schemeClr></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"><a:tint val="15000"/><a:satMod val="350000"/></a:schemeClr></a:gs></a:gsLst><a:lin ang="16200000" scaled="1"/></a:gradFill><a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"><a:shade val="51000"/><a:satMod val="130000"/></a:schemeClr></a:gs><a:gs pos="80000"><a:schemeClr val="phClr"><a:shade val="93000"/><a:satMod val="130000"/></a:schemeClr></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"><a:shade val="94000"/><a:satMod val="135000"/></a:schemeClr></a:gs></a:gsLst><a:lin ang="16200000" scaled="0"/></a:gradFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln><a:ln w="25400" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln><a:ln w="38100" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"/></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"/></a:gs></a:gsLst></a:gradFill><a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"/></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"/></a:gs></a:gsLst></a:gradFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
}

function buildDrawing1Xml(chart2RowOffset = 16): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<wsDr xmlns="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"><oneCellAnchor><from><col>5</col><colOff>0</colOff><row>4</row><rowOff>0</rowOff></from><ext cx="6048000" cy="3000000"/><graphicFrame><nvGraphicFramePr><cNvPr id="1" name="Chart 1"/><cNvGraphicFramePr/></nvGraphicFramePr><xfrm/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/></a:graphicData></a:graphic></graphicFrame><clientData/></oneCellAnchor><oneCellAnchor><from><col>5</col><colOff>0</colOff><row>${chart2RowOffset}</row><rowOff>0</rowOff></from><ext cx="6048000" cy="3276000"/><graphicFrame><nvGraphicFramePr><cNvPr id="2" name="Chart 2"/><cNvGraphicFramePr/></nvGraphicFramePr><xfrm/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId2"/></a:graphicData></a:graphic></graphicFrame><clientData/></oneCellAnchor></wsDr>`;
}

function pickIntegerMajorUnit(maxVal: number): number {
  if (maxVal <= 8) return 1;
  if (maxVal <= 16) return 2;
  if (maxVal <= 40) return 5;
  if (maxVal <= 80) return 10;
  return Math.max(10, Math.ceil(maxVal / 8 / 5) * 5);
}

function buildBarChartXml(params: {
  title: string;
  seriesTitleFormula: string;
  catFormula: string;
  valFormula: string;
  barColorHex: string;
  maxValue: number;
}): string {
  const majorUnit = pickIntegerMajorUnit(Math.max(1, params.maxValue));
  const axisMax = Math.max(majorUnit, Math.ceil(Math.max(1, params.maxValue) / majorUnit) * majorUnit);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart"><roundedCorners val="0"/><chart><title><tx><rich><a:bodyPr xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/><a:p xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:pPr><a:defRPr sz="1100" b="1"/></a:pPr><a:r><a:t>${xmlEsc(params.title)}</a:t></a:r></a:p></rich></tx><overlay val="0"/></title><autoTitleDeleted val="0"/><plotArea><layout/><barChart><barDir val="bar"/><grouping val="clustered"/><varyColors val="0"/><ser><idx val="0"/><order val="0"/><tx><strRef><f>${xmlEsc(params.seriesTitleFormula)}</f></strRef></tx><spPr><a:solidFill xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:srgbClr val="${params.barColorHex}"/></a:solidFill><a:ln xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" w="0"><a:noFill/></a:ln></spPr><invertIfNegative val="0"/><cat><strRef><f>${xmlEsc(params.catFormula)}</f></strRef></cat><val><numRef><f>${xmlEsc(params.valFormula)}</f></numRef></val></ser><dLbls><showLegendKey val="0"/><showVal val="1"/><showCatName val="0"/><showSerName val="0"/><showPercent val="0"/><showBubbleSize val="0"/></dLbls><gapWidth val="150"/><axId val="10"/><axId val="100"/></barChart><catAx><axId val="10"/><scaling><orientation val="minMax"/></scaling><delete val="0"/><axPos val="l"/><majorTickMark val="none"/><minorTickMark val="none"/><tickLblPos val="low"/><crossAx val="100"/><crosses val="autoZero"/><auto val="1"/><lblAlgn val="ctr"/><lblOffset val="100"/></catAx><valAx><axId val="100"/><scaling><orientation val="minMax"/><min val="0"/><max val="${axisMax}"/></scaling><delete val="0"/><axPos val="b"/><majorGridlines><spPr><a:ln xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:solidFill><a:srgbClr val="E2E8F0"/></a:solidFill></a:ln></spPr></majorGridlines><numFmt formatCode="0" sourceLinked="0"/><majorTickMark val="none"/><minorTickMark val="none"/><tickLblPos val="low"/><crossAx val="10"/><crosses val="autoZero"/><majorUnit val="${majorUnit}"/></valAx></plotArea><legend><legendPos val="b"/><delete val="1"/></legend><plotVisOnly val="1"/><dispBlanksAs val="gap"/></chart></chartSpace>`;
}

export function formatLocalDateTime(isoInput?: string): string {
  const d = isoInput ? new Date(isoInput) : new Date();
  if (Number.isNaN(d.getTime())) {
    return (isoInput || new Date().toISOString()).replace('T', ' ').slice(0, 19);
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function sheet2MethodStyle(method: string): number {
  switch (method.toUpperCase()) {
    case 'GET':
      return 33;
    case 'POST':
      return 48;
    case 'PUT':
    case 'PATCH':
      return 49;
    case 'DELETE':
      return 20;
    default:
      return 33;
  }
}

function compactJson(val: unknown, maxLen = 195): string {
  if (val === undefined || val === null || val === '') return '';
  const str = typeof val === 'string' ? val : JSON.stringify(val);
  if (str.length <= maxLen) return str;
  return `${str.slice(0, maxLen - 3)}...`;
}

function shortUrlPath(rawUrlOrPath: string): string {
  if (!rawUrlOrPath) return '/';
  try {
    if (/^https?:\/\//i.test(rawUrlOrPath)) {
      const u = new URL(rawUrlOrPath);
      return `${u.pathname}${u.search}`;
    }
  } catch {
    // keep raw path
  }
  return rawUrlOrPath;
}

function formatPathParameters(template: string, actualPath: string): string[] {
  const path = template.replace(/^\/+|\/+$/g, '').replace(/\{\{([^{}]+)\}\}/g, '{$1}');
  const parts = path.split(/\{([^{}]+)\}/);
  const names = parts.filter((_part, index) => index % 2 === 1);
  if (names.length === 0) return [];

  const pattern = parts.map((part, index) =>
    index % 2 === 1 ? '([^/]*?)' : part.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'),
  ).join('');
  // Match the suffix because the executed URL may include a server base path.
  const match = new RegExp('(?:^|/)' + pattern + '/?$').exec(actualPath.split(/[?#]/, 1)[0]);
  if (!match) return [];

  return names.map((name, index) => {
    const encoded = match[index + 1];
    let value = encoded;
    try {
      value = decodeURIComponent(encoded);
    } catch {
      // Keep malformed encodings visible as entered.
    }
    return name + ' = ' + (value || '""');
  });
}

function inferPriority(r: TestResultRecord): 'P1' | 'P2' {
  if (r.category === 'SECURITY' || r.category === 'STATEFUL') return 'P1';
  if (r.category === 'POSITIVE') {
    return /query param/i.test(r.title) ? 'P2' : 'P1';
  }
  if (r.category === 'BOUNDARY') return 'P1';
  if (/missing required|409|conflict|duplicate|empty|cancel/i.test(r.title)) return 'P1';
  return 'P2';
}

type TechniqueKind = 'BVA' | 'SEC' | 'STATE' | 'EP' | 'E2E' | 'FUNC';

function classifyTechnique(r: TestResultRecord, setupCount: number): {
  kind: TechniqueKind;
  labelVi: string;
  labelEn: string;
  style: number;
} {
  if (r.category === 'BOUNDARY') {
    return {
      kind: 'BVA',
      labelVi: 'Phân tích giá trị biên (BVA)',
      labelEn: 'Boundary value analysis (BVA)',
      style: 68,
    };
  }
  if (r.category === 'SECURITY') {
    return {
      kind: 'SEC',
      labelVi: 'Kiểm thử bảo mật (Injection)',
      labelEn: 'Security / Injection testing',
      style: 65,
    };
  }
  if (r.category === 'STATEFUL' || /409|conflict|state|duplicate|repeat|empty|idempoten/i.test(r.title)) {
    return {
      kind: 'STATE',
      labelVi: 'Kiểm thử chuyển trạng thái',
      labelEn: 'State transition testing',
      style: 63,
    };
  }
  if (r.category === 'NEGATIVE') {
    return {
      kind: 'EP',
      labelVi: 'Phân vùng tương đương (EP)',
      labelEn: 'Equivalence partitioning (EP)',
      style: 57,
    };
  }
  if (setupCount >= 2) {
    return {
      kind: 'E2E',
      labelVi: 'Luồng nghiệp vụ tích hợp (E2E)',
      labelEn: 'End-to-end workflow (E2E)',
      style: 64,
    };
  }
  return {
    kind: 'FUNC',
    labelVi: 'Kiểm thử chức năng (Functional)',
    labelEn: 'Functional API testing',
    style: 67,
  };
}

function buildHumanPreconditions(
  r: TestResultRecord,
  tc: TestCase | undefined,
  opMap: Map<string, ParsedOperation>,
  isVi: boolean,
): string {
  const executedSetup = r.setupTrace;
  const plannedSetup = tc?.setupSteps ?? [];
  const stepOps =
    executedSetup.length > 0
      ? executedSetup.map((s) => ({
          opId: s.operationId || '',
          method: s.resolvedRequest.method,
          path: shortUrlPath(s.resolvedRequest.url).split('?')[0],
          vars: Object.keys(s.extractedVariables),
        }))
      : plannedSetup.map((s) => ({
          opId: s.operationId || '',
          method: s.method,
          path: s.path,
          vars: s.extractions.map((e) => e.variableName),
        }));

  if (stepOps.length === 0) {
    return isVi
      ? '1. Hệ thống API sẵn sàng.\n2. Không cần dữ liệu tiền điều kiện.'
      : '1. Target API system is reachable.\n2. No prerequisite test data required.';
  }

  // Clean domain-aware numbered statements matching the approved template
  if (/duplicate unique/i.test(r.title)) {
    return isVi
      ? '1. Đã tồn tại bản ghi với cùng giá trị định danh duy nhất (email/key) trong phiên kiểm thử.'
      : '1. A record with the same unique identifier (email/key) already exists in this test session.';
  }
  if (/empty container/i.test(r.title)) {
    return isVi
      ? '1. Đã có khách hàng hợp lệ.\n2. Có giỏ hàng đang mở nhưng chưa có sản phẩm.'
      : '1. Valid customer exists.\n2. An OPEN cart exists with zero items.';
  }
  if (/repeat cancellation/i.test(r.title)) {
    return isVi
      ? '1. Đã tồn tại đơn hàng hợp lệ (orderId).\n2. Đơn hàng đã ở trạng thái CANCELLED trước đó.'
      : '1. Valid order exists (orderId).\n2. Order has already transitioned to CANCELLED state.';
  }
  if (/idempotency check/i.test(r.title)) {
    return isVi
      ? '1. Tài nguyên cha đang ở trạng thái mở hợp lệ.\n2. Thao tác PUT đầu tiên đã được áp dụng thành công trước đó.'
      : '1. Parent resource is in a valid mutable state.\n2. The initial PUT payload has already been applied once.';
  }

  const lines: string[] = [];
  const hasAuth = stepOps.some((s) => s.vars.includes('authToken') || /login|token/i.test(s.path));
  if (hasAuth) {
    lines.push(
      isVi
        ? 'Đã đăng ký và đăng nhập tài khoản hợp lệ (cấp authToken).'
        : 'Authenticated test user account registered and signed in (authToken issued).',
    );
  }

  const nonAuthSteps = stepOps.filter(
    (s) => !s.vars.includes('authToken') && !/register|signup|login|auth\/token/i.test(s.path),
  );

  const lastStep = nonAuthSteps[nonAuthSteps.length - 1];
  if (lastStep) {
    const allVars = Array.from(new Set(nonAuthSteps.flatMap((s) => s.vars)));
    if (allVars.includes('orderId')) {
      lines.push(
        isVi ? 'Đã có giỏ hàng chứa sản phẩm hợp lệ.' : 'Populated cart with valid product item exists.',
        isVi ? 'Đã tạo đơn hàng ở trạng thái PLACED (orderId).' : 'Order created in PLACED status (orderId).',
      );
    } else if (allVars.includes('cartId') && nonAuthSteps.some((s) => s.method === 'PUT')) {
      lines.push(
        isVi ? 'Đã có giỏ hàng đang mở (cartId).' : 'Valid OPEN cart exists (cartId).',
        isVi ? 'Giỏ hàng đã chứa sẵn sản phẩm hợp lệ.' : 'Cart already contains a valid product item.',
      );
    } else if (allVars.includes('cartId') && allVars.includes('productId')) {
      lines.push(
        isVi ? 'Đã có giỏ hàng đang mở (cartId).' : 'Valid OPEN cart exists (cartId).',
        isVi ? 'Hệ thống có sẵn sản phẩm hợp lệ (productId).' : 'Valid catalog product exists (productId).',
      );
    } else if (allVars.includes('cartId')) {
      lines.push(
        isVi ? 'Đã có khách hàng hợp lệ.' : 'Valid customer account exists.',
        isVi ? 'Đã tạo giỏ hàng đang mở (cartId).' : 'Valid OPEN cart created (cartId).',
      );
    } else {
      for (const st of nonAuthSteps.slice(-2)) {
        const meta = opMap.get(st.opId);
        const summary = meta?.summary || st.opId || `${st.method} ${st.path}`;
        const varHint = st.vars.length > 0 ? ` (${st.vars.join(', ')})` : '';
        lines.push(
          isVi
            ? `Đã hoàn tất bước chuẩn bị "${summary}"${varHint}.`
            : `Prerequisite "${summary}" completed${varHint}.`,
        );
      }
    }
  }

  if (lines.length === 0) {
    lines.push(
      isVi ? 'Hệ thống API sẵn sàng thực thi.' : 'Target API system is ready.',
    );
  }

  return lines.map((txt, idx) => `${idx + 1}. ${txt}`).join('\n');
}

function estimateSheet3RowHeight(cells: CellSpec[], colWidths: number[]): number {
  let maxVisualLines = 1;
  for (let i = 0; i < cells.length; i += 1) {
    const text = String(cells[i]?.value ?? '');
    if (!text) continue;
    const effectiveWidth = Math.max(8, (colWidths[i] ?? 20) - 3);
    let count = 0;
    for (const line of text.split('\n')) {
      count += Math.max(1, Math.ceil(line.length / effectiveWidth));
    }
    if (count > maxVisualLines) maxVisualLines = count;
  }
  return Math.min(285, Math.max(76, Math.round(maxVisualLines * 14.8 + 16)));
}

export function buildThreeSheetXlsx(
  spec: SpecRecord,
  run: TestRunRecord,
  results: TestResultRecord[],
  lang: 'en' | 'vi' = 'en',
  testCases: TestCase[] = [],
): Buffer {
  const isVi = lang === 'vi';
  const cov = run.coverage;
  const sortedResults = [...results].sort((a, b) => a.stableId.localeCompare(b.stableId));

  const execDate = formatLocalDateTime(run.finishedAt);
  const buildVer = `${displaySpecVersion(spec)} (OpenAPI ${spec.openApiVersion})`;
  const execBy = `AI API Runner (${run.id})`;

  const s1Name = isVi ? '1. Tổng Quan' : '1. Summary';
  const s2Name = isVi ? '2. Độ Phủ API' : '2. API Coverage';
  const s3Name = isVi ? '3. Chi Tiết Test' : '3. Test Cases';

  const opsList = cov.operationsBreakdown;
  const lastS2 = Math.max(6, 5 + opsList.length);
  const totS2 = lastS2 + 1;
  const lastS3 = Math.max(6, 5 + sortedResults.length);

  const codesStr = cov.observedStatusCodes.join(', ') || '-';
  const codesCount = cov.observedStatusCodes.length;
  const totalCount = sortedResults.length;
  const passCount = sortedResults.filter((r) => r.verdict === 'PASS').length;
  const failCount = sortedResults.filter((r) => r.verdict === 'FAIL').length;
  const blockedCount = sortedResults.filter((r) => r.verdict === 'SETUP_ERROR').length;
  const passRatio = totalCount > 0 ? passCount / totalCount : 0;
  const covRatio = cov.totalOperationsInSpec > 0 ? cov.testedOperationsCount / cov.totalOperationsInSpec : 0;

  // ==================== SHEET 1: EXECUTIVE SUMMARY + 4 KPI CARDS + 2 CHARTS ====================
  const s1Cols = [
    { min: 1, max: 1, width: 36 },
    { min: 2, max: 2, width: 26 },
    { min: 3, max: 3, width: 21 },
    { min: 4, max: 4, width: 48 },
    { min: 5, max: 5, width: 3 },
    { min: 6, max: 11, width: 14.5 },
    { min: 12, max: 12, width: 13 },
  ];

  const catDefinitions: Array<{
    cat: TestCategory;
    shortTag: string;
    badgeStyle: number;
    evenRow: boolean;
    descVi: string;
    descEn: string;
  }> = [
    {
      cat: 'POSITIVE',
      shortTag: 'POS',
      badgeStyle: 16,
      evenRow: true,
      descVi: 'Kiểm thử chức năng & luồng tích hợp (Happy path, tạo dữ liệu động)',
      descEn: 'Functional & E2E workflow testing (Happy path, dynamic setup)',
    },
    {
      cat: 'NEGATIVE',
      shortTag: 'NEG',
      badgeStyle: 20,
      evenRow: false,
      descVi: 'Phân vùng tương đương không hợp lệ (400/422, 404 & xung đột 409)',
      descEn: 'Invalid equivalence partitioning (400/422, 404 & 409 conflicts)',
    },
    {
      cat: 'BOUNDARY',
      shortTag: 'BND',
      badgeStyle: 24,
      evenRow: true,
      descVi: 'Phân tích giá trị biên (BVA: min / max / độ dài chuỗi)',
      descEn: 'Boundary value analysis (BVA: min / max / string length)',
    },
    {
      cat: 'STATEFUL',
      shortTag: 'STF',
      badgeStyle: 25,
      evenRow: false,
      descVi: 'Kiểm thử chuyển trạng thái & tính lũy đẳng (Idempotency)',
      descEn: 'State transition & idempotency invariant verification',
    },
    {
      cat: 'SECURITY',
      shortTag: 'SEC',
      badgeStyle: 26,
      evenRow: true,
      descVi: 'Kiểm thử bảo mật đầu vào (Null-Byte \\u0000 & SQL Injection probe)',
      descEn: 'Input security hardening (Null-Byte \\u0000 & SQL Injection probes)',
    },
  ];

  const s1Rows: RowSpec[] = [
    { r: 1, height: 8.1, rowStyle: 82, cells: [] },
    {
      r: 2,
      height: 33.95,
      rowStyle: 82,
      cells: [
        {
          value: isVi
            ? `BÁO CÁO KẾT QUẢ KIỂM THỬ API — ${spec.title.toUpperCase()}`
            : `API TESTING EXECUTION REPORT — ${spec.title.toUpperCase()}`,
          style: 90,
        },
      ],
    },
    {
      r: 3,
      height: 24,
      rowStyle: 82,
      cells: [
        {
          value: isVi
            ? `Môi trường: ${run.targetBaseUrl}   •   Phiên bản: ${buildVer}   •   Run ID: ${run.id}   •   Hoàn tất: ${execDate}   •   AI-Powered API Testing Platform`
            : `Environment: ${run.targetBaseUrl}   •   Build: ${buildVer}   •   Run ID: ${run.id}   •   Completed: ${execDate}   •   AI-Powered API Testing Platform`,
          style: 92,
        },
      ],
    },
    { r: 4, height: 9.95, rowStyle: 82, cells: [] },
    {
      r: 5,
      height: 21.95,
      rowStyle: 82,
      cells: [
        { value: isVi ? 'TỔNG KỊCH BẢN ĐÃ CHẠY' : 'TOTAL SCENARIOS EXECUTED', style: 69 },
        { value: isVi ? 'TỶ LỆ ĐẠT (PASS RATE)' : 'OVERALL PASS RATE', style: 70 },
        { value: isVi ? 'ĐỘ PHỦ API' : 'API COVERAGE', style: 71 },
        { value: isVi ? 'MÃ HTTP THỰC TẾ ĐÃ PHỦ' : 'OBSERVED HTTP CODES', style: 72 },
      ],
    },
    {
      r: 6,
      height: 32.1,
      rowStyle: 82,
      cells: [
        {
          formula: `COUNTA('${s3Name}'!A6:A${lastS3})`,
          value: totalCount,
          style: 1,
        },
        {
          formula: `IF(A6=0,0,COUNTIF('${s3Name}'!J6:J${lastS3},"Pass")/A6)`,
          value: passRatio,
          style: 2,
        },
        {
          formula: `COUNTIF('${s2Name}'!E6:E${lastS2},">0")/COUNTA('${s2Name}'!D6:D${lastS2})`,
          value: covRatio,
          style: 3,
        },
        {
          value: `${codesCount} HTTP Codes`,
          style: 4,
        },
      ],
    },
    {
      r: 7,
      height: 21.95,
      rowStyle: 82,
      cells: [
        {
          value: isVi ? '100% kịch bản kích hoạt' : '100% enabled scenarios',
          style: 73,
        },
        {
          formula: `COUNTIF('${s3Name}'!J6:J${lastS3},"Pass")&" Pass • "&COUNTIF('${s3Name}'!J6:J${lastS3},"Fail")&" Fail • "&COUNTIF('${s3Name}'!J6:J${lastS3},"Blocked")&" Blocked"`,
          formulaResultType: 'str',
          value: `${passCount} Pass • ${failCount} Fail • ${blockedCount} Blocked`,
          style: 74,
        },
        {
          formula: `COUNTIF('${s2Name}'!E6:E${lastS2},">0")&" / "&COUNTA('${s2Name}'!D6:D${lastS2})&" Operations"`,
          formulaResultType: 'str',
          value: `${cov.testedOperationsCount} / ${cov.totalOperationsInSpec} Operations`,
          style: 75,
        },
        {
          value: `${codesStr}  •  Live HTTP`,
          style: 73,
        },
      ],
    },
    { r: 8, height: 12, rowStyle: 82, cells: [] },
    {
      r: 9,
      height: 26.1,
      rowStyle: 82,
      cells: [
        { value: isVi ? 'Chỉ số đánh giá (KPI)' : 'Evaluation Metric (KPI)', style: 5 },
        { value: isVi ? 'Giá trị ghi nhận' : 'Observed Value', style: 84 },
        { emptyNumeric: true, style: 85 },
        { value: isVi ? 'Trạng thái / Ghi chú' : 'Status / Notes', style: 84 },
      ],
    },
    {
      r: 10,
      height: 24,
      rowStyle: 82,
      cells: [
        { value: isVi ? 'Tài liệu OpenAPI (Spec)' : 'OpenAPI Specification', style: 7 },
        { value: `${spec.title} (${displaySpecVersion(spec)} • OpenAPI ${spec.openApiVersion})`, style: 78 },
        { emptyNumeric: true, style: 77 },
        { value: `${cov.totalOperationsInSpec} operations`, style: 78 },
      ],
    },
    {
      r: 11,
      height: 24,
      rowStyle: 82,
      cells: [
        { value: isVi ? 'Máy chủ kiểm thử (Target URL)' : 'Target Backend URL', style: 9 },
        { value: run.targetBaseUrl, style: 81 },
        { emptyNumeric: true, style: 77 },
        { value: 'Live HTTP', style: 11 },
      ],
    },
    {
      r: 12,
      height: 24,
      rowStyle: 82,
      cells: [
        { value: isVi ? 'Tổng số kịch bản đã chạy' : 'Total Scenarios Executed', style: 7 },
        { formula: `COUNTA('${s3Name}'!A6:A${lastS3})`, value: totalCount, style: 83 },
        { emptyNumeric: true, style: 77 },
        { value: isVi ? 'Toàn bộ kịch bản kích hoạt' : 'All enabled test cases', style: 78 },
      ],
    },
    {
      r: 13,
      height: 24,
      rowStyle: 82,
      cells: [
        { value: isVi ? 'Đạt (Pass)' : 'Passed (Pass)', style: 9 },
        { formula: `COUNTIF('${s3Name}'!J6:J${lastS3},"Pass")`, value: passCount, style: 76 },
        { emptyNumeric: true, style: 77 },
        { formula: 'IF(B12=0,0,B13/B12)', value: passRatio, style: 12 },
      ],
    },
    {
      r: 14,
      height: 24,
      rowStyle: 82,
      cells: [
        { value: isVi ? 'Thất bại do API (Fail)' : 'Failed — API Defect (Fail)', style: 7 },
        { formula: `COUNTIF('${s3Name}'!J6:J${lastS3},"Fail")`, value: failCount, style: 83 },
        { emptyNumeric: true, style: 77 },
        {
          formula: isVi
            ? 'IF(B14=0,"Không có lỗi hợp đồng","Cần kiểm tra lỗi")'
            : 'IF(B14=0,"Zero contract failures","Requires defect triage")',
          formulaResultType: 'str',
          value:
            failCount === 0
              ? isVi
                ? 'Không có lỗi hợp đồng'
                : 'Zero contract failures'
              : isVi
                ? 'Cần kiểm tra lỗi'
                : 'Requires defect triage',
          style: 78,
        },
      ],
    },
    {
      r: 15,
      height: 24,
      rowStyle: 82,
      cells: [
        { value: isVi ? 'Chặn tiền điều kiện (Blocked / Setup)' : 'Blocked — Precondition (Setup)', style: 9 },
        { formula: `COUNTIF('${s3Name}'!J6:J${lastS3},"Blocked")`, value: blockedCount, style: 76 },
        { emptyNumeric: true, style: 77 },
        {
          formula: isVi
            ? 'IF(B12=0,"0%","Tỷ lệ thực thi: "&TEXT((B12-B15)/B12,"0%"))'
            : 'IF(B12=0,"0%","Executable Rate: "&TEXT((B12-B15)/B12,"0%"))',
          formulaResultType: 'str',
          value: isVi
            ? `Tỷ lệ thực thi: ${Math.round(cov.executableTestRatePct)}%`
            : `Executable Rate: ${Math.round(cov.executableTestRatePct)}%`,
          style: 81,
        },
      ],
    },
    {
      r: 16,
      height: 24,
      rowStyle: 82,
      cells: [
        { value: isVi ? 'Độ bao phủ API (Operation Coverage)' : 'API Operation Coverage', style: 7 },
        {
          formula: `COUNTIF('${s2Name}'!E6:E${lastS2},">0")&" / "&COUNTA('${s2Name}'!D6:D${lastS2})&" ("&TEXT(COUNTIF('${s2Name}'!E6:E${lastS2},">0")/COUNTA('${s2Name}'!D6:D${lastS2}),"0%")&")"`,
          formulaResultType: 'str',
          value: `${cov.testedOperationsCount} / ${cov.totalOperationsInSpec} (${Math.round(cov.operationCoveragePct)}%)`,
          style: 78,
        },
        { emptyNumeric: true, style: 77 },
        {
          value: cov.operationCoveragePct === 100 ? '100% COVERED' : `${cov.operationCoveragePct}% COVERED`,
          style: cov.operationCoveragePct === 100 ? 13 : 24,
        },
      ],
    },
    {
      r: 17,
      height: 24,
      rowStyle: 82,
      cells: [
        { value: isVi ? 'Các mã HTTP thực tế đã phủ' : 'Observed HTTP Status Codes', style: 9 },
        { value: codesStr, style: 81 },
        { emptyNumeric: true, style: 77 },
        { value: `${codesCount} codes`, style: 81 },
      ],
    },
    { r: 18, height: 14.1, rowStyle: 82, cells: [] },
    {
      r: 19,
      height: 26.1,
      rowStyle: 82,
      cells: [
        { value: isVi ? 'Phân bổ theo Nhóm Kiểm Thử' : 'Test Category Breakdown', style: 14 },
        { value: isVi ? 'Số lượng bài test' : 'Test Count', style: 15 },
        { value: isVi ? 'Tỷ trọng (%)' : 'Share (%)', style: 15 },
        { value: isVi ? 'Mục tiêu & Kỹ thuật kiểm thử' : 'Testing Technique & Objective', style: 14 },
      ],
    },
    ...catDefinitions.map((cd, idx) => {
      const rNum = 20 + idx;
      const catCnt = cov.categoryCounts[cd.cat] ?? 0;
      return {
        r: rNum,
        height: 27.95,
        rowStyle: 82,
        cells: [
          { value: cd.cat, style: cd.badgeStyle },
          {
            formula: `COUNTIF('${s3Name}'!$A$6:$A$${lastS3},"*-${cd.shortTag}-*")`,
            value: catCnt,
            style: cd.evenRow ? 17 : 21,
          },
          {
            formula: `IF($B$25=0,0,B${rNum}/$B$25)`,
            value: totalCount > 0 ? catCnt / totalCount : 0,
            style: cd.evenRow ? 18 : 22,
          },
          {
            value: isVi ? cd.descVi : cd.descEn,
            style: cd.evenRow ? 19 : 23,
          },
        ],
      };
    }),
    {
      r: 25,
      height: 26.1,
      rowStyle: 82,
      cells: [
        { value: isVi ? 'TỔNG CỘNG' : 'TOTAL', style: 27 },
        { formula: 'SUM(B20:B24)', value: totalCount, style: 28 },
        { formula: 'SUM(C20:C24)', value: totalCount > 0 ? 1 : 0, style: 29 },
        {
          value: isVi
            ? `Bao phủ đầy đủ 5 nhóm kiểm thử theo đặc tả OpenAPI ${spec.openApiVersion}`
            : `Comprehensive 5-category coverage grounded in OpenAPI ${spec.openApiVersion}`,
          style: 86,
        },
      ],
    },
  ];

  const sheet1Xml = renderWorksheetXml({
    rows: s1Rows,
    cols: s1Cols,
    merges: [
      'A2:L2',
      'A3:L3',
      'B9:C9',
      'B10:C10',
      'B11:C11',
      'B12:C12',
      'B13:C13',
      'B14:C14',
      'B15:C15',
      'B16:C16',
      'B17:C17',
    ],
    sheetViewsXml: `<sheetViews><sheetView showGridLines="1" workbookViewId="0"/></sheetViews>`,
    conditionalFormattingsXml:
      `<conditionalFormatting sqref="B14:C14"><cfRule type="cellIs" priority="1" operator="greaterThan" dxfId="2"><formula>0</formula></cfRule></conditionalFormatting>` +
      `<conditionalFormatting sqref="B15:C15"><cfRule type="cellIs" priority="2" operator="greaterThan" dxfId="1"><formula>0</formula></cfRule></conditionalFormatting>`,
    drawingRelId: 'rId1',
  });

  // ==================== SHEET 2: API COVERAGE MATRIX (LINKED TO SHEET 3) ====================
  const s2Cols = [
    { min: 1, max: 1, width: 6 },
    { min: 2, max: 2, width: 11 },
    { min: 3, max: 3, width: 40 },
    { min: 4, max: 4, width: 22 },
    { min: 5, max: 5, width: 12 },
    { min: 6, max: 6, width: 10 },
    { min: 7, max: 7, width: 13 },
    { min: 8, max: 8, width: 11 },
    { min: 9, max: 9, width: 13 },
    { min: 10, max: 10, width: 25 },
  ];

  const s2Rows: RowSpec[] = [
    { r: 1, height: 8.1, rowStyle: 82, cells: [] },
    {
      r: 2,
      height: 33.95,
      rowStyle: 82,
      cells: [
        {
          value: isVi
            ? `MA TRẬN ĐỘ BAO PHỦ API — ${spec.title.toUpperCase()} (${cov.testedOperationsCount}/${cov.totalOperationsInSpec} — ${Math.round(cov.operationCoveragePct)}%)`
            : `PER-OPERATION API COVERAGE MATRIX — ${spec.title.toUpperCase()} (${cov.testedOperationsCount}/${cov.totalOperationsInSpec} — ${Math.round(cov.operationCoveragePct)}%)`,
          style: 90,
        },
      ],
    },
    {
      r: 3,
      height: 24,
      rowStyle: 82,
      cells: [
        {
          value: isVi
            ? `Môi trường: ${run.targetBaseUrl}   •   Phiên bản: ${buildVer}   •   Ngày thực thi: ${execDate}   •   Thực thi bởi: ${execBy}`
            : `Environment: ${run.targetBaseUrl}   •   Build: ${buildVer}   •   Execution Date: ${execDate}   •   Executed By: ${execBy}`,
          style: 95,
        },
        ...Array.from({ length: 9 }, () => ({ emptyNumeric: true, style: 80 })),
      ],
    },
    {
      r: 4,
      height: 20.1,
      rowStyle: 82,
      cells: [
        {
          value: isVi
            ? 'Thống kê tự động số lượng kịch bản, tỷ lệ Pass / Fail / Blocked (liên kết trực tiếp từ Sheet 3) và mã HTTP thực tế trên từng endpoint.'
            : 'Live cross-sheet statistics of executed scenarios, Pass / Fail / Blocked rates (linked from Sheet 3), and observed HTTP status codes per endpoint.',
          style: 89,
        },
      ],
    },
    {
      r: 5,
      height: 27.95,
      rowStyle: 82,
      cells: [
        { value: '#', style: 84 },
        { value: 'Method', style: 84 },
        { value: isVi ? 'Đường dẫn Endpoint' : 'Endpoint Path', style: 31 },
        { value: 'Operation ID', style: 31 },
        { value: isVi ? 'Tổng Test' : 'Total Tests', style: 15 },
        { value: 'Pass', style: 15 },
        { value: 'Fail', style: 15 },
        { value: 'Blocked', style: 15 },
        { value: isVi ? 'Tỷ lệ Pass' : 'Pass Rate', style: 15 },
        { value: isVi ? 'Mã HTTP thu được' : 'Observed HTTP Codes', style: 31 },
      ],
    },
    ...opsList.map((op, idx) => {
      const rNum = 6 + idx;
      const even = rNum % 2 === 0;
      const opPassRate = op.totalTests > 0 ? op.passed / op.totalTests : 0;
      return {
        r: rNum,
        height: 26.1,
        rowStyle: 82,
        cells: [
          { value: idx + 1, style: even ? 32 : 41 },
          { value: op.method, style: sheet2MethodStyle(op.method) },
          { value: op.path, style: even ? 34 : 42 },
          { value: op.operationId, style: even ? 35 : 43 },
          {
            formula: `COUNTIF('${s3Name}'!$B$6:$B$${lastS3},"*("&D${rNum}&")")`,
            value: op.totalTests,
            style: even ? 36 : 44,
          },
          {
            formula: `COUNTIFS('${s3Name}'!$B$6:$B$${lastS3},"*("&D${rNum}&")",'${s3Name}'!$J$6:$J$${lastS3},"Pass")`,
            value: op.passed,
            style: even ? 37 : 45,
          },
          {
            formula: `COUNTIFS('${s3Name}'!$B$6:$B$${lastS3},"*("&D${rNum}&")",'${s3Name}'!$J$6:$J$${lastS3},"Fail")`,
            value: op.failed,
            style: even ? 38 : 46,
          },
          {
            formula: `COUNTIFS('${s3Name}'!$B$6:$B$${lastS3},"*("&D${rNum}&")",'${s3Name}'!$J$6:$J$${lastS3},"Blocked")`,
            value: op.setupErrors,
            style: even ? 38 : 46,
          },
          {
            formula: `IF(E${rNum}=0,0,F${rNum}/E${rNum})`,
            value: opPassRate,
            style: 39,
          },
          {
            value: op.observedStatuses.join(', ') || '-',
            style: even ? 40 : 47,
          },
        ],
      };
    }),
    {
      r: totS2,
      height: 27.95,
      rowStyle: 82,
      cells: [
        {
          value: isVi
            ? `TỔNG CỘNG (${cov.testedOperationsCount} / ${cov.totalOperationsInSpec} Endpoints — ${Math.round(cov.operationCoveragePct)}% Bao Phủ)`
            : `TOTAL (${cov.testedOperationsCount} / ${cov.totalOperationsInSpec} Endpoints — ${Math.round(cov.operationCoveragePct)}% Covered)`,
          style: 86,
        },
        { emptyNumeric: true, style: 87 },
        { emptyNumeric: true, style: 87 },
        { emptyNumeric: true, style: 88 },
        { formula: `SUM(E6:E${lastS2})`, value: totalCount, style: 28 },
        { formula: `SUM(F6:F${lastS2})`, value: passCount, style: 28 },
        { formula: `SUM(G6:G${lastS2})`, value: failCount, style: 28 },
        { formula: `SUM(H6:H${lastS2})`, value: blockedCount, style: 28 },
        { formula: `IF(E${totS2}=0,0,F${totS2}/E${totS2})`, value: passRatio, style: 50 },
        { value: codesStr, style: 86 },
      ],
    },
  ];

  const sheet2Xml = renderWorksheetXml({
    rows: s2Rows,
    cols: s2Cols,
    merges: [`A2:J2`, `A3:J3`, `A4:J4`, `A${totS2}:D${totS2}`],
    autoFilterRef: `A5:J${lastS2}`,
    sheetViewsXml: `<sheetViews><sheetView showGridLines="1" workbookViewId="0"><pane ySplit="5" topLeftCell="A6" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A6" sqref="A6"/></sheetView></sheetViews>`,
    conditionalFormattingsXml:
      `<conditionalFormatting sqref="G6:G${totS2}"><cfRule type="cellIs" priority="1" operator="greaterThan" dxfId="2"><formula>0</formula></cfRule></conditionalFormatting>` +
      `<conditionalFormatting sqref="H6:H${totS2}"><cfRule type="cellIs" priority="2" operator="greaterThan" dxfId="1"><formula>0</formula></cfRule></conditionalFormatting>` +
      `<conditionalFormatting sqref="I6:I${totS2}"><cfRule type="cellIs" priority="3" operator="lessThan" dxfId="2"><formula>1</formula></cfRule></conditionalFormatting>`,
  });

  // ==================== SHEET 3: QA TEST CASE SPECIFICATION & EVIDENCE ====================
  const opMap = new Map(spec.operations.map((o) => [o.operationId, o]));
  const tcById = new Map(testCases.map((tc) => [tc.id, tc]));
  const tcByStableId = new Map(testCases.map((tc) => [tc.stableId, tc]));

  const s3WidthNums = [25, 30, 11, 32, 34, 38, 46, 40, 44, 13, 24, 26];
  const s3Cols = s3WidthNums.map((w, idx) => ({ min: idx + 1, max: idx + 1, width: w }));

  const s3SubtitleCached = isVi
    ? `Dữ liệu kiểm thử tự động khởi tạo theo phiên. Đã thực thi ${totalCount} kịch bản (${passCount} Pass • ${failCount} Fail • ${blockedCount} Blocked).  —  Nhóm cột A–H: Thiết kế kịch bản  |  Nhóm cột I–K: Bằng chứng thực thi.`
    : `Dynamic self-provisioning API test data. Executed ${totalCount} scenarios (${passCount} Pass • ${failCount} Fail • ${blockedCount} Blocked).  —  Columns A–H: Test Design  |  Columns I–K: Runtime Evidence.`;

  const s3SubtitleFormula = isVi
    ? `"Dữ liệu kiểm thử tự động khởi tạo theo phiên. Đã thực thi "&COUNTA(A6:A${lastS3})&" kịch bản ("&COUNTIF(J6:J${lastS3},"Pass")&" Pass • "&COUNTIF(J6:J${lastS3},"Fail")&" Fail • "&COUNTIF(J6:J${lastS3},"Blocked")&" Blocked).  —  Nhóm cột A–H: Thiết kế kịch bản  |  Nhóm cột I–K: Bằng chứng thực thi."`
    : `"Dynamic self-provisioning API test data. Executed "&COUNTA(A6:A${lastS3})&" scenarios ("&COUNTIF(J6:J${lastS3},"Pass")&" Pass • "&COUNTIF(J6:J${lastS3},"Fail")&" Fail • "&COUNTIF(J6:J${lastS3},"Blocked")&" Blocked).  —  Columns A–H: Test Design  |  Columns I–K: Runtime Evidence."`;

  const s3Headers = isVi
    ? [
        'Mã Test Case',
        'API / Hợp Đồng',
        'Độ Ưu Tiên',
        'Tên Kịch Bản Kiểm Thử',
        'Tiền Điều Kiện (Preconditions)',
        'Dữ Liệu Test (Test Data)',
        'Các Bước Thực Hiện (Test Steps)',
        'Kết Quả Kỳ Vọng (Expected Result)',
        'Kết Quả Thực Tế (Actual Result)',
        'Trạng Thái',
        'Mã Lỗi / Bằng Chứng',
        'Kỹ Thuật Test',
      ]
    : [
        'Test Case ID',
        'API Contract',
        'Priority',
        'Test Case Title',
        'Preconditions',
        'Test Data',
        'Test Steps',
        'Expected Result',
        'Actual Result',
        'Execution Status',
        'Defect ID / Evidence',
        'Test Technique',
      ];
  const s3HeaderStyles = [84, 84, 84, 84, 84, 84, 84, 84, 93, 15, 15, 94];

  const s3DataRows: RowSpec[] = sortedResults.map((r, idx) => {
    const rNum = 6 + idx;
    const even = rNum % 2 === 0;

    const op = opMap.get(r.operationId);
    const tc = tcById.get(r.testCaseId) || tcByStableId.get(r.stableId);
    const method = r.targetTrace?.resolvedRequest.method ?? tc?.request.method ?? op?.method ?? 'GET';
    const contractPath = op?.path ?? tc?.request.path ?? shortUrlPath(r.targetTrace?.resolvedRequest.url || '/');
    const actualPath = r.targetTrace?.resolvedRequest.url
      ? shortUrlPath(r.targetTrace.resolvedRequest.url)
      : tc?.request.path ?? contractPath;

    const apiContract = `${method} ${contractPath}\n(${r.operationId})`;
    const priority = inferPriority(r);
    const preconditions = buildHumanPreconditions(r, tc, opMap, isVi);

    const executedSetup = r.setupTrace;
    const plannedSetup = tc?.setupSteps ?? [];
    const setupCount = executedSetup.length > 0 ? executedSetup.length : plannedSetup.length;

    const request = r.targetTrace?.resolvedRequest;
    const dataLines = formatPathParameters(contractPath, actualPath);
    const pathWithoutFragment = actualPath.split('#', 1)[0];
    const queryStart = pathWithoutFragment.indexOf('?');
    const query = new URLSearchParams(queryStart < 0 ? '' : pathWithoutFragment.slice(queryStart + 1));
    if (!request) {
      for (const [name, value] of Object.entries(tc?.request.query ?? {})) {
        if (value != null) query.set(name, String(value));
      }
    }
    for (const [name, value] of query) {
      dataLines.push(name + ' = ' + (value || '""'));
    }

    const sentHeaders = request?.headers ?? tc?.request.headers ?? {};
    const authHdrKey = Object.keys(sentHeaders).find((k) =>
      /^(authorization|x-auth-token|x-api-key|api-key)$/i.test(k) ||
      k.toLowerCase() === op?.authHeader?.headerName.toLowerCase(),
    );
    if (authHdrKey) {
      dataLines.push(authHdrKey + (isVi ? ' = [đã ẩn]' : ' = [redacted]'));
    }
    const sentBody = request ? request.body : tc?.request.body;
    if (sentBody !== undefined) {
      const bodyText = sentBody === null || sentBody === '' ? JSON.stringify(sentBody) : compactJson(sentBody);
      dataLines.push('Body: ' + bodyText);
    }
    const testData = dataLines.join('\n');

    // Test Steps (1..N)
    const stepLines: string[] = [];
    let stepNo = 1;
    if (executedSetup.length > 0) {
      for (const s of executedSetup) {
        const extNames = Object.keys(s.extractedVariables);
        const extSuffix =
          extNames.length > 0
            ? isVi
              ? ` → trích xuất ${extNames.join(', ')}`
              : ` → capture ${extNames.join(', ')}`
            : '';
        stepLines.push(
          `${stepNo}. [Setup] ${s.resolvedRequest.method} ${shortUrlPath(s.resolvedRequest.url)} (HTTP ${s.response?.status ?? 'ERR'})${extSuffix}.`,
        );
        stepNo += 1;
      }
    } else if (plannedSetup.length > 0) {
      for (const s of plannedSetup) {
        stepLines.push(`${stepNo}. [Setup] ${s.method} ${s.path}.`);
        stepNo += 1;
      }
    }
    stepLines.push(
      isVi
        ? `${stepNo}. [Target] Gửi yêu cầu ${method} ${actualPath}${sentBody !== undefined ? ' kèm dữ liệu Test Data' : ''}.`
        : `${stepNo}. [Target] Send ${method} ${actualPath}${sentBody !== undefined ? ' with Test Data payload' : ''}.`,
    );
    stepNo += 1;
    stepLines.push(
      isVi
        ? `${stepNo}. [Verify] Kiểm tra mã phản hồi HTTP và các ràng buộc hợp đồng (Assertions).`
        : `${stepNo}. [Verify] Verify HTTP response status and contract assertions.`,
    );
    stepNo += 1;
    if (r.teardownTrace.length > 0) {
      const tdList = r.teardownTrace
        .map((td) => `${td.resolvedRequest.method} ${shortUrlPath(td.resolvedRequest.url)}`)
        .join(', ');
      stepLines.push(
        isVi
          ? `${stepNo}. [Teardown] Tự động dọn dữ liệu sau kiểm thử: ${tdList}.`
          : `${stepNo}. [Teardown] Clean up provisioned test data: ${tdList}.`,
      );
    }
    const testSteps = stepLines.join('\n');

    // Expected Result
    const expectedLines =
      tc && tc.assertions.length > 0
        ? tc.assertions.map((a) => `• ${a.description}`)
        : r.assertionOutcomes.length > 0
          ? r.assertionOutcomes.map((a) => `• ${a.description}`)
          : [isVi ? '• API phản hồi đúng đặc tả OpenAPI.' : '• Response conforms to OpenAPI contract.'];
    const expectedResult = expectedLines.join('\n');

    // Actual Result
    const passedAsrt = r.assertionOutcomes.filter((a) => a.passed).length;
    const totalAsrt = r.assertionOutcomes.length;
    let actualResult: string;
    if (r.verdict === 'SETUP_ERROR' && !r.targetTrace?.response) {
      actualResult = isVi
        ? `Dừng ở bước chuẩn bị dữ liệu (chưa gọi API đích):\n${r.failureReason || 'Lỗi Setup'}`
        : `Blocked during prerequisite setup (target not invoked):\n${r.failureReason || 'Setup failed'}`;
    } else {
      const status = r.targetTrace?.response?.status ?? 'ERR';
      const respPreview = compactJson(r.targetTrace?.response?.body, 195);
      const summaryLine = isVi
        ? `HTTP ${status} (${r.totalLatencyMs} ms) — Khớp ${passedAsrt}/${totalAsrt} tiêu chí.`
        : `HTTP ${status} (${r.totalLatencyMs} ms) — ${passedAsrt}/${totalAsrt} assertions matched.`;
      const reasonLine = r.failureReason ? `\n${isVi ? 'Chi tiết lệch' : 'Mismatch'}: ${r.failureReason}` : '';
      const bodyLine = respPreview ? `\nResponse: ${respPreview}` : '';
      actualResult = `${summaryLine}${reasonLine}${bodyLine}`;
    }

    const execStatus =
      r.verdict === 'PASS'
        ? 'Pass'
        : r.verdict === 'FAIL'
          ? 'Fail'
          : 'Blocked';
    const statusStyle = r.verdict === 'PASS' ? 16 : r.verdict === 'FAIL' ? 20 : 24;

    const statusNum = r.targetTrace?.response?.status ?? 'ERR';
    const evidence =
      r.verdict === 'PASS'
        ? `Run: ${run.id}\nHTTP ${statusNum} • ${r.totalLatencyMs} ms`
        : r.verdict === 'FAIL'
          ? `[DEFECT] ${r.failureReason || 'Contract mismatch'}\nRun: ${run.id} (HTTP ${statusNum})`
          : `[BLOCKED] ${r.failureReason || 'Precondition failed'}\nRun: ${run.id}`;

    const tech = classifyTechnique(r, setupCount);

    const cells: CellSpec[] = [
      { value: r.stableId, style: even ? 51 : 58 },
      { value: apiContract, style: even ? 52 : 59 },
      { value: priority, style: priority === 'P1' ? 53 : 66 },
      { value: r.title, style: even ? 54 : 60 },
      { value: preconditions, style: even ? 52 : 59 },
      { value: testData, style: even ? 52 : 59 },
      { value: testSteps, style: even ? 52 : 59 },
      { value: expectedResult, style: even ? 52 : 59 },
      { value: actualResult, style: even ? 55 : 61 },
      { value: execStatus, style: statusStyle },
      { value: evidence, style: even ? 56 : 62 },
      { value: isVi ? tech.labelVi : tech.labelEn, style: tech.style },
    ];

    return {
      r: rNum,
      height: estimateSheet3RowHeight(cells, s3WidthNums),
      rowStyle: 82,
      cells,
    };
  });

  const s3Rows: RowSpec[] = [
    { r: 1, height: 8.1, rowStyle: 82, cells: [] },
    {
      r: 2,
      height: 33.95,
      rowStyle: 82,
      cells: [
        {
          value: isVi
            ? `BỘ KỊCH BẢN & BẰNG CHỨNG KIỂM THỬ API — ${spec.title.toUpperCase()}`
            : `API TEST SUITE & RUNTIME EVIDENCE — ${spec.title.toUpperCase()}`,
          style: 90,
        },
      ],
    },
    {
      r: 3,
      height: 24,
      rowStyle: 82,
      cells: [
        {
          value: isVi
            ? `Môi trường: ${run.targetBaseUrl}   •   Phiên bản: ${buildVer}   •   Ngày thực thi: ${execDate}   •   Thực thi bởi: ${execBy}`
            : `Environment: ${run.targetBaseUrl}   •   Build: ${buildVer}   •   Execution Date: ${execDate}   •   Executed By: ${execBy}`,
          style: 95,
        },
        ...Array.from({ length: 11 }, () => ({ emptyNumeric: true, style: 80 })),
      ],
    },
    {
      r: 4,
      height: 20.1,
      rowStyle: 82,
      cells: [
        {
          formula: s3SubtitleFormula,
          formulaResultType: 'str',
          value: s3SubtitleCached,
          style: 89,
        },
      ],
    },
    {
      r: 5,
      height: 30,
      rowStyle: 82,
      cells: s3Headers.map((h, i) => ({ value: h, style: s3HeaderStyles[i] })),
    },
    ...s3DataRows,
  ];

  const sheet3Xml = renderWorksheetXml({
    rows: s3Rows,
    cols: s3Cols,
    merges: ['A2:L2', 'A3:L3', 'A4:L4'],
    autoFilterRef: `A5:L${lastS3}`,
    sheetViewsXml: `<sheetViews><sheetView showGridLines="1" tabSelected="1" zoomScale="85" zoomScaleNormal="85" workbookViewId="0"><pane xSplit="1" ySplit="5" topLeftCell="B6" activePane="bottomRight" state="frozen"/><selection pane="topRight" activeCell="A1" sqref="A1"/><selection pane="bottomLeft" activeCell="A1" sqref="A1"/><selection pane="bottomRight" activeCell="E6" sqref="E6"/></sheetView></sheetViews>`,
    conditionalFormattingsXml: `<conditionalFormatting sqref="J6:J${lastS3}"><cfRule type="expression" priority="1" dxfId="3"><formula>$J6="Pass"</formula></cfRule><cfRule type="expression" priority="2" dxfId="2"><formula>$J6="Fail"</formula></cfRule><cfRule type="expression" priority="3" dxfId="1"><formula>$J6="Blocked"</formula></cfRule><cfRule type="expression" priority="4" dxfId="0"><formula>$J6="Not Run"</formula></cfRule></conditionalFormatting>`,
    dataValidationsXml: `<dataValidations count="1"><dataValidation sqref="J6:J${lastS3}" showDropDown="0" showInputMessage="0" showErrorMessage="0" allowBlank="0" promptTitle="${isVi ? 'Trạng Thái Thực Thi' : 'Execution Status'}" prompt="${isVi ? 'Chọn trạng thái: Pass, Fail, Blocked hoặc Not Run' : 'Choose status: Pass, Fail, Blocked, or Not Run'}" type="list"><formula1>"Not Run,Pass,Fail,Blocked"</formula1></dataValidation></dataValidations>`,
  });

  // ==================== CHARTS & PACKAGE FILES ====================
  const maxCatVal = Math.max(
    1,
    ...catDefinitions.map((cd) => cov.categoryCounts[cd.cat] ?? 0),
  );
  const maxOpVal = Math.max(1, ...opsList.map((o) => o.totalTests));

  const chart1Xml = buildBarChartXml({
    title: isVi
      ? 'Phân bổ kịch bản theo Nhóm Kiểm Thử (Số lượng test case)'
      : 'Test Scenarios by Category (Test Case Count)',
    seriesTitleFormula: `'${s1Name}'!B19`,
    catFormula: `'${s1Name}'!$A$20:$A$24`,
    valFormula: `'${s1Name}'!$B$20:$B$24`,
    barColorHex: '2B5B84',
    maxValue: maxCatVal,
  });

  const chart2Xml = buildBarChartXml({
    title: isVi
      ? 'Số lượng kịch bản theo từng API Endpoint'
      : 'Test Scenarios per API Endpoint',
    seriesTitleFormula: `'${s2Name}'!E5`,
    catFormula: `'${s2Name}'!$D$6:$D$${lastS2}`,
    valFormula: `'${s2Name}'!$E$6:$E$${lastS2}`,
    barColorHex: '1F7A8C',
    maxValue: maxOpVal,
  });

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>
  <Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>
  <Override PartName="/xl/charts/chart2.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <workbookPr/>
  <bookViews>
    <workbookView visibility="visible" minimized="0" showHorizontalScroll="1" showVerticalScroll="1" showSheetTabs="1" tabRatio="600" firstSheet="0" activeTab="2" autoFilterDateGrouping="1"/>
  </bookViews>
  <sheets>
    <sheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" name="${xmlEsc(s1Name)}" sheetId="1" state="visible" r:id="rId1"/>
    <sheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" name="${xmlEsc(s2Name)}" sheetId="2" state="visible" r:id="rId2"/>
    <sheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" name="${xmlEsc(s3Name)}" sheetId="3" state="visible" r:id="rId3"/>
  </sheets>
  <definedNames>
    <definedName name="_xlnm._FilterDatabase" localSheetId="1" hidden="1">'${xmlEsc(s2Name)}'!$A$5:$J$${lastS2}</definedName>
    <definedName name="_xlnm.Print_Titles" localSheetId="1">'${xmlEsc(s2Name)}'!$1:$5</definedName>
    <definedName name="_xlnm._FilterDatabase" localSheetId="2" hidden="1">'${xmlEsc(s3Name)}'!$A$5:$L$${lastS3}</definedName>
    <definedName name="_xlnm.Print_Titles" localSheetId="2">'${xmlEsc(s3Name)}'!$1:$5</definedName>
  </definedNames>
  <calcPr calcId="191029" fullCalcOnLoad="1"/>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>
</Relationships>`;

  const sheet1RelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>
</Relationships>`;

  const drawing1RelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart2.xml"/>
</Relationships>`;

  return buildZip([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypesXml, 'utf-8') },
    { name: '_rels/.rels', data: Buffer.from(rootRelsXml, 'utf-8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbookXml, 'utf-8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRelsXml, 'utf-8') },
    { name: 'xl/styles.xml', data: Buffer.from(buildTemplateStylesXml(), 'utf-8') },
    { name: 'xl/theme/theme1.xml', data: Buffer.from(buildThemeXml(), 'utf-8') },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheet1Xml, 'utf-8') },
    { name: 'xl/worksheets/_rels/sheet1.xml.rels', data: Buffer.from(sheet1RelsXml, 'utf-8') },
    { name: 'xl/worksheets/sheet2.xml', data: Buffer.from(sheet2Xml, 'utf-8') },
    { name: 'xl/worksheets/sheet3.xml', data: Buffer.from(sheet3Xml, 'utf-8') },
    { name: 'xl/drawings/drawing1.xml', data: Buffer.from(buildDrawing1Xml(16), 'utf-8') },
    { name: 'xl/drawings/_rels/drawing1.xml.rels', data: Buffer.from(drawing1RelsXml, 'utf-8') },
    { name: 'xl/charts/chart1.xml', data: Buffer.from(chart1Xml, 'utf-8') },
    { name: 'xl/charts/chart2.xml', data: Buffer.from(chart2Xml, 'utf-8') },
  ]);
}
