// backend/src/modules/insuranceClaim/claimit/ClaimItClaimBuilder.ts
//
// Builds the claim body CLAIM-it accepts, from the CLAIMS data already itemised in this database.
//
// Format source: "CLAIM-it Data Exchange Protocols - XML Specification" v2.1 (2023-05-15),
// §2.1 for the element list, §2.2 for the accepted code values, §2.3 for what is required.
// The API takes the same document as JSON on /json-api, so one build produces an object and the
// serializer renders it either way - there is no second copy of the mapping to fall out of step.
//
// Note the difference from ./../xml/NHISClaimXMLBuilder, which stays as it is for the manual
// download: this spec is FLAT (`<memberNo>` sits directly under `<claim>`, dates repeat as
// `<dateOfService>`), the id tag is `<claimID>` with a capital ID, and investigations, procedures,
// diagnoses and medicines are repeated sibling elements rather than `<entry>` rows in a container.
// XML element names are case-sensitive, so none of that is cosmetic.

import type { HttpFieldDetail } from '../../../utils/httpError';
import {
  findSpecialtyServiceMismatch,
  gdrgSpecialty,
  isNHISClaimUnbundled,
  nhisDatesOfService,
  nhisSpecialtiesFor,
} from '../../../utils/nhisAttendanceMapping';

/** §2.2 - DISC / DIED / TFOT / ABSC. */
const SERVICE_OUTCOMES = new Set(['DISC', 'DIED', 'TFOT', 'ABSC']);

/**
 * The outcomes this app records, in the words CLAIM-it uses.
 *
 * `mapAttendanceToServiceOutcome` emits DTH / REF / ABS, and claim generation stores CONT for an
 * encounter that is still open; none of those are CLAIM-it codes, so they would come back as an
 * ERROR line on the import report.
 */
const SERVICE_OUTCOME_ALIASES: Record<string, string> = { DTH: 'DIED', REF: 'TFOT', ABS: 'ABSC' };

const TYPE_OF_SERVICE = new Set(['OPD', 'IPD', 'DIA', 'PHC']);
const TYPE_OF_ATTENDANCE = new Set(['EAE', 'CFU', 'ANC', 'PNC']);

/** Standard GDRGs use a trailing letter; the INVE investigation tariff also has three-digit forms. */
const GDRG_CODE = /^(?:[A-Z]{4}\d{1,2}[A-Z]|INVE\d{3})$/;
const INVESTIGATION_GDRG_CODE = /^INVE(?:\d{1,2}[A-Z]|\d{3})$/;

/** §2.3 - member number is the 8-digit NHIS number or the 10-digit HIN accepted in v2.0. */
const MEMBER_NUMBER = /^\d{8}$|^\d{10}$/;

/** §2.3 - the claim check code is 5 digits. */
const CLAIM_CHECK_CODE = /^\d{5}$/;

export interface ClaimItInvestigation {
  serviceDate: string;
  gdrgCode: string;
}

export interface ClaimItProcedure {
  serviceDate: string;
  gdrgCode: string;
  icd10: string;
  diagnosis: string;
}

export interface ClaimItDiagnosis {
  gdrgCode: string;
  icd10: string;
  diagnosis: string;
}

export interface ClaimItMedicine {
  medicineCode: string;
  dispensedQty: number;
  serviceDate: string;
  prescription: { unparsed: string };
}

export interface ClaimItClaim {
  claimID: string;
  claimCheckCode: string;
  preAuthorizationCodes: string;
  physicianID: string;
  memberNo: string;
  surname: string;
  otherNames: string;
  dateOfBirth: string;
  gender: string;
  hospitalRecNo: string;
  isDependant: string;
  typeOfService: string;
  isUnbundled: string;
  includesPharmacy: string;
  typeOfAttendance: string;
  serviceOutcome: string;
  dateOfService: string[];
  specialtyAttended: string[];
  investigation: ClaimItInvestigation[];
  procedure: ClaimItProcedure[];
  diagnosis: ClaimItDiagnosis[];
  medicine: ClaimItMedicine[];
  principalGDRG: string;
}

