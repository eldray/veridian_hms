import { LegacyRow, dateOf, field, isImplausibleDate, text } from './legacyRow';
import { resolveLegacyActorId } from './legacyActor';

const LEGACY_SYSTEM_START = new Date('2020-09-01T00:00:00Z');

export type CatalogItem = {
  sourceKey: string; action: 'create' | 'matched_existing' | 'already_imported'; targetId: string;
  data: null | { name: string; icdCode: string; isActive: boolean; isCurated: false; morbidityGroup: 'all_other_diseases'; description: string | null };
  issues: string[]; code: string; name: string;
};
export type PlannedAttendanceDiagnosis = {
  sourceKey: string; action: 'create' | 'already_imported';
  data: null | { id: string; attendanceId: string; diagnosisId: string; diagnosisType: 'primary' | 'additional'; icdCode: string; date: Date; createdAt: Date; createdById: string };
  issues: string[];
};
export type DiagnosisPlan = {
  catalog: CatalogItem[]; rows: PlannedAttendanceDiagnosis[];
  summary: { legacyDiagnosisRows: number; catalogUsed: number; catalogCreate: number; catalogMatched: number; create: number; alreadyImported: number; skipped: number; issueCounts: Record<string, number> };
};

export const normalizeCode = (code: string | null) => (code ?? '').replace(/\s+/g, '').toUpperCase();

export function planDiagnoses(input: {
  diagnosisList: LegacyRow[]; attendanceDiagnoses: LegacyRow[];
  /** legacy Attendance_ID -> legacy Diagnosis_ID the clinician marked as the visit's main diagnosis */
  primaryByAttendance: Map<string, string>;
  existingDiagnoses: { id: string; icdCode: string }[];
  alreadyMappedCatalog: Map<string, string>; alreadyMappedRows: Map<string, string>;
  attendanceMap: Map<string, string>; attendanceDates: Map<string, Date>;
  systemUserId: string; legacyUsers?: Map<string, string>; now: Date; newId: () => string;
}): DiagnosisPlan {
  const issueCounts: Record<string, number> = {};
  const count = (i: string) => { issueCounts[i] = (issueCounts[i] || 0) + 1; };
  const used = new Set(input.attendanceDiagnoses.map(r => text(field(r, 'Diagnosis_ID'))).filter((v): v is string => !!v));
  const byCode = new Map(input.existingDiagnoses.map(d => [normalizeCode(d.icdCode), d.id]));
  const catalogTarget = new Map<string, { id: string; code: string }>();
  const catalog: CatalogItem[] = [];

  for (const row of input.diagnosisList) {
    const key = text(field(row, 'Diagnosis_ID'));
    if (!key || !used.has(key)) continue;
    const name = text(field(row, 'Name')) ?? `Legacy diagnosis ${key}`;
    const rawCode = normalizeCode(text(field(row, 'Code')));
    const issues: string[] = [];
    let code = rawCode;
    if (!code) { code = `HB-DX-${key}`; issues.push('diagnosis_without_code'); count('diagnosis_without_code'); }
    const mapped = input.alreadyMappedCatalog.get(key);
    if (mapped) { catalogTarget.set(key, { id: mapped, code }); catalog.push({ sourceKey: key, action: 'already_imported', targetId: mapped, data: null, issues, code, name }); continue; }
    const existing = byCode.get(code);
    if (existing) { catalogTarget.set(key, { id: existing, code }); catalog.push({ sourceKey: key, action: 'matched_existing', targetId: existing, data: null, issues, code, name }); continue; }
    // Two legacy diagnoses can share a code; the second one reuses the first one's new entry.
    const id = input.newId();
    byCode.set(code, id);
    catalogTarget.set(key, { id, code });
    catalog.push({ sourceKey: key, action: 'create', targetId: id, issues, code, name,
      data: { name, icdCode: code, isActive: !/^(0|false)$/i.test(text(field(row, 'Active')) ?? '1'), isCurated: false, morbidityGroup: 'all_other_diseases', description: null } });
  }

  const seenFirst = new Map<string, string>(); // attendance -> first legacy row id, when no primary is marked
  const sorted = [...input.attendanceDiagnoses].sort((a, b) => Number(text(field(a, 'ID')) ?? 0) - Number(text(field(b, 'ID')) ?? 0));
  const hasMarkedPrimary = new Set<string>();
  for (const r of sorted) {
    const att = text(field(r, 'Attendance_ID')); const dx = text(field(r, 'Diagnosis_ID'));
    if (att && dx && input.primaryByAttendance.get(att) === dx) hasMarkedPrimary.add(att);
    if (att && !seenFirst.has(att)) seenFirst.set(att, text(field(r, 'ID')) ?? '');
  }

  const rows: PlannedAttendanceDiagnosis[] = [];
  for (const r of sorted) {
    const key = text(field(r, 'ID'));
    if (!key) { count('diagnosis_row_missing_id'); continue; }
    if (input.alreadyMappedRows.has(key)) { rows.push({ sourceKey: key, action: 'already_imported', data: null, issues: [] }); continue; }
    const att = text(field(r, 'Attendance_ID')); const dx = text(field(r, 'Diagnosis_ID'));
    const attendanceId = att ? input.attendanceMap.get(att) : undefined;
    const target = dx ? catalogTarget.get(dx) : undefined;
    const issues: string[] = [];
    if (!attendanceId) { issues.push('attendance_not_imported'); count('attendance_not_imported'); rows.push({ sourceKey: key, action: 'create', data: null, issues }); continue; }
    if (!target) { issues.push('diagnosis_not_in_list'); count('diagnosis_not_in_list'); rows.push({ sourceKey: key, action: 'create', data: null, issues }); continue; }
    const visitDate = input.attendanceDates.get(attendanceId) ?? input.now;
    const createdAt = dateOf(field(r, 'Create_Dt')) ?? visitDate;
    let date = dateOf(field(r, 'Diagnosis_Dt'));
    if (!date || isImplausibleDate(date, input.now, LEGACY_SYSTEM_START)) { if (date) { issues.push('implausible_diagnosis_date'); count('implausible_diagnosis_date'); } date = visitDate; }
    const isPrimary = hasMarkedPrimary.has(att!) ? input.primaryByAttendance.get(att!) === dx : seenFirst.get(att!) === key;
    rows.push({ sourceKey: key, action: 'create', issues, data: { id: input.newId(), attendanceId, diagnosisId: target.id, diagnosisType: isPrimary ? 'primary' : 'additional', icdCode: target.code, date, createdAt: isImplausibleDate(createdAt, input.now, LEGACY_SYSTEM_START) ? visitDate : createdAt, createdById: resolveLegacyActorId(r, input.legacyUsers, input.systemUserId) } });
  }

  const create = rows.filter(r => r.action === 'create' && r.data).length;
  return {
    catalog, rows,
    summary: {
      legacyDiagnosisRows: input.attendanceDiagnoses.length, catalogUsed: catalog.length,
      catalogCreate: catalog.filter(c => c.action === 'create').length, catalogMatched: catalog.filter(c => c.action === 'matched_existing').length,
      create, alreadyImported: rows.filter(r => r.action === 'already_imported').length, skipped: rows.filter(r => r.action === 'create' && !r.data).length, issueCounts,
    },
  };
}
