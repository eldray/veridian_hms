import { describe, expect, it } from 'vitest';
import { nhisClaimMedicineQuantity } from '../src/modules/insuranceClaim/InsuranceClaimService';

describe('NHIS medicine claim quantity', () => {
  it('uses the quantity actually dispensed rather than the prescribed quantity', () => {
    expect(nhisClaimMedicineQuantity({ quantity: 30, dispensedQuantity: 12 })).toBe(12);
  });

  it('keeps an undispensed prescription at zero even when the prescribed quantity is positive', () => {
    expect(nhisClaimMedicineQuantity({ status: 'prescribed', quantity: 30, dispensedQuantity: null })).toBe(0);
  });

  it('preserves legacy dispensed quantities when the dispense field was not yet recorded', () => {
    expect(nhisClaimMedicineQuantity({ status: 'dispensed', quantity: 30, dispensedQuantity: null })).toBe(30);
  });

  it('does not count cancelled prescriptions', () => {
    expect(nhisClaimMedicineQuantity({ status: 'cancelled', quantity: 30, dispensedQuantity: 30 })).toBe(0);
  });

  it('does not turn an explicitly recorded zero dispense into a full-quantity claim', () => {
    expect(nhisClaimMedicineQuantity({ quantity: 30, dispensedQuantity: 0 })).toBe(0);
  });
});
