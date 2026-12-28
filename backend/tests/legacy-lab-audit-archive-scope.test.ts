import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readScript = (relativePath: string) =>
  readFileSync(new URL(relativePath, import.meta.url), 'utf8');

describe('HospitalBooks clinical lab audit archive scoping', () => {
  const scripts = [
    '../src/scripts/reportLegacyClinicalTemplateMappings.ts',
    '../src/scripts/auditLegacyResultTemplateCompatibility.ts',
    '../src/scripts/auditLegacyTemplateResultUsage.ts',
    '../src/scripts/auditLegacyLabDecisionEvidence.ts',
  ];

  it('defaults each report to the 17 December recopy and permits an explicit archive override', () => {
    for (const path of scripts) {
      const source = readScript(path);
      expect(source, path).toContain("?? 'hospitalbooks-recopy-2026-12-17'");
      expect(source, path).toContain("arg.startsWith('--run-key=')");
    }
  });

  it('filters archive rows to the selected completed run instead of combining snapshots', () => {
    for (const path of scripts) {
      const source = readScript(path);
      expect(source, path).toContain('runKey: RUN_KEY');
      expect(source, path).toContain("status: 'completed'");
    }
  });

  it('records the selected archive run key in the two clinical mapping audit reports', () => {
    const mapping = readScript('../src/scripts/reportLegacyClinicalTemplateMappings.ts');
    const compatibility = readScript('../src/scripts/auditLegacyResultTemplateCompatibility.ts');
    expect(mapping).toContain('archiveRunKey: RUN_KEY');
    expect(compatibility).toContain('archiveRunKey: RUN_KEY');
    expect(mapping).toContain('runKey: RUN_KEY, serviceDefinitionRows:');
    expect(compatibility).toContain('runKey: RUN_KEY,');
  });
});
