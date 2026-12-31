import { LegacyRow, buildLookup, dateOf, field, isImplausibleDate, num, text, withoutBinary } from './legacyRow';
import { resolveLegacyActorId } from './legacyActor';

export type PaymentModeValue = 'cash' | 'nhis' | 'private_insurance' | 'corporate';
export type AttendanceTypeValue =
  | 'emergency_acute' | 'antenatal' | 'postnatal' | 'immunization' | 'chronic_followup'
  | 'specialist_consultation' | 'delivery' | 'surgery' | 'general_consultation';
export type AttendanceStatusValue = 'in_progress' | 'discharged' | 'completed' | 'referred' | 'absconded' | 'expired';

const truthy = (value: unknown) => value === true || value === 1 || value === '1' || String(value).toLowerCase() === 'true';

/** Billing module 1 is cash and 2 is NHIS: confirmed from the legacy FnValidateVerifyCode and billing logic. */
export function classifyPaymentMode(moduleId: string | null, moduleName: string | null, overrides: Record<string, PaymentModeValue> = {}): PaymentModeValue {
  if (moduleId && overrides[moduleId]) return overrides[moduleId];
  if (moduleId === '1') return 'cash';
  if (moduleId === '2') return 'nhis';
  const name = moduleName ?? '';
  if (/corporate|company|staff|employer/i.test(name)) return 'corporate';
  if (/cash|self/i.test(name)) return 'cash';
  if (/nhis|nhia/i.test(name)) return 'nhis';
  return 'private_insurance';
}

export function classifyAttendanceType(description: string | null): AttendanceTypeValue {
  const d = description ?? '';
  if (/ante.?natal|\banc\b/i.test(d)) return 'antenatal';
  if (/post.?natal|\bpnc\b/i.test(d)) return 'postnatal';
  if (/immuni[sz]|vaccin|\bepi\b/i.test(d)) return 'immunization';
  if (/deliver|labou?r/i.test(d)) return 'delivery';
  if (/surg|theatre/i.test(d)) return 'surgery';
  if (/emergen|accident|casualty/i.test(d)) return 'emergency_acute';
  if (/chronic|follow/i.test(d)) return 'chronic_followup';
  if (/specialist|review|referr/i.test(d)) return 'specialist_consultation';
  return 'general_consultation';
}

export function classifyEncounter(code: string | null, description: string | null): 'opd' | 'ipd' {
  return /ipd|in.?patient|admission|ward/i.test(`${code ?? ''} ${description ?? ''}`) ? 'ipd' : 'opd';
}

export function classifyOutcome(description: string | null): 'expired' | 'referred' | 'absconded' | null {
  const d = description ?? '';
  if (/death|died|dead|deceased|expired|\bbid\b/i.test(d)) return 'expired';
  if (/refer|transfer/i.test(d)) return 'referred';
  if (/abscond|against medical|\bdama\b|\blama\b|left/i.test(d)) return 'absconded';
  return null;
}

export type AttendanceLookups = {
  status: Map<string, { description: string; open: boolean }>;
  type: Map<string, string>;
  outcome: Map<string, string>;
  opdIpd: Map<string, { code: string | null; description: string | null }>;
  billingModule: Map<string, string>;
};

export function buildAttendanceLookups(tables: Record<string, LegacyRow[]>): AttendanceLookups {
  const t = (name: string) => tables[name] ?? [];
  const status = new Map<string, { description: string; open: boolean }>();
  for (const row of t('Attendance_Status')) {
    const id = text(field(row, 'Status_ID'));
    if (id !== null) status.set(id, { description: text(field(row, 'Description')) ?? '', open: truthy(field(row, 'Allow_Update')) });
  }
  const opdIpd = new Map<string, { code: string | null; description: string | null }>();
  for (const row of t('OPD_IPD')) {
    const id = text(field(row, 'OPD_IPD_ID'));
    if (id !== null) opdIpd.set(id, { code: text(field(row, 'Code')), description: text(field(row, 'Description')) });
  }
  return {
    status,
    opdIpd,
    type: buildLookup(t('Attendance_Types'), ['Attendance_Type_ID'], ['Description', 'Name']),
    outcome: buildLookup(t('Outcome'), ['Outcome_ID'], ['Description', 'Name']),
    billingModule: buildLookup(t('Billing_Modules'), ['Billing_Module_ID'], ['Name']),
  };
}

