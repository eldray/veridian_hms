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

  const { facilityType, prescriber } = context;
  // Administrators and super administrators have full clinical workflow access
  // in this HMS, including NHIS prescription entry. Their account is the
  // recorded operator/prescriber; they are not forced to impersonate another
  // clinician or require a separate attendance assignment.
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

  const isHigherHospital = ['Primary', 'Secondary', 'Tertiary'].includes(facilityType);
  const isSecondaryOrTertiary = ['Secondary', 'Tertiary'].includes(facilityType);

  if (!isAdministrator && level === 'M' && prescriber.role !== 'midwife') {
    throw new ValidationError(
      'This medicine is marked M (Midwifery) on the NHIS medicines list and must be prescribed by a midwife for NHIS.',
    );
  }

  if (level === 'A' && facilityType !== 'CHPS') {
    throw new ValidationError(
      'This medicine is restricted to NHIS level A facilities (CHPS).',
    );
  }

  if (level === 'B1' && (facilityType !== 'Health_Center' || context.hasDoctorAtFacility !== false)) {
    throw new ValidationError(
      'This medicine requires a Health Centre without a doctor (NHIS level B1). Verify the facility type and active doctor roster.',
    );
  }

  if (level === 'B2' && facilityType === 'Health_Center' && context.hasDoctorAtFacility !== true) {
    throw new ValidationError(
      'This medicine requires a Health Centre with a doctor (NHIS level B2); the facility has no active doctor configured.',
    );
  }

  if (level === 'B2' && facilityType !== 'Health_Center') {
    throw new ValidationError(
      'This medicine is restricted to NHIS level B2 Health Centres.',
    );
  }

  if (level === 'C' && !isHigherHospital) {
    throw new ValidationError(
      'This medicine is restricted to NHIS level C facilities (Primary, Secondary or Tertiary hospitals).',
    );
  }

  if (level === 'D' && !isSecondaryOrTertiary) {
    throw new ValidationError(
      'This medicine is restricted to NHIS level D facilities (Secondary or Tertiary hospitals).',
    );
  }

  if (!isAdministrator && level === 'SM') {
    const isQualifiedSpecialist =
      ['doctor', 'nurse'].includes(prescriber.role) &&
      Boolean(prescriber.licenseNumber?.trim()) &&
      Boolean(prescriber.specialization?.trim());
    if (!isQualifiedSpecialist) {
      throw new ValidationError(
        'This NHIS specialist medicine requires a licensed clinician with a recorded specialization.',
      );
    }
  }

  if (!['A', 'M', 'B1', 'B2', 'C', 'D', 'SM'].includes(level)) {
    throw new ValidationError(
      `Invalid NHIS prescribing level "${level}". Verify the NHIS medicine reference before prescribing.`,
    );
  }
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
