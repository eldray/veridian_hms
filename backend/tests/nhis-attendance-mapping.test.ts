import { describe, expect, it } from 'vitest';
import { nhisServiceOutcome } from '../src/utils/nhisAttendanceMapping';

describe('nhisServiceOutcome', () => {
  it('preloads DIED for attendances closed by the death workflow', () => {
    expect(nhisServiceOutcome('expired', null)).toBe('DIED');
  });

  it('preloads DIED when an admission is discharged as expired', () => {
    expect(nhisServiceOutcome('discharged', 'expired')).toBe('DIED');
  });

  it('preloads ABSC for absconded attendances', () => {
    expect(nhisServiceOutcome('absconded', null)).toBe('ABSC');
    expect(nhisServiceOutcome('expired', null, 'deceased')).toBe('DIED');
    expect(nhisServiceOutcome('completed', null, 'deceased')).toBe('DIED');
  });

  it('preloads DISC for completed and normally discharged attendances', () => {
    expect(nhisServiceOutcome('completed', null)).toBe('DISC');
    expect(nhisServiceOutcome('discharged', 'home')).toBe('DISC');
  });

  it('preloads TFOT for referred attendances', () => {
    expect(nhisServiceOutcome('referred', null)).toBe('TFOT');
  });

  it('does not allow an open or cancelled attendance to be claimed', () => {
    expect(() => nhisServiceOutcome('pending', null)).toThrow(/closed encounter/i);
    expect(() => nhisServiceOutcome('cancelled', null)).toThrow(/closed encounter/i);
  });
});
