export type ImportedInpatientVisit = {
  id: string; legacyAttendanceId: string; attendanceNumber: string; dateTime: Date; finalizedAt: Date | null; createdAt: Date;
  status: string; attendanceType: string;
  legacyWardId: string | null; legacyBedId: string | null; legacyOutcome: string | null;
};
export type PlannedAdmission = {
  sourceKey: string; action: 'create' | 'already_imported'; targetId: string | null; attendanceId: string; issues: string[];
  admission: null | {
    attendanceId: string; admissionNumber: string; admissionType: 'elective' | 'emergency' | 'transfer' | 'detention_observation';
    admissionSource: 'opd'; dischargeStatus: 'home' | 'transfer' | 'expired' | 'against_medical_advice' | null;
    admissionDate: Date; dischargeDate: Date | null; createdAt: Date;
  };
  wardId: string | null;
  /** Only open (still admitted) patients keep a bed; discharged patients release it, as Veridian does. */
  bedId: string | null;
};
export type AdmissionPlan = { items: PlannedAdmission[]; summary: { inpatientVisits: number; create: number; alreadyImported: number; openStays: number; withWard: number; withBed: number; issueCounts: Record<string, number> } };

export function planAdmissions(input: {
  visits: ImportedInpatientVisit[];
  alreadyMapped: Map<string, string>; // legacy attendance id -> admission id
  wardMap: Map<string, string>; bedMap: Map<string, string>; // legacy id -> Veridian id
  newId: () => string;
}): AdmissionPlan {
  const issueCounts: Record<string, number> = {};
  const count = (i: string) => { issueCounts[i] = (issueCounts[i] || 0) + 1; };
  const bedsTaken = new Set<string>();
  const items: PlannedAdmission[] = [];

  for (const v of [...input.visits].sort((a, b) => a.dateTime.getTime() - b.dateTime.getTime())) {
    const existing = input.alreadyMapped.get(v.legacyAttendanceId);
    if (existing) { items.push({ sourceKey: v.legacyAttendanceId, action: 'already_imported', targetId: existing, attendanceId: v.id, issues: [], admission: null, wardId: null, bedId: null }); continue; }
    const issues: string[] = [];
    const open = v.status === 'in_progress';
    const admissionType = /detain/i.test(v.legacyOutcome ?? '') ? 'detention_observation' : v.attendanceType === 'emergency_acute' ? 'emergency' : 'elective';
    const dischargeStatus = open ? null : v.status === 'expired' ? 'expired' : v.status === 'referred' ? 'transfer' : v.status === 'absconded' ? 'against_medical_advice' : 'home';

    let wardId: string | null = null;
    let bedId: string | null = null;
    if (v.legacyWardId && v.legacyWardId !== '0') {
      wardId = input.wardMap.get(v.legacyWardId) ?? null;
      if (!wardId) { issues.push('ward_not_mapped'); count('ward_not_mapped'); }
    } else if (open) { issues.push('open_stay_without_ward'); count('open_stay_without_ward'); }
    if (open && v.legacyBedId && v.legacyBedId !== '0') {
      const bed = input.bedMap.get(v.legacyBedId) ?? null;
      if (!bed) { issues.push('bed_not_mapped'); count('bed_not_mapped'); }
      else if (bedsTaken.has(bed)) { issues.push('bed_double_booked'); count('bed_double_booked'); }
      else { bedId = bed; bedsTaken.add(bed); }
    } else if (open) { issues.push('open_stay_without_bed'); count('open_stay_without_bed'); }

    const dischargeDate = open ? null : v.finalizedAt && v.finalizedAt.getTime() >= v.dateTime.getTime() ? v.finalizedAt : v.dateTime;
    items.push({
      sourceKey: v.legacyAttendanceId, action: 'create', targetId: input.newId(), attendanceId: v.id, issues, wardId, bedId,
      admission: { attendanceId: v.id, admissionNumber: v.attendanceNumber, admissionType, admissionSource: 'opd', dischargeStatus, admissionDate: v.dateTime, dischargeDate, createdAt: v.createdAt },
    });
  }
  const created = items.filter(i => i.action === 'create');
  return {
    items,
    summary: {
      inpatientVisits: input.visits.length, create: created.length, alreadyImported: items.length - created.length,
      openStays: created.filter(i => !i.admission!.dischargeDate).length, withWard: created.filter(i => i.wardId).length, withBed: created.filter(i => i.bedId).length, issueCounts,
    },
  };
}
