import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const script = readFileSync(new URL('../src/scripts/applyLegacyConfirmedLabMappings.ts', import.meta.url), 'utf8');

describe('confirmed HospitalBooks laboratory service mappings', () => {
  it('pins the new LFT, electrolyte and HBV profile decisions to exact legacy service IDs', () => {
    expect(script).toContain("sourceServiceId: 615,\n    sourceCode: 'HINVES10',\n    targetCode: 'INVE74D'");
    expect(script).toContain("sourceServiceId: 644,\n    sourceCode: 'HINVES39',\n    targetCode: 'INVE07E'");
    expect(script).toContain("sourceServiceId: 733,\n    sourceCode: 'INVE64D',\n    targetCode: 'INVE64D'");
    expect(script).toContain("mapping.sourceServiceId === decision.sourceServiceId");
  });

  it('keeps service mapping review separate from historical result conversion and import', () => {
    expect(script).toContain("mappingStatus: 'review'");
    expect(script).toContain('historicalResultsChanged: false');
    expect(script).toContain('operationalRecordsChanged: false');
    expect(script).toContain('unmappedTargetComponentsRemainBlank: true');
  });

  it('validates every target before the first mapping update', () => {
    expect(script.indexOf('const plan = DECISIONS.map')).toBeLessThan(script.indexOf('prisma.legacyServiceMapping.update'));
    expect(script).toContain('Expected exactly one legacy mapping');
    expect(script).toContain('is not seeded as a lab service');
  });
});
