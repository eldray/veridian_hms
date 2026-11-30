import { describe, expect, it } from 'vitest';
import { projectEncounterForRole } from '../src/modules/encounter/EncounterReadProjection';

describe('pharmacist encounter read projection', () => {
  it('keeps prescriptions needed for dispensing while withholding unrelated clinical information', () => {
    const encounter = {
      id: 'attendance-1',
      Patient: {
        id: 'patient-1',
        surname: 'Example',
        allergies: [{ allergen: 'Example allergen' }],
        medicalHistories: [{ condition: 'Private history' }],
      },
      Medication: [{
        id: 'medication-1',
        name: 'Example medicine',
        quantity: 10,
        status: 'prescribed',
        StockItem: { id: 'stock-1', name: 'Example medicine', currentStock: 20 },
      }],
      AttendanceDiagnosis: [{ diagnosis: 'Confidential diagnosis' }],
      Vitals: [{ pulse: 80 }],
      clinicalNotes: 'Confidential clinical note',
      LabTest: [{ name: 'Unrelated test' }],
    };

    const projected = projectEncounterForRole(encounter, 'pharmacist') as any;

    expect(projected.Medication).toEqual(encounter.Medication);
    expect(projected.Patient.surname).toBe('Example');
    expect(projected.Patient.allergies).toEqual(encounter.Patient.allergies);
    expect(projected.Patient.medicalHistories).toBeUndefined();
    expect(projected.AttendanceDiagnosis).toBeUndefined();
    expect(projected.Vitals).toBeUndefined();
    expect(projected.clinicalNotes).toBeUndefined();
    expect(projected.LabTest).toBeUndefined();
  });
});
