import { describe, expect, it } from 'vitest';
import { nhisClaimMedicineQuantity } from '../src/modules/insuranceClaim/InsuranceClaimService';

describe('NHIS medicine claim quantity', () => {
  it('uses the quantity actually dispensed rather than the prescribed quantity', () => {
    expect(nhisClaimMedicineQuantity({ quantity: 30, dispensedQuantity: 12 })).toBe(12);
  });

  it('uses the prescribed quantity for legacy records without a dispense quantity', () => {
    expect(nhisClaimMedicineQuantity({ quantity: 30, dispensedQuantity: null })).toBe(30);
  });

  it('does not turn an explicitly recorded zero dispense into a full-quantity claim', () => {
    expect(nhisClaimMedicineQuantity({ quantity: 30, dispensedQuantity: 0 })).toBe(0);
  });
});