const isoDate = (value: unknown): string => {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().split('T')[0];
};

/**
 * The dates the payer is billed for: the ones recorded on the claim, otherwise the admission's
 * two endpoints, otherwise the visit's own day.
 *
 * The August 2026 batch this facility submitted has exactly one date per outpatient claim and two
 * per admission — 2,437 dates over 2,097 claims — so the calendar walk the spec samples seem to
 * allow is not what this payer was sent. The rule lives with the other NHIS codes so the download
 * XML and the API body cannot drift apart.
 */
const datesOfService = nhisDatesOfService;

/**
 * The specialties this encounter touched.
 *
 * An outpatient visit reports the OPD scheme whatever family its codes belong to, and an admission
 * reports the families named on its own GDRG codes — never OPDC. That is what the submitted batch
 * does, and the rule is shared with the download XML and claim generation so the three cannot
 * disagree about one claim.
 */
const specialtiesFrom = (gdrgCodes: string[], typeOfService: string): string[] =>
  nhisSpecialtiesFor(typeOfService, gdrgCodes);

const memberNumber = (patient: any): string => {
  // HIN is the NHIA-issued 10-digit claims identifier and takes precedence over the legacy NHIS card number.
  const raw = String(patient?.hinNumber || patient?.nhisNumber || '').replace(/[\s\-]/g, '');
  return /^\d{8}$|^\d{10}$/.test(raw) ? raw : String(patient?.hinNumber || patient?.nhisNumber || '').trim();
};

/** Keep only CLAIM-it dose, frequency and duration; recover older rows from their immutable prescription snapshot. */
const nhisPrescriptionText = (value: unknown, snapshot?: any): string => {
  const stored = String(value ?? '')
    .split(/\s*(?:·| X )\s*/i)
    .filter((part) => !/^(?:Route|Instructions|Quantity unit):\s*/i.test(part.trim()))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (stored) return stored;
  const dose = String(snapshot?.dosageText ?? snapshot?.dosage ?? '').trim();
  const frequency = String(snapshot?.frequencyText ?? snapshot?.frequencyCode ?? '').trim().toUpperCase();
  const durationText = String(snapshot?.durationText ?? '').trim();
  const durationValue = snapshot?.durationValue;
  const durationUnit = String(snapshot?.durationUnit ?? '').trim();
  const duration = durationText || (durationValue != null ? `${durationValue} ${durationUnit || 'Days'}` : '');
  const normalDuration = duration.replace(/\b(days?|dys?)\b/i, 'Days')
    .replace(/\b(hrs?|hours?)\b/i, 'Hrs')
    .replace(/\b(weeks?)\b/i, 'Weeks');
  return [[dose, frequency].filter(Boolean).join(' '), normalDuration].filter(Boolean).join(' X ').trim();
};


/**
 * A claim as CLAIM-it wants it.
 *
 * `claim.items` must be loaded with `gdrgTariff` and `diagnosis`; the lines are the payload, so
 * a claim built without them would submit an empty claim and NHIS would pay nothing for it.
 */
