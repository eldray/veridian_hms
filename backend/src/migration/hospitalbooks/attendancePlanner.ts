import { LegacyRow, field, text } from './legacyRow';
import { AttendanceLookups, AttendanceMapResult, MappedAttendance, PaymentModeValue, mapAttendance } from './attendanceMapper';

export type AttendanceAction = 'create' | 'already_imported' | 'error';
export type PlannedAttendance = { sourceKey: string; action: AttendanceAction; targetId: string | null; data: MappedAttendance | null; issues: string[] };

export type AttendancePlan = {
  items: PlannedAttendance[];
  summary: {
    sourceRows: number; create: number; alreadyImported: number; errors: number;
    issueCounts: Record<string, number>;
    /** What each legacy code became; the owner confirms this table before the real run. */
    decodeTable: Record<string, number>;
  };
};

export function planAttendances(input: {
  attendances: LegacyRow[];
  lookups: AttendanceLookups;
  patientMap: Map<string, string>; // legacy Patient_ID -> Veridian patient id
  alreadyMapped: Map<string, string>; // legacy Attendance_ID -> Veridian attendance id
  systemUserId: string;
  legacyUsers?: Map<string, string>;
  now: Date;
  newId: () => string;
  nextAttendanceNumber: () => string;
  paymentModeOverrides?: Record<string, PaymentModeValue>;
  closeStaleOpenAfterDays?: number | null;
}): AttendancePlan {
  const items: PlannedAttendance[] = [];
  const issueCounts: Record<string, number> = {};
  const decodeTable: Record<string, number> = {};
  const count = (issue: string) => { issueCounts[issue] = (issueCounts[issue] || 0) + 1; };
  const seenNumbers = new Set<string>();

  for (const row of input.attendances) {
    const sourceKey = text(field(row, 'Attendance_ID'));
    if (sourceKey === null) {
      items.push({ sourceKey: '(missing)', action: 'error', targetId: null, data: null, issues: ['missing_attendance_id'] });
      count('missing_attendance_id');
      continue;
    }
    const existing = input.alreadyMapped.get(sourceKey);
    if (existing) {
      items.push({ sourceKey, action: 'already_imported', targetId: existing, data: null, issues: [] });
      continue;
    }
    const patientKey = text(field(row, 'Patient_ID'));
    const result: AttendanceMapResult = mapAttendance(row, {
      patientTargetId: patientKey ? input.patientMap.get(patientKey) ?? null : null,
      lookups: input.lookups,
      systemUserId: input.systemUserId,
      legacyUsers: input.legacyUsers,
      now: input.now,
      nextAttendanceNumber: input.nextAttendanceNumber,
      paymentModeOverrides: input.paymentModeOverrides,
      closeStaleOpenAfterDays: input.closeStaleOpenAfterDays,
    });
    result.issues.forEach(count);
    if (!result.data || seenNumbers.has(result.data.attendanceNumber)) {
      if (result.data) count('duplicate_attendance_number');
      items.push({ sourceKey, action: 'error', targetId: null, data: null, issues: result.data ? [...result.issues, 'duplicate_attendance_number'] : result.issues });
      continue;
    }
    seenNumbers.add(result.data.attendanceNumber);
    const d = result.decoded;
    for (const line of [
      `billing module ${d.billingModule} -> payment mode ${d.paymentMode}`,
      `type ${d.type} -> ${d.attendanceType}`,
      `opd/ipd ${d.encounter} -> ${d.encounterCategory}`,
      `outcome ${d.outcome} -> status ${d.status}`,
    ]) decodeTable[line] = (decodeTable[line] || 0) + 1;
    items.push({ sourceKey, action: 'create', targetId: input.newId(), data: result.data, issues: result.issues });
  }

  const tally = (a: AttendanceAction) => items.filter(i => i.action === a).length;
  return { items, summary: { sourceRows: input.attendances.length, create: tally('create'), alreadyImported: tally('already_imported'), errors: tally('error'), issueCounts, decodeTable } };
}
