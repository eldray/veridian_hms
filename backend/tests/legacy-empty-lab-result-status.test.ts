import { describe, expect, it } from 'vitest';
import { hasRecordedLabResult } from '../src/migration/hospitalbooks/labServiceMapper';

describe('legacy lab result completion status', () => {
  it('does not treat empty or whitespace-only result rows as completed clinical results', () => {
    expect(hasRecordedLabResult([{ value: null }])).toBe(false);
    expect(hasRecordedLabResult([{ value: '   ' }])).toBe(false);
    expect(hasRecordedLabResult([{ value: null }, { value: '' }])).toBe(false);
  });

  it('recognizes a recorded value while allowing empty sibling component rows', () => {
    expect(hasRecordedLabResult([{ value: null }, { value: '4.2' }])).toBe(true);
    expect(hasRecordedLabResult([{ value: 'NON-REACTIVE' }])).toBe(true);
  });
});