export function buildClaimItClaim(claim: any): ClaimItClaim {
  const patient = claim?.Patient ?? claim?.patient ?? {};
  const attendance = claim?.Attendance ?? claim?.attendance ?? {};
  const admission = attendance?.Admission ?? attendance?.admission ?? null;
  const memberDetails = claim?.metadata?.nhisMemberDetails ?? {};
  const memberHIN = memberDetails.hinNumber || patient?.hinNumber;
  const memberNhisNumber = memberDetails.nhisNumber ?? patient?.nhisNumber;
  const items: any[] = Array.isArray(claim?.items) ? claim.items : [];
  const byCategory = (category: string) => items.filter((item) => item?.itemCategory === category);
  const typeOfService = String(claim?.typeOfService ?? 'OPD');

  const diagnoses = byCategory('diagnosis').map((item) => ({
    gdrgCode: String(item?.gdrgTariff?.gdrgCode ?? claim?.principalGDRG ?? ''),
    icd10: String(item?.diagnosis?.icdCode ?? item?.code ?? ''),
    diagnosis: String(item?.diagnosis?.name ?? item?.description ?? ''),
  }));

  const procedures = byCategory('procedure').map((item) => ({
    serviceDate: isoDate(item?.serviceDate ?? claim?.createdAt),
    gdrgCode: String(item?.gdrgTariff?.gdrgCode ?? item?.code ?? ''),
    // §2.3 requires the procedure's own diagnosis: its ICD-10 and its wording.
    icd10: String(item?.diagnosis?.icdCode ?? ''),
    diagnosis: String(item?.diagnosis?.name ?? ''),
  }));

  const investigations = byCategory('investigation').map((item) => ({
    serviceDate: isoDate(item?.serviceDate ?? claim?.createdAt),
    // An investigation is billed by its INVE code, which the line carries as its own code.
    gdrgCode: String(item?.gdrgTariff?.gdrgCode ?? item?.code ?? ''),
  }));

  const medicines = byCategory('medicine').map((item) => ({
    medicineCode: String(item?.code ?? ''),
    dispensedQty: Number(item?.quantity ?? 1),
    serviceDate: isoDate(item?.serviceDate ?? claim?.createdAt),
    prescription: { unparsed: nhisPrescriptionText(item?.prescriptionText, item?.prescriptionSnapshot) },
  }));

  const relationship = patient?.insuranceDetails?.relationship;
  const memberGender = memberDetails.gender ?? patient?.gender;
  const gender = memberGender === 'male' ? 'M' : memberGender === 'female' ? 'F' : '';
  const recordedOutcome = String(claim?.serviceOutcome ?? '');
  const outcome = SERVICE_OUTCOME_ALIASES[recordedOutcome] ?? recordedOutcome ?? 'DISC';

  return {
    claimID: String(claim?.claimNumber ?? ''),
    claimCheckCode: String(claim?.claimCheckCode ?? attendance?.nhisCCC ?? attendance?.nhisCCCCode ?? '').trim(),
    preAuthorizationCodes: String(claim?.preAuthNumber ?? '')
      .split(',')
      .map((code) => code.trim())
      .filter(Boolean)
      .join(','),
    // The edit form stores the responsible clinician identifier in claim metadata.
    // Prefer that explicit value; generated item-level clinician data remains the fallback.
    physicianID: String(claim?.metadata?.physicianId ?? '').trim() || firstPhysician(items) || String(attendance?.User_Attendance_providerIdToUser?.licenseNumber ?? attendance?.user_Attendance_providerIdToUser?.licenseNumber ?? '').trim(),
    memberNo: memberNumber({ ...patient, ...memberDetails, hinNumber: memberHIN, nhisNumber: memberNhisNumber }),
    surname: String(memberDetails.surname ?? patient?.surname ?? '').trim(),
    otherNames: String(memberDetails.otherNames ?? patient?.otherNames ?? '').trim(),
    dateOfBirth: isoDate(memberDetails.dateOfBirth ?? patient?.dateOfBirth),
    gender,
    hospitalRecNo: String(memberDetails.folderNumber ?? patient?.folderNumber ?? '').trim(),
    isDependant: relationship && relationship !== 'self' ? '1' : '0',
    typeOfService: typeOfService,
    isUnbundled: isNHISClaimUnbundled(claim) ? '1' : '0',
    includesPharmacy: medicines.length > 0 ? '1' : '0',
    typeOfAttendance: String(claim?.typeOfAttendance ?? ''),
    serviceOutcome: outcome,
    dateOfService: datesOfService(claim, attendance, admission),
    specialtyAttended: specialtiesFrom([
      String(claim?.principalGDRG ?? ''),
      ...diagnoses.map((d) => d.gdrgCode),
      ...procedures.map((p) => p.gdrgCode),
      ...investigations.map((i) => i.gdrgCode),
    ], typeOfService),
    investigation: investigations,
    procedure: procedures,
    diagnosis: diagnoses,
    medicine: medicines,
    principalGDRG: String(claim?.principalGDRG ?? ''),
  };
}