export type MappedAttendance = {
  attendanceNumber: string;
  patientId: string;
  attendanceType: AttendanceTypeValue;
  dateTime: Date;
  paymentMode: PaymentModeValue;
  nhisCCC: string | null;
  nhisCCCGeneratedAt: Date | null;
  medicalNotes: string | null;
  status: AttendanceStatusValue;
  encounterCategory: 'opd' | 'ipd';
  visitCategory: 'general' | 'specialist' | 'emergency' | 'inpatient';
  finalizedAt: Date | null;
  finalizedById: string | null;
  clinicalOutcome: 'deceased' | null;
  deathDateTime: Date | null;
  createdById: string;
  createdAt: Date;
  clinicalNotes: Record<string, unknown>;
};

export type AttendanceMapResult = {
  data: MappedAttendance | null;
  issues: string[];
  /** For the decode table in the dry-run report: what each legacy code became. */
  decoded: { billingModule: string; paymentMode: PaymentModeValue; type: string; attendanceType: AttendanceTypeValue; encounter: string; encounterCategory: string; outcome: string; status: AttendanceStatusValue };
};

// The legacy system went live on 2020-09-01 (earliest system created-time in the data). A business start date before that,
// or in the future, is a typing error; a large gap between start date and created time is NOT (records were re-stamped in bulk).
const LEGACY_SYSTEM_START = new Date('2020-09-01T00:00:00Z');

function combineDateAndTime(dateValue: unknown, timeValue: unknown): Date | null {
  const d = dateOf(dateValue);
  if (!d) return null;
  const t = text(timeValue);
  const match = t ? /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(t.includes('T') ? t.split('T')[1] : t) : null;
  const hh = match ? Math.min(Number(match[1]), 23) : 0;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hh, match ? Number(match[2]) : 0, match?.[3] ? Number(match[3]) : 0));
}

