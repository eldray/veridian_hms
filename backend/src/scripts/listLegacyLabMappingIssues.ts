import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

type AnyRecord = Record<string, any>;

function record(value: unknown): AnyRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as AnyRecord : {};
}

async function main() {
  const inputPath = resolve(process.cwd(), process.argv[2] ?? 'tmp/legacy-clinical-template-mapping-review.json');
  const report = JSON.parse(await readFile(inputPath, 'utf8')) as AnyRecord;
  if (!Array.isArray(report.services)) throw new Error('Run report:legacy-clinical-mapping first; input report has no services array.');

  // Exclude only services already identified as non-laboratory or retired.
  // No mapping decisions are made here: this is an inventory for administrator review.
  const labs = report.services.flatMap((raw: unknown) => {
    const service = record(raw);
    const legacy = record(service.legacyService);
    if (service.assessment === 'non_lab_service' || service.assessment === 'retired_legacy_service') return [];
    const mapping = record(legacy.mapping);
    if (service.assessment === 'approved_mapping' && mapping.status === 'mapped') return [];
    const target = record(service.currentTarget);
    const templates = Array.isArray(legacy.legacyComponents) ? legacy.legacyComponents : [];
    const issues: string[] = [];
    if (!mapping.targetServiceCatalogId) issues.push('No target mapping');
    if (mapping.status !== 'mapped') issues.push(mapping.status === 'review' ? 'Mapping marked for review' : 'Mapping not approved');
    if (!templates.length) issues.push('No result-template components found');
    if (mapping.targetServiceCatalogId && !Object.keys(target).length) issues.push('Mapped target not resolved');
    if (templates.some((item: AnyRecord) => !item.unit)) issues.push('One or more template components have no unit');
    if (templates.some((item: AnyRecord) => !item.normalRange)) issues.push('One or more template components have no reference range');
    if (service.assessment === 'unmapped_with_result_components') issues.push('Legacy template exists but no mapping');
    if (service.assessment === 'unmapped_without_result_components') issues.push('No legacy result template found');
    return [{
      id: legacy.id,
      code: legacy.code ?? '',
      name: legacy.description ?? '',
      transactions: Number(legacy.transactionCount ?? 0),
      assessment: service.assessment,
      mappingStatus: mapping.status ?? 'no_mapping_record',
      targetCode: target.code ?? null,
      targetName: target.name ?? null,
      issueFlags: [...new Set(issues)],
      templates: templates.map((item: AnyRecord) => ({
        templateId: item.templateId,
        component: item.label,
        fieldType: item.fieldType ?? null,
        unit: item.unit ?? null,
        normalRange: item.normalRange ?? null,
        options: Array.isArray(item.options) ? item.options : [],
      })),
      bestCandidates: (Array.isArray(service.candidateTargets) ? service.candidateTargets : []).slice(0, 3).map((candidate: AnyRecord) => ({
        code: candidate.target?.code ?? null,
        name: candidate.target?.name ?? null,
        specimen: candidate.target?.specimenType ?? null,
        coveragePercent: candidate.coveragePercent ?? null,
      })),
    }];
  }).sort((a: AnyRecord, b: AnyRecord) => b.transactions - a.transactions || a.id - b.id);

  const lines: string[] = [
    'LEGACY LAB MAPPING ERROR LIST',
    'Inventory only. No mappings are proposed or changed.',
    '',
    'PART 1 — LAB SERVICES WITH ISSUES',
    `Total services listed: ${labs.length}`,
    '',
  ];
  for (const lab of labs) {
    lines.push(
      `ID ${lab.id} | ${lab.code} | ${lab.name} | Transactions: ${lab.transactions}`,
      `  Mapping: ${lab.mappingStatus} | Current target: ${lab.targetCode ?? 'NONE'} ${lab.targetName ?? ''}`,
      `  Issues: ${lab.issueFlags.join('; ') || 'Needs administrator review'}`,
      '',
    );
  }
  lines.push('PART 2 — RESULT TEMPLATE COMPONENTS', '');
  for (const lab of labs) {
    lines.push(`ID ${lab.id} | ${lab.code} | ${lab.name}`);
    if (!lab.templates.length) lines.push('  No result-template components found.');
    for (const template of lab.templates) {
      lines.push(
        `  Template ${template.templateId}: ${template.component}`,
        `    Type: ${template.fieldType ?? 'not recorded'} | Unit: ${template.unit ?? 'not recorded'} | Normal range: ${template.normalRange ?? 'not recorded'}`,
        `    Options: ${template.options.length ? template.options.join(', ') : 'none recorded'}`,
      );
    }
    lines.push('');
  }

  const outDir = resolve(process.cwd(), 'tmp');
  await mkdir(outDir, { recursive: true });
  const jsonPath = resolve(outDir, 'legacy-lab-mapping-issues-and-templates.json');
  const textPath = resolve(outDir, 'legacy-lab-mapping-issues-and-templates.txt');
  await writeFile(jsonPath, JSON.stringify({
    generatedAt: new Date().toISOString(),
    sourceReport: inputPath,
    readOnly: true,
    note: 'Inventory for administrator-directed mapping. Candidate suggestions are not approvals. No database records changed.',
    serviceCount: labs.length,
    labs,
  }, null, 2) + '\n', 'utf8');
  await writeFile(textPath, lines.join('\n') + '\n', 'utf8');

  console.log('LEGACY LAB ISSUE AND RESULT TEMPLATE LIST (READ ONLY)');
  console.log(JSON.stringify({
    serviceCount: labs.length,
    servicesWithNoTarget: labs.filter(lab => !lab.targetCode).length,
    servicesWithNoTemplateComponents: labs.filter(lab => !lab.templates.length).length,
    totalTemplateComponents: labs.reduce((sum, lab) => sum + lab.templates.length, 0),
    textPath,
    jsonPath,
  }, null, 2));
  console.log('No database records were changed.');
}

main().catch(error => {
  console.error('Legacy lab issue list failed:', error);
  process.exitCode = 1;
});
