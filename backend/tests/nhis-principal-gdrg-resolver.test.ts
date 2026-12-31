import { describe, expect, it } from 'vitest';
import { MAPPINGS as diagnosisGdrgMappings, getSeedableDiagnosisGdrgCodes } from '../src/seed/diagnosisGdrgLink';
import { MAPPINGS as procedureGdrgMappings, NON_BILLABLE_PROCEDURE_CODES } from '../src/seed/procedureGdrgMappings';
import { resolveUniqueProcedureCatalogLinks } from '../src/seed/procedureGdrgLink';
import tariffData from '../src/data/gdrgTariffs.json';
import diagnosesCatalogue from '../src/data/diagnoses.json';
import proceduresCatalogue from '../src/data/procedures.json';
import {
  facilityLevelFromType,
  gdrgBillsCase,
  nhisCaseType,
  resolvePrincipalGdrg,
  type ResolverLink,
  type ResolverTariff,
} from '../src/modules/insuranceClaim/helpers/NHISPrincipalGdrgResolver';

const tariffDataByCode = new Map(tariffData.gdrgTariffs.map((entry) => [entry.gdrgCode, entry]));

const tariff = (
  gdrgCode: string,
  overrides: Partial<ResolverTariff> = {}
): ResolverTariff => ({
  id: gdrgCode,
  gdrgCode,
  mdc: gdrgCode.slice(0, 4),
  nhiaTariff: '100.00',
  minAgeYears: gdrgCode.endsWith('A') ? 12 : null,
  maxAgeYears: gdrgCode.endsWith('C') ? 11 : null,
  applicableLevels: [1, 2, 3, 4, 5, 6, 10],
  isZoomCode: gdrgCode.startsWith('ZOOM'),
  isAntenatal: gdrgCode === 'OPDC02A',
  isSurgical: tariffDataByCode.get(gdrgCode)?.isSurgical ?? false,
  ...overrides,
});
const row = (code: string, isPrimary = false, origin: ResolverLink['origin'] = 'diagnosis'): ResolverLink => ({
  tariff: tariff(code),
  isPrimary,
  origin,
});

const OPDC06 = [tariff('OPDC06A'), tariff('OPDC06C')];

describe('supporting G-DRG case eligibility', () => {
  const inpatient = { caseType: 'ipd' as const, age: 34, facilityLevel: 3 };

  it('keeps a surgical tariff ineligible from a diagnosis link but eligible from a completed procedure link', () => {
    const surgical = tariff('ASUR03A');

    expect(gdrgBillsCase(surgical, inpatient, 'diagnosis')).toBe(false);
    expect(gdrgBillsCase(surgical, inpatient, 'procedure')).toBe(true);
  });

  it('does not allow a surgical tariff to leak onto an outpatient supporting line', () => {
    expect(gdrgBillsCase(tariff('ASUR03A'), {
      caseType: 'opd', age: 34, facilityLevel: 3,
    }, 'procedure')).toBe(false);
  });
});

