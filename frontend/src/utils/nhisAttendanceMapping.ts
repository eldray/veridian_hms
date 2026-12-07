// Maps an HMS attendance to the NHIS claim form's "Type of Attendance" and "Type of Service",
// and holds the payer's code rules the claim form has to obey.
//
// Keep in sync with backend/src/utils/nhisAttendanceMapping.ts — the server re-checks every rule
// below when a draft is finalised, so the form is only there to stop the desk typing a claim the
// payer would query.
//
//  Attendance type            -> Type of Attendance        | Type of Service
//  antenatal                  -> ANC  (Ante-natal)         | OPD
//  postnatal                  -> PNC  (Post-natal)         | OPD
//  chronic_followup           -> CFU  (Chronic Follow-up)  | OPD
//  emergency_acute            -> EAE  (Emergency/Acute)    | OPD
//  general_consultation       -> EAE  (Emergency/Acute)    | OPD
//  specialist_consultation    -> EAE  (Emergency/Acute)    | OPD
//  surgery                    -> EAE  (Emergency/Acute)    | IPD
//  delivery                   -> EAE  (Emergency/Acute)    | IPD
//  any type, if admitted      -> (as above)                | IPD

export type NHISAttendanceCode = 'CFU' | 'EAE' | 'ANC' | 'PNC';
export type NHISServiceType = 'OPD' | 'IPD';

export const NHIS_ATTENDANCE_OPTIONS: { value: NHISAttendanceCode; label: string }[] = [
  { value: 'CFU', label: 'Chronic Follow-up' },
  { value: 'EAE', label: 'Emergency/Acute Episode' },
  { value: 'ANC', label: 'Ante-natal' },
  { value: 'PNC', label: 'Post-natal' },
];

export function mapAttendanceToNHIS(
  attendanceType: string | null | undefined,
  hasAdmission: boolean
): { typeOfAttendance: NHISAttendanceCode; typeOfService: NHISServiceType } {
  let typeOfAttendance: NHISAttendanceCode;
  switch (attendanceType) {
    case 'antenatal': typeOfAttendance = 'ANC'; break;
    case 'postnatal': typeOfAttendance = 'PNC'; break;
    case 'chronic_followup': typeOfAttendance = 'CFU'; break;
    default: typeOfAttendance = 'EAE'; // emergency_acute, consultations, surgery, delivery
  }
  const inpatientByNature = attendanceType === 'surgery' || attendanceType === 'delivery';
  return { typeOfAttendance, typeOfService: hasAdmission || inpatientByNature ? 'IPD' : 'OPD' };
}

