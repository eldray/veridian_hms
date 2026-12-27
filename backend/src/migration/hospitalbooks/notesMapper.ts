import { LegacyRow, dateOf, field, isImplausibleDate, text } from './legacyRow';
import { resolveLegacyActorId } from './legacyActor';

const LEGACY_SYSTEM_START = new Date('2020-09-01T00:00:00Z');

export type NoteTarget = 'nursing' | 'complaints' | 'historyPresentingComplaint' | 'physicalExamination' | 'assessment' | 'treatmentPlan' | 'medicalNotes';

/** Legacy medical-note categories are free-text descriptions; this places each into the matching visit field. */
export function classifyNoteCategory(description: string | null): NoteTarget {
  const d = description ?? '';
  if (/nurse/i.test(d)) return 'nursing';
  if (/direct\s*question/i.test(d)) return 'historyPresentingComplaint';
  if (/histor|symptom/i.test(d)) return 'historyPresentingComplaint';
  if (/complain/i.test(d)) return 'complaints';
  if (/present/i.test(d)) return 'historyPresentingComplaint';
  if (/exam|finding|sign/i.test(d)) return 'physicalExamination';
  if (/assess|impression|diagnos/i.test(d)) return 'assessment';
  if (/plan|treat|manage|advice|instruction/i.test(d)) return 'treatmentPlan';
  return 'medicalNotes';
}

export type PlannedNursingNote = {
  sourceTable: string; sourceKey: string; action: 'create' | 'already_imported' | 'skipped'; issues: string[];
  data: null | { id: string; patientId: string; attendanceId: string; admissionId: string | null; noteType: 'general'; content: string; createdById: string; createdAt: Date };
};
export type VisitNoteUpdate = { attendanceId: string; fields: Partial<Record<Exclude<NoteTarget, 'nursing'>, string>>; contributions: { sourceTable: string; sourceKey: string }[] };

export type NotesPlan = {
  nursing: PlannedNursingNote[];
  visits: VisitNoteUpdate[];
  decodeTable: Record<string, number>;
  summary: { nursingNotes: number; nursingCreate: number; nursingAlreadyImported: number; nursingSkipped: number; visitNoteRows: number; visitsUpdated: number; visitNotesAlreadyImported: number; visitNotesSkipped: number; issueCounts: Record<string, number> };
};

