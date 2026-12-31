import { describe, expect, it } from 'vitest';
import { classifyWardType, planWards } from '../src/migration/hospitalbooks/wardMapper';
import { planAdmissions, ImportedInpatientVisit } from '../src/migration/hospitalbooks/admissionMapper';

// Invented data only.
const NOW = new Date('2026-12-25T12:00:00Z');
let n = 0;
const newId = () => `id-${++n}`;
const wards = [
  { ward_id: 1, name: 'Male Ward', BedRate: '40.00', BedCapacity: 4, Active: true, remarks: 'ground floor', GenderID: 'M', AutoCharge: true },
  { ward_id: 2, name: 'Maternity Ward', BedRate: '50.00', BedCapacity: 2, Active: false },
  { ward_id: 0, name: 'NONE', BedRate: '0', BedCapacity: 0, Active: true },
  { ward_id: 3, name: 'Existing Ward', BedRate: '10', BedCapacity: 1, Active: true },
];
const beds = [
  { BedID: 10, WardID: 1, BedName: 'B1', Occupied: true, AttendanceID: 900 },
  { BedID: 11, WardID: 1, BedName: 'B1', Occupied: false },
  { BedID: 12, WardID: 2, BedName: 'M1', Occupied: false },
  { BedID: 13, WardID: 99, BedName: 'X1', Occupied: false },
  { BedID: 14, WardID: 3, BedName: 'E1', Occupied: false },
];
const base = { wards, beds, existingWards: [{ id: 'w-existing', wardName: ' existing ward ' }], existingBeds: [{ wardId: 'w-existing', bedNumber: 'e1' }], alreadyMappedWards: new Map(), alreadyMappedBeds: new Map(), now: NOW, newId };

describe('legacy ward and bed planning', () => {
  it('classifies ward types from names', () => {
    expect(classifyWardType('Maternity Ward')).toBe('maternity');
    expect(classifyWardType('Children Ward')).toBe('paediatric');
    expect(classifyWardType('VIP Room')).toBe('private');
    expect(classifyWardType('Male Ward')).toBe('general');
  });
  it('creates wards and beds, reuses an existing ward by name, renames duplicate beds and flags orphans', () => {
    const plan = planWards(base);
    expect(plan.summary).toMatchObject({ createWards: 2, matchedWards: 1, skippedPlaceholders: 1, createBeds: 3, matchedBeds: 1, errors: 1 });
    const male = plan.wards.find(w => w.sourceKey === '1')!;
    expect(male.data).toMatchObject({ wardName: 'Male Ward', totalBeds: 4, dailyCashRate: 40, isActive: true, description: 'ground floor' });
    expect(male.issues).toContain('capacity_differs_from_bed_list');
    expect(plan.wards.find(w => w.sourceKey === '2')!.data!.isActive).toBe(false);
    expect(plan.wards.find(w => w.sourceKey === '3')).toMatchObject({ action: 'matched_existing', targetId: 'w-existing', data: null });
    expect(plan.wards.find(w => w.sourceKey === '0')).toMatchObject({ action: 'skipped_placeholder', data: null });
    expect(plan.wards.find(w => w.sourceKey === '3')!.legacyName).toBe('Existing Ward');
    expect(plan.beds.find(b => b.sourceKey === '11')!.bedNumber).toBe('B1-11');
    expect(plan.beds.find(b => b.sourceKey === '13')!.issues).toContain('bed_ward_not_found');
  });
  it('is idempotent: already mapped rows are skipped', () => {
    const plan = planWards({ ...base, alreadyMappedWards: new Map([['1', 'a'], ['2', 'b'], ['3', 'c']]), alreadyMappedBeds: new Map([['10', 'x'], ['11', 'y'], ['12', 'z'], ['14', 'q']]) });
    expect(plan.summary.createWards + plan.summary.createBeds).toBe(0);
  });
});

const visit = (over: Partial<ImportedInpatientVisit> = {}): ImportedInpatientVisit => ({
  id: 'att-1', legacyAttendanceId: '900', attendanceNumber: '10001', dateTime: new Date('2025-01-01T08:00:00Z'), finalizedAt: new Date('2025-01-04T10:00:00Z'), createdAt: new Date('2025-01-01T08:05:00Z'),
  status: 'discharged', attendanceType: 'general_consultation', legacyWardId: '1', legacyBedId: '10', legacyOutcome: 'Discharged', ...over,
});
const maps = { alreadyMapped: new Map<string, string>(), wardMap: new Map([['1', 'ward-1']]), bedMap: new Map([['10', 'bed-10'], ['11', 'bed-11']]), newId };

describe('legacy admission planning', () => {
  it('creates a closed admission with discharge details and releases the bed', () => {
    const [item] = planAdmissions({ visits: [visit()], ...maps }).items;
    expect(item.admission).toMatchObject({ admissionNumber: '10001', admissionType: 'elective', dischargeStatus: 'home', dischargeDate: new Date('2025-01-04T10:00:00Z') });
    expect(item).toMatchObject({ wardId: 'ward-1', bedId: null });
  });
  it('keeps ward and bed for an open stay and flags missing or double-booked beds', () => {
    const plan = planAdmissions({
      visits: [
        visit({ id: 'a', legacyAttendanceId: '1', status: 'in_progress', finalizedAt: null, legacyBedId: '10' }),
        visit({ id: 'b', legacyAttendanceId: '2', status: 'in_progress', finalizedAt: null, legacyBedId: '10', dateTime: new Date('2025-02-01T00:00:00Z') }),
        visit({ id: 'c', legacyAttendanceId: '3', status: 'in_progress', finalizedAt: null, legacyWardId: null, legacyBedId: null, dateTime: new Date('2025-03-01T00:00:00Z') }),
      ], ...maps,
    });
    expect(plan.summary).toMatchObject({ openStays: 3, withBed: 1 });
    expect(plan.items[0]).toMatchObject({ bedId: 'bed-10', wardId: 'ward-1' });
    expect(plan.items[1].issues).toContain('bed_double_booked');
    expect(plan.items[2].issues).toEqual(['open_stay_without_ward', 'open_stay_without_bed']);
    expect(plan.items[0].admission!.dischargeStatus).toBeNull();
  });
  it('maps outcomes to admission and discharge types', () => {
    const run = (over: Partial<ImportedInpatientVisit>) => planAdmissions({ visits: [visit(over)], ...maps }).items[0].admission!;
    expect(run({ status: 'expired' }).dischargeStatus).toBe('expired');
    expect(run({ status: 'referred' }).dischargeStatus).toBe('transfer');
    expect(run({ status: 'absconded' }).dischargeStatus).toBe('against_medical_advice');
    expect(run({ attendanceType: 'emergency_acute' }).admissionType).toBe('emergency');
    expect(run({ legacyOutcome: 'Detained' }).admissionType).toBe('detention_observation');
  });
  it('never sets a discharge before admission, and skips visits already imported', () => {
    const early = planAdmissions({ visits: [visit({ finalizedAt: new Date('2024-01-01T00:00:00Z') })], ...maps }).items[0].admission!;
    expect(early.dischargeDate!.getTime()).toBeGreaterThanOrEqual(early.admissionDate.getTime());
    expect(planAdmissions({ visits: [visit()], ...maps, alreadyMapped: new Map([['900', 'adm-1']]) }).summary.create).toBe(0);
  });
});