/**
 * The medical director's number for the claim.
 *
 * There is no licence number on a User row, so - exactly as the XML download does - the first
 * clinician recorded on a line is used. `physicianID` is required, so when no line carries one the
 * pre-flight check names it instead of letting CLAIM-it reject the claim.
 */
function firstPhysician(items: any[]): string {
  for (const item of items) {
    const value = String(item?.clinician ?? item?.prescriberNo ?? '').trim();
    if (value) return value;
  }
  return '';
}

/** G-DRG codes on diagnosis/procedure lines; INVE investigation G-DRGs are handled separately. */
const lineGdrgCodes = (claim: ClaimItClaim): string[] =>
  Array.from(new Set([
    ...claim.diagnosis.map((d) => d.gdrgCode),
    ...claim.procedure.map((p) => p.gdrgCode),
  ].filter(Boolean)));

/** Diagnostic claims carry INVE investigation G-DRGs instead of a principal clinical G-DRG. */
const diagnosticGdrgCodes = (claim: ClaimItClaim): string[] =>
  Array.from(new Set(claim.investigation.map((entry) => entry.gdrgCode).filter(Boolean)));

/**
 * The GDRG codes held on the claim record but not sent as their own element.
 *
 * A bundled admission carries its billing GDRG as a `gdrg` line, which CLAIM-it reads through
 * `<principalGDRG>` rather than as a separate element - so the validator needs to know it exists,
 * or every correctly generated inpatient claim looks like it named a principal from outside the claim.
 */
export function claimGdrgCodes(claim: any): string[] {
  const items: any[] = Array.isArray(claim?.items) ? claim.items : [];
  return Array.from(new Set(
    items
      .filter((item) => item?.itemCategory === 'gdrg' || item?.itemCategory === 'service')
      .map((item) => String(item?.gdrgTariff?.gdrgCode ?? item?.code ?? ''))
      .filter((code) => GDRG_CODE.test(code)),
  ));
}

/**
 * What stops this claim being paid, said as the field to fix.
 *
 * §2.3 lists what is required, and CLAIM-it answers a submission with one ERROR line per claim and
 * a code nobody reading a toast can act on. Checking the same rules here - before the HTTP call -
 * turns "the batch failed" into "the patient has no NHIS number".
 */