export function planNotes(input: {
  nurseNotes: LegacyRow[]; symptomNotes: LegacyRow[]; diagnosisNotes: LegacyRow[]; medicalNotes: LegacyRow[]; categories: LegacyRow[];
  attendanceMap: Map<string, string>; attendancePatient: Map<string, string>; attendanceDates: Map<string, Date>;
  admissionByAttendance: Map<string, string>; // Veridian attendance id -> Veridian admission id
  alreadyMapped: Map<string, string>; // `${sourceTable}|${sourceKey}`
  systemUserId: string; legacyUsers?: Map<string, string>; now: Date; newId: () => string;
}): NotesPlan {
  const issueCounts: Record<string, number> = {};
  const count = (i: string) => { issueCounts[i] = (issueCounts[i] || 0) + 1; };
  const decodeTable: Record<string, number> = {};
  const categoryName = new Map(input.categories.map(c => [text(field(c, 'CategoryID')) ?? '', text(field(c, 'Description')) ?? '']));

  const when = (row: LegacyRow, names: string[], fallback: Date): Date => {
    for (const n of names) {
      const d = dateOf(field(row, n));
      if (d && !isImplausibleDate(d, input.now, LEGACY_SYSTEM_START)) return d;
    }
    return fallback;
  };

  const nursing: PlannedNursingNote[] = [];
  for (const row of input.nurseNotes) {
    const key = text(field(row, 'note_id'));
    if (!key) { count('nurse_note_missing_id'); continue; }
    if (input.alreadyMapped.has(`attendance_nurse_notes|${key}`)) { nursing.push({ sourceTable: 'attendance_nurse_notes', sourceKey: key, action: 'already_imported', issues: [], data: null }); continue; }
    const attendanceId = input.attendanceMap.get(text(field(row, 'attendance_id')) ?? '');
    const patientId = attendanceId ? input.attendancePatient.get(attendanceId) : undefined;
    if (!attendanceId || !patientId) { count('nurse_note_attendance_not_imported'); nursing.push({ sourceTable: 'attendance_nurse_notes', sourceKey: key, action: 'skipped', issues: ['attendance_not_imported'], data: null }); continue; }
    const content = text(field(row, 'note'));
    if (!content) { count('nurse_note_empty'); nursing.push({ sourceTable: 'attendance_nurse_notes', sourceKey: key, action: 'skipped', issues: ['empty_note'], data: null }); continue; }
    const visitDate = input.attendanceDates.get(attendanceId) ?? input.now;
    const createdAt = when(row, ['note_dt', 'create_dt'], visitDate);
    if (createdAt === visitDate) { const had = dateOf(field(row, 'note_dt')); if (had) count('nurse_note_date_replaced'); }
    nursing.push({ sourceTable: 'attendance_nurse_notes', sourceKey: key, action: 'create', issues: [], data: { id: input.newId(), patientId, attendanceId, admissionId: input.admissionByAttendance.get(attendanceId) ?? null, noteType: 'general', content, createdById: resolveLegacyActorId(row, input.legacyUsers, input.systemUserId), createdAt } });
  }

  // Notes that belong on the visit itself.
  type Entry = { at: Date; id: number; target: Exclude<NoteTarget, 'nursing'>; value: string; sourceTable: string; sourceKey: string };
  const perVisit = new Map<string, Entry[]>();
  let visitNoteRows = 0, alreadyImported = 0, skipped = 0;
  const add = (sourceTable: string, row: LegacyRow, idField: string, textField: string, attField: string, target: (row: LegacyRow) => NoteTarget, dateFields: string[], label?: (row: LegacyRow) => string | null) => {
    const key = text(field(row, idField));
    visitNoteRows++;
    if (!key) { count('visit_note_missing_id'); skipped++; return; }
    if (input.alreadyMapped.has(`${sourceTable}|${key}`)) { alreadyImported++; return; }
    const attendanceId = input.attendanceMap.get(text(field(row, attField)) ?? '');
    const value = text(field(row, textField));
    if (!attendanceId) { count('visit_note_attendance_not_imported'); skipped++; return; }
    if (!value) { count('visit_note_empty'); skipped++; return; }
    const t = target(row);
    const lbl = label?.(row);
    if (t === 'nursing') {
      const patientId = input.attendancePatient.get(attendanceId);
      if (!patientId) { count('visit_note_attendance_not_imported'); skipped++; return; }
      const visitDate = input.attendanceDates.get(attendanceId) ?? input.now;
      decodeTable[`${sourceTable}${lbl ? ` / ${lbl}` : ''} -> nursing note`] = (decodeTable[`${sourceTable}${lbl ? ` / ${lbl}` : ''} -> nursing note`] || 0) + 1;
      nursing.push({ sourceTable, sourceKey: key, action: 'create', issues: [], data: { id: input.newId(), patientId, attendanceId, admissionId: input.admissionByAttendance.get(attendanceId) ?? null, noteType: 'general', content: value, createdById: resolveLegacyActorId(row, input.legacyUsers, input.systemUserId), createdAt: when(row, dateFields, visitDate) } });
      return;
    }
    decodeTable[`${sourceTable}${lbl ? ` / ${lbl}` : ''} -> ${t}`] = (decodeTable[`${sourceTable}${lbl ? ` / ${lbl}` : ''} -> ${t}`] || 0) + 1;
    const list = perVisit.get(attendanceId) ?? [];
    list.push({ at: when(row, dateFields, input.attendanceDates.get(attendanceId) ?? input.now), id: Number(key) || 0, target: t as Exclude<NoteTarget, 'nursing'>, value: lbl && (t === 'medicalNotes' || /direct\s*question/i.test(lbl)) ? `[${lbl}] ${value}` : value, sourceTable, sourceKey: key });
    perVisit.set(attendanceId, list);
  };
  for (const r of input.symptomNotes) add('attendance_symptoms_notes', r, 'note_id', 'notes', 'attendance_id', () => 'historyPresentingComplaint', ['create_dt']);
  for (const r of input.diagnosisNotes) add('attendance_diagnosis_notes', r, 'note_id', 'notes', 'attendance_id', () => 'assessment', ['create_dt']);
  for (const r of input.medicalNotes) {
    add('MedicalNotesTable', r, 'NoteID', 'Notes', 'AttendanceID', row => classifyNoteCategory(categoryName.get(text(field(row, 'CategoryID')) ?? '') ?? null), ['CreatedOn'], row => categoryName.get(text(field(row, 'CategoryID')) ?? '') ?? `category ${text(field(row, 'CategoryID'))}`);
  }

  const visits: VisitNoteUpdate[] = [];
  for (const [attendanceId, entries] of perVisit) {
    entries.sort((a, b) => a.at.getTime() - b.at.getTime() || a.id - b.id);
    const fields: Partial<Record<Exclude<NoteTarget, 'nursing'>, string>> = {};
    for (const e of entries) fields[e.target] = fields[e.target] ? `${fields[e.target]}\n\n${e.value}` : e.value;
    visits.push({ attendanceId, fields, contributions: entries.map(e => ({ sourceTable: e.sourceTable, sourceKey: e.sourceKey })) });
  }

  const nTally = (a: string) => nursing.filter(i => i.action === a).length;
  return {
    nursing, visits, decodeTable,
    summary: { nursingNotes: input.nurseNotes.length, nursingCreate: nTally('create'), nursingAlreadyImported: nTally('already_imported'), nursingSkipped: nTally('skipped'), visitNoteRows, visitsUpdated: visits.length, visitNotesAlreadyImported: alreadyImported, visitNotesSkipped: skipped, issueCounts },
  };
}
