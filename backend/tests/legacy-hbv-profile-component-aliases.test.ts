import { describe, expect, it } from 'vitest';
import { CONFIRMED_FIELD_MATCHES, normalizeLabel } from '../src/migration/hospitalbooks/labServiceMapper';

describe('HospitalBooks HBV profile component aliases', () => {
  it.each([
    ['HBsAg', 'hbsag'],
    ['HBsAb', 'anti_hbs'],
    ['HBeAg', 'hbeag'],
    ['HBeAb', 'anti_hbe'],
    ['HBcAb', 'anti_hbc'],
  ])('maps the audited legacy component label %s to its own target field', (label, targetField) => {
    expect(CONFIRMED_FIELD_MATCHES['733'][normalizeLabel(label)]).toBe(targetField);
  });

  it('retains the previously supported fully qualified component labels', () => {
    expect(CONFIRMED_FIELD_MATCHES['733']['hepatitis b surface antigen (hbsag)']).toBe('hbsag');
    expect(CONFIRMED_FIELD_MATCHES['733']['hepatitis b surface antibody (hbsab)']).toBe('anti_hbs');
    expect(CONFIRMED_FIELD_MATCHES['733']['hepatitis b envelope antigen (hbeag)']).toBe('hbeag');
    expect(CONFIRMED_FIELD_MATCHES['733']['hepatitis b envelope antibody (hbeab)']).toBe('anti_hbe');
    expect(CONFIRMED_FIELD_MATCHES['733']['hepatitis b core antibody (hbcab)']).toBe('anti_hbc');
  });
});
