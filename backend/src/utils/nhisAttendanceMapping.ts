// Maps an HMS attendance to the NHIS claim form's "Type of Attendance" and "Type of Service".
// Codes match ATTENDANCE_OPTIONS in components/claims/ClaimUI.tsx.
// Keep in sync with backend/src/utils/nhisAttendanceMapping.ts.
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
// Type of service, specialties and dates of service
//
// Rule source: the August 2026 batch this facility actually submitted (2,097 claims). Cross-
// tabulating type of service against the specialties reported gives one answer per side: all
// 1,757 OPD claims reported OPDC and nothing else, and all 340 IPD claims reported a clinical
// family (MEDI 194, PAED 120, OBGY 21, ASUR 5) with no OPD scheme among them. Dates follow the
// same file: 2,437 <date> elements over 2,097 claims is exactly one per visit and two per
// admission — the payer wants the stay's endpoints, not every calendar day it covered.
// ─────────────────────────────────────────────────────────────────────────────

/** The specialties the claim form accepts in <specialtiesAttended>. */
// NHIA e-claims XML v8.6, validation rules 271–295. INVE is diagnostic-only;
// ZOOM is accepted for outpatient/inpatient service claims.
// Rule 271: OPD/IPD specialties. INVE is a separate DIA-only value under rule 272.
export const NHIS_SPECIALTIES = ['ASUR', 'DENT', 'ENTH', 'MEDI', 'OBGY', 'ONNU', 'OPDC', 'OPHT', 'ORTH', 'PAED', 'PSUR', 'RSUR', 'NSUR', 'ZOOM'] as const;
export const NHIS_DIAGNOSTIC_SPECIALTY = 'INVE' as const;

/**
 * Facility-specific NHIS specialty eligibility.
 *
 * The registry above records codes supported by the national schedule. It does NOT mean every
 * facility may bill every specialty. Fuo is a primary facility by default. Future installations
 * can set NHIS_FACILITY_LEVEL to PRIMARY, SECONDARY or TERTIARY, and can explicitly whitelist
 * primary-level NSUR G-DRGs after NHIA confirms the exact codes.
 */
export type NHISFacilityLevel = 'PRIMARY' | 'SECONDARY' | 'TERTIARY';
export const NHIS_FACILITY_LEVEL: NHISFacilityLevel =
  (['PRIMARY', 'SECONDARY', 'TERTIARY'].includes(String(process.env.NHIS_FACILITY_LEVEL ?? 'PRIMARY').toUpperCase())
    ? String(process.env.NHIS_FACILITY_LEVEL ?? 'PRIMARY').toUpperCase()
    : 'PRIMARY') as NHISFacilityLevel;
export const NHIS_PRIMARY_NSUR_GDRG_CODES = new Set(
  String(process.env.NHIS_PRIMARY_NSUR_GDRG_CODES ?? '')
    .split(',')
    .map((code) => code.trim().toUpperCase())
    .filter((code) => /^NSUR\\d{1,2}[A-Z]$/.test(code)),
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
      return 'This primary facility is not yet configured for the submitted NSUR G-DRG. Add only NHIA-confirmed primary-level NSUR codes to NHIS_PRIMARY_NSUR_GDRG_CODES after verification.';
    }
  }
  return null;
}

/** OPDC is the outpatient scheme a visit is billed under, not a specialty an admission attends. */
export const OPD_SCHEME_SPECIALTY = 'OPDC';

/** The service outcomes the form accepts; CONT/DTH/REF/ABS are this app's own encounter words. */
export const NHIS_SERVICE_OUTCOMES = ['DISC', 'DIED', 'TFOT', 'ABSC'] as const;

/** The clinical letters a G-DRG begins with, or '' when the code is not a recognised family. */
export function gdrgSpecialty(code: unknown): string {
  const prefix = /^[A-Z]+/.exec(String(code ?? '').trim().toUpperCase())?.[0] ?? '';
  return (NHIS_SPECIALTIES as readonly string[]).includes(prefix) ? prefix : '';
}