export function findClaimItBlockers(claim: ClaimItClaim, bundledGdrgCodes: string[] = []): HttpFieldDetail[] {
  const blockers: HttpFieldDetail[] = [];
  const add = (field: string, message: string, code = 'REQUIRED') => blockers.push({ field, message, code });

  if (!claim.claimID) add('claimID', 'The claim has no claim number to reference it by.');
  if (!claim.physicianID.trim()) {
    add('physicianID', 'No clinician or prescriber number is recorded on the claim. Add the responsible clinician identifier before submission.');
  }

  if (!claim.memberNo) add('memberNo', `Claim ${claim.claimID || '(unnumbered)'} has no NHIS number for the patient.`);
  else if (!MEMBER_NUMBER.test(claim.memberNo)) {
    add('memberNo', `NHIS number "${claim.memberNo}" is not an 8-digit number or a 10-digit HIN.`);
  }

  if (!claim.surname) add('surname', 'The patient surname is empty on this claim.');
  if (!claim.otherNames) add('otherNames', 'The patient other names are empty on this claim.');
  if (!claim.hospitalRecNo) add('hospitalRecNo', 'The patient has no folder number on this claim.');
  if (!claim.dateOfBirth) add('dateOfBirth', 'The patient date of birth is missing, so CLAIM-it cannot check the age split.');
  if (!claim.gender) add('gender', 'The patient gender is not M or F, which CLAIM-it requires.');

  if (!claim.claimCheckCode) add('claimCheckCode', 'This claim has no Claim Check Code; generate the CCC before submitting.');
  else if (!CLAIM_CHECK_CODE.test(claim.claimCheckCode)) {
    add('claimCheckCode', `Claim Check Code "${claim.claimCheckCode}" is not the 5 digits CLAIM-it expects.`);
  }

  if (!claim.dateOfService.length) add('dateOfService', 'The claim carries no date of service.');
  if (!claim.typeOfService) add('typeOfService', 'The type of service is not set on this claim.');
  else if (!TYPE_OF_SERVICE.has(claim.typeOfService)) {
    add('typeOfService', `Type of service "${claim.typeOfService}" must be OPD, IPD, DIA or PHC.`);
  }
  if (['OPD', 'IPD'].includes(claim.typeOfService) && !claim.typeOfAttendance) add('typeOfAttendance', 'The type of attendance is not set on this claim.');
  else if (claim.typeOfAttendance && !TYPE_OF_ATTENDANCE.has(claim.typeOfAttendance)) {
    add('typeOfAttendance', `Type of attendance "${claim.typeOfAttendance}" must be EAE, CFU, ANC or PNC.`);
  }
  if (!SERVICE_OUTCOMES.has(claim.serviceOutcome)) {
    add('serviceOutcome', `Service outcome "${claim.serviceOutcome || '(blank)'}" must be DISC, DIED, TFOT or ABSC. An admission still open cannot be claimed.`);
  }

  const isDiagnostic = claim.typeOfService === 'DIA';
  const lineCodes = lineGdrgCodes(claim);
  // DIA claims carry investigation G-DRGs only; other claims use diagnosis/procedure and bundled G-DRGs.
  const usedCodes = Array.from(new Set([...(isDiagnostic ? diagnosticGdrgCodes(claim) : lineCodes), ...bundledGdrgCodes]));
  const allCodes = Array.from(new Set([...(isDiagnostic ? [] : [claim.principalGDRG]), ...usedCodes].filter(Boolean)));
  if (!isDiagnostic && !claim.principalGDRG) add('principalGDRG', 'An outpatient or inpatient claim must specify exactly one principal G-DRG.');
  if (allCodes.length === 0) add(isDiagnostic ? 'investigation' : 'principalGDRG', isDiagnostic
    ? 'A diagnostic claim needs at least one INVE investigation G-DRG.'
    : 'The claim has no GDRG code, so there is nothing for CLAIM-it to price.');
  const specialtyMismatch = findSpecialtyServiceMismatch(claim.typeOfService, claim.specialtyAttended, allCodes);
  if (specialtyMismatch) add('specialtyAttended', specialtyMismatch);
  if (!claim.specialtyAttended.length && allCodes.length) {
    add('specialtyAttended', `None of the GDRG codes on this claim (${allCodes.join(', ')}) start with a recognised specialty.`);
  }
  const principalSpecialty = claim.specialtyAttended[0] ?? '';
  if (claim.typeOfService === 'OPD') {
    const mismatchedProcedures = claim.procedure.map((entry) => entry.gdrgCode).filter((code) => {
      const specialty = gdrgSpecialty(code);
      return specialty && specialty !== 'OPDC' && specialty !== 'ZOOM';
    });
    if (mismatchedProcedures.length) add('procedure', `An outpatient claim reports OPDC only — remove ${mismatchedProcedures.join(', ')} or make the encounter an inpatient admission.`);
  }
  if (claim.typeOfService === 'IPD') {
    const outpatientLines = [...claim.diagnosis, ...claim.procedure].map((entry) => entry.gdrgCode).filter((code) => gdrgSpecialty(code) === 'OPDC');
    if (outpatientLines.length) add('diagnosis', `OPDC is the outpatient scheme. An inpatient claim must report the clinical specialty that attended it (ASUR, MEDI, OBGY, PAED, ...); remove ${outpatientLines.join(', ')} from the inpatient lines.`);
    const mismatchedProcedures = claim.procedure.map((entry) => entry.gdrgCode).filter((code) => {
      const specialty = gdrgSpecialty(code);
      return specialty && specialty !== principalSpecialty;
    });
    if (mismatchedProcedures.length) add('procedure', `An inpatient procedure G-DRG must match the claim's reported clinical specialty ${principalSpecialty}; correct ${mismatchedProcedures.join(', ')}.`);
  }
  if (claim.typeOfService === 'IPD' && !claim.principalGDRG) {
    add('principalGDRG', 'An inpatient claim needs the principal GDRG that the visit is billed under.');
  }
  // §2.2: the principal is the code CLAIM-it bills, so it must be one the claim already uses.
  if (claim.principalGDRG && usedCodes.length > 0 && !usedCodes.includes(claim.principalGDRG)) {
    add('principalGDRG', `Principal GDRG "${claim.principalGDRG}" is not one of the GDRG codes on this claim (${usedCodes.join(', ')}).`);
  }
  for (const code of allCodes) {
    if (!GDRG_CODE.test(code)) add('principalGDRG', `GDRG code "${code}" is not in the expected form, for example MEDI28A.`);
  }

  if ((claim.specialtyAttended.includes('INVE') || claim.specialtyAttended.includes('MEDI')) && claim.procedure.length) {
    add('procedure', 'NHIA rule 270: a claim attended under INVE or MEDI must not contain procedure lines.');
  }
  if (['OPD', 'IPD'].includes(claim.typeOfService) && claim.investigation.length) {
    add('investigation', 'NHIA rule 241: outpatient and inpatient claims must not contain investigation lines.');
  }
  if (isDiagnostic) {
    if (!claim.investigation.length) add('investigation', 'A diagnostic (DIA) claim must contain at least one investigation.');
    if (claim.diagnosis.length) add('diagnosis', 'A diagnostic (DIA) claim must not contain diagnosis lines.');
    if (claim.procedure.length) add('procedure', 'A diagnostic (DIA) claim must not contain procedures.');
    if (claim.medicine.length) add('medicine', 'A diagnostic (DIA) claim must not contain medicines.');
    if (claim.principalGDRG || bundledGdrgCodes.length) add('principalGDRG', 'A diagnostic (DIA) claim must not carry a principal or outpatient/inpatient G-DRG line.');
  } else if (!claim.diagnosis.length) {
    add('diagnosis', 'The claim has no diagnosis line; every outpatient or inpatient claim needs at least one ICD-10 diagnosis.');
  }
  for (const [index, entry] of claim.diagnosis.entries()) {
    if (!entry.icd10) add(`diagnosis[${index}]`, `Diagnosis line ${index + 1} ("${entry.diagnosis || entry.gdrgCode}") has no ICD-10 code.`);
    if (!entry.gdrgCode) add(`diagnosis[${index}]`, `Diagnosis line ${index + 1} ("${entry.diagnosis}") has no GDRG code.`);
  }
  for (const [index, entry] of claim.procedure.entries()) {
    // §2.3: procedure GDRGs only, and each needs its own date and major diagnosis.
    if (!entry.icd10 || !entry.diagnosis) {
      add(`procedure[${index}]`, `Procedure line ${index + 1} has no diagnosis attached to it; CLAIM-it requires the ICD-10 and description for every procedure.`);
    }
    if (!entry.serviceDate) add(`procedure[${index}]`, `Procedure line ${index + 1} has no date of service.`);
    if (!entry.gdrgCode) add(`procedure[${index}]`, `Procedure line ${index + 1} has no GDRG code.`);
  }
  for (const [index, entry] of claim.investigation.entries()) {
    if (!entry.gdrgCode) add(`investigation[${index}]`, `Investigation line ${index + 1} has no GDRG code.`);
    else if (!INVESTIGATION_GDRG_CODE.test(entry.gdrgCode)) add(`investigation[${index}]`, `Investigation line ${index + 1} must use an INVE G-DRG code.`);
    if (!entry.serviceDate) add(`investigation[${index}]`, `Investigation line ${index + 1} has no date of service.`);
  }
  for (const [index, entry] of claim.medicine.entries()) {
    if (!entry.medicineCode) add(`medicine[${index}]`, `Medicine line ${index + 1} has no medicine code.`);
    if (!entry.prescription.unparsed) add(`medicine[${index}]`, `Medicine line ${index + 1} ("${entry.medicineCode}") has no prescription text.`);
    if (!entry.serviceDate) add(`medicine[${index}]`, `Medicine line ${index + 1} has no dispensing date.`);
  }

  return blockers;
}

