// backend/src/utils/reportExport.ts
//
// Turns ANY report (a nested JSON object, as the report screens receive it) into real files:
//   CSV (opens in Excel with the right characters), Excel (.xlsx, one sheet per table) and PDF.
//
// The old export had one hand-written converter per report type, and they read field names the reports
// never return, so the Financial and Revenue exports came out empty and "Excel" / "PDF" were just CSV.
// This works from the report's own shape instead, so every current and future report exports correctly.

import ExcelJS from 'exceljs';
// @ts-ignore  pdfkit has no type package in this project (@types/pdfkit is not installed)
import PDFDocument from 'pdfkit';

export type Cell = string | number | boolean | null;

export interface ReportTable {
  title: string;
  columns: string[];
  rows: Cell[][];
}

export interface ReportMeta {
  title: string;
  facility: string[];   // lines for the header block (name, district, codes ...)
  period: string;       // "2026-10-01 to 2026-10-15"
  generated: string;
}

export interface ReportDocument {
  meta: ReportMeta;
  tables: ReportTable[];
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. Report JSON -> tables
// ─────────────────────────────────────────────────────────────────────────────

const SKIP_KEYS = new Set([
  'reportType', 'facility', 'period', 'reportPeriod', 'generatedAt', 'reportGenerated',
  'csv', 'submissionId', 'success', 'message',
]);
const MAX_ROWS = 50_000;
const MAX_COLUMNS = 80;
const MAX_DEPTH = 4;
const SEP = ' / ';

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date);

const isScalar = (v: unknown): boolean =>
  v === null || v === undefined || ['string', 'number', 'boolean'].includes(typeof v) || v instanceof Date;

