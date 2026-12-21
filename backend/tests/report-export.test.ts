import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { columnGroups, documentToCsv, documentToPdf, documentToXlsx, reportToDocument } from '../src/utils/reportExport';

const AGES = ['<28d', '1-11m', '1-4', '5-9'];
const disease = (m: number, f: number) => Object.fromEntries(AGES.map(a => [a, { male: m, female: f }]));
const morbidity = {
  facility: { name: 'SAMPLE HOSPITAL', district: 'Sample District', ghfCode: 'GHF1' },
  period: { startDate: '2026-11-01', endDate: '2026-11-30' },
  communicableNonImmunizable: { malaria_positive: disease(2, 3), typhoid_fever: disease(1, 0) },
  totals: { totalAttendances: 10 },
};

describe('report export presentation', () => {
  const doc = reportToDocument(morbidity, 'OPD Morbidity');
  const table = doc.tables.find(t => t.title.includes('Communicable'))!;

  it('groups Male/Female columns by age band and adds Total columns and a TOTAL row', () => {
    const g = columnGroups(table)!;
    expect(g.groups.map(x => x.name)).toEqual([...AGES, 'Total']);
    expect(g.leaf.slice(-2)).toEqual(['Male', 'Female']);
    const total = table.rows[table.rows.length - 1];
    expect(total[0]).toBe('TOTAL');
    expect(total[table.columns.length - 2]).toBe((2 + 1) * AGES.length); // male total
    expect(total[table.columns.length - 1]).toBe(3 * AGES.length);       // female total
  });

  it('CSV carries a group row above Male/Female', () => {
    const lines = documentToCsv(doc).toString('utf8').split('\r\n');
    const at = lines.findIndex(l => l.startsWith('Item'));
    expect(lines[at - 1]).toContain('<28d');
    expect(lines[at]).toContain('Male,Female');
  });

  it('Excel sheet is landscape, fit to one page wide, repeats headings and merges group cells', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await documentToXlsx(doc));
    const ws = wb.worksheets.find(w => w.name.startsWith('Communicable'))!;
    expect(ws.pageSetup.orientation).toBe('landscape');
    expect(ws.pageSetup.fitToWidth).toBe(1);
    expect(ws.pageSetup.printTitlesRow).toMatch(/^\d+:\d+$/);
    expect(Object.keys((ws as any)._merges).length).toBeGreaterThan(AGES.length);
    expect(ws.views[0].state).toBe('frozen');
  });

  it('PDF renders', async () => {
    const pdf = await documentToPdf(doc);
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  });
});