/**
 * The specialties a claim reports, given how it was seen.
 *
 * An outpatient visit reports the OPD scheme whatever the clinical family of its codes is — the
 * submitted file has OPD claims under MEDI, PAED, OBGY, ASUR and ZOOM and every one of them still
 * reported OPDC. An admission reports the clinical families its codes name, and never OPDC.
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
 * Why the specialties and the type of service disagree, in the words an editor can act on,
 * or null when the pair is billable.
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
  if (service === 'DIA') {
    if (reported.length !== 1 || reported[0] !== 'INVE') return 'A diagnostic claim must report exactly one specialty: INVE.';
    return null;
  }
  const unsupported = reported.filter((s) => !(NHIS_SPECIALTIES as readonly string[]).includes(s));
  if (unsupported.length) return `Specialty code ${unsupported.join(', ')} is not in the NHIA e-claims allowed list.`;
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
 * The service outcome a closed encounter reports, or an error saying the encounter is still open.
 *
 * The payer accepts DISC, DIED, TFOT and ABSC. This app's own workflow words — pending, admitted,
 * cancelled — have no equivalent, and a claim carrying CONT is rejected outright, so an encounter
 * that is still being treated cannot be claimed at all. The dedicated death workflow closes an
 * attendance with status `expired`, which maps directly to the payer's DIED outcome.
 */
export function nhisServiceOutcome(
  attendanceStatus: string | null | undefined,
  dischargeStatus: string | null | undefined,
  clinicalOutcome?: string | null
): 'DISC' | 'DIED' | 'TFOT' | 'ABSC' {
  // Death is authoritative even for legacy rows whose attendance status was closed
  // through a different terminal workflow.
  if (clinicalOutcome === 'deceased') return 'DIED';
  switch (attendanceStatus) {
    // Death workflow closes the attendance itself as `expired`; the admission's
    // dischargeStatus may also be expired, but the attendance status is canonical.
    case 'expired':
      return 'DIED';
    case 'completed':
      return 'DISC';
    case 'discharged':
      return dischargeStatus === 'expired' ? 'DIED' : 'DISC';
    case 'referred':
      return 'TFOT';
    case 'absconded':
      return 'ABSC';
    default:
      throw new Error(
        `An NHIS claim can only be generated for a closed encounter. This attendance is "${attendanceStatus ?? 'unknown'}"; ` +
        'complete, discharge, refer or mark it as absconded first.'
      );
  }
}

/**
 * Whether the desk marked this claim unbundled — its services billed one by one instead of inside
 * the G-DRG bundle, which is what OPDC11 is for. There is no column for it, so the draft's metadata
 * carries it; a claim that never says is bundled, because that is what this facility bills.
 */
export function isNHISClaimUnbundled(claim: any): boolean {
  const metadata: any = claim?.metadata ?? {};
  return metadata.isUnbundled === true || metadata.claimStyle === 'unbundled';
}

export const isoDay = (value: unknown): string => {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
};

/**
 * The dates of service the claim form expects.
 *
 * An admission sends the day it began and the day it ended; a visit sends its own day. That is what
 * the submitted batch does — one date per outpatient claim, two per admission — and it holds for the
 * 66 day cases and observation stays too, which are billed as OPD even though a bed was held. Dates
 * the desk recorded on the draft win, because the form is where a repeat visit is entered.
 */
export function nhisDatesOfService(
  claim: any,
  attendance: any,
  admission: any,
  typeOfService?: string | null
): string[] {
  const recorded = Array.isArray(claim?.datesOfService)
    ? claim.datesOfService.map(isoDay).filter(Boolean)
    : [];
  if (recorded.length) return Array.from(new Set(recorded));
  if ((typeOfService ?? claim?.typeOfService) === 'IPD' && admission?.admissionDate) {
    const start = isoDay(admission.admissionDate);
    const end = isoDay(admission.dischargeDate) || isoDay(attendance?.dateTime ?? claim?.createdAt);
    return start ? Array.from(new Set(end && end !== start ? [start, end] : [start])) : [];
  }
  const single = isoDay(attendance?.dateTime ?? claim?.createdAt);
  return single ? [single] : [];
}