/** "totalNewCases" / "total_new_cases" -> "Total New Cases"; labels that already read well are kept. */
export function humanize(key: string): string {
  if (!key) return '';
  if (!/^[A-Za-z0-9_]+$/.test(key)) return key;                       // "<1 year", "20-34" ... keep as written
  const spaced = key.replace(/_/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim();
  return spaced.replace(/\b([a-z])/g, c => c.toUpperCase());
}

function cell(value: unknown): Cell {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().replace('T', ' ').slice(0, 16);
  if (typeof value === 'number') return Number.isFinite(value) ? value : '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  const text = String(value);
  // ISO timestamps read better as "2026-10-15 09:30"
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return text.replace('T', ' ').slice(0, 16);
  return text;
}

/** One level of an object, flattened to { "A / B / C": scalar } (arrays collapse to text). */
function flatten(obj: Record<string, unknown>, prefix = '', depth = 0, out: Record<string, Cell> = {}): Record<string, Cell> {
  for (const [key, value] of Object.entries(obj)) {
    const label = prefix ? `${prefix}${SEP}${humanize(key)}` : humanize(key);
    if (isScalar(value)) {
      out[label] = cell(value);
    } else if (Array.isArray(value)) {
      out[label] = value.every(isScalar) ? value.map(v => String(cell(v))).join('; ') : `${value.length} items`;
    } else if (isPlainObject(value) && depth < MAX_DEPTH) {
      flatten(value, label, depth + 1, out);
    } else {
      out[label] = '';
    }
  }
  return out;
}

const containsArray = (value: unknown, depth = 0): boolean => {
  if (Array.isArray(value)) return true;
  if (!isPlainObject(value) || depth > MAX_DEPTH) return false;
  return Object.values(value).some(v => containsArray(v, depth + 1));
};

function tableFromRecords(title: string, records: Array<Record<string, Cell>>, firstColumn?: { name: string; values: string[] }): ReportTable | null {
  if (records.length === 0) return null;
  const columns: string[] = [];
  const seen = new Set<string>();
  for (const record of records) {
    for (const key of Object.keys(record)) {
      if (!seen.has(key) && columns.length < MAX_COLUMNS) { seen.add(key); columns.push(key); }
    }
  }
  const rows = records.slice(0, MAX_ROWS).map((record, i) => {
    const row = columns.map(c => (c in record ? record[c] : ''));
    return firstColumn ? [firstColumn.values[i], ...row] : row;
  });
  return { title, columns: firstColumn ? [firstColumn.name, ...columns] : columns, rows };
}

function addArrayTable(tables: ReportTable[], title: string, list: unknown[]) {
  if (list.length === 0) return;
  if (list.every(isScalar)) {
    tables.push({ title, columns: ['Value'], rows: list.slice(0, MAX_ROWS).map(v => [cell(v)]) });
    return;
  }
  const records = list.slice(0, MAX_ROWS).map(item =>
    isPlainObject(item) ? flatten(item) : { Value: cell(item) },
  );
  const table = tableFromRecords(title, records);
  if (table) tables.push(table);
}

function addObject(tables: ReportTable[], summary: Array<[string, Cell]>, title: string, value: Record<string, unknown>, depth = 0) {
  const entries = Object.entries(value);
  if (entries.length === 0) return;

  // A container of lists / sub-reports: one table per part
  if (containsArray(value)) {
    for (const [key, child] of entries) {
      if (SKIP_KEYS.has(key)) continue;
      const childTitle = title ? `${title}${SEP}${humanize(key)}` : humanize(key);
      if (isScalar(child)) summary.push([childTitle, cell(child)]);
      else if (Array.isArray(child)) addArrayTable(tables, childTitle, child);
      else if (isPlainObject(child) && depth < MAX_DEPTH) addObject(tables, summary, childTitle, child, depth + 1);
    }
    return;
  }

  // Every value is itself an object (e.g. disease -> age group -> male/female): one row per key
  if (entries.every(([, v]) => isPlainObject(v))) {
    const records = entries.map(([, v]) => flatten(v as Record<string, unknown>));
    const table = tableFromRecords(title || 'Details', records, {
      name: 'Item',
      values: entries.map(([k]) => humanize(k)),
    });
    if (table) tables.push(table);
    return;
  }

  // Plain figures: a two-column Item / Value list
  const flat = flatten(value);
  const rows = Object.entries(flat).map(([k, v]) => [k, v] as Cell[]);
  if (rows.length) tables.push({ title: title || 'Summary', columns: ['Item', 'Value'], rows });
}

function dateText(value: unknown): string {
  if (!value) return '';
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : text;
}

export function reportToDocument(report: unknown, fallbackTitle: string, generatedAt: Date = new Date()): ReportDocument {
  // The screens may hold the response wrapper ({ success, data }) or the report itself
  let data: any = report;
  while (isPlainObject(data) && 'data' in data && isPlainObject(data.data) && Object.keys(data).every(k => ['success', 'message', 'data', 'csv', 'submissionId'].includes(k))) {
    data = data.data;
  }

  const facility: string[] = [];
  const f: any = isPlainObject(data) ? data.facility : null;
  if (isPlainObject(f)) {
    if (f.name) facility.push(String(f.name));
    const bits = [f.district && `District: ${f.district}`, f.ghfCode && `GHS code: ${f.ghfCode}`, f.nhisFacilityCode && `NHIS code: ${f.nhisFacilityCode}`].filter(Boolean);
    if (bits.length) facility.push(bits.join('   '));
  }

  const p: any = isPlainObject(data) ? (data.period || data.reportPeriod) : null;
  const period = isPlainObject(p) && (p.startDate || p.endDate)
    ? `${dateText(p.startDate) || 'Beginning'} to ${dateText(p.endDate) || 'Now'}`
    : '';

  const title = isPlainObject(data) && typeof data.reportType === 'string'
    ? humanize(data.reportType.toLowerCase().replace(/[^a-z0-9]+/g, '_'))
    : fallbackTitle;

  const tables: ReportTable[] = [];
  if (Array.isArray(data)) {
    addArrayTable(tables, fallbackTitle || 'Report', data);
  } else if (isPlainObject(data)) {
    const summary: Array<[string, Cell]> = [];
    const top = Object.entries(data).filter(([k]) => !SKIP_KEYS.has(k));
    // top-level plain figures first
    const scalars = top.filter(([, v]) => isScalar(v));
    scalars.forEach(([k, v]) => summary.push([humanize(k), cell(v)]));
    const parts = top.filter(([, v]) => !isScalar(v));
    const partTables: ReportTable[] = [];
    for (const [key, value] of parts) {
      if (Array.isArray(value)) addArrayTable(partTables, humanize(key), value);
      else if (isPlainObject(value)) addObject(partTables, summary, humanize(key), value);
    }
    if (summary.length) tables.push({ title: 'Summary', columns: ['Item', 'Value'], rows: summary.map(([k, v]) => [k, v]) });
    tables.push(...partTables);
  }

  const finalTables = tables.map(addSexTotals);
  return {
    meta: {
      title: title || fallbackTitle,
      facility,
      period,
      generated: generatedAt.toISOString().replace('T', ' ').slice(0, 16),
    },
    tables: finalTables,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 1b. Grouped columns ("20-34 / Male", "20-34 / Female") -> a two-row header with merged group cells
// ─────────────────────────────────────────────────────────────────────────────

export interface ColumnGroups {
  /** Group label and how many columns it spans, in order. The first column is never grouped. */
  groups: Array<{ name: string; start: number; span: number }>;
  /** The column labels shown under the groups ("Male", "Female"). */
  leaf: string[];
}

/** Columns named "Group / Sub" in a table whose other columns all follow the same pattern become grouped. */
export function columnGroups(table: ReportTable): ColumnGroups | null {
  const rest = table.columns.slice(1);
  if (rest.length < 2 || !rest.every(c => c.includes(SEP))) return null;
  const groups: ColumnGroups['groups'] = [];
  const leaf: string[] = [table.columns[0]];
  rest.forEach((column, i) => {
    const at = column.lastIndexOf(SEP);
    const name = column.slice(0, at);
    const sub = column.slice(at + SEP.length);
    leaf.push(sub);
    const last = groups[groups.length - 1];
    if (last && last.name === name) last.span += 1;
    else groups.push({ name, start: i + 1, span: 1 });
  });
  return groups.length > 1 || groups[0].span > 1 ? { groups, leaf } : null;
}

/**
 * Male/Female tables (the GHS morbidity forms) print a Total pair at the right and a TOTAL row at the foot,
 * exactly like the screen does, so the exported figures can be checked without a calculator.
 */
function addSexTotals(table: ReportTable): ReportTable {
  const g = columnGroups(table);
  if (!g) return table;
  const maleCols: number[] = [];
  const femaleCols: number[] = [];
  g.leaf.forEach((sub, i) => { if (i > 0 && /^male$/i.test(sub)) maleCols.push(i); if (i > 0 && /^female$/i.test(sub)) femaleCols.push(i); });
  if (!maleCols.length || maleCols.length + femaleCols.length !== table.columns.length - 1) return table;
  const num = (v: Cell) => (typeof v === 'number' ? v : 0);
  const rows = table.rows.map(r => {
    const m = maleCols.reduce((a, c) => a + num(r[c]), 0);
    const f = femaleCols.reduce((a, c) => a + num(r[c]), 0);
    return [...r, m, f];
  });
  const totalRow: Cell[] = ['TOTAL'];
  for (let c = 1; c < table.columns.length + 2; c++) totalRow.push(rows.reduce((a, r) => a + num(r[c]), 0));
  return { title: table.title, columns: [...table.columns, `Total${SEP}Male`, `Total${SEP}Female`], rows: [...rows, totalRow] };
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. CSV
// ─────────────────────────────────────────────────────────────────────────────

function csvField(value: Cell): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') return String(value);
  let text = String(value);
  // A text cell that starts with = + - @ is run as a formula by Excel: neutralise it
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function documentToCsv(doc: ReportDocument): Buffer {
  const lines: string[] = [];
  const line = (cells: Cell[]) => lines.push(cells.map(csvField).join(','));

  line([doc.meta.title]);
  doc.meta.facility.forEach(f => line([f]));
  if (doc.meta.period) line([`Period: ${doc.meta.period}`]);
  line([`Generated: ${doc.meta.generated}`]);

  for (const table of doc.tables) {
    lines.push('');
    line([table.title]);
    const g = columnGroups(table);
    if (g) {
      // group names sit over the first column of each group; the line under them carries Male / Female
      const top: Cell[] = table.columns.map(() => '');
      g.groups.forEach(x => { top[x.start] = x.name; });
      line(top);
      line(g.leaf);
    } else {
      line(table.columns);
    }
    table.rows.forEach(row => line(row));
  }
  // BOM so Excel reads UTF-8 (names with accents) correctly; CRLF line ends for Windows tools
  return Buffer.from('﻿' + lines.join('\r\n') + '\r\n', 'utf8');
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Excel (.xlsx)
// ─────────────────────────────────────────────────────────────────────────────

function sheetName(title: string, used: Set<string>): string {
  const base = (title.replace(/[\[\]:*?\/\\]/g, ' ').replace(/\s+/g, ' ').trim() || 'Sheet').slice(0, 28);
  let name = base;
  let n = 2;
  while (used.has(name.toLowerCase())) name = `${base.slice(0, 26)} ${n++}`;
  used.add(name.toLowerCase());
  return name;
}

function widths(aoa: Cell[][]): number[] {
  const count = Math.max(0, ...aoa.map(r => r.length));
  const out: number[] = [];
  for (let c = 0; c < count; c++) {
    let max = 8;
    for (const row of aoa.slice(0, 500)) max = Math.max(max, String(row[c] ?? '').length);
    out.push(Math.min(60, max + 2));
  }
  return out;
}

const HEAD_FILL = 'FF0F4C5C';   // deep teal, white text
const SUB_FILL = 'FFE6EEF2';
const THIN = { style: 'thin' as const, color: { argb: 'FFB8C4CC' } };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };

export async function documentToXlsx(doc: ReportDocument): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Veridian HMS';
  wb.created = new Date();
  const used = new Set<string>();

  // ── cover sheet ──
  const cover = wb.addWorksheet(sheetName('Report', used), { views: [{ showGridLines: false }] });
  cover.getColumn(1).width = 70;
  cover.addRow([doc.meta.title]).font = { bold: true, size: 16, color: { argb: HEAD_FILL } };
  doc.meta.facility.forEach(f => { cover.addRow([f]).font = { size: 11 }; });
  if (doc.meta.period) cover.addRow([`Period: ${doc.meta.period}`]).font = { size: 11 };
  cover.addRow([`Generated: ${doc.meta.generated}`]).font = { size: 10, color: { argb: 'FF666666' } };
  cover.addRow([]);
  cover.addRow(['Sheets in this file']).font = { bold: true };
  const coverLinks: Array<{ row: number; sheet: string }> = [];

  for (const table of doc.tables) {
    const ws = wb.addWorksheet(sheetName(table.title, used), { views: [{ showGridLines: false }] });
    const g = columnGroups(table);
    const colCount = table.columns.length;
    coverLinks.push({ row: cover.addRow([table.title]).number, sheet: ws.name });

    // title block: report, facility, period
    const bannerLines: string[] = [doc.meta.title, ...doc.meta.facility];
    if (doc.meta.period) bannerLines.push(`Period: ${doc.meta.period}`);
    bannerLines.push(`Generated: ${doc.meta.generated}`);
    bannerLines.forEach((text, k) => {
      const row = ws.addRow([text]);
      row.font = k === 0 ? { bold: true, size: 14, color: { argb: HEAD_FILL } } : { size: 10, color: { argb: 'FF444444' } };
    });
    ws.addRow([]);
    const titleRow = ws.addRow([table.title]);
    titleRow.font = { bold: true, size: 12 };

    // header (one row, or two with merged group cells)
    const headerStart = ws.rowCount + 1;
    const styleHeader = (rowNo: number, fill: string, light: boolean) => {
      const row = ws.getRow(rowNo);
      for (let c = 1; c <= colCount; c++) {
        const cellRef = row.getCell(c);
        cellRef.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
        cellRef.font = { bold: true, color: { argb: light ? 'FFFFFFFF' : 'FF1B2A33' }, size: 10 };
        cellRef.alignment = { horizontal: c === 1 ? 'left' : 'center', vertical: 'middle', wrapText: true };
        cellRef.border = BORDER;
      }
    };
    if (g) {
      const top = ws.addRow(table.columns.map(() => ''));
      top.getCell(1).value = table.columns[0];
      g.groups.forEach(x => {
        top.getCell(x.start + 1).value = x.name;
        if (x.span > 1) ws.mergeCells(top.number, x.start + 1, top.number, x.start + x.span);
      });
      const sub = ws.addRow(g.leaf.map((l, i) => (i === 0 ? '' : l)));
      ws.mergeCells(top.number, 1, sub.number, 1);
      styleHeader(top.number, HEAD_FILL, true);
      styleHeader(sub.number, SUB_FILL, false);
    } else {
      ws.addRow(table.columns);
      styleHeader(headerStart, HEAD_FILL, true);
    }
    const headerEnd = ws.rowCount;
    ws.getRow(headerStart).height = 22;

    // body
    const hasDecimals = (c: number) => table.rows.some(r => typeof r[c] === 'number' && !Number.isInteger(r[c] as number));
    table.rows.forEach((values, rowIndex) => {
      const row = ws.addRow(values);
      const isTotal = typeof values[0] === 'string' && /^total$/i.test(values[0] as string);
      row.eachCell({ includeEmpty: true }, (cellRef, c) => {
        cellRef.border = BORDER;
        cellRef.font = { size: 10, bold: isTotal };
        if (typeof cellRef.value === 'number') {
          cellRef.numFmt = hasDecimals(c - 1) ? '#,##0.00' : '#,##0';
          cellRef.alignment = { horizontal: g ? 'center' : 'right', vertical: 'middle' };
        } else {
          cellRef.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
        }
        if (isTotal) cellRef.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SUB_FILL } };
        else if (rowIndex % 2 === 1) cellRef.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7FAFB' } };
      });
    });

    // widths: first column roomy, grouped number columns narrow
    const aoa: Cell[][] = [table.columns, ...table.rows];
    widths(aoa).forEach((width, index) => {
      ws.getColumn(index + 1).width = g && index > 0 ? 7 : index === 0 && g ? Math.max(28, width) : width;
    });

    // freeze headings (and the label column), filter on plain tables, print setup
    ws.views = [{ state: 'frozen', xSplit: 1, ySplit: headerEnd, showGridLines: false }];
    if (!g && table.rows.length > 1) ws.autoFilter = { from: { row: headerStart, column: 1 }, to: { row: headerEnd, column: colCount } };
    ws.pageSetup = {
      paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.25, footer: 0.3 },
      printTitlesRow: `${headerStart}:${headerEnd}`,
    };
    ws.headerFooter.oddFooter = `&L${doc.meta.title.replace(/&/g, '&&')}&CPage &P of &N&RGenerated ${doc.meta.generated}`;
  }

  coverLinks.forEach(({ row, sheet }) => {
    const c = cover.getRow(row).getCell(1);
    c.value = { text: String(c.value), hyperlink: `#'${sheet.replace(/'/g, "''")}'!A1` };
    c.font = { color: { argb: 'FF0B6E99' }, underline: true };
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. PDF
// ─────────────────────────────────────────────────────────────────────────────

const fmtPdf = (v: Cell): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') {
    return Number.isInteger(v)
      ? v.toLocaleString('en-GB')
      : v.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return String(v);
};

export function documentToPdf(doc: ReportDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf: any = new PDFDocument({ size: 'A4', layout: 'landscape', margins: { top: 36, bottom: 44, left: 36, right: 36 }, bufferPages: true, info: { Title: doc.meta.title } });
    const chunks: Buffer[] = [];
    pdf.on('data', (c: Buffer) => chunks.push(c));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);

    const left = pdf.page.margins.left;
    const usable = pdf.page.width - left - pdf.page.margins.right;
    const bottom = () => pdf.page.height - pdf.page.margins.bottom;

    // ── header ──
    pdf.font('Helvetica-Bold').fontSize(15).fillColor('#111').text(doc.meta.title, left, pdf.y, { width: usable });
    pdf.font('Helvetica').fontSize(9).fillColor('#444');
    doc.meta.facility.forEach(f => pdf.text(f, { width: usable }));
    if (doc.meta.period) pdf.text(`Period: ${doc.meta.period}`, { width: usable });
    pdf.text(`Generated: ${doc.meta.generated}`, { width: usable });
    pdf.moveDown(0.8);

    const MAX_COLS_PER_BLOCK = 8;
    const FONT = 8;
    const GROUPED_FONT = 7;
    const PAD = 3;

    for (const table of doc.tables) {
      // wide tables are split into column blocks; the first column repeats in each block
      const colCount = table.columns.length;
      const blocks: number[][] = [];
      const grouped = columnGroups(table);
      if (grouped || colCount <= MAX_COLS_PER_BLOCK) {
        blocks.push(table.columns.map((_, i) => i));
      } else {
        for (let start = 1; start < colCount; start += MAX_COLS_PER_BLOCK - 1) {
          const idx = [0];
          for (let i = start; i < Math.min(colCount, start + MAX_COLS_PER_BLOCK - 1); i++) idx.push(i);
          blocks.push(idx);
        }
      }

      blocks.forEach((cols, blockNo) => {
        // titles need ~60pt so a heading is never left alone at the foot of a page
        if (pdf.y + 60 > bottom()) pdf.addPage();
        pdf.font('Helvetica-Bold').fontSize(10).fillColor('#111')
          .text(blocks.length > 1 ? `${table.title} (part ${blockNo + 1} of ${blocks.length})` : table.title, left, pdf.y, { width: usable });
        pdf.moveDown(0.3);

        // column widths: first column gets more room when it holds labels
        const first = grouped ? Math.min(usable * 0.22, 150) : cols.length > 1 ? Math.min(usable * 0.32, usable / cols.length * 1.8) : usable;
        const other = cols.length > 1 ? (usable - first) / (cols.length - 1) : 0;
        const widthOf = (i: number) => (i === 0 ? first : other);
        const xOf = (i: number) => left + Array.from({ length: i }, (_, k) => widthOf(k)).reduce((a, b) => a + b, 0);

        // columns that hold numbers are right-aligned, headers included
        const numericCols = new Set<number>();
        cols.forEach((c, pos) => {
          if (pos === 0) return;
          const sample = table.rows.slice(0, 50).map(r => r[c]).filter(v => v !== '' && v !== null && v !== undefined);
          if (sample.length > 0 && sample.every(v => typeof v === 'number')) numericCols.add(pos);
        });

        const fontSize = grouped ? GROUPED_FONT : FONT;
        const drawRow = (cells: string[], header: boolean, strong = false) => {
          pdf.font(header || strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
          const heights = cells.map((t, i) => pdf.heightOfString(t, { width: widthOf(i) - PAD * 2 }));
          const rowH = Math.min(70, Math.max(...heights) + PAD * 2);
          if (pdf.y + rowH > bottom()) { pdf.addPage(); if (!header) drawHeader(); pdf.font(header || strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize); }
          const y = pdf.y;
          if (header || strong) pdf.rect(left, y, usable, rowH).fill('#E8EEF2');
          cells.forEach((t, i) => {
            const numeric = numericCols.has(i);
            pdf.fillColor('#111').text(t, xOf(i) + PAD, y + PAD, { width: widthOf(i) - PAD * 2, height: rowH - PAD, align: numeric ? 'right' : 'left', ellipsis: true });
          });
          pdf.moveTo(left, y + rowH).lineTo(left + usable, y + rowH).lineWidth(0.3).strokeColor('#C8D0D6').stroke();
          pdf.y = y + rowH;
        };
        const drawHeader = () => {
          if (!grouped) { drawRow(cols.map(i => table.columns[i]), true); return; }
          // group names (merged over their columns), then Male / Female under them
          const gy = pdf.y;
          const gh = fontSize + PAD * 2;
          if (gy + gh * 2 + 12 > bottom()) { pdf.addPage(); }
          const y0 = pdf.y;
          pdf.rect(left, y0, usable, gh).fill('#0F4C5C');
          pdf.font('Helvetica-Bold').fontSize(fontSize).fillColor('#FFFFFF').text(grouped.leaf[0], left + PAD, y0 + PAD, { width: first - PAD * 2, lineBreak: false });
          grouped.groups.forEach(x => {
            const x0 = xOf(x.start);
            const w = Array.from({ length: x.span }, (_, k) => widthOf(x.start + k)).reduce((a, b) => a + b, 0);
            pdf.fillColor('#FFFFFF').text(x.name, x0, y0 + PAD, { width: w, align: 'center', lineBreak: false });
            pdf.moveTo(x0, y0).lineTo(x0, y0 + gh).lineWidth(0.4).strokeColor('#FFFFFF').stroke();
          });
          pdf.y = y0 + gh;
          drawRow(grouped.leaf.map((l, i) => (i === 0 ? '' : l.replace(/^male$/i, 'M').replace(/^female$/i, 'F'))), true);
        };

        drawHeader();
        table.rows.forEach(row => drawRow(cols.map(i => fmtPdf(row[i] as Cell)), false, typeof row[0] === 'string' && /^total$/i.test(row[0] as string)));
        pdf.moveDown(1);
      });
    }

    if (doc.tables.length === 0) {
      pdf.font('Helvetica').fontSize(10).fillColor('#444').text('No data for this report and period.', left, pdf.y, { width: usable });
    }

    // ── page numbers ──
    const range = pdf.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      pdf.switchToPage(i);
      const saved = pdf.page.margins.bottom;
      pdf.page.margins.bottom = 0;                       // otherwise writing in the margin starts a new page
      pdf.font('Helvetica').fontSize(8).fillColor('#777')
        .text(`${doc.meta.title}  -  Page ${i - range.start + 1} of ${range.count}`, left, pdf.page.height - 28, { width: usable, align: 'center', lineBreak: false });
      pdf.page.margins.bottom = saved;
    }
    pdf.end();
  });
}