describe('NHIS principal G-DRG resolver', () => {
  it('bills an outpatient malaria visit under the OPD scheme, not the diagnosis inpatient code', () => {
    const resolved = resolvePrincipalGdrg({
      caseType: 'opd',
      age: 34,
      facilityLevel: 2,
      links: [row('MEDI28A', true), row('PAED36C'), row('OPDC06A'), row('OPDC06C')],
      fallbacks: OPDC06,
    });
    expect(resolved.tariff.gdrgCode).toBe('OPDC06A');
    expect(resolved.origin).toBe('diagnosis');
  });

  it('moves a child to the paediatric family instead of keeping the adult code', () => {
    const resolved = resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 5,
      facilityLevel: 2,
      links: [row('MEDI28A', true), row('PAED36C')],
      fallbacks: OPDC06,
    });
    expect(resolved.tariff.gdrgCode).toBe('PAED36C');
  });

  it('uses OBGY09A when a routine antenatal attendance becomes an inpatient admission', () => {
    const resolved = resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 34,
      facilityLevel: 3,
      links: [row('OPDC02A', true)],
      fallbacks: [tariff('OBGY09A')],
    });
    expect(resolved.tariff.gdrgCode).toBe('OBGY09A');
    expect(resolved.origin).toBe('fallback');
  });

  it('keeps a more specific linked obstetric inpatient diagnosis ahead of the ANC admission fallback', () => {
    const resolved = resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 34,
      facilityLevel: 3,
      links: [row('OBGY40A', true), row('OPDC02A')],
      fallbacks: [tariff('OBGY09A')],
    });
    expect(resolved.tariff.gdrgCode).toBe('OBGY40A');
    expect(resolved.origin).toBe('diagnosis');
  });

  it('keeps the diagnosis code for an admitted adult', () => {
    const resolved = resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 40,
      facilityLevel: 2,
      links: [row('MEDI31A', true), row('PAED39C'), row('OPDC06A')],
      fallbacks: OPDC06,
    });
    expect(resolved.tariff.gdrgCode).toBe('MEDI31A');
  });

  it('bills an operation under the procedure own G-DRG', () => {
    const resolved = resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 45,
      facilityLevel: 2,
      isSurgicalCase: true,
      links: [row('MEDI31A', true), row('ASUR01A', true, 'procedure')],
      fallbacks: OPDC06,
    });
    expect(resolved.tariff.gdrgCode).toBe('ASUR01A');
    expect(resolved.origin).toBe('procedure');
  });

  it('lets a performed inpatient operation outrank a primary diagnosis even when the attendance label is not surgery', () => {
    const resolved = resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 45,
      facilityLevel: 2,
      isSurgicalCase: false,
      links: [
        row('MEDI31A', true),
        { ...row('ASUR03A', false, 'procedure'), tariff: tariff('ASUR03A', { isSurgical: true }) },
      ],
      fallbacks: OPDC06,
    });
    expect(resolved.tariff.gdrgCode).toBe('ASUR03A');
    expect(resolved.origin).toBe('procedure');
  });

  it('does not select a surgical G-DRG from a diagnosis link unless the procedure was performed', () => {
    expect(() => resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 45,
      facilityLevel: 2,
      links: [{
        ...row('ASUR01A', true, 'diagnosis'),
        tariff: tariff('ASUR01A', { isSurgical: true }),
      }],
      fallbacks: [],
    })).toThrow(/needs a principal G-DRG/);
  });

  it('keeps non-surgical conservative-management tariffs eligible from diagnosis links', () => {
    const resolved = resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 45,
      facilityLevel: 2,
      links: [{
        ...row('ASUR34A', true, 'diagnosis'),
        tariff: tariff('ASUR34A', { isSurgical: false }),
      }],
      fallbacks: [],
    });
    expect(resolved.tariff.gdrgCode).toBe('ASUR34A');
  });

  it('bills a day case dressing under its ZOOM code and an observation stay under detention', () => {
    const dayCase = resolvePrincipalGdrg({
      caseType: 'zoom',
      age: 9,
      facilityLevel: 2,
      links: [row('ASUR31A'), row('ZOOM07C', true, 'procedure'), row('ZOOM07A')],
      fallbacks: OPDC06,
    });
    expect(dayCase.tariff.gdrgCode).toBe('ZOOM07C');

    const observation = resolvePrincipalGdrg({
      caseType: 'zoom',
      age: 30,
      facilityLevel: 2,
      links: [row('MEDI31A', true)],
      fallbacks: [...OPDC06, tariff('ZOOM02A'), tariff('ZOOM02C')],
    });
    expect(observation.tariff.gdrgCode).toBe('ZOOM02A');
    expect(observation.origin).toBe('fallback');
  });

  it('bills OPD dressing and minor suturing through their ZOOM procedure tariffs', () => {
    const dressing = resolvePrincipalGdrg({
      caseType: 'opd',
      age: 34,
      facilityLevel: 2,
      links: [row('OPDC06A', true), row('ZOOM05A', true, 'procedure')],
      fallbacks: OPDC06,
    });
    expect(dressing.tariff.gdrgCode).toBe('ZOOM05A');
    expect(dressing.origin).toBe('procedure');

    const suturing = resolvePrincipalGdrg({
      caseType: 'opd',
      age: 34,
      facilityLevel: 2,
      links: [row('OPDC06A', true), row('ZOOM07A', true, 'procedure')],
      fallbacks: OPDC06,
    });
    expect(suturing.tariff.gdrgCode).toBe('ZOOM07A');
    expect(suturing.origin).toBe('procedure');
  });

  it('bills an OPD family-planning tubal-ligation procedure under its ZOOM tariff', () => {
    const resolved = resolvePrincipalGdrg({
      caseType: 'opd',
      age: 30,
      facilityLevel: 2,
      links: [row('OPDC06A', true), row('ZOOM08A', true, 'procedure')],
      fallbacks: OPDC06,
    });
    expect(resolved.tariff.gdrgCode).toBe('ZOOM08A');
    expect(resolved.origin).toBe('procedure');
  });

  it('does not let diagnosis-only ZOOM links replace the ordinary OPDC attendance tariff', () => {
    const resolved = resolvePrincipalGdrg({
      caseType: 'opd',
      age: 34,
      facilityLevel: 2,
      links: [row('ZOOM05A', true), row('OPDC06A')],
      fallbacks: OPDC06,
    });
    expect(resolved.tariff.gdrgCode).toBe('OPDC06A');
  });

  it('bills an antenatal visit under the bundled antenatal code', () => {
    const resolved = resolvePrincipalGdrg({
      caseType: 'anc',
      age: 27,
      facilityLevel: 2,
      links: [row('MEDI32A', true), row('OPDC02A')],
      fallbacks: [...OPDC06, tariff('OPDC02A')],
    });
    expect(resolved.tariff.gdrgCode).toBe('OPDC02A');
  });

  it('refuses a code the facility level cannot bill', () => {
    const links = [row('ASUR02A', true), row('OPDC06A')];
    // ASUR02A is only priced at levels 1 and 2.
    links[0].tariff = tariff('ASUR02A', { applicableLevels: [1, 2] });
    expect(() => resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 33,
      facilityLevel: 4,
      links,
      fallbacks: OPDC06,
    })).toThrow(/ASUR02A.*facility level 4/is);
  });

  it('does not allow a level-restricted tariff when the facility level is unknown', () => {
    const restricted = row('ASUR02A', true);
    restricted.tariff = tariff('ASUR02A', { applicableLevels: [1, 2] });
    expect(() => resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 33,
      facilityLevel: null,
      links: [restricted],
      fallbacks: [],
    })).toThrow(/facility NHIS level is not configured or could not be determined/i);
  });

  it('explains what is missing when no code can bill the case', () => {
    expect(() => resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 33,
      facilityLevel: 2,
      links: [row('OPDC06A', true)],
      fallbacks: OPDC06,
    })).toThrow(/Only a clinical family code/);
  });

  it('maps the facility record onto the tariff schedule levels', () => {
    expect(facilityLevelFromType('Secondary')).toBe(2);
    expect(facilityLevelFromType('Health_Center')).toBe(4);
    expect(facilityLevelFromType('CHPS')).toBe(10);
    expect(facilityLevelFromType(null)).toBeNull();
  });

  it('reads the case type from the encounter, not from the diagnosis', () => {
    expect(nhisCaseType({ attendanceType: 'general_consultation', encounterCategory: 'opd' })).toBe('opd');
    expect(nhisCaseType({ attendanceType: 'antenatal', encounterCategory: 'opd' })).toBe('anc');
    expect(nhisCaseType({ attendanceType: 'emergency_acute', encounterCategory: 'daycase' })).toBe('zoom');
    expect(nhisCaseType({
      attendanceType: 'emergency_acute',
      encounterCategory: 'ipd',
      admissionType: 'detention_observation',
      hasAdmission: true,
    })).toBe('zoom');
    expect(nhisCaseType({ attendanceType: 'delivery', encounterCategory: 'ipd', hasAdmission: true })).toBe('ipd');
  });

  it('prioritizes a performed surgical procedure even when its link is not primary', () => {
    const resolved = resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 45,
      facilityLevel: 2,
      isSurgicalCase: true,
      links: [row('MEDI31A', true), row('ASUR01A', false, 'procedure')],
      fallbacks: OPDC06,
    });
    expect(resolved.tariff.gdrgCode).toBe('ASUR01A');
    expect(resolved.origin).toBe('procedure');
  });

  /**
   * A pregnancy that was admitted is an obstetric inpatient case, whatever the desk labelled the
   * visit; reading the label first priced it as the bundled antenatal OPD code on an IPD header.
   */
  it('lets the bed decide before the visit label', () => {
    expect(nhisCaseType({ attendanceType: 'antenatal', encounterCategory: 'ipd', hasAdmission: true })).toBe('ipd');
    expect(nhisCaseType({ attendanceType: 'postnatal', encounterCategory: 'ipd', admissionType: 'emergency', hasAdmission: true })).toBe('ipd');
    expect(nhisCaseType({ attendanceType: 'antenatal', encounterCategory: 'daycase', hasAdmission: true })).toBe('zoom');
    expect(nhisCaseType({ attendanceType: 'postnatal', encounterCategory: 'opd' })).toBe('anc');
  });
});


