import { describe, expect, it } from 'vitest';
import { getNHISPrescribingLevelWarning, resolveNHISPrescriber, validateNHISPrescribingLevel } from '../src/modules/encounter/NHISPrescribingRules';

const doctor = {
  role: 'doctor',
  licenseNumber: 'LIC-123',
  specialization: 'Internal Medicine',
};

describe('NHIS prescribing-level validation', () => {
  it('allows level C at a Primary hospital', () => {
    expect(() => validateNHISPrescribingLevel({
      level: 'C',
      facilityType: 'Primary',
      prescriber: doctor,
    })).not.toThrow();
  });

  it('allows level D clinical prescribing at a Primary hospital and defers the restriction to claims review', () => {
    expect(() => validateNHISPrescribingLevel({
      level: 'D',
      facilityType: 'Primary',
      prescriber: doctor,
    })).not.toThrow();
    expect(getNHISPrescribingLevelWarning({ level: 'D', facilityType: 'Primary', prescriber: doctor })).toMatch(/review its NHIS claim eligibility/i);
  });

  it('allows level D at a Secondary hospital', () => {
    expect(() => validateNHISPrescribingLevel({
      level: 'D',
      facilityType: 'Secondary',
      prescriber: doctor,
    })).not.toThrow();
  });

  it('allows administrators while rejecting unlicensed clinical accounts', () => {
    expect(() => validateNHISPrescribingLevel({
      level: 'C',
      facilityType: 'Primary',
      prescriber: { role: 'admin' },
    })).not.toThrow();
    expect(() => validateNHISPrescribingLevel({
      level: 'C',
      facilityType: 'Primary',
      prescriber: { role: 'doctor', specialization: 'Internal Medicine' },
    })).toThrow(/professional licence/i);
    expect(() => validateNHISPrescribingLevel({
      level: 'C',
      facilityType: 'Primary',
      prescriber: { role: 'nurse', licenseNumber: 'RN-123' },
    })).toThrow(/nursing specialization/i);
  });

  it('allows level M clinical prescribing by a doctor and flags it for claims review', () => {
    expect(() => validateNHISPrescribingLevel({
      level: 'M',
      facilityType: 'Primary',
      prescriber: doctor,
    })).not.toThrow();
    expect(getNHISPrescribingLevelWarning({ level: 'M', facilityType: 'Primary', prescriber: doctor })).toMatch(/reserved for midwifery/i);
    expect(() => validateNHISPrescribingLevel({
      level: 'M',
      facilityType: 'Primary',
      prescriber: { role: 'midwife', licenseNumber: 'MW-123' },
    })).not.toThrow();
  });

  it('allows SM clinical prescribing and flags missing specialist credentials for claims review', () => {
    expect(() => validateNHISPrescribingLevel({
      level: 'SM',
      facilityType: 'Primary',
      prescriber: { role: 'doctor', licenseNumber: 'LIC-123' },
    })).not.toThrow();
    expect(getNHISPrescribingLevelWarning({ level: 'SM', facilityType: 'Primary', prescriber: { role: 'doctor', licenseNumber: 'LIC-123' } })).toMatch(/requires a licensed clinician/i);
    expect(() => validateNHISPrescribingLevel({
      level: 'SM',
      facilityType: 'Primary',
      prescriber: doctor,
    })).not.toThrow();
    expect(() => validateNHISPrescribingLevel({
      level: 'SM',
      facilityType: 'Primary',
      prescriber: { role: 'nurse', licenseNumber: 'RN-123', specialization: 'Anaesthesia' },
    })).not.toThrow();
  });

  it('allows level A clinical prescribing outside CHPS and flags the claim for review', () => {
    expect(() => validateNHISPrescribingLevel({
      level: 'A',
      facilityType: 'Primary',
      prescriber: doctor,
    })).not.toThrow();
    expect(getNHISPrescribingLevelWarning({ level: 'A', facilityType: 'Primary', prescriber: doctor })).toMatch(/restricted to CHPS/i);
    expect(() => validateNHISPrescribingLevel({
      level: 'A',
      facilityType: 'CHPS',
      prescriber: doctor,
    })).not.toThrow();
  });

  it('allows level B1 clinical prescribing outside its facility class and flags claims review', () => {
    expect(() => validateNHISPrescribingLevel({
      level: 'B1',
      facilityType: 'Health_Center',
      prescriber: doctor,
      hasDoctorAtFacility: true,
    })).not.toThrow();
    expect(getNHISPrescribingLevelWarning({ level: 'B1', facilityType: 'Health_Center', prescriber: doctor, hasDoctorAtFacility: true })).toMatch(/without a doctor/i);
    expect(() => validateNHISPrescribingLevel({
      level: 'B1',
      facilityType: 'Health_Center',
      prescriber: doctor,
      hasDoctorAtFacility: false,
    })).not.toThrow();
    expect(() => validateNHISPrescribingLevel({
      level: 'B1',
      facilityType: 'Primary',
      prescriber: doctor,
      hasDoctorAtFacility: false,
    })).not.toThrow();
    expect(getNHISPrescribingLevelWarning({ level: 'B1', facilityType: 'Primary', prescriber: doctor, hasDoctorAtFacility: false })).toMatch(/without a doctor/i);
  });

  it('allows level B2 clinical prescribing outside Health Centres and flags claims review', () => {
    expect(() => validateNHISPrescribingLevel({
      level: 'B2',
      facilityType: 'Primary',
      prescriber: doctor,
      hasDoctorAtFacility: true,
    })).not.toThrow();
    expect(getNHISPrescribingLevelWarning({ level: 'B2', facilityType: 'Primary', prescriber: doctor, hasDoctorAtFacility: true })).toMatch(/Health Centre with a doctor/i);
  });

  it('allows B2 clinical prescribing at a Health Centre without a configured doctor and flags claims review', () => {
    expect(() => validateNHISPrescribingLevel({
      level: 'B2',
      facilityType: 'Health_Center',
      prescriber: doctor,
      hasDoctorAtFacility: false,
    })).not.toThrow();
    expect(getNHISPrescribingLevelWarning({ level: 'B2', facilityType: 'Health_Center', prescriber: doctor, hasDoctorAtFacility: false })).toMatch(/Health Centre with a doctor/i);
    expect(() => validateNHISPrescribingLevel({
      level: 'B2',
      facilityType: 'Health_Center',
      prescriber: doctor,
      hasDoctorAtFacility: true,
    })).not.toThrow();
  });

  it('fails closed when the NHIS level is unknown or invalid', () => {
    expect(() => validateNHISPrescribingLevel({
      level: null,
      facilityType: 'Primary',
      prescriber: doctor,
    })).toThrow(/level is unknown/i);
    expect(() => validateNHISPrescribingLevel({
      level: 'X',
      facilityType: 'Primary',
      prescriber: doctor,
    })).toThrow(/Invalid NHIS prescribing level/i);
  });
});


describe('NHIS prescription attribution for administrators', () => {
  const admin = {
    id: 'admin-1',
    role: 'admin',
    isActive: true,
    licenseNumber: null,
    specialization: null,
  };

  it('records the administrator as the prescriber without requiring an attendance clinician', () => {
    const clinician = {
      id: 'midwife-1',
      role: 'midwife',
      isActive: true,
      licenseNumber: 'MW-123',
      specialization: null,
    };
    expect(resolveNHISPrescriber(admin, clinician)).toEqual(admin);
    expect(resolveNHISPrescriber(admin, null)).toEqual(admin);
  });

  it('allows administrator NHIS prescribing at M and SM levels in the HMS workflow', () => {
    for (const level of ['M', 'SM']) {
      expect(() => validateNHISPrescribingLevel({
        level,
        facilityType: 'Primary',
        prescriber: admin,
      })).not.toThrow();
    }
  });

  it('keeps a clinician as their own prescriber', () => {
    const midwife = {
      id: 'midwife-1',
      role: 'midwife',
      isActive: true,
      licenseNumber: 'MW-123',
      specialization: null,
    };
    expect(resolveNHISPrescriber(midwife, null)).toEqual(midwife);
  });
});
