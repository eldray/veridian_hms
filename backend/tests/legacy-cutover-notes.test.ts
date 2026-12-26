import { describe, expect, it } from 'vitest';
import { classifyNoteCategory, planNotes } from '../src/migration/hospitalbooks/notesMapper';

// Invented data only.
const NOW = new Date('2026-12-25T12:00:00Z');
let n = 0;
const newId = () => `id-${++n}`;
const base = {
  nurseNotes: [
    { note_id: 1, attendance_id: 100, note_dt: '2025-02-01T10:00:00Z', note: 'BP stable, patient comfortable' },
    { note_id: 2, attendance_id: 100, note_dt: '2011-02-01T10:00:00Z', create_dt: '2025-02-01T11:00:00Z', note: 'Drip changed' },
    { note_id: 3, attendance_id: 999, note_dt: '2025-02-01T10:00:00Z', note: 'orphan' },
    { note_id: 4, attendance_id: 100, note_dt: '2025-02-01T10:00:00Z', note: '   ' },
  ],
  symptomNotes: [{ note_id: 10, attendance_id: 100, notes: 'Cough for 3 days', create_dt: '2025-02-01T08:10:00Z' }],
  diagnosisNotes: [{ note_id: 20, attendance_id: 100, notes: 'Likely chest infection', create_dt: '2025-02-01T08:30:00Z' }],
  medicalNotes: [
    { NoteID: 30, AttendanceID: 100, CategoryID: 1, Notes: 'Chest clear', CreatedOn: '2025-02-01T08:20:00Z' },
    { NoteID: 31, AttendanceID: 100, CategoryID: 2, Notes: 'Amoxicillin 5 days', CreatedOn: '2025-02-01T08:40:00Z' },
    { NoteID: 32, AttendanceID: 100, CategoryID: 3, Notes: 'Review if worse', CreatedOn: '2025-02-01T08:50:00Z' },
    { NoteID: 33, AttendanceID: 100, CategoryID: 1, Notes: 'Throat red', CreatedOn: '2025-02-01T08:25:00Z' },
    { NoteID: 34, AttendanceID: 100, CategoryID: 4, Notes: 'Temp checked', CreatedOn: '2025-02-01T09:00:00Z' },
    { NoteID: 35, AttendanceID: 100, CategoryID: 5, Notes: 'No allergies', CreatedOn: '2025-02-01T08:05:00Z' },
  ],
  categories: [{ CategoryID: 1, Description: 'Physical Examination' }, { CategoryID: 2, Description: 'Treatment Plan' }, { CategoryID: 3, Description: 'Other remarks' }, { CategoryID: 4, Description: 'Nurses Notes' }, { CategoryID: 5, Description: 'On Direct Questions' }],
  attendanceMap: new Map([['100', 'att-100']]), attendancePatient: new Map([['att-100', 'pat-1']]), attendanceDates: new Map([['att-100', new Date('2025-02-01T08:00:00Z')]]),
  admissionByAttendance: new Map([['att-100', 'adm-100']]), alreadyMapped: new Map<string, string>(), systemUserId: 'sys', now: NOW, newId,
};

describe('legacy notes', () => {
  it('classifies note categories', () => {
    expect(classifyNoteCategory('Physical Examination')).toBe('physicalExamination');
    expect(classifyNoteCategory('Treatment Plan')).toBe('treatmentPlan');
    expect(classifyNoteCategory('History of presenting complaint')).toBe('historyPresentingComplaint');
    expect(classifyNoteCategory('Chief complaint')).toBe('complaints');
    expect(classifyNoteCategory('Presented Complains')).toBe('complaints');
    expect(classifyNoteCategory('History Of Presented Complains')).toBe('historyPresentingComplaint');
    expect(classifyNoteCategory('On Direct Questions')).toBe('historyPresentingComplaint');
    expect(classifyNoteCategory('Nurses Notes')).toBe('nursing');
    expect(classifyNoteCategory('Physician Notes')).toBe('medicalNotes');
    expect(classifyNoteCategory('Assessment')).toBe('assessment');
    expect(classifyNoteCategory('Other remarks')).toBe('medicalNotes');
  });
  it('turns nurse notes into nursing notes linked to the visit and admission, repairing dates and skipping empties', () => {
    const plan = planNotes(base);
    expect(plan.summary).toMatchObject({ nursingCreate: 3, nursingSkipped: 2 });
    expect(plan.nursing.find(x => x.sourceTable === 'MedicalNotesTable')).toMatchObject({ sourceKey: '34', data: { content: 'Temp checked', admissionId: 'adm-100' } });
    const first = plan.nursing.find(x => x.sourceKey === '1')!.data!;
    expect(first).toMatchObject({ patientId: 'pat-1', attendanceId: 'att-100', admissionId: 'adm-100', content: 'BP stable, patient comfortable', createdAt: new Date('2025-02-01T10:00:00Z') });
    expect(plan.nursing.find(x => x.sourceKey === '2')!.data!.createdAt).toEqual(new Date('2025-02-01T11:00:00Z'));
    expect(plan.nursing.find(x => x.sourceKey === '3')!.issues).toEqual(['attendance_not_imported']);
  });
  it('merges symptom, diagnosis and medical notes into visit fields in time order', () => {
    const [visit] = planNotes(base).visits;
    expect(visit.fields.historyPresentingComplaint).toBe('[On Direct Questions] No allergies\n\nCough for 3 days');
    expect(visit.fields.assessment).toBe('Likely chest infection');
    expect(visit.fields.physicalExamination).toBe('Chest clear\n\nThroat red');
    expect(visit.fields.treatmentPlan).toBe('Amoxicillin 5 days');
    expect(visit.fields.medicalNotes).toBe('[Other remarks] Review if worse');
    expect(visit.contributions).toHaveLength(7);
    expect(visit.contributions.some(c => c.sourceKey === '34')).toBe(false);
  });
  it('is idempotent', () => {
    const mapped = new Map<string, string>([['attendance_nurse_notes|1', 'x'], ['attendance_nurse_notes|2', 'x'], ['attendance_symptoms_notes|10', 'x'], ['attendance_diagnosis_notes|20', 'x'], ['MedicalNotesTable|30', 'x'], ['MedicalNotesTable|31', 'x'], ['MedicalNotesTable|32', 'x'], ['MedicalNotesTable|33', 'x'], ['MedicalNotesTable|34', 'x'], ['MedicalNotesTable|35', 'x']]);
    const plan = planNotes({ ...base, alreadyMapped: mapped });
    expect(plan.summary.nursingCreate).toBe(0);
    expect(plan.visits).toHaveLength(0);
  });
});
