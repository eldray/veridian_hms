import { describe, expect, it } from 'vitest';
import procedures from '../src/data/procedures.json';
import tariffData from '../src/data/gdrgTariffs.json';
import { MAPPINGS, NON_BILLABLE_PROCEDURE_CODES } from '../src/seed/procedureGdrgMappings';
import labTests from '../src/data/labTests.json';
import scans from '../src/data/scans.json';
import medications1 from '../src/data/medications1.json';
import medications2 from '../src/data/medications2.json';
import nhisMedicines from '../src/data/nhismedicines.json';
import consumables from '../src/data/consumables.json';

const procedureByCode = new Map(procedures.map((procedure) => [procedure.procedureCode, procedure]));
const tariffByCode = new Map(tariffData.gdrgTariffs.map((tariff) => [tariff.gdrgCode, tariff]));
const mappingByCode = new Map(MAPPINGS.map((mapping) => [mapping.procedureCode, mapping]));

describe('NHIS procedure catalogue coverage', () => {
  it('has a G-DRG mapping and matching tariff for every procedure template', () => {
    for (const procedure of procedures) {
      if (NON_BILLABLE_PROCEDURE_CODES.includes(procedure.procedureCode)) continue;
      const mapping = mappingByCode.get(procedure.procedureCode);
      expect(mapping, `missing G-DRG mapping for ${procedure.procedureCode}`).toBeDefined();
      expect(mapping?.gdrgCodes).toContain(mapping?.isPrimaryGdrg);
      for (const gdrgCode of mapping?.gdrgCodes ?? []) {
        expect(tariffByCode.has(gdrgCode), `missing tariff ${gdrgCode} mapped from ${procedure.procedureCode}`).toBe(true);
      }
    }
  });

  it('includes dressing, minor suturing and all six ZOOM family-planning services', () => {
    const required = [
      'ZOOM05A', 'ZOOM05C', 'ZOOM07A', 'ZOOM07C',
      'ZOOM08A', 'ZOOM09A', 'ZOOM10A', 'ZOOM11A', 'ZOOM12A', 'ZOOM13A',
    ];
    for (const code of required) {
      expect(procedureByCode.has(code), `missing procedure template ${code}`).toBe(true);
      expect(tariffByCode.has(code), `missing G-DRG tariff ${code}`).toBe(true);
      expect(mappingByCode.get(code)?.gdrgCodes).toContain(code);
    }
  });

  it('includes the reconstructive suturing, ophthalmic and paediatric surgery procedures', () => {
    const required = [
      'RSUR01A', 'RSUR01C', 'RSUR03A', 'RSUR03C', 'RSUR04A', 'RSUR04C', 'RSUR15A', 'RSUR15C',
      'OPHT11A', 'OPHT11C', 'OPHT12A', 'OPHT12C', 'OPHT13A', 'OPHT13C',
      'OPHT14A', 'OPHT14C', 'OPHT15A', 'OPHT15C', 'OPHT16A', 'OPHT16C', 'OPHT17A',
      'PSUR26C', 'PSUR29C', 'PSUR30C', 'PSUR31C', 'PSUR32C', 'PSUR33C',
      'PSUR34C', 'PSUR35C', 'PSUR36C', 'PSUR37C', 'PSUR38C', 'PSUR39C',
    ];
    for (const code of required) {
      expect(procedureByCode.has(code), `missing procedure template ${code}`).toBe(true);
      expect(tariffByCode.has(code), `missing G-DRG tariff ${code}`).toBe(true);
      expect(mappingByCode.get(code)?.gdrgCodes).toContain(code);
    }
  });

  it('uses the exact official NHIS codes for specialist scan variants', () => {
    const expected: Record<string, string> = {
      'A-scan (Ophthalmology)': 'INVE125',
      'Barium Meal / Upper GI Series': 'INVE11D',
      'Barium Enema': 'INVE10D',
      'Doppler Ultrasound, Lower Limb Veins': 'INVE39D',
      'MRI, 1 Region (With Contrast)': 'INVE8OD',
      'Ultrasound - 2 Regions': 'INVE31E',
      'Ultrasound Biomicroscopy': 'INVE129',
    };
    for (const [name, code] of Object.entries(expected)) {
      expect(scans.find((item) => item.name === name)?.investigationCode, name).toBe(code);
    }
  });

  it('includes the previously missing NHIS diagnostic scan services with exact tariff codes', () => {
    const expected: Record<string, string> = {
      'Barium Meal & Follow Through': 'INVE12D',
      'Cystogram': 'INVE35D',
      'Fistulogram': 'INVE47D',
      'Gonioscopy': 'INVE155',
      'Holter Monitoring': 'INVE143',
      'IOPA Dental X-ray': 'INVE106',
      'Keratometry': 'INVE124',
      'Myelogram – 1 Region': 'INVE82D',
      'Urethrogram': 'INVE33E',
    };
    for (const [name, code] of Object.entries(expected)) {
      const scan = scans.find((item) => item.name === name);
      expect(scan?.investigationCode, name).toBe(code);
    }
    // 79 itemised scans + 3 general NHIS scans (ultrasound, Doppler, X-ray one region) used for legacy top-up lines.
    expect(scans).toHaveLength(83);
  });

  it('keeps NHIS investigation identifiers separate from procedure G-DRG codes', () => {
    const guidedBiopsy = procedureByCode.get('LOCAL-FLUOROSCOPY-GUIDED-BIOPSY');
    expect(guidedBiopsy).toBeDefined();
    expect(guidedBiopsy?.procedureCode).toBe('LOCAL-FLUOROSCOPY-GUIDED-BIOPSY');
    expect(mappingByCode.get('LOCAL-FLUOROSCOPY-GUIDED-BIOPSY')?.gdrgCodes).toContain('ASUR30A');
    const breast = procedureByCode.get('LOCAL-BREAST-TISSUE-BIOPSY');
    const drainage = procedureByCode.get('LOCAL-US-GUIDED-I&D');
    expect(breast).not.toHaveProperty('nhisServiceCode');
    expect(drainage).not.toHaveProperty('nhisServiceCode');
    expect(guidedBiopsy).not.toHaveProperty('nhisServiceCode');
    expect(mappingByCode.get('LOCAL-BREAST-TISSUE-BIOPSY')?.gdrgCodes).toContain('ASUR30A');
    expect(mappingByCode.get('LOCAL-US-GUIDED-I&D')?.gdrgCodes).toContain('ASUR14A');
  });

  it('uses the canonical zero-padded RSUR codes instead of letter-O aliases', () => {
    expect(procedures.some((procedure) => procedure.procedureCode.includes('RSURO'))).toBe(false);
    expect(tariffData.gdrgTariffs.some((tariff) => tariff.gdrgCode.includes('RSURO'))).toBe(false);
    expect(MAPPINGS.some((mapping) => mapping.procedureCode.includes('RSURO'))).toBe(false);
  });
  it('has an official NHIS investigation code or an explicitly approved local code on every lab and scan template', () => {
    const approvedLocalLabCodes: Record<string, string> = {
      'Cardiac Profile': 'LOCAL-CARDIAC-PROFILE',
      'H. pylori Stool Antigen (Additional)': 'LOCAL-HPYLORI-STOOL',
      // Facility-defined tests for legacy HospitalBooks services with no NHIS-listed equivalent.
      'Gonorrhoea Test': 'LOCAL-GONORRHOEA',
      'Chlamydia Test': 'LOCAL-CHLAMYDIA',
      'Blood Genotype': 'LOCAL-BLOOD-GENOTYPE',
      'HIV Viral Load': 'LOCAL-HIV-VIRAL-LOAD',
      'Hepatitis B Viral Load (HBV DNA)': 'LOCAL-HBV-VIRAL-LOAD',
      'Hepatitis C Viral Load (HCV RNA)': 'LOCAL-HCV-VIRAL-LOAD',
      'Urethral Discharge for GNID': 'LOCAL-URETHRAL-DISCHARGE-GNID',
      'Urethral Discharge Culture and Sensitivity': 'LOCAL-URETHRAL-DISCHARGE-CS',
      'Semen Culture and Sensitivity': 'LOCAL-SEMEN-CS',
    };
    for (const lab of labTests) {
      const code = String(lab.investigationCode ?? '');
      if (code.startsWith('LOCAL-')) {
        expect(approvedLocalLabCodes[lab.name], `unapproved local-only lab code for ${lab.name}`).toBe(code);
      } else {
        expect(code, `missing NHIS investigation code for lab ${lab.name}`).toMatch(/^INVE\d+[A-Z0-9-]*$/);
      }
    }
    const scanCodes = new Set<string>();
    for (const scan of scans) {
      expect(scan.scanCode, `missing internal scan code for ${scan.name}`).toBeTruthy();
      expect(scanCodes.has(scan.scanCode), `duplicate internal scan code ${scan.scanCode}`).toBe(false);
      scanCodes.add(scan.scanCode);
      expect(scan).not.toHaveProperty('tariffCode');
      expect(scan.investigationCode, `missing NHIS code for scan ${scan.name}`).toMatch(/^INVE\d+[A-Z0-9-]*$/);
      if (String(scan.category).toLowerCase() === 'ultrasound' && scan.scanType !== 'doppler' && !['A-scan (Ophthalmology)', 'Ultrasound - 2 Regions', 'Ultrasound Biomicroscopy'].includes(scan.name)) {
        expect(scan.investigationCode, `ultrasound ${scan.name} must use the common NHIS code`).toBe('INVE30E');
      }
      if (scan.scanType === 'doppler') {
        expect(scan.investigationCode, `Doppler ${scan.name} must use the NHIS Doppler code`).toBe('INVE39D');
      }
    }
  });

  it('gives every stocked medicine and consumable a single source code', () => {
    const stockRows = [...medications1, ...medications2, ...nhisMedicines, ...consumables];
    const byCode = new Map<string, any[]>();
    for (const item of stockRows) {
      expect(item.name, 'stock row has no name').toBeTruthy();
      expect(item.drugCode, `stock row has no code: ${item.name}`).toBeTruthy();
      const code = String(item.drugCode).trim().toUpperCase();
      byCode.set(code, [...(byCode.get(code) ?? []), item]);
    }
    for (const [code, rows] of byCode) {
      const identities = new Set(rows.map((item) => [
        String(item.name).trim().toLowerCase(),
        String(item.strength ?? 'N/A').trim().toLowerCase(),
        String(item.unitOfMeasure ?? 'units').trim().toLowerCase(),
      ].join('|')));
      expect(identities.size, `drug code ${code} is assigned to different products`).toBe(1);
    }
  });


  it('preserves explicit adult, child and neonatal G-DRG age limits in the seed data', async () => {
    const coreSeed = await import('node:fs/promises').then(({ readFile }) =>
      readFile(new URL('../src/seed/coreSeed.ts', import.meta.url), 'utf8'),
    );
    expect(coreSeed).toContain('maxAgeYears: tariff.maxAgeYears == null ? null : Number.parseInt(String(tariff.maxAgeYears), 10)');
    const neonatal = tariffData.gdrgTariffs.filter((tariff) => /^PAED(?:07|08|09|10|11|12|13|14)C$/.test(tariff.gdrgCode));
    expect(neonatal.length).toBeGreaterThan(0);
    for (const tariff of neonatal) expect(tariff.maxAgeYears).toBe(0);
    for (const tariff of tariffData.gdrgTariffs) {
      if (tariff.minAgeYears != null && tariff.maxAgeYears != null) {
        expect(tariff.minAgeYears, tariff.gdrgCode).toBeLessThanOrEqual(tariff.maxAgeYears);
      }
    }
  });

  it('keeps diagnosis G-DRG links unique and references existing tariffs', async () => {
    const source = await import('node:fs/promises').then(({ readFile }) =>
      readFile(new URL('../src/seed/diagnosisGdrgLink.ts', import.meta.url), 'utf8'),
    );
    const rows = source.split(/\r?\n/).flatMap((line) => {
      if (!/^\s*\{\s*icdCode:/.test(line)) return [];
      const match = line.match(/icdCode:\s*'([^']+)'\s*,\s*gdrgCodes:\s*\[([^\]]*)\]\s*,\s*isPrimaryGdrg:\s*'([^']+)'/);
      return match ? [{
        icdCode: match[1],
        codes: [...match[2].matchAll(/'([^']+)'/g)].map((code) => code[1]),
        primary: match[3],
      }] : [];
    });
    const codesByDiagnosis = new Map<string, string[]>();
    for (const row of rows) {
      expect(codesByDiagnosis.has(row.icdCode), 'duplicate diagnosis mapping row for ' + row.icdCode).toBe(false);
      expect(row.codes, row.icdCode).toContain(row.primary);
      for (const code of row.codes) {
        expect(tariffByCode.has(code), 'missing tariff ' + code + ' linked to ' + row.icdCode).toBe(true);
      }
      expect(new Set(row.codes).size, 'duplicate G-DRG links for ' + row.icdCode).toBe(row.codes.length);
      codesByDiagnosis.set(row.icdCode, row.codes);
    }
    expect(rows.length).toBeGreaterThan(400);
  });

});
