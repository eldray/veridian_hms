import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';

const backendRoot = path.join(__dirname, '..');
const whoRows: [string, string][] = JSON.parse(
  fs.readFileSync(path.join(backendRoot, 'src', 'data', 'whoIcd10.json'), 'utf-8'),
);
const diagnosisRows: Array<{ icdCode: string; name: string; morbidityGroup: string; tariffCode: string }> = JSON.parse(
  fs.readFileSync(path.join(backendRoot, 'src', 'data', 'diagnoses.json'), 'utf-8'),
);

const selectedFemaleHealthCode = (code: string) =>
  /^O\\d{2}(?:\\.\\d+)?$/.test(code) ||
  /^Z3\\d(?:\\.\\d+)?$/.test(code) ||
  /^(?:D25|D26|D27|D28|N70|N71|N73|N74|N75|N76|N77|N80|N81|N82|N83|N84|N85|N87|N88|N89|N90|N91|N92|N93|N94|N95|N97|N98|N99)(?:\\.\\d+)?$/.test(code);

describe('obstetric, antenatal, postnatal and gynaecological diagnosis catalogue', () => {
  const whoCodes = new Set(whoRows.map(([code]) => code));
  const expectedTerminalCodes = whoRows
    .filter(([code]) => selectedFemaleHealthCode(code))
    .filter(([code]) => ![...whoCodes].some((candidate) => candidate.startsWith(`${code}.`) && candidate !== code))
    .map(([code]) => code);
  const diagnosesByCode = new Map(diagnosisRows.map((row) => [row.icdCode, row]));

  it('includes every terminal WHO code in the selected obstetric, encounter and gynaecological groups', () => {
    const missing = expectedTerminalCodes.filter((code) => !diagnosesByCode.has(code));
    expect(missing).toEqual([]);
  });

  it('includes antenatal screening findings and screening encounters as distinct diagnoses', () => {
    for (const code of ['O28.0', 'O28.1', 'O28.2', 'O28.3', 'O28.4', 'O28.5', 'O28.8', 'O28.9',
      'Z36.0', 'Z36.1', 'Z36.2', 'Z36.3', 'Z36.4', 'Z36.5', 'Z36.8', 'Z36.9']) {
      expect(diagnosesByCode.has(code), `expected antenatal screening code ${code}`).toBe(true);
    }
  });

  it('includes routine pregnancy supervision, high-risk supervision, contraception and postnatal encounters', () => {
    for (const code of ['Z34.0', 'Z34.8', 'Z34.9', 'Z35.0', 'Z35.9', 'Z30.0', 'Z30.1',
      'Z30.2', 'Z30.4', 'Z30.5', 'Z30.8', 'Z30.9', 'Z39.0', 'Z39.1', 'Z39.2']) {
      expect(diagnosesByCode.has(code), `expected encounter code ${code}`).toBe(true);
    }
  });

  it('keeps ICD-10 codes and generated diagnosis tariff identifiers unique', () => {
    const codes = diagnosisRows.map((row) => row.icdCode);
    expect(new Set(codes).size).toBe(codes.length);
    const tariffs = diagnosisRows.map((row) => row.tariffCode).filter(Boolean);
    expect(new Set(tariffs).size).toBe(tariffs.length);
  });
});
