import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { resolvePrincipalGdrg, type ResolverLink, type ResolverTariff } from '../src/modules/insuranceClaim/helpers/NHISPrincipalGdrgResolver';
import { MAPPINGS, DETENTION_GDRG_CODES, withDetentionGdrgs } from '../src/seed/diagnosisGdrgLink';

const tariffCodes = new Set<string>();
const walk = (o: any): void => {
  if (Array.isArray(o)) o.forEach(walk);
  else if (o && typeof o === 'object') { if (o.code && o.name) tariffCodes.add(String(o.code).toUpperCase()); Object.values(o).forEach(walk); }
};
walk(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'nhis.json'), 'utf-8')));

describe('detention (ZOOM02) links for every diagnosis', () => {
  it('both detention G-DRGs exist in the NHIS tariff data', () => {
    DETENTION_GDRG_CODES.forEach((c) => expect(tariffCodes.has(c)).toBe(true));
  });

  it('adds both codes once to any mapping and keeps the originals', () => {
    expect(withDetentionGdrgs(['MEDI30A', 'OPDC06A'])).toEqual(['MEDI30A', 'OPDC06A', 'ZOOM02A', 'ZOOM02C']);
    expect(withDetentionGdrgs(['ZOOM02A', 'MEDI30A'])).toEqual(['ZOOM02A', 'MEDI30A', 'ZOOM02C']);
  });

  it('is never the primary G-DRG of a mapping, so only a detention stay selects it', () => {
    const bad = MAPPINGS.filter((m) => (DETENTION_GDRG_CODES as readonly string[]).includes(m.isPrimaryGdrg));
    expect(bad.map((m) => m.icdCode)).toEqual([]);
  });
});

describe('a detention stay resolves to ZOOM02 through the diagnosis links', () => {
  const tariff = (code: string): ResolverTariff => ({
    id: code, gdrgCode: code, mdc: code.slice(0, 4), nhiaTariff: '100.00',
    minAgeYears: code.endsWith('A') ? 12 : null, maxAgeYears: code.endsWith('C') ? 11 : null,
    applicableLevels: [1, 2, 3, 4, 5, 6, 10], isZoomCode: code.startsWith('ZOOM'), isAntenatal: false, isSurgical: false,
  });
  const link = (code: string, isPrimary = false): ResolverLink => ({ tariff: tariff(code), isPrimary, origin: 'diagnosis' });
  const mapping = MAPPINGS.find((m) => m.icdCode === 'A39.0')!;
  const links = withDetentionGdrgs(mapping.gdrgCodes).map((c) => link(c, c === mapping.isPrimaryGdrg));

  it('bills ZOOM02A for an adult and ZOOM02C for a child on detention, not the clinical code', () => {
    expect(resolvePrincipalGdrg({ caseType: 'zoom', age: 34, facilityLevel: 3, links, fallbacks: [] }).tariff.gdrgCode).toBe('ZOOM02A');
    expect(resolvePrincipalGdrg({ caseType: 'zoom', age: 6, facilityLevel: 3, links, fallbacks: [] }).tariff.gdrgCode).toBe('ZOOM02C');
  });

  it('still bills the diagnosis primary G-DRG for an outpatient visit', () => {
    const opd = resolvePrincipalGdrg({ caseType: 'opd', age: 34, facilityLevel: 3, links, fallbacks: [] }).tariff.gdrgCode;
    expect(opd.startsWith('ZOOM')).toBe(false);
  });
});
