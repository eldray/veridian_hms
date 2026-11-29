import { ValidationError } from '../../utils/errors';

export type NHISFacilityType =
  | 'CHPS'
  | 'Tertiary'
  | 'Secondary'
  | 'Primary'
  | 'Clinic'
  | 'Health_Center'
  | 'Maternity_Home';

export type NHISPrescriber = {
  role: string;
  licenseNumber?: string | null;
  specialization?: string | null;
};

export type NHISPrescribingContext = {
  level: string | null | undefined;
  facilityType: NHISFacilityType;
  prescriber: NHISPrescriber;
  hasDoctorAtFacility?: boolean;
};

/**
 * Validates the source-list prescribing level only for NHIS encounters.
 * Cash/private prescriptions must not call this function.
 *
 * The facility classification is deliberately separate from the clinical
 * prescriber's credentials: specialist medicines need both a qualified
 * specialist prescriber and a configured hospital record.
 */
export function validateNHISPrescribingLevel(context: NHISPrescribingContext): void {
  const level = String(context.level ?? '').trim().toUpperCase();
  if (!level) {
    throw new ValidationError(
      'NHIS prescribing level is unknown for this medicine. Verify the NHIS medicine reference before prescribing it under NHIS.',
    );
  }

  const { prescriber } = context;
  // NHIS prescribing levels are claims rules, not clinical-order locks. A facility
  // may need to use a clinically appropriate medicine outside its NHIS level.
  // Keep the prescription in the medical record and surface the mismatch during
  // claims review instead of preventing treatment/documentation.
  const isAdministrator = ['admin', 'super_admin'].includes(prescriber.role);
  const hasProfessionalCredential = Boolean(prescriber.licenseNumber?.trim());
  if (!isAdministrator && (!['doctor', 'midwife', 'nurse'].includes(prescriber.role) || !hasProfessionalCredential)) {
    throw new ValidationError(
      'NHIS prescriptions must be entered by an active clinician account with an allowed clinical role and a recorded professional licence.',
    );
  }
  if (!isAdministrator && prescriber.role === 'nurse' && !prescriber.specialization?.trim()) {
    throw new ValidationError(
      'NHIS prescribing by a nurse requires a recorded nursing specialization.',
    );
  }

  if (!['A', 'M', 'B1', 'B2', 'C', 'D', 'SM'].includes(level)) {
    throw new ValidationError(
      `Invalid NHIS prescribing level "${level}". Verify the NHIS medicine reference before prescribing.`,
    );
  }
}

/** Returns an NHIS claims-review warning without blocking the clinical prescription. */
export function getNHISPrescribingLevelWarning(context: NHISPrescribingContext): string | null {
  const level = String(context.level ?? '').trim().toUpperCase();
  if (!['A', 'M', 'B1', 'B2', 'C', 'D', 'SM'].includes(level)) {
    return 'NHIS prescribing level is missing or invalid; verify the medicine reference before deciding claim eligibility.';
  }

  const { facilityType, prescriber, hasDoctorAtFacility } = context;
  if (level === 'M' && prescriber.role !== 'midwife' && !['admin', 'super_admin'].includes(prescriber.role)) {
    return 'NHIS prescribing level M is reserved for midwifery. The clinical prescription is retained, but NHIS claim eligibility requires review.';
  }
  if (level === 'SM' && !['admin', 'super_admin'].includes(prescriber.role) &&
      (!['doctor', 'nurse'].includes(prescriber.role) || !prescriber.licenseNumber?.trim() || !prescriber.specialization?.trim())) {
    return 'NHIS prescribing level SM requires a licensed clinician with a recorded specialization. The clinical prescription is retained, but NHIS claim eligibility requires review.';
  }
  if (level === 'A' && facilityType !== 'CHPS') {
    return 'NHIS prescribing level A is restricted to CHPS facilities. This clinical prescription is retained; review its NHIS claim eligibility.';
  }
  if (level === 'B1' && (facilityType !== 'Health_Center' || hasDoctorAtFacility !== false)) {
    return 'NHIS prescribing level B1 is for a Health Centre without a doctor. This clinical prescription is retained; review its NHIS claim eligibility.';
  }
  if (level === 'B2' && (facilityType !== 'Health_Center' || hasDoctorAtFacility !== true)) {
    return 'NHIS prescribing level B2 is for a Health Centre with a doctor. This clinical prescription is retained; review its NHIS claim eligibility.';
  }
  if (level === 'C' && !['Primary', 'Secondary', 'Tertiary'].includes(facilityType)) {
    return 'NHIS prescribing level C is for Primary, Secondary or Tertiary hospitals. This clinical prescription is retained; review its NHIS claim eligibility.';
  }
  if (level === 'D' && !['Secondary', 'Tertiary'].includes(facilityType)) {
    return 'NHIS prescribing level D is for Secondary or Tertiary hospitals. This clinical prescription is retained; review its NHIS claim eligibility.';
  }
  return null;
}

export type NHISPrescriberAccount = NHISPrescriber & {
  id: string;
  isActive: boolean;
};

/**
 * The administrator's own active account is the prescriber when they perform
 * the workflow. No separate attendance clinician assignment is required.
 */
export function resolveNHISPrescriber(
  actor: NHISPrescriberAccount,
  _assignedClinician: NHISPrescriberAccount | null,
): NHISPrescriberAccount {
  if (!actor.isActive) {
    throw new ValidationError('Your account is inactive. Please sign in again.');
  }
  return actor;
}