describe('NHIS diagnosis/procedure G-DRG mapping integrity', () => {
  const tariffCodes = new Set(tariffData.gdrgTariffs.map((entry) => entry.gdrgCode));

  it('keeps every mapped diagnosis G-DRG in the facility tariff dataset and its primary in its mapping', () => {
    for (const mapping of diagnosisGdrgMappings) {
      expect(mapping.gdrgCodes.length, `ICD ${mapping.icdCode} has no G-DRG links`).toBeGreaterThan(0);
      expect(mapping.gdrgCodes, `ICD ${mapping.icdCode} primary is not one of its links`).toContain(mapping.isPrimaryGdrg);
      for (const code of mapping.gdrgCodes) {
        expect(tariffCodes.has(code), `ICD ${mapping.icdCode} links missing tariff ${code}`).toBe(true);
      }
    }
  });

  it('keeps every mapped procedure G-DRG in the facility tariff dataset and its primary in its mapping', () => {
    for (const mapping of procedureGdrgMappings) {
      expect(mapping.gdrgCodes.length, `Procedure ${mapping.procedureCode} has no G-DRG links`).toBeGreaterThan(0);
      expect(mapping.gdrgCodes, `Procedure ${mapping.procedureCode} primary is not one of its links`).toContain(mapping.isPrimaryGdrg);
      for (const code of mapping.gdrgCodes) {
        expect(tariffCodes.has(code), `Procedure ${mapping.procedureCode} links missing tariff ${code}`).toBe(true);
      }
    }
  });


  it('keeps explicit diagnosis G-DRG mappings valid without requiring a tariff link for every catalogue diagnosis', () => {
    const catalogueCodes = new Set(diagnosesCatalogue.map((diagnosis) => diagnosis.icdCode));
    const obsolete = diagnosisGdrgMappings.map((mapping) => mapping.icdCode)
      .filter((code) => !catalogueCodes.has(code));
    expect(obsolete, 'Mappings for diagnosis codes absent from catalogue').toEqual([]);

    // A diagnosis catalogue entry is a clinical coding record, not proof of a diagnosis-to-tariff
    // relationship. Only reviewed mappings belong here; completed procedures are mapped separately.
    for (const mapping of diagnosisGdrgMappings) {
      expect(catalogueCodes.has(mapping.icdCode), `Mapped diagnosis ${mapping.icdCode} exists in catalogue`).toBe(true);
      expect(mapping.gdrgCodes.length).toBeGreaterThan(0);
      expect(mapping.gdrgCodes).toContain(mapping.isPrimaryGdrg);
      for (const code of mapping.gdrgCodes) {
        expect(tariffCodes.has(code), `Diagnosis ${mapping.icdCode} links existing tariff ${code}`).toBe(true);
      }
    }
  });

  it('marks the reviewed legacy meningitis and septicaemia links as Annex C verified', () => {
    const reviewed = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    const expected = [
      'G00.9', 'G00.1', 'G00.2', 'G00.3', 'G03.9', 'A87.9',
      'A40.9', 'A41.0', 'A41.9',
    ];
    for (const icdCode of expected) {
      const mapping = reviewed.get(icdCode);
      expect(mapping, `Mapping exists for ${icdCode}`).toBeDefined();
      expect(mapping?.status, `${icdCode} is explicitly verified`).toBe('verified');
      expect(getSeedableDiagnosisGdrgCodes(mapping!), `${icdCode} retains its verified links`)
        .toEqual(expect.arrayContaining(mapping!.gdrgCodes));
    }
    for (const icdCode of ['G00.9', 'G00.1', 'G00.2', 'G00.3', 'G03.9', 'A87.9', 'A40.9', 'A41.0', 'A41.9']) {
      const mapping = reviewed.get(icdCode)!;
      expect(mapping.gdrgCodes).toContain('MEDI30A');
      expect(mapping.gdrgCodes).toContain('PAED38C');
    }
  });

  it('keeps HIV codes not listed in Annex C distinct from the B20 disease group', () => {
    const reviewed = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    for (const icdCode of ['B24', 'Z21']) {
      const mapping = reviewed.get(icdCode);
      expect(mapping?.status).toBe('provisional');
      expect(mapping?.gdrgCodes).toEqual(['OPDC06A', 'OPDC06C']);
      expect(getSeedableDiagnosisGdrgCodes(mapping!)).toEqual(['OPDC06A', 'OPDC06C']);
    }
    const specifiedHivDisease = reviewed.get('B20.0');
    expect(specifiedHivDisease?.status).not.toBe('provisional');
    expect(specifiedHivDisease?.gdrgCodes).toContain('MEDI38A');
    expect(specifiedHivDisease?.gdrgCodes).toContain('PAED45C');
  });

  it('applies exact age-band Annex C links to hepatitis and does not treat carrier status as liver disease', () => {
    const reviewed = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    for (const icdCode of ['B15.9', 'B16.9']) {
      const mapping = reviewed.get(icdCode)!;
      expect(mapping.status).toBe('verified');
      expect(mapping.gdrgCodes).toContain('MEDI24A');
      expect(mapping.gdrgCodes).not.toContain('PAED32C');
    }
    for (const icdCode of ['B18.1', 'B18.2']) {
      const mapping = reviewed.get(icdCode)!;
      expect(mapping.status).toBe('verified');
      expect(mapping.gdrgCodes).toContain('MEDI24A');
      expect(mapping.gdrgCodes).toContain('PAED32C');
    }
    const carrier = reviewed.get('Z22')!;
    expect(carrier.status).toBe('provisional');
    expect(carrier.gdrgCodes).toEqual(['OPDC06A', 'OPDC06C']);
    expect(getSeedableDiagnosisGdrgCodes(carrier)).toEqual(['OPDC06A', 'OPDC06C']);
  });

  it('uses the exact adult and paediatric Annex C malnutrition groups and withholds unsupported nutrition/obesity links', () => {
    const reviewed = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    expect(reviewed.get('E43')?.gdrgCodes).toContain('MEDI05A');
    expect(reviewed.get('E43')?.gdrgCodes).toContain('PAED05C');
    for (const icdCode of ['E44.0', 'E44.1', 'E46', 'E64.0', 'E54']) {
      const mapping = reviewed.get(icdCode)!;
      expect(mapping.status).toBe('verified');
      expect(mapping.gdrgCodes).toContain('PAED05C');
      expect(mapping.gdrgCodes).not.toContain('MEDI05A');
    }
    const vitaminD = reviewed.get('E55.9')!;
    expect(vitaminD.status).toBe('verified');
    expect(vitaminD.gdrgCodes).toContain('MEDI05A');
    expect(vitaminD.gdrgCodes).toContain('PAED05C');
    for (const icdCode of ['E50.9', 'E52', 'E66.9', 'E66', 'E66.0']) {
      const mapping = reviewed.get(icdCode)!;
      expect(mapping.status).toBe('provisional');
      expect(getSeedableDiagnosisGdrgCodes(mapping)).toEqual(['OPDC06A', 'OPDC06C']);
    }
  });

  it('keeps anaemia links aligned to MEDI06/PAED06 and excludes sickle-cell trait from crisis tariffs', () => {
    const reviewed = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    for (const icdCode of ['D50.9', 'D51.9', 'D52.9']) {
      const mapping = reviewed.get(icdCode)!;
      expect(mapping.status).toBe('verified');
      expect(mapping.gdrgCodes).toContain('MEDI06A');
      expect(mapping.gdrgCodes).toContain('PAED06C');
    }
    const trait = reviewed.get('D57.3')!;
    expect(trait.status).toBe('provisional');
    expect(trait.gdrgCodes).toEqual(['OPDC06A', 'OPDC06C']);
    expect(getSeedableDiagnosisGdrgCodes(trait)).toEqual(['OPDC06A', 'OPDC06C']);
  });

  it('does not manufacture diagnosis G-DRG or procedure links for unreviewed catalogue entries', () => {
    const mappingsByCode = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    expect(mappingsByCode.has('R99')).toBe(false);

    // These are valid clinical diagnoses/encounter classifications, but no exact diagnosis-to-G-DRG
    // relationship has been approved from the NHIA tariff manual. Their absence is intentional.
    for (const icdCode of ['N04.0', 'O28.0', 'O82.1', 'Z30.9', 'Z36.9', 'Z39.2']) {
      expect(diagnosesCatalogue.some((diagnosis) => diagnosis.icdCode === icdCode),
        `Diagnosis catalogue contains ${icdCode}`).toBe(true);
      expect(mappingsByCode.has(icdCode), `${icdCode} has no invented diagnosis G-DRG link`).toBe(false);
    }

    // Existing reviewed mappings remain seedable and must reference real tariff records.
    for (const mapping of diagnosisGdrgMappings) {
      const seedable = getSeedableDiagnosisGdrgCodes(mapping);
      for (const code of seedable) {
        expect(tariffCodes.has(code), `Diagnosis ${mapping.icdCode} links existing tariff ${code}`).toBe(true);
      }
      if (mapping.status === 'provisional') {
        expect(seedable.every((code) => code.startsWith('OPDC')),
          `Provisional diagnosis ${mapping.icdCode} must not seed unverified inpatient families`).toBe(true);
      }
    }
  });

  it('resolves provisional diagnoses to general OPD and verified OBGY diagnoses to their inpatient group', () => {
    const provisional = diagnosisGdrgMappings.find((mapping) => mapping.icdCode === 'A20.9');
    const provisionalLinks = getSeedableDiagnosisGdrgCodes(provisional!).map((code) => row(code, true));
    const outpatient = resolvePrincipalGdrg({
      caseType: 'opd',
      age: 34,
      facilityLevel: 3,
      links: provisionalLinks,
      fallbacks: OPDC06,
    });
    expect(outpatient.tariff.gdrgCode).toBe('OPDC06A');

    const obstetric = diagnosisGdrgMappings.find((mapping) => mapping.icdCode === 'N72');
    const obstetricLinks = getSeedableDiagnosisGdrgCodes(obstetric!).map((code) => row(code, true));
    const gynaecologyOutpatient = resolvePrincipalGdrg({
      caseType: 'opd',
      age: 34,
      facilityLevel: 3,
      links: obstetricLinks,
      fallbacks: OPDC06,
    });
    expect(gynaecologyOutpatient.tariff.gdrgCode).toBe('OPDC08A');

    const gynaecologyInpatient = resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 34,
      facilityLevel: 3,
      links: obstetricLinks,
      fallbacks: [],
    });
    expect(gynaecologyInpatient.tariff.gdrgCode).toBe('OBGY09A');
  });

  it('has a completed-procedure mapping for every surgical G-DRG linked to a diagnosis', () => {
    const procedureTariffs = new Set(procedureGdrgMappings.flatMap((mapping) => mapping.gdrgCodes));
    const diagnosisSurgicalTariffs = new Set(diagnosisGdrgMappings.flatMap((mapping) =>
      mapping.gdrgCodes.filter((code) => tariffDataByCode.get(code)?.isSurgical)
    ));
    const missing = [...diagnosisSurgicalTariffs].filter((code) => !procedureTariffs.has(code));
    expect(missing, 'Surgical diagnosis G-DRGs without a procedure mapping').toEqual([]);
  });

  it('covers every procedure template with a G-DRG mapping', () => {
    const mappedProcedureCodes = new Set(procedureGdrgMappings.map((mapping) => mapping.procedureCode));
    const catalogueProcedureCodes = new Set(proceduresCatalogue.map((procedure) => procedure.procedureCode));
    // Documentation-only templates (e.g. the included anaesthesia assessment) are deliberately not G-DRG mapped.
    const missing = [...catalogueProcedureCodes].filter((code) => !mappedProcedureCodes.has(code) && !NON_BILLABLE_PROCEDURE_CODES.includes(code));
    const obsolete = [...mappedProcedureCodes].filter((code) => !catalogueProcedureCodes.has(code));
    expect(missing, 'Procedure templates missing G-DRG mappings').toEqual([]);
    expect(obsolete, 'G-DRG mappings for missing procedure templates').toEqual([]);
  });

  it('keeps a tariff-review queue without treating catalogue gaps as absent NHIA G-DRGs', () => {
    // A diagnosis absent from our direct ICD mapping may still be included in a
    // broader NHIA G-DRG group. Annex C must be checked before declaring it uncovered.
    const reviewCodes = [
      'A20.9', 'A21.9', 'A22.9', 'A23.9', 'A38', 'B06.9', 'B27.9', 'A66.9',
      'H33.2', 'H00.1', 'J30', 'J91', 'J93.1', 'J96.9', 'K21.9', 'K21.0',
      'K29.0', 'K29.5', 'Z86.1', 'Z86.1', 'Z92.2', 'R99',
    ];
    const catalogueCodes = new Set(diagnosesCatalogue.map((diagnosis) => diagnosis.icdCode));
    for (const code of reviewCodes) expect(catalogueCodes.has(code), `Review ICD ${code} exists in catalogue`).toBe(true);
  });

  it('keeps NHIA thoracostomy/chest tube G-DRGs linked for adult and paediatric procedure codes', () => {
    expect(procedureGdrgMappings.find((mapping) => mapping.procedureCode === 'ASUR03A')?.gdrgCodes).toContain('ASUR03A');
    expect(procedureGdrgMappings.find((mapping) => mapping.procedureCode === 'PSUR34C')?.gdrgCodes).toContain('PSUR34C');
    expect(tariffCodes.has('ASUR03A')).toBe(true);
    expect(tariffCodes.has('PSUR34C')).toBe(true);
  });

  it('does not contain duplicate diagnosis or procedure mapping keys', () => {
    const diagnosisCodes = diagnosisGdrgMappings.map((mapping) => mapping.icdCode);
    const procedureCodes = procedureGdrgMappings.map((mapping) => mapping.procedureCode);
    expect(new Set(diagnosisCodes).size).toBe(diagnosisCodes.length);
    expect(new Set(procedureCodes).size).toBe(procedureCodes.length);
  });


  it('corrects typhoid, tetanus and amoebiasis mappings to exact Annex C coverage', () => {
    const expected: Record<string, { codes: string[]; primary: string; status: string }> = {
      'A01.0': { codes: ['MEDI30A', 'PAED38C', 'OPDC06A', 'OPDC06C'], primary: 'MEDI30A', status: 'verified' },
      'A01.1': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'A01.2': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'A01.3': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'A35': { codes: ['MEDI30A'], primary: 'MEDI30A', status: 'verified' },
      'A06.0': { codes: ['MEDI23A'], primary: 'MEDI23A', status: 'verified' },
      'A06.4': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
    };
    for (const [icdCode, expectedMapping] of Object.entries(expected)) {
      const mapping = diagnosisGdrgMappings.find((entry) => entry.icdCode === icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.gdrgCodes).toEqual(expectedMapping.codes);
      expect(mapping?.isPrimaryGdrg).toBe(expectedMapping.primary);
      expect(mapping?.status).toBe(expectedMapping.status);
    }
  });

  it('keeps unsupported legacy infectious-disease candidates provisional and OPD-only', () => {
    const candidates = [
      'A39.0', 'A39.4', 'A37.0', 'A37.9', 'A36.9', 'B05.9', 'A95.9',
      'A15.0', 'A15.1', 'A15.2', 'A15.3', 'A15.6', 'A16.2', 'A19.9',
      'A04.5', 'A06.1', 'A07.1', 'A07.2', 'A08.4',
    ];
    for (const icdCode of candidates) {
      const mapping = diagnosisGdrgMappings.find((entry) => entry.icdCode === icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status, `ICD ${icdCode} is provisional`).toBe('provisional');
      expect(getSeedableDiagnosisGdrgCodes(mapping!), `ICD ${icdCode} seeds OPD only`)
        .toEqual(['OPDC06A', 'OPDC06C']);
    }
  });

  it('keeps unsupported leprosy, mumps and helminth codes provisional', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    for (const icdCode of ['A30.9', 'B26.9', 'B76.9', 'B77.9', 'B79']) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status, `ICD ${icdCode} remains provisional`).toBe('provisional');
      expect(mapping?.gdrgCodes).toEqual(['OPDC06A', 'OPDC06C']);
      expect(getSeedableDiagnosisGdrgCodes(mapping!)).toEqual(['OPDC06A', 'OPDC06C']);
    }
  });

  it('does not infer inpatient infection groups from unsupported helminthic and Buruli-ulcer codes', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    const provisionalCodes = ['B65.9', 'B72', 'B73', 'B74.9', 'A31.1'];
    for (const icdCode of provisionalCodes) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status, `ICD ${icdCode} remains provisional`).toBe('provisional');
      expect(mapping?.gdrgCodes, `ICD ${icdCode} retains only general OPD fallbacks`)
        .toEqual(['OPDC06A', 'OPDC06C']);
      expect(getSeedableDiagnosisGdrgCodes(mapping!)).toEqual(['OPDC06A', 'OPDC06C']);
    }
  });

  it('keeps pneumonia subcodes exact and maps paediatric bronchiolitis to PAED30', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    for (const icdCode of ['J18.1', 'J18.0', 'J13', 'J06.9', 'J00', 'J02.0', 'J04.0']) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status).toBe('provisional');
      expect(mapping?.gdrgCodes).toEqual(['OPDC06A', 'OPDC06C']);
      expect(getSeedableDiagnosisGdrgCodes(mapping!)).toEqual(['OPDC06A', 'OPDC06C']);
    }
    const j189 = byIcd.get('J18.9');
    expect(j189?.gdrgCodes).toContain('MEDI31A');
    expect(j189?.gdrgCodes).toContain('PAED39C');
    const j029 = byIcd.get('J02.9');
    expect(j029?.gdrgCodes).toContain('MEDI31A');
    expect(j029?.gdrgCodes).toContain('PAED39C');

    const bronchiolitis = byIcd.get('J21.9');
    expect(bronchiolitis?.status).toBe('verified');
    expect(bronchiolitis?.gdrgCodes).toEqual(['PAED30C', 'OPDC06A', 'OPDC06C']);
    expect(getSeedableDiagnosisGdrgCodes(bronchiolitis!)).toEqual(['PAED30C', 'OPDC06A', 'OPDC06C']);
  });

  it('uses the exact Annex C groups for polio, TB meningitis and neonatal tetanus', () => {
    const expected: Record<string, { codes: string[]; primary: string }> = {
      'A80.9': { codes: ['MEDI11A', 'PAED19C', 'OPDC06A', 'OPDC06C'], primary: 'MEDI11A' },
      'A17.0': { codes: ['MEDI10A', 'PAED18C'], primary: 'MEDI10A' },
      'A33': { codes: ['PAED14C'], primary: 'PAED14C' },
    };

    for (const [icdCode, expectation] of Object.entries(expected)) {
      const mapping = diagnosisGdrgMappings.find((entry) => entry.icdCode === icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.gdrgCodes).toEqual(expectation.codes);
      expect(mapping?.isPrimaryGdrg).toBe(expectation.primary);
      for (const code of expectation.codes) {
        expect(tariffCodes.has(code), `ICD ${icdCode} has tariff ${code}`).toBe(true);
      }
    }
  });

  it('maps J90 to the Annex C thoracostomy groups and requires the completed procedure', () => {
    const mapping = diagnosisGdrgMappings.find((entry) => entry.icdCode === 'J90');
    expect(mapping?.status).toBe('verified');
    expect(mapping?.gdrgCodes).toEqual(['ASUR03A', 'PSUR34C']);

    const diagnosisLinks = (mapping?.gdrgCodes ?? []).map((code) => row(code, true, 'diagnosis'));
    expect(() => resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 34,
      facilityLevel: 2,
      links: diagnosisLinks,
      fallbacks: [],
    })).toThrow(/needs a principal G-DRG/);

    const adult = resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 34,
      facilityLevel: 2,
      links: [...diagnosisLinks, row('ASUR03A', false, 'procedure')],
      fallbacks: [],
    });
    expect(adult.tariff.gdrgCode).toBe('ASUR03A');
    expect(adult.origin).toBe('procedure');

    const child = resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 8,
      facilityLevel: 2,
      links: [...diagnosisLinks, row('PSUR34C', false, 'procedure')],
      fallbacks: [],
    });
    expect(child.tariff.gdrgCode).toBe('PSUR34C');
    expect(child.origin).toBe('procedure');
  });

  it('maps K21.9 only to the Annex C paediatric oesophageal surgery group and requires the procedure', () => {
    const mapping = diagnosisGdrgMappings.find((entry) => entry.icdCode === 'K21.9');
    expect(mapping?.status).toBe('verified');
    expect(mapping?.gdrgCodes).toEqual(['PSUR14C']);

    const diagnosisOnly = row('PSUR14C', true, 'diagnosis');
    expect(() => resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 8,
      facilityLevel: 2,
      links: [diagnosisOnly],
      fallbacks: [],
    })).toThrow(/needs a principal G-DRG/);

    const resolved = resolvePrincipalGdrg({
      caseType: 'ipd',
      age: 8,
      facilityLevel: 2,
      links: [diagnosisOnly, row('PSUR14C', false, 'procedure')],
      fallbacks: [],
    });
    expect(resolved.tariff.gdrgCode).toBe('PSUR14C');
    expect(resolved.origin).toBe('procedure');
  });

  it('does not extend the paediatric diarrhoea grouping beyond the exact A03.9 Annex C entry', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    for (const icdCode of ['A03.0', 'A03.1', 'A03.2', 'A03.3', 'A03.8']) {
      expect(byIcd.get(icdCode)?.gdrgCodes, `${icdCode} adult-only MEDI23 link`).toEqual(['MEDI23A']);
      expect(byIcd.get(icdCode)?.isPrimaryGdrg).toBe('MEDI23A');
    }
    expect(byIcd.get('A03.9')?.gdrgCodes).toContain('PAED31C');
  });

  it('uses exact NHIA malaria groupings and keeps unsupported malaria subcodes provisional', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    expect(byIcd.get('B54')?.gdrgCodes).toEqual(['MEDI28A', 'PAED36C', 'OPDC06A', 'OPDC06C']);
    expect(byIcd.get('B54')?.status).toBe('verified');
    expect(byIcd.get('B50.0')?.gdrgCodes).toEqual(['MEDI41A', 'PAED46C']);
    expect(byIcd.get('B50.0')?.status).toBe('verified');

    for (const code of ['B50.8', 'B51.9', 'B52.9']) {
      expect(byIcd.get(code)?.gdrgCodes, `${code} must not inherit an unsupported malaria inpatient group`)
        .toEqual(['OPDC06A', 'OPDC06C']);
      expect(byIcd.get(code)?.status).toBe('provisional');
      expect(getSeedableDiagnosisGdrgCodes(byIcd.get(code)!)).toEqual(['OPDC06A', 'OPDC06C']);
    }

    const falciparumOtherSevere = diagnosesCatalogue.find((diagnosis) => diagnosis.icdCode === 'B50.8');
    expect(falciparumOtherSevere?.name).toContain('Other severe and complicated');
    expect(falciparumOtherSevere?.description).toContain('severe or complicated');
  });

  it('keeps the Annex C-confirmed diagnosis mappings exact and marked verified', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    const expected: Record<string, string[]> = {
      'A04.7': ['MEDI23A', 'PAED31C', 'OPDC06A', 'OPDC06C'],
      'A64': ['MEDI31A', 'OPDC06A'],
      'A66.9': ['PAED43C'],
      'E88.9': ['PAED07C'],
      'K52.9': ['MEDI26A', 'OPDC06A', 'OPDC06C'],
      'I49.9': ['MEDI07A', 'OPDC06A', 'OPDC06C'],
      'K30': ['MEDI26A', 'OPDC06A', 'OPDC06C'],
      'K62.5': ['MEDI25A', 'OPDC06A', 'OPDC06C'],
      'K70.1': ['MEDI24A', 'OPDC06A', 'OPDC06C'],
      'J90': ['ASUR03A', 'PSUR34C'],
      'K21.9': ['PSUR14C'],
      'L23.9': ['PAED26C', 'OPDC06A', 'OPDC06C'],
      'L30.9': ['MEDI18A', 'PAED26C', 'OPDC06A', 'OPDC06C'],
      'M25.5': ['MEDI30A', 'PAED38C', 'OPDC06A', 'OPDC06C'],
      'M25.6': ['MEDI30A', 'PAED38C', 'OPDC06A', 'OPDC06C'],
      'M25.4': ['MEDI30A', 'PAED38C', 'OPDC06A', 'OPDC06C'],
      'R10': ['MEDI26A', 'PAED34C', 'OPDC06A', 'OPDC06C'],
      'S00.9': ['ORTH24A', 'ORTH24C', 'OPDC06A', 'OPDC06C'],
      'D57.0': ['MEDI16A', 'PAED24C'],
      'D57.0': ['MEDI16A', 'PAED24C'],
      'N93.9': ['OBGY23A', 'OBGY26A', 'OPDC08A'],
      'N93.0': ['OBGY23A', 'OBGY26A', 'OPDC08A'],
      'N75.1': ['OBGY10A', 'OBGY11A', 'OBGY12A', 'OPDC08A'],
      'B83.9': ['MEDI26A', 'PAED34C', 'OPDC06A', 'OPDC06C'],
      'J93.1': ['ASUR03A', 'PSUR34C', 'OPDC06A', 'OPDC06C'],
      'H00.1': ['OPHT12A', 'OPHT12C', 'OPDC05A', 'OPDC05C'],
      'R19.8': ['PSUR23C', 'OPDC06A', 'OPDC06C'],
      'S43.4': ['ORTH04A', 'ORTH04C', 'OPDC06A', 'OPDC06C'],
      'O32.1': ['OBGY32A', 'OPDC02A'],
      'N81.4': ['OBGY13A', 'OBGY14A', 'OPDC08A'],
      'N81.1': ['OBGY13A', 'OBGY14A', 'OBGY22A', 'OPDC08A'],
      'N81.6': ['OBGY13A', 'OBGY22A', 'OPDC08A'],
      'N92.6': ['OBGY03A', 'OBGY14A', 'OPDC08A'],
      'N84': ['OBGY03A', 'OBGY14A', 'OBGY23A', 'OBGY24A', 'OBGY25A', 'OPDC08A'],
      'N80.0': ['OBGY01A', 'OBGY02A', 'OBGY03A', 'OBGY05A', 'OBGY11A', 'OBGY14A', 'OBGY20A', 'OPDC08A'],
      'N90.9': ['OBGY12A', 'OPDC08A'],
      'O10.9': ['OBGY32A', 'OPDC02A'],
      'O14.9': ['OBGY40A', 'OPDC02A'],
      'O14.1': ['OBGY40A', 'OPDC02A'],
      'O14.0': ['OBGY40A', 'OPDC02A'],
      'O72.1': ['OBGY38A', 'OBGY01A', 'OBGY08A', 'OBGY21A', 'OPDC02A'],
      'O71.9': ['OBGY01A', 'OBGY12A', 'OBGY21A', 'OPDC02A'],
      'O90.9': ['OBGY01A', 'OBGY21A', 'OPDC02A'],
      'O48': ['OBGY32A', 'OPDC02A'],
      'O44.0': ['OBGY32A', 'OPDC02A'],
      'O45.9': ['OBGY32A', 'OPDC02A'],
      'O03.4': ['OBGY06A'],
      'O66.9': ['OBGY32A', 'OPDC02A'],
      'O68': ['OBGY29A', 'OBGY32A', 'OPDC02A'],
      'O72.1': ['OBGY38A', 'OBGY01A', 'OBGY08A', 'OBGY21A', 'OPDC02A'],
      'O73.0': ['OBGY06A', 'OPDC02A'],
      'N92.0': ['OBGY26A', 'OPDC08A'],
      'N80.9': ['OBGY01A', 'OBGY02A', 'OBGY03A', 'OBGY05A', 'OBGY11A', 'OBGY14A', 'OBGY20A', 'OPDC08A'],
      'D25.9': ['OBGY03A', 'OBGY14A', 'OBGY36A', 'OPDC08A'],
      'D26.0': ['OBGY05A', 'OPDC08A'],
      'N73.9': ['OBGY01A', 'OBGY02A', 'OBGY04A', 'OBGY09A', 'MEDI31A', 'OPDC08A'],
      'N72': ['OBGY05A', 'OBGY09A', 'OPDC08A'],
      'N95.1': ['OBGY09A', 'OPDC08A'],
      'O12.1': ['OBGY09A', 'OPDC02A'],
      'O13': ['OBGY09A', 'OPDC02A'],
      'O24.4': ['OBGY09A', 'OPDC02A'],
      'O30.0': ['OBGY09A', 'OPDC02A'],
    };
    for (const [icdCode, codes] of Object.entries(expected)) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `Missing verified mapping for ${icdCode}`).toBeDefined();
      expect(mapping?.status, `${icdCode} verification status`).toBe('verified');
      expect(mapping?.gdrgCodes, `${icdCode} Annex C links`).toEqual(codes);
    }
  });

  it('marks the exact Annex C sinusitis, pharyngitis and pneumonia mappings as verified', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    const expected: Record<string, string[]> = {
      'J01.9': ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'],
      'J32.9': ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'],
      'J02.9': ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'],
      'J18.9': ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'],
    };
    for (const [icdCode, codes] of Object.entries(expected)) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status, `ICD ${icdCode} is Annex C verified`).toBe('verified');
      expect(mapping?.gdrgCodes).toEqual(codes);
      expect(getSeedableDiagnosisGdrgCodes(mapping!)).toEqual(codes);
    }
  });

  it('uses the Annex C ischaemic heart disease group for I20, I21 and I25 diagnoses', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    const expected: Record<string, string[]> = {
      'I20.9': ['MEDI33A', 'PAED41C', 'OPDC06A', 'OPDC06C'],
      'I20.8': ['MEDI33A', 'PAED41C'],
      'I20.0': ['MEDI33A', 'PAED41C'],
      'I21.9': ['MEDI33A', 'PAED41C'],
      'I21.0': ['MEDI33A', 'PAED41C'],
      'I21.4': ['MEDI33A', 'PAED41C'],
      'I25.9': ['MEDI33A', 'PAED41C', 'OPDC06A', 'OPDC06C'],
    };
    for (const [icdCode, codes] of Object.entries(expected)) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status, `ICD ${icdCode} is Annex C verified`).toBe('verified');
      expect(mapping?.gdrgCodes).toEqual(codes);
      const seedable = getSeedableDiagnosisGdrgCodes(mapping!);
      // Verified inpatient family links remain intact, and the shared resolver
      // adds the standard adult and paediatric OPD fallbacks at seed time.
      expect(seedable).toEqual(expect.arrayContaining(codes));
      expect(seedable).toContain('OPDC06A');
      expect(seedable).toContain('OPDC06C');
    }
  });

  it('marks the exact Annex C hypertension mappings as verified for both age bands', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    const expected: Record<string, string[]> = {
      'I10': ['MEDI32A', 'PAED40C', 'OPDC06A', 'OPDC06C'],
      'I11.9': ['MEDI32A', 'PAED40C', 'OPDC06A', 'OPDC06C'],
      'I12.9': ['MEDI32A', 'PAED40C'],
    };
    for (const [icdCode, codes] of Object.entries(expected)) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status, `ICD ${icdCode} is Annex C verified`).toBe('verified');
      expect(mapping?.gdrgCodes).toEqual(codes);
      expect(mapping?.isPrimaryGdrg).toBe('MEDI32A');
      const seedable = getSeedableDiagnosisGdrgCodes(mapping!);
      expect(seedable).toEqual(expect.arrayContaining(codes));
      expect(seedable).toContain('OPDC06A');
      expect(seedable).toContain('OPDC06C');
    }
  });


  it('uses the exact Annex C age-band links for general heart disease diagnoses', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    const expected: Record<string, { codes: string[]; primary: string; status: 'verified' | 'provisional' }> = {
      'I50.9': { codes: ['MEDI07A', 'PAED15C'], primary: 'MEDI07A', status: 'verified' },
      'I50.1': { codes: ['MEDI07A'], primary: 'MEDI07A', status: 'verified' },
      'I48.9': { codes: ['MEDI07A'], primary: 'MEDI07A', status: 'verified' },
      'I48.0': { codes: ['MEDI07A'], primary: 'MEDI07A', status: 'verified' },
      'I48.2': { codes: ['MEDI07A'], primary: 'MEDI07A', status: 'verified' },
      'I42.9': { codes: ['MEDI07A', 'PAED15C'], primary: 'MEDI07A', status: 'verified' },
      'I09.9': { codes: ['MEDI07A'], primary: 'MEDI07A', status: 'verified' },
      'Q24.9': { codes: ['MEDI07A', 'PAED15C'], primary: 'PAED15C', status: 'verified' },
      'I46.9': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'I47.9': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'I95.9': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'R07': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'Q21.0': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'Q21.1': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
    };
    for (const [icdCode, expectation] of Object.entries(expected)) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status).toBe(expectation.status);
      expect(mapping?.gdrgCodes).toEqual(expectation.codes);
      expect(mapping?.isPrimaryGdrg).toBe(expectation.primary);
      const seedable = getSeedableDiagnosisGdrgCodes(mapping!);
      const expectedSeedable = expectation.status === 'provisional'
        ? ['OPDC06A', 'OPDC06C']
        : [...expectation.codes, 'OPDC06A', 'OPDC06C'];
      expect(seedable).toEqual(expectedSeedable);
    }
  });

  
  it('uses the exact Annex C age-band links for neurological diagnoses', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    const expected: Record<string, { codes: string[]; primary: string; status: 'verified' | 'provisional' }> = {
      'G40.9': { codes: ['MEDI12A', 'OPDC06A', 'OPDC06C'], primary: 'MEDI12A', status: 'verified' },
      'G40.3': { codes: ['MEDI12A'], primary: 'MEDI12A', status: 'verified' },
      'G40.1': { codes: ['MEDI12A'], primary: 'MEDI12A', status: 'verified' },
      'R56.0': { codes: ['MEDI12A', 'OPDC06A', 'OPDC06C'], primary: 'MEDI12A', status: 'verified' },
      'G80.9': { codes: ['MEDI11A', 'MEDI14A', 'PAED22C', 'OPDC06A', 'OPDC06C'], primary: 'MEDI11A', status: 'verified' },
      'G80.0': { codes: ['MEDI11A', 'MEDI14A'], primary: 'MEDI11A', status: 'verified' },
      'G80.1': { codes: ['MEDI11A', 'MEDI14A'], primary: 'MEDI11A', status: 'verified' },
      'G61.0': { codes: ['MEDI11A', 'PAED19C'], primary: 'MEDI11A', status: 'verified' },
      'G82.2': { codes: ['MEDI11A', 'PAED19C'], primary: 'MEDI11A', status: 'verified' },
      'G82.5': { codes: ['MEDI11A', 'PAED19C'], primary: 'MEDI11A', status: 'verified' },
      'R55': { codes: ['MEDI13A', 'PAED21C', 'OPDC06A', 'OPDC06C'], primary: 'MEDI13A', status: 'verified' },
      'R42': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
    };
    for (const [icdCode, expectation] of Object.entries(expected)) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status).toBe(expectation.status);
      expect(mapping?.gdrgCodes).toEqual(expectation.codes);
      expect(mapping?.isPrimaryGdrg).toBe(expectation.primary);
      const seedable = getSeedableDiagnosisGdrgCodes(mapping!);
      if (expectation.status === 'provisional') {
        expect(seedable).toEqual(['OPDC06A', 'OPDC06C']);
      } else {
        expect(seedable).toEqual(expect.arrayContaining(expectation.codes));
        expect(seedable).toContain('OPDC06A');
        expect(seedable).toContain('OPDC06C');
      }
    }
  });


  it('uses Annex C liver-disease age-band links without unsupported paediatric alcoholic-liver links', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    const expected = {
      'B15.9': { codes: ['MEDI24A', 'OPDC06A', 'OPDC06C'], status: 'verified' },
      'B16.9': { codes: ['MEDI24A', 'OPDC06A', 'OPDC06C'], status: 'verified' },
      'B18.1': { codes: ['MEDI24A', 'PAED32C', 'OPDC06A', 'OPDC06C'], status: 'verified' },
      'B18.2': { codes: ['MEDI24A', 'PAED32C', 'OPDC06A', 'OPDC06C'], status: 'verified' },
      'K74.6': { codes: ['MEDI24A', 'PAED32C', 'OPDC06A', 'OPDC06C'], status: 'verified' },
      'K70.9': { codes: ['MEDI24A', 'OPDC06A', 'OPDC06C'], status: 'verified' },
      'K70.3': { codes: ['MEDI24A', 'OPDC06A', 'OPDC06C'], status: 'verified' },
      'K70.1': { codes: ['MEDI24A', 'OPDC06A', 'OPDC06C'], status: 'verified' },
    } as const;
    for (const [icdCode, expectation] of Object.entries(expected)) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status).toBe(expectation.status);
      expect(mapping?.gdrgCodes).toEqual(expectation.codes);
      expect(mapping?.isPrimaryGdrg).toBe('MEDI24A');
      expect(getSeedableDiagnosisGdrgCodes(mapping!)).toEqual(expect.arrayContaining(expectation.codes));
    }
  });


  it('maps unspecified stroke to adult MEDI14 and paediatric PAED18', () => {
    const mapping = diagnosisGdrgMappings.find((entry) => entry.icdCode === 'I64');
    expect(mapping).toBeDefined();
    expect(mapping?.status).toBe('verified');
    expect(mapping?.gdrgCodes).toEqual(['MEDI14A', 'PAED18C']);
    expect(mapping?.isPrimaryGdrg).toBe('MEDI14A');
    expect(getSeedableDiagnosisGdrgCodes(mapping!)).toEqual(['MEDI14A', 'PAED18C', 'OPDC06A', 'OPDC06C']);
  });

  it('uses only exact Annex C diabetes age-band mappings and leaves unlisted subcodes provisional', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    const expected: Record<string, { codes: string[]; primary: string; status: 'verified' | 'provisional' }> = {
      'E10.9': { codes: ['MEDI02A', 'OPDC06A', 'OPDC06C'], primary: 'MEDI02A', status: 'verified' },
      'E11.9': { codes: ['MEDI02A', 'OPDC06A', 'OPDC06C'], primary: 'MEDI02A', status: 'verified' },
      'Z92.2': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'E10.3': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'E10.4': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'E10.6': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'E10.1': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'E10.2': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'E11.3': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'E11.4': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'E11.6': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'E11.1': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'E11.2': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
    };
    for (const [icdCode, expectation] of Object.entries(expected)) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status).toBe(expectation.status);
      expect(mapping?.gdrgCodes).toEqual(expectation.codes);
      expect(mapping?.isPrimaryGdrg).toBe(expectation.primary);
      expect(getSeedableDiagnosisGdrgCodes(mapping!)).toEqual(expectation.status === 'provisional'
        ? ['OPDC06A', 'OPDC06C']
        : ['MEDI02A', 'OPDC06A', 'OPDC06C']);
    }
  });

  it('uses the exact Annex C age-band links for thyroid diagnoses', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    const expected: Record<string, { codes: string[]; primary: string; status: 'verified' | 'provisional' }> = {
      'E01.8': { codes: ['MEDI01A', 'OPDC06A', 'OPDC06C'], primary: 'MEDI01A', status: 'verified' },
      'E02': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'E03.9': { codes: ['MEDI01A', 'PAED01C', 'OPDC06A', 'OPDC06C'], primary: 'MEDI01A', status: 'verified' },
      'E03.1': { codes: ['PAED01C'], primary: 'PAED01C', status: 'verified' },
      'E05.9': { codes: ['MEDI01A', 'PAED01C', 'OPDC06A', 'OPDC06C'], primary: 'MEDI01A', status: 'verified' },
      'E05.0': { codes: ['MEDI01A', 'OPDC06A', 'OPDC06C'], primary: 'MEDI01A', status: 'verified' },
    };
    for (const [icdCode, expectation] of Object.entries(expected)) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status).toBe(expectation.status);
      expect(mapping?.gdrgCodes).toEqual(expectation.codes);
      expect(mapping?.isPrimaryGdrg).toBe(expectation.primary);
      const expectedSeedable = expectation.status === 'provisional'
        ? ['OPDC06A', 'OPDC06C']
        : [...expectation.codes, ...['OPDC06A', 'OPDC06C'].filter((code) => !expectation.codes.includes(code))];
      expect(getSeedableDiagnosisGdrgCodes(mapping!)).toEqual(expectedSeedable);
    }
  });

  it('limits anaemia diagnosis mappings to the exact Annex C MEDI06 and PAED06 entries', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    const expected: Record<string, { codes: string[]; primary: string; status: 'verified' | 'provisional' }> = {
      'D50.9': { codes: ['MEDI06A', 'PAED06C', 'OPDC06A', 'OPDC06C'], primary: 'MEDI06A', status: 'verified' },
      'D51.9': { codes: ['MEDI06A', 'PAED06C'], primary: 'MEDI06A', status: 'verified' },
      'D52.9': { codes: ['MEDI06A', 'PAED06C'], primary: 'MEDI06A', status: 'verified' },
      'D57.3': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'D64.9': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'D63.8': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
    };
    for (const [icdCode, expectation] of Object.entries(expected)) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status).toBe(expectation.status);
      expect(mapping?.gdrgCodes).toEqual(expectation.codes);
      expect(mapping?.isPrimaryGdrg).toBe(expectation.primary);
      const expectedSeedable = expectation.status === 'provisional'
        ? ['OPDC06A', 'OPDC06C']
        : [...expectation.codes, ...['OPDC06A', 'OPDC06C'].filter((code) => !expectation.codes.includes(code))];
      expect(getSeedableDiagnosisGdrgCodes(mapping!)).toEqual(expectedSeedable);
    }
  });

  it('uses exact Annex C renal diagnosis links and does not infer dialysis from CKD stage', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    const expected: Record<string, { codes: string[]; primary: string; status: 'verified' | 'provisional' }> = {
      'N00.9': { codes: ['MEDI19A', 'PAED27C', 'OPDC06A', 'OPDC06C'], primary: 'MEDI19A', status: 'verified' },
      'N04.9': { codes: ['MEDI19A', 'PAED27C', 'OPDC06A', 'OPDC06C'], primary: 'MEDI19A', status: 'verified' },
      'N10': { codes: ['MEDI19A', 'OPDC06A', 'OPDC06C'], primary: 'MEDI19A', status: 'verified' },
      'N18.1': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'N18.2': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'N18.3': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'N18.4': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'N18.5': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'N17.9': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
    };
    for (const [icdCode, expectation] of Object.entries(expected)) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status).toBe(expectation.status);
      expect(mapping?.gdrgCodes).toEqual(expectation.codes);
      expect(mapping?.isPrimaryGdrg).toBe(expectation.primary);
      const expectedSeedable = expectation.status === 'provisional'
        ? ['OPDC06A', 'OPDC06C']
        : [...expectation.codes, ...['OPDC06A', 'OPDC06C'].filter((code) => !expectation.codes.includes(code))];
      expect(getSeedableDiagnosisGdrgCodes(mapping!)).toEqual(expectedSeedable);
    }
  });

  it('uses exact Annex C digestive diagnosis groups and keeps unsupported codes provisional', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    const expected: Record<string, { codes: string[]; primary: string; status: 'verified' | 'provisional' }> = {
      'K25.9': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'K26.9': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'K27.9': { codes: ['MEDI26A', 'PAED34C', 'OPDC06A', 'OPDC06C'], primary: 'MEDI26A', status: 'verified' },
      'K50.9': { codes: ['MEDI25A', 'OPDC06A', 'OPDC06C'], primary: 'MEDI25A', status: 'verified' },
      'K51.9': { codes: ['MEDI25A', 'OPDC06A', 'OPDC06C'], primary: 'MEDI25A', status: 'verified' },
      'K58': { codes: ['MEDI25A', 'OPDC06A', 'OPDC06C'], primary: 'MEDI25A', status: 'verified' },
      'K86.1': { codes: ['MEDI26A', 'OPDC06A', 'OPDC06C'], primary: 'MEDI26A', status: 'verified' },
      'K85.9': { codes: ['ASUR18A', 'OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'K21.0': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'K29.0': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'K29.5': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'K76.0': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'K76.8': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'K76.9': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
    };
    for (const [icdCode, expectation] of Object.entries(expected)) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status).toBe(expectation.status);
      expect(mapping?.gdrgCodes).toEqual(expectation.codes);
      expect(mapping?.isPrimaryGdrg).toBe(expectation.primary);
      const expectedSeedable = expectation.status === 'provisional'
        ? ['OPDC06A', 'OPDC06C']
        : [...expectation.codes, ...['OPDC06A', 'OPDC06C'].filter((code) => !expectation.codes.includes(code))];
      expect(getSeedableDiagnosisGdrgCodes(mapping!)).toEqual(expectedSeedable);
    }
    expect(gdrgBillsCase(tariff('ASUR18A'), { caseType: 'ipd', age: 34, facilityLevel: 3 }, 'diagnosis')).toBe(false);
    expect(gdrgBillsCase(tariff('ASUR18A'), { caseType: 'ipd', age: 34, facilityLevel: 3 }, 'procedure')).toBe(true);
  });


  it('uses exact Annex C skin and localised-infection links and keeps unlisted skin diagnoses provisional', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    const expected: Record<string, { codes: string[]; primary: string; status: 'verified' | 'provisional' }> = {
      'L01.0': { codes: ["PAED39C","OPDC06A","OPDC06C"], primary: 'PAED39C', status: 'verified' },
      'L02.9': { codes: ["OPDC06A","OPDC06C"], primary: 'OPDC06A', status: 'provisional' },
      'L03.1': { codes: ["MEDI31A","PAED39C"], primary: 'MEDI31A', status: 'verified' },
      'L03.2': { codes: ["MEDI31A","PAED39C"], primary: 'MEDI31A', status: 'verified' },
      'L03.9': { codes: ["MEDI31A","PAED39C"], primary: 'MEDI31A', status: 'verified' },
      'L20.9': { codes: ["OPDC06A","OPDC06C"], primary: 'OPDC06A', status: 'provisional' },
      'L25.9': { codes: ["OPDC06A","OPDC06C"], primary: 'OPDC06A', status: 'provisional' },
      'L40.9': { codes: ["OPDC06A","OPDC06C"], primary: 'OPDC06A', status: 'provisional' },
      'L70.0': { codes: ["OPDC06A","OPDC06C"], primary: 'OPDC06A', status: 'provisional' },
      'L50.9': { codes: ["OPDC06A","OPDC06C"], primary: 'OPDC06A', status: 'provisional' },
      'L29.9': { codes: ["OPDC06A","OPDC06C"], primary: 'OPDC06A', status: 'provisional' },
      'L89.9': { codes: ["OPDC06A","OPDC06C"], primary: 'OPDC06A', status: 'provisional' },
      'L97': { codes: ["OPDC06A","OPDC06C"], primary: 'OPDC06A', status: 'provisional' },
      'L23.9': { codes: ["PAED26C","OPDC06A","OPDC06C"], primary: 'PAED26C', status: 'verified' },
      'L30.9': { codes: ['MEDI18A', 'PAED26C', 'OPDC06A', 'OPDC06C'], primary: 'MEDI18A', status: 'verified' },
    };
    for (const [icdCode, expectation] of Object.entries(expected)) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status).toBe(expectation.status);
      expect(mapping?.gdrgCodes).toEqual(expectation.codes);
      expect(mapping?.isPrimaryGdrg).toBe(expectation.primary);
      const expectedSeedable = expectation.status === 'provisional'
        ? ['OPDC06A', 'OPDC06C']
        : [...expectation.codes, ...['OPDC06A', 'OPDC06C'].filter((code) => !expectation.codes.includes(code))];
      expect(getSeedableDiagnosisGdrgCodes(mapping!)).toEqual(expectedSeedable);
    }
  });


  it('uses exact Annex C herpesvirus links and keeps unlisted skin infections provisional', () => {
    const byIcd = new Map(diagnosisGdrgMappings.map((mapping) => [mapping.icdCode, mapping]));
    const expected: Record<string, { codes: string[]; primary: string; status: 'verified' | 'provisional' }> = {
      'B00.9': { codes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], primary: 'MEDI31A', status: 'verified' },
      'B02.9': { codes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], primary: 'MEDI31A', status: 'verified' },
      'B35.4': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'B35.0': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'B35.3': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'B36.0': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'B86': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'B85.2': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'B37.9': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
      'B37.3': { codes: ['OPDC06A', 'OPDC06C'], primary: 'OPDC06A', status: 'provisional' },
    };
    for (const [icdCode, expectation] of Object.entries(expected)) {
      const mapping = byIcd.get(icdCode);
      expect(mapping, `ICD ${icdCode} mapping exists`).toBeDefined();
      expect(mapping?.status).toBe(expectation.status);
      expect(mapping?.gdrgCodes).toEqual(expectation.codes);
      expect(mapping?.isPrimaryGdrg).toBe(expectation.primary);
      const expectedSeedable = expectation.status === 'provisional'
        ? ['OPDC06A', 'OPDC06C']
        : [...expectation.codes, ...['OPDC06A', 'OPDC06C'].filter((code) => !expectation.codes.includes(code))];
      expect(getSeedableDiagnosisGdrgCodes(mapping!)).toEqual(expectedSeedable);
    }
  });

});
