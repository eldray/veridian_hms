import { describe, expect, it } from 'vitest';
import {
  buildDiagnosisCatalogueReconciliation,
  diagnosisCodeKey,
  diagnosisNameKey,
} from '../src/scripts/reconcileDiagnosisCatalogue';

describe('live diagnosis catalogue reconciliation', () => {
  it('normalizes code and name comparison keys conservatively', () => {
    expect(diagnosisCodeKey(' b50.8 ')).toBe('B50.8');
    expect(diagnosisNameKey('  Acute  Bronchiolitis ')).toBe('acutebronchiolitis');
    expect(diagnosisNameKey('Café—related')).toBe(diagnosisNameKey('Café related'));
  });

  it('separates live-only and seed-only codes and detects same-code name differences', () => {
    const report = buildDiagnosisCatalogueReconciliation({
      seed: [
        { name: 'Typhoid fever', icdCode: 'A01.0', isActive: true },
        { name: 'Old diagnosis', icdCode: 'Z99.1' },
      ],
      live: [
        { id: '1', name: 'Enteric fever', icdCode: 'A01.0', isActive: false },
        { id: '2', name: 'New live diagnosis', icdCode: 'B99.9' },
      ],
    });

    expect(report.summary).toMatchObject({
      seedRows: 2,
      seedUniqueCodes: 2,
      liveRows: 2,
      liveUniqueCodes: 2,
      liveMinusSeedRows: 0,
      liveOnlyCodeCount: 1,
      seedOnlyCodeCount: 1,
      sameCodeDifferentNamePairCount: 1,
      sharedCodeFieldDifferenceRows: 1,
    });
    expect(report.liveOnly.map(row => row.icdCode)).toEqual(['B99.9']);
    expect(report.seedOnly.map(row => row.icdCode)).toEqual(['Z99.1']);
    expect(report.sameCodeDifferentNames[0].icdCode).toBe('A01.0');
    expect(report.sharedCodeFieldDifferences).toMatchObject([{ icdCode: 'A01.0', differences: [
      { field: 'isActive', seedValue: true, liveValue: false },
    ] }]);
    expect(report.safety.databaseWritesPerformed).toBe(false);
  });

  it('matches diagnosis names before comparing ICD-10 codes', () => {
    const report = buildDiagnosisCatalogueReconciliation({
      seed: [
        { name: 'Asthma', icdCode: 'J45' },
        { name: 'Typhoid fever', icdCode: 'A01.0' },
      ],
      live: [
        { id: '1', name: 'ASTHMA', icdCode: 'I45.9' },
        { id: '2', name: 'New live diagnosis', icdCode: 'B99.9' },
      ],
    });

    expect(report.summary).toMatchObject({
      liveOnlyNameGroupCount: 1,
      liveOnlyNameRowCount: 1,
      seedOnlyNameGroupCount: 1,
      seedOnlyNameRowCount: 1,
      sharedNormalizedNameGroupCount: 1,
      sameNameDifferentCodeGroupCount: 1,
    });
    expect(report.nameReconciliation.liveOnly[0].rows[0].name).toBe('New live diagnosis');
    expect(report.nameReconciliation.seedOnly[0].rows[0].name).toBe('Typhoid fever');
    expect(report.nameReconciliation.sameNameDifferentCodes[0]).toMatchObject({
      normalizedName: 'asthma',
      seedCodes: ['J45'],
      liveCodes: ['I45.9'],
    });
  });

  it('reports duplicate codes and normalized names that have different codes', () => {
    const report = buildDiagnosisCatalogueReconciliation({
      seed: [
        { name: 'Malaria', icdCode: 'B54' },
        { name: 'Malaria', icdCode: 'B50.8' },
        { name: 'Typhoid', icdCode: 'A01.0' },
      ],
      live: [
        { id: '1', name: 'Malaria', icdCode: 'B54' },
        { id: '2', name: 'Malaria', icdCode: 'B54' },
        { id: '3', name: 'Typhoid', icdCode: 'A01.0' },
      ],
    });

    expect(report.summary.liveDuplicateCodeGroups).toBe(1);
    expect(report.summary.seedDuplicateNormalizedNameDifferentCodeGroups).toBe(1);
    expect(report.duplicateCodes.live[0].icdCode).toBe('B54');
    expect(report.duplicateNormalizedNamesWithDifferentCodes.seed[0].distinctCodes).toEqual(['B50.8', 'B54']);
  });

  it('does not report same-code spelling or punctuation variants as a clinical name disagreement', () => {
    const report = buildDiagnosisCatalogueReconciliation({
      seed: [{ name: 'Acute Bronchiolitis', icdCode: 'J21.9' }],
      live: [{ name: 'acute-bronchiolitis', icdCode: 'J21.9' }],
    });
    expect(report.sameCodeDifferentNames).toHaveLength(0);
  });
});