// Legacy claims stored GEN / CHR / DEL / SUR / NICU. Normalise to the four codes the form offers.
export function normalizeNHISAttendanceCode(code: string | null | undefined): NHISAttendanceCode | null {
  switch (code) {
    case 'CFU': case 'EAE': case 'ANC': case 'PNC': return code;
    case 'GEN': case 'CHR': return 'CFU';
    case 'DEL': case 'SUR': case 'NICU': return 'EAE';
    default: return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Type of service, specialties and service outcome
//
// Rule source: the August 2026 batch this facility actually submitted. All 1,757 OPD claims
// reported OPDC and nothing else; all 340 IPD claims reported a clinical family (MEDI, PAED,
// OBGY, ASUR) with no OPD scheme among them.
// ─────────────────────────────────────────────────────────────────────────────

/** The specialties the claim form accepts in <specialtiesAttended>. */
// NHIA e-claims XML v8.6, validation rules 271–295. INVE is diagnostic-only;
// ZOOM is accepted for outpatient/inpatient service claims.
// Rule 271: OPD/IPD specialties. INVE is a separate DIA-only value under rule 272.
export const NHIS_SPECIALTIES = ['ASUR', 'DENT', 'ENTH', 'MEDI', 'OBGY', 'ONNU', 'OPDC', 'OPHT', 'ORTH', 'PAED', 'PSUR', 'RSUR', 'NSUR', 'ZOOM'] as const;
export const NHIS_DIAGNOSTIC_SPECIALTY = 'INVE' as const;

export type NHISFacilityLevel = 'PRIMARY' | 'SECONDARY' | 'TERTIARY';
const nhisFrontendEnv = (import.meta as any).env ?? {};
export const NHIS_FACILITY_LEVEL: NHISFacilityLevel = (
  ['PRIMARY', 'SECONDARY', 'TERTIARY'].includes(String(nhisFrontendEnv.VITE_NHIS_FACILITY_LEVEL ?? 'PRIMARY').toUpperCase())
    ? String(nhisFrontendEnv.VITE_NHIS_FACILITY_LEVEL ?? 'PRIMARY').toUpperCase()
    : 'PRIMARY'
) as NHISFacilityLevel;
export const NHIS_PRIMARY_NSUR_GDRG_CODES = new Set(
  String(nhisFrontendEnv.VITE_NHIS_PRIMARY_NSUR_GDRG_CODES ?? '')
    .split(',')
    .map((code: string) => code.trim().toUpperCase())
    .filter((code: string) => /^NSUR\\d{1,2}[A-Z]$/.test(code)),
);

export function findFacilitySpecialtyMismatch(
  specialties: Iterable<unknown>,
  gdrgCodes: Iterable<unknown> = [],
  facilityLevel: NHISFacilityLevel = NHIS_FACILITY_LEVEL,
): string | null {
  const reported = Array.from(specialties).map((value) => String(value ?? '').trim().toUpperCase()).filter(Boolean);
  const codes = Array.from(gdrgCodes).map((value) => String(value ?? '').trim().toUpperCase()).filter(Boolean);
  const carriesONNU = reported.includes('ONNU') || codes.some((code) => code.startsWith('ONNU'));
  const carriesNSUR = reported.includes('NSUR') || codes.some((code) => code.startsWith('NSUR'));
  if (facilityLevel === 'PRIMARY' && carriesONNU) {
    return 'ONNU (Oncology and Nuclear Medicine) is not enabled for primary facilities. Confirm the facility accreditation level before billing this specialty.';
  }
  if (facilityLevel === 'PRIMARY' && carriesNSUR) {
    const nsurCodes = codes.filter((code) => code.startsWith('NSUR'));
    const unapproved = nsurCodes.filter((code) => !NHIS_PRIMARY_NSUR_GDRG_CODES.has(code));
    if (!nsurCodes.length || unapproved.length) {
      return 'This primary facility is not yet configured for the submitted NSUR G-DRG. Add only NHIA-confirmed primary-level NSUR codes to VITE_NHIS_PRIMARY_NSUR_GDRG_CODES after verification.';
    }
  }
  return null;
}

/** OPDC is the outpatient scheme a visit is billed under, not a specialty an admission attends. */
export const OPD_SCHEME_SPECIALTY = 'OPDC';

/** The service outcomes the payer accepts. */
export const NHIS_SERVICE_OUTCOMES = ['DISC', 'DIED', 'TFOT', 'ABSC'] as const;

export const NHIS_SERVICE_OUTCOME_LABELS: Record<string, string> = {
  DISC: 'Discharged',
  DIED: 'Died',
  TFOT: 'Transferred Out',
  ABSC: 'Absconded',
};

/**
 * The outcome a claim reports, in the payer's own codes.
 *
 * Older drafts stored this app's encounter words (CONT, and the DTH/REF/ABS an earlier generator
 * emitted), which CLAIM-it rejects; an unrecognised code falls back to Discharged so the desk sees
 * a selectable option instead of a form with nothing ticked.
 */
export function normalizeNHISOutcomeCode(code: string | null | undefined): string {
  switch (String(code ?? '').trim().toUpperCase()) {
    case 'DIED': return 'DIED';
    case 'DTH': return 'DIED';
    case 'TFOT': case 'REF': case 'TRFO': return 'TFOT';
    case 'ABSC': case 'ABS': return 'ABSC';
    default: return 'DISC';
  }
}

/** The clinical letters a G-DRG begins with, or '' when the code is not a recognised family. */
export function gdrgSpecialty(code: unknown): string {
  const prefix = /^[A-Z]+/.exec(String(code ?? '').trim().toUpperCase())?.[0] ?? '';
  return (NHIS_SPECIALTIES as readonly string[]).includes(prefix) ? prefix : '';
}

/**
 * The specialties a claim reports, given how it was seen.
 *
 * An outpatient visit reports the OPD scheme whatever the clinical family of its codes is. An
 * admission reports the clinical families its codes name, and never OPDC.
 */
export function nhisSpecialtiesFor(
  typeOfService: string | null | undefined,
  gdrgCodes: Iterable<unknown>
): string[] {
  const service = typeOfService || 'OPD';
  if (service === 'OPD') return [OPD_SCHEME_SPECIALTY];
  const rawCodes = Array.from(gdrgCodes).map((code) => String(code ?? '').trim().toUpperCase());
  if (service === 'DIA') {
    return rawCodes.some((code) => code.startsWith(NHIS_DIAGNOSTIC_SPECIALTY))
      ? [NHIS_DIAGNOSTIC_SPECIALTY]
      : [];
  }
  const codes = rawCodes.map(gdrgSpecialty);
  // Use the principal G-DRG family; NHIA requires one specialty for each claim.
  const primary = codes.find((specialty) => specialty && specialty !== OPD_SCHEME_SPECIALTY);
  return primary ? [primary] : [];
}

/**
 * Why the specialties and the type of service disagree, in words a desk member can act on,
 * or null when the pair is billable. Same rule the server re-checks before it finalises.
 */
export function findSpecialtyServiceMismatch(
  typeOfService: string | null | undefined,
  specialties: Iterable<unknown>,
  gdrgCodes: Iterable<unknown> = [],
  facilityLevel: NHISFacilityLevel = NHIS_FACILITY_LEVEL,
): string | null {
  const service = typeOfService || 'OPD';
  const reported = Array.from(new Set(
    Array.from(specialties).map((s) => String(s ?? '').trim().toUpperCase()).filter(Boolean)
  ));
  const facilityMismatch = findFacilitySpecialtyMismatch(reported, gdrgCodes, facilityLevel);
  if (facilityMismatch) return facilityMismatch;
  const allowed = service === 'DIA' ? [NHIS_DIAGNOSTIC_SPECIALTY] : NHIS_SPECIALTIES;
  const unsupported = reported.filter((s) => !(allowed as readonly string[]).includes(s));
  if (unsupported.length) return `Specialty code ${unsupported.join(', ')} is not in the NHIA e-claims allowed list.`;
  if (service === 'DIA') {
    if (reported.length !== 1 || reported[0] !== 'INVE') return 'A diagnostic claim must report exactly one specialty: INVE.';
    return null;
  }
  if (service === 'OPD') {
    const clinical = reported.filter((s) => s !== OPD_SCHEME_SPECIALTY);
    if (!reported.includes(OPD_SCHEME_SPECIALTY)) {
      return 'An outpatient claim is billed under the OPDC outpatient scheme; select OPDC as the specialty.';
    }
    if (clinical.length) {
      return `An outpatient claim reports OPDC only — remove ${clinical.join(', ')} or make the encounter an inpatient admission.`;
    }
    return reported.length === 1 ? null : 'An outpatient claim must report exactly one specialty: OPDC.';
  }
  if (reported.includes(NHIS_DIAGNOSTIC_SPECIALTY)) return 'INVE is reserved for diagnostic (DIA) claims; an inpatient claim must report its clinical specialty.';
  if (reported.length !== 1) return 'An inpatient claim must report exactly one clinical specialty.';
  if (reported.includes(OPD_SCHEME_SPECIALTY)) {
    return 'OPDC is the outpatient scheme. An inpatient claim must report the clinical specialty that attended it (ASUR, MEDI, OBGY, PAED, ...).';
  }
  if (!reported.length) {
    return 'An inpatient claim must report at least one clinical specialty, for example the family of its principal G-DRG.';
  }
  return null;
}

/**
 * Whether the desk marked this claim unbundled — its services billed one by one instead of inside
 * the G-DRG bundle. There is no column for it, so the draft's metadata carries it.
 */
export function isNHISClaimUnbundled(claim: any): boolean {
  const metadata: any = claim?.metadata ?? {};
  return metadata.isUnbundled === true || metadata.claimStyle === 'unbundled';
}
