import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CUTOVER_INDEPENDENT_PREVIEW_PHASES, CUTOVER_PHASE_ORDER, CUTOVER_READ_ONLY_DIAGNOSTICS } from '../src/migration/hospitalbooks/cutoverPhases';
import { extractLegacyUsernames } from '../src/migration/hospitalbooks/legacyRow';
import { LEGACY_MANUAL_USER_ROLES } from '../src/migration/hospitalbooks/legacyUserRoleMap';

const readScript = (relativePath: string) =>
  readFileSync(new URL(relativePath, import.meta.url), 'utf8');

function declaredPhaseKeys(source: string): string[] {
  const block = source.match(/const PHASES: Record<string,[\s\S]*?= \{([\s\S]*?)\n\};/);
  if (!block) throw new Error('Could not find the PHASES registry in script source.');
  return [...block[1].matchAll(/^\s{2}(?:'([^']+)'|([A-Za-z0-9_-]+)):/gm)]
    .map(match => match[1] ?? match[2])
    .sort();
}

describe('HospitalBooks cutover phase registry', () => {
  it('registers catalogue reconciliation as a diagnostic, never as an apply/rollback phase', () => {
    expect(CUTOVER_READ_ONLY_DIAGNOSTICS).toEqual(['legacy:diagnosis-catalogue-reconcile', 'legacy:admission-ward-bed-audit', 'legacy:vitals-grouping-audit', 'legacy:cutover-integrity-audit', 'legacy:clinical-relationship-audit', 'legacy:lab-stock-relationship-audit']);
    const labStock = readScript('../src/scripts/auditLegacyLabStockRelationships.ts');
    expect(labStock).toContain('readOnly: true');
    expect(labStock).toContain('findRowsByIds');
    expect(labStock).toContain('LabTestTemplate');
    expect(labStock).toContain('stockItems');
    expect(labStock).not.toContain('prisma.$transaction');
    expect(labStock).not.toContain('.create(');
    expect(labStock).not.toContain('.update(');
    expect(labStock).not.toContain('.delete(');
    const audit = readScript('../src/scripts/auditLegacyAdmissionWardBedReconciliation.ts');
    expect(audit).toContain('async function byIdBatches');
    expect(audit).toContain('readOnly: true');
    expect(audit).toContain('admission-ward-bed-reconciliation-');
    expect(audit).not.toContain('prisma.$transaction');
    expect(audit).not.toContain('prisma.attendance.update');
    expect(audit).not.toContain('prisma.ward.create');
    expect(audit).not.toContain('prisma.bed.create');
    expect(audit).toContain("if (legacyBedId === '0') totals.openWithoutLegacyBedAssignment++");
    expect(audit).toContain("totals.openWithoutBed++; issues.push('open_stay_without_bed')");
    expect(audit).toContain("totals.attendanceNumbersWithHbPrefix++");
    expect(audit).toContain('targetAdmissionNumber: admission?.admissionNumber ?? null');
    expect(audit).toContain('expectedBedNumber: expectedBed ? bedById.get(expectedBed)?.bedNumber ?? null : null');
    expect(CUTOVER_PHASE_ORDER).not.toContain('legacy:diagnosis-catalogue-reconcile' as never);
    const integrity = readScript('../src/scripts/auditLegacyCutoverIntegrity.ts');
    expect(integrity).toContain('readOnly: true');
    expect(integrity).toContain('targetRowsFound');
    expect(integrity).toContain('unsupportedTargetModels');
    expect(integrity).toContain('archiveStatus');
    expect(integrity).not.toContain('prisma.$transaction');
    expect(integrity).not.toContain('.create(');
    expect(integrity).not.toContain('.update(');
    expect(integrity).not.toContain('.delete(');
    expect(CUTOVER_PHASE_ORDER).not.toContain('legacy:cutover-integrity-audit' as never);
    const relationships = readScript('../src/scripts/auditLegacyClinicalRelationships.ts');
    expect(relationships).toContain('readOnly: true');
    expect(relationships).toContain('diagnosisAttendanceNotInImportedAttendanceCrosswalk');
    expect(relationships).toContain('medicationAttendanceNotInImportedAttendanceCrosswalk');
    expect(relationships).toContain('nursingNoteAdmissionNotInImportedAdmissionCrosswalk');
    expect(relationships).not.toContain('prisma.$transaction');
    expect(relationships).not.toContain('.create(');
    expect(relationships).not.toContain('.update(');
    expect(relationships).not.toContain('.delete(');
    expect(CUTOVER_PHASE_ORDER).not.toContain('legacy:clinical-relationship-audit' as never);
  });
  it('starts with user accounts and preserves the explicitly reviewed role assignments', () => {
    expect(CUTOVER_PHASE_ORDER[0]).toBe('users');
    expect(LEGACY_MANUAL_USER_ROLES['emmanuel.appiah']).toBe('admin');
    expect(LEGACY_MANUAL_USER_ROLES['sa']).toBe('super_admin');
    expect(LEGACY_MANUAL_USER_ROLES['amidu.abdul-aziz']).toBe('nurse');
    expect(LEGACY_MANUAL_USER_ROLES['abdul.aziz']).toBe('nurse');
  });
  it('previews staff accounts first and reads the exact legacy App_Menu_Users username column', () => {
    expect(CUTOVER_INDEPENDENT_PREVIEW_PHASES).toEqual(['users', 'patients', 'wards']);
    expect(extractLegacyUsernames([
      { SysUser_Name: 'Emmanuel.Appiah' },
      { SysUser_Name: 'fouzia.alhassan' },
      { SysUser_Name: 'Emmanuel.Appiah' },
      { Name: 'fallback.user' },
    ])).toEqual(['Emmanuel.Appiah', 'fallback.user', 'fouzia.alhassan']);
    expect(extractLegacyUsernames([{ SysUser_Name: '   ' }])).toEqual([]);
  });
  it('writes account-level role and identity decisions to the users preview report', () => {
    const importer = readScript('../src/scripts/cutoverLegacyImport.ts');
    expect(importer).toContain('accounts: planned.filter(item => item.action !== \'excluded\')');
    expect(importer).toContain('sourceRoleEvidence: item.sourceRoleEvidence');
    expect(importer).toContain('manualRole: item.manualRole');
    expect(importer).toContain('targetId: item.targetId');
  });

  it('batches large imported attendance ID lookups below PostgreSQL bind-variable limits', () => {
    const importer = readScript('../src/scripts/cutoverLegacyImport.ts');
    expect(importer).toContain('const BATCH = 500;');
    expect(importer).toContain('async function findManyByIdBatches<T>');
    expect(importer).toContain('const uniqueIds = [...new Set(ids)]');
    expect(importer).toContain('for (let i = 0; i < uniqueIds.length; i += BATCH)');
    expect(importer).not.toContain("id: { in: [...(await mapRows('Attendance')).values()] }");
    expect(importer.match(/findManyByIdBatches\(/g)?.length).toBeGreaterThanOrEqual(7);
  });

  it('keeps every import handler and rollback handler aligned with the canonical phase order', () => {
    const importScript = readScript('../src/scripts/cutoverLegacyImport.ts');
    const rollbackScript = readScript('../src/scripts/rollbackLegacyImport.ts');
    const expected = [...CUTOVER_PHASE_ORDER].sort();

    expect(declaredPhaseKeys(importScript)).toEqual(expected);
    expect(declaredPhaseKeys(rollbackScript)).toEqual(expected);
  });

  it('uses the shared registry for the one-command cutover and retains the guarded historical repair step', () => {
    const orchestrator = readScript('../src/scripts/cutoverAll.ts');

    expect(orchestrator).toContain('CUTOVER_PHASE_ORDER');
    expect(orchestrator).toContain('CUTOVER_INDEPENDENT_PREVIEW_PHASES');
    expect(orchestrator).toContain("phases[0] !== 'users'");
    expect(orchestrator.indexOf('const selectedPhases = [...phases]')).toBeGreaterThan(
      orchestrator.indexOf('phases = phases.filter(p => INDEPENDENT_PHASES.has(p))'),
    );
    expect(orchestrator).toContain("'hospitalbooks-recopy-2026-12-17'");
    expect(orchestrator).toContain("'legacy:prescriptions-repair'");
    expect(orchestrator).toContain("'legacy:prescriptions-directions-repair'");
  });
  it('applies the confirmed lab mappings before services and reports coverage afterwards', () => {
    const all = readScript('../src/scripts/cutoverAll.ts');
    expect(all.indexOf("'apply:legacy-owner-lab-mappings'")).toBeGreaterThan(-1);
    expect(all.indexOf("'apply:legacy-owner-lab-mappings'")).toBeLessThan(all.indexOf("'legacy:service-coverage'"));
    expect(all).toContain("phase === 'services' && apply");
    expect(all).toContain('LEGACY_DEFAULT_PASSWORD');
  });

  it('captures guarded prescription repair audit totals in the master cutover summary', () => {
    const orchestrator = readScript('../src/scripts/cutoverAll.ts');
    const dispensingRepair = readScript('../src/scripts/repairLegacyPrescriptionDispensingState.ts');
    const directionsRepair = readScript('../src/scripts/repairLegacyPrescriptionDirections.ts');

    expect(orchestrator).toContain('alreadyCorrect');
    expect(orchestrator).toContain('expectedPrescribed');
    expect(orchestrator).toContain('unexpectedDispenseDate');
    expect(dispensingRepair).toContain('expectedDispenseDateCleared');
    expect(dispensingRepair).toContain('unexpectedStatus');
    expect(directionsRepair).toContain('eligibleForCorrection');
    expect(directionsRepair).toContain('alreadyCorrect');
  });

  it('keeps vitals observation grouping as a read-only diagnostic, not an import or rollback phase', () => {
    const audit = readScript('../src/scripts/auditLegacyVitalsObservationGrouping.ts');
    expect(audit).toContain('Same legacy attendance_id and exact value_date timestamp');
    expect(audit).toContain('normalizedEpisodeRows: episodes.length');
    expect(audit).toContain('groupsWithMultipleDateIds');
    expect(audit).toContain('readOnly: true');
    expect(audit).not.toContain('prisma.$transaction');
    expect(audit).not.toContain('prisma.vitals.create');
    expect(audit).not.toContain('prisma.vitals.update');
    expect(audit).not.toContain('prisma.vitals.delete');
    expect(audit).not.toContain('prisma.legacyEntityMap.create');
  });

});
