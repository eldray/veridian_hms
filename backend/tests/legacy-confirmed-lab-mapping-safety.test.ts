import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../src/scripts/applyLegacyConfirmedLabMappings.ts', import.meta.url), 'utf8');

describe('confirmed legacy lab mapping safety', () => {
  it('defaults to a read-only dry run and requires explicit target confirmation to apply', () => {
    expect(source).toContain("const apply = process.argv.includes('--apply')");
    expect(source).toContain('assertApplyAllowed({');
    expect(source).toContain("if (!apply) {");
    expect(source).toContain('No mapping rows or operational records were changed');
  });
  it('validates all exact source mappings and target templates before any update', () => {
    expect(source.indexOf('const plan = DECISIONS.map')).toBeLessThan(source.indexOf('prisma.legacyServiceMapping.update'));
    expect(source).toContain("mappingStatus: 'review'");
    expect(source).toContain('historicalResultsChanged: false');
  });
});
