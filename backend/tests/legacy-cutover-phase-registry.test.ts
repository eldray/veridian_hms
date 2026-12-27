import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CUTOVER_PHASE_ORDER } from '../src/migration/hospitalbooks/cutoverPhases';

const readScript = (relativePath: string) =>
  readFileSync(new URL(relativePath, import.meta.url), 'utf8');

function declaredPhaseKeys(source: string): string[] {
  const block = source.match(/const PHASES: Record<string,[\s\S]*?= \{([\s\S]*?)\n\};/);
  if (!block) throw new Error('Could not find the PHASES registry in script source.');
  return [...block[1].matchAll(/^\s{2}(?:'([^']+)'|([A-Za-z0-9_-]+)):/gm)]
    .map(match => match[1] ?? match[2])
    .sort();
}

describe('HospitalBooks cutover phase registry', () => {
  it('keeps every import handler and rollback handler aligned with the canonical phase order', () => {
    const importScript = readScript('../src/scripts/cutoverLegacyImport.ts');
    const rollbackScript = readScript('../src/scripts/rollbackLegacyImport.ts');
    const expected = [...CUTOVER_PHASE_ORDER].sort();

    expect(declaredPhaseKeys(importScript)).toEqual(expected);
    expect(declaredPhaseKeys(rollbackScript)).toEqual(expected);
  });

  it('uses the shared registry for the one-command cutover and retains the guarded historical repair step', () => {
    const orchestrator = readScript('../src/scripts/cutoverAll.ts');

    expect(orchestrator).toContain('CUTOVER_PHASE_ORDER');
    expect(orchestrator).toContain("'hospitalbooks-recopy-2026-12-17'");
    expect(orchestrator).toContain("'legacy:prescriptions-repair'");
    expect(orchestrator).toContain("'legacy:prescriptions-directions-repair'");
  });

  it('captures guarded prescription repair audit totals in the master cutover summary', () => {
    const orchestrator = readScript('../src/scripts/cutoverAll.ts');
    const dispensingRepair = readScript('../src/scripts/repairLegacyPrescriptionDispensingState.ts');
    const directionsRepair = readScript('../src/scripts/repairLegacyPrescriptionDirections.ts');

    expect(orchestrator).toContain('alreadyCorrect');
    expect(orchestrator).toContain('expectedPrescribed');
    expect(orchestrator).toContain('unexpectedDispenseDate');
    expect(dispensingRepair).toContain('expectedDispenseDateCleared');
    expect(dispensingRepair).toContain('unexpectedStatus');
    expect(directionsRepair).toContain('eligibleForCorrection');
    expect(directionsRepair).toContain('alreadyCorrect');
  });
});