const esc = (value: string): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const leaf = (name: string, value: string): string => `    <${name}>${esc(value)}</${name}>`;

/** The claim as the spec's element list, in the spec's order. */
export function claimToXmlLines(claim: ClaimItClaim): string[] {
  const lines: string[] = [
    '  <claim>',
    leaf('claimID', claim.claimID),
    leaf('claimCheckCode', claim.claimCheckCode),
    leaf('preAuthorizationCodes', claim.preAuthorizationCodes),
    leaf('physicianID', claim.physicianID),
    leaf('memberNo', claim.memberNo),
    leaf('surname', claim.surname),
    leaf('otherNames', claim.otherNames),
    leaf('dateOfBirth', claim.dateOfBirth),
    leaf('gender', claim.gender),
    leaf('hospitalRecNo', claim.hospitalRecNo),
    leaf('isDependant', claim.isDependant),
    leaf('typeOfService', claim.typeOfService),
    leaf('isUnbundled', claim.isUnbundled),
    leaf('includesPharmacy', claim.includesPharmacy),
    leaf('typeOfAttendance', claim.typeOfAttendance),
    leaf('serviceOutcome', claim.serviceOutcome),
  ];

  for (const date of claim.dateOfService) lines.push(leaf('dateOfService', date));
  for (const specialty of claim.specialtyAttended) lines.push(leaf('specialtyAttended', specialty));

  for (const entry of claim.investigation) {
    lines.push('    <investigation>', leaf('serviceDate', entry.serviceDate), leaf('gdrgCode', entry.gdrgCode), '    </investigation>');
  }
  for (const entry of claim.procedure) {
    lines.push(
      '    <procedure>',
      leaf('serviceDate', entry.serviceDate),
      leaf('gdrgCode', entry.gdrgCode),
      leaf('icd10', entry.icd10),
      leaf('diagnosis', entry.diagnosis),
      '    </procedure>',
    );
  }
  for (const entry of claim.diagnosis) {
    lines.push(
      '    <diagnosis>',
      leaf('gdrgCode', entry.gdrgCode),
      leaf('icd10', entry.icd10),
      leaf('diagnosis', entry.diagnosis),
      '    </diagnosis>',
    );
  }
  for (const entry of claim.medicine) {
    lines.push(
      '    <medicine>',
      leaf('medicineCode', entry.medicineCode),
      leaf('dispensedQty', String(entry.dispensedQty)),
      leaf('serviceDate', entry.serviceDate),
      '    <prescription>',
      leaf('unparsed', entry.prescription.unparsed),
      '    </prescription>',
      '    </medicine>',
    );
  }

  lines.push(leaf('principalGDRG', claim.principalGDRG), '  </claim>');
  return lines;
}

/** `<claims>` batch document, exactly as §2.1 shows it. */
export function toClaimItXml(claims: ClaimItClaim[]): string {
  const body = claims.flatMap((claim) => claimToXmlLines(claim)).join('\n');
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<claims>', body, '</claims>'].join('\n');
}

/**
 * The same claim for /json-api.
 *
 * Repeated XML elements become arrays here (`<dateOfService>` twice is `dateOfService` of two), and
 * `<medicine>`/`<prescription>` nesting is kept as an object so the two formats describe one claim.
 * The element a claim ends with in XML, `principalGDRG`, is sent as the spec lists it - last.
 */
export function toClaimItJson(claims: ClaimItClaim[]) {
  return { claims: claims.map((claim) => ({ ...claim })) };
}
