import { describe, expect, it } from 'vitest';
import { resolveDefaultPassword } from '../src/migration/hospitalbooks/defaultPassword';

describe('legacy default password', () => {
  it('returns null when none is supplied', () => {
    expect(resolveDefaultPassword(['node', 'x'], {})).toBeNull();
  });
  it('reads the flag first, then the environment', () => {
    expect(resolveDefaultPassword(['--default-password=Fuo-Start-2027'], { LEGACY_DEFAULT_PASSWORD: 'Other-Pass-1' })).toBe('Fuo-Start-2027');
    expect(resolveDefaultPassword(['x'], { LEGACY_DEFAULT_PASSWORD: 'Other-Pass-1' })).toBe('Other-Pass-1');
  });
  it('rejects short or common passwords', () => {
    expect(() => resolveDefaultPassword(['--default-password=short'], {})).toThrow(/at least 8/);
    expect(() => resolveDefaultPassword(['--default-password=password123456'], {})).toThrow();
  });
});