export function mapAttendance(
  row: LegacyRow,
  context: {
    patientTargetId: string | null;
    lookups: AttendanceLookups;
    systemUserId: string;
    legacyUsers?: Map<string, string>;
    now: Date;
    nextAttendanceNumber: () => string;
    paymentModeOverrides?: Record<string, PaymentModeValue>;
    /** Off by default. When set, a visit still open in the legacy data after this many days is imported as closed and flagged. */
    closeStaleOpenAfterDays?: number | null;
  },
): AttendanceMapResult {
  const { lookups, now } = context;
  const issues: string[] = [];
  const id = text(field(row, 'Attendance_ID'));
  const empty = { billingModule: '', paymentMode: 'cash' as PaymentModeValue, type: '', attendanceType: 'general_consultation' as AttendanceTypeValue, encounter: '', encounterCategory: 'opd', outcome: '', status: 'completed' as AttendanceStatusValue };
  if (!id) return { data: null, issues: ['missing_attendance_id'], decoded: empty };
  if (!context.patientTargetId) return { data: null, issues: ['patient_not_imported'], decoded: empty };

  const moduleId = text(field(row, 'Billing_Module_ID'));
  const moduleName = moduleId ? lookups.billingModule.get(moduleId) ?? null : null;
  const paymentMode = classifyPaymentMode(moduleId, moduleName, context.paymentModeOverrides);

  const typeId = text(field(row, 'Attendance_Type_ID'));
  const typeName = typeId ? lookups.type.get(typeId) ?? null : null;
  const attendanceType = classifyAttendanceType(typeName);

  const opdId = text(field(row, 'OPD_IPD_ID'));
  const opd = opdId ? lookups.opdIpd.get(opdId) : undefined;
  const encounterCategory = classifyEncounter(opd?.code ?? null, opd?.description ?? null);

  const outcomeId = text(field(row, 'Outcome_ID'));
  const outcomeName = outcomeId ? lookups.outcome.get(outcomeId) ?? null : null;
  const outcomeClass = classifyOutcome(outcomeName);

  const statusId = text(field(row, 'Status_ID'));
  const legacyStatus = statusId ? lookups.status.get(statusId) : undefined;
  if (!legacyStatus) issues.push('unknown_status');
  let open = legacyStatus ? legacyStatus.open : false;

  // Date: the business date can be mistyped in the legacy data (2000, 2011, 2212). The system created-time is reliable.
  const createdAt = dateOf(field(row, 'Create_Dt')) ?? now;
  let dateTime = combineDateAndTime(field(row, 'Start_Dt'), field(row, 'Start_Tm'));
  if (!dateTime) {
    issues.push('missing_start_date');
    dateTime = createdAt;
  } else if (isImplausibleDate(dateTime, now, LEGACY_SYSTEM_START)) {
    issues.push('implausible_start_date');
    dateTime = createdAt;
  }
  if (open && context.closeStaleOpenAfterDays != null && now.getTime() - dateTime.getTime() > context.closeStaleOpenAfterDays * 86_400_000) {
    open = false;
    issues.push('stale_open_closed');
  }
  const end = combineDateAndTime(field(row, 'End_Dt'), field(row, 'EndTime'));
  const endValid = end && !isImplausibleDate(end, now) && end.getTime() >= dateTime.getTime() ? end : null;

  let status: AttendanceStatusValue;
  if (open) {
    status = 'in_progress';
    issues.push('open_attendance');
    if (encounterCategory === 'ipd') issues.push('open_ipd_needs_admission');
  } else if (outcomeClass === 'expired') status = 'expired';
  else if (outcomeClass === 'referred') status = 'referred';
  else if (outcomeClass === 'absconded') status = 'absconded';
  else status = encounterCategory === 'ipd' ? 'discharged' : 'completed';

  // NHIS claim check code: 5 digits, plus B or C for children (legacy FnValidateVerifyCode).
  const verifyCode = text(field(row, 'verify_code'));
  let nhisCCC: string | null = null;
  if (paymentMode === 'nhis') {
    if (verifyCode && /^\d{5}[BC]?$/i.test(verifyCode)) nhisCCC = verifyCode.slice(0, 5);
    else issues.push(verifyCode ? 'nhis_ccc_invalid' : 'nhis_ccc_missing');
  }

  const visitCategory = encounterCategory === 'ipd' ? 'inpatient' : attendanceType === 'emergency_acute' ? 'emergency' : attendanceType === 'specialist_consultation' ? 'specialist' : 'general';
  const closed = !open;

  return {
    data: {
      attendanceNumber: context.nextAttendanceNumber(),
      patientId: context.patientTargetId,
      attendanceType,
      dateTime,
      paymentMode,
      nhisCCC,
      nhisCCCGeneratedAt: nhisCCC ? dateTime : null,
      medicalNotes: text(field(row, 'Remarks')),
      status,
      encounterCategory,
      visitCategory,
      finalizedAt: closed ? endValid ?? dateTime : null,
      finalizedById: closed ? resolveLegacyActorId(row, context.legacyUsers, context.systemUserId, ['modify_by', 'modifyby', 'updatedby', 'updated_by', 'action_by', 'processed_user', 'approved_by', 'posted', 'modified_by']) : null,
      clinicalOutcome: status === 'expired' ? 'deceased' : null,
      deathDateTime: status === 'expired' ? endValid ?? dateTime : null,
      createdById: resolveLegacyActorId(row, context.legacyUsers, context.systemUserId),
      createdAt,
      clinicalNotes: {
        legacy: {
          source: 'hospitalbooks',
          attendanceId: id,
          patientId: text(field(row, 'Patient_ID')),
          cardId: text(field(row, 'Card_ID')),
          billingModule: moduleName ?? moduleId,
          paymentModeId: text(field(row, 'payment_mode_id')),
          accreditorId: text(field(row, 'Accreditor_ID')),
          tariffCodeId: text(field(row, 'Tariff_Code_ID')),
          chargePrincipal: truthy(field(row, 'Charge_Principal')),
          type: typeName,
          opdIpd: opd?.code ?? opd?.description ?? opdId,
          outcome: outcomeName,
          status: legacyStatus?.description ?? statusId,
          diagnosisId: text(field(row, 'Diagnosis_ID')),
          physicianId: text(field(row, 'physician_id')),
          wardId: text(field(row, 'ward_id')),
          bedId: text(field(row, 'BedID')),
          referralFacilityId: text(field(row, 'referral_facility_id')),
          transferFacilityId: text(field(row, 'transfer_facility_id')),
          verifyCode,
          startDt: text(field(row, 'Start_Dt')),
          startTm: text(field(row, 'Start_Tm')),
          endDt: text(field(row, 'End_Dt')),
          endTime: text(field(row, 'EndTime')),
          createBy: text(field(row, 'Create_by', 'Create_By')),
          lastModifyBy: text(field(row, 'last_modify_by')),
          // Stored legacy amounts, kept for reconciliation in the billing phase.
          amounts: {
            total: num(field(row, 'amt_total')),
            patient: num(field(row, 'amt_patient')),
            accreditor: num(field(row, 'amt_accreditor')),
            product: num(field(row, 'Amt_Product')),
            service: num(field(row, 'amt_service')),
          },
          sourceRow: withoutBinary(row),
        },
      },
    },
    issues,
    decoded: {
      billingModule: `${moduleId ?? '?'} ${moduleName ?? ''}`.trim(),
      paymentMode,
      type: `${typeId ?? '?'} ${typeName ?? ''}`.trim(),
      attendanceType,
      encounter: `${opdId ?? '?'} ${opd?.code ?? ''}`.trim(),
      encounterCategory,
      outcome: `${outcomeId ?? '-'} ${outcomeName ?? ''}`.trim(),
      status,
    },
  };
}
