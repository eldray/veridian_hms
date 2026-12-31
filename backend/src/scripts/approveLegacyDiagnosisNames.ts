import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Records approved legacy-diagnosis-name -> Veridian-diagnosis-name pairs in
 * src/migration/hospitalbooks/legacyDiagnosisNameApprovals.json (commit that file afterwards).
 *
 *   npm run legacy:diagnosis-name-approve -- --csv=tmp/legacy-diagnosis-name-suggestions-<stamp>.csv                 (rows with Y in "approve")
 *   npm run legacy:diagnosis-name-approve -- --csv=<file> --approve-tier=spelling                                    (also approve every "spelling" row)
 *
 * Writes nothing to the database. A row is approved as suggestion1 unless "approve" holds the text of suggestion2/3.
 */
const argValue = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const here = path.dirname(fileURLToPath(import.meta.url));
const approvalsPath = path.resolve(here, '../migration/hospitalbooks/legacyDiagnosisNameApprovals.json');

export function parseCsv(content: string): Array<Record<string, string>> {
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let quoted = false;
  for (let i = 0; i < content.length; i++) {
    const c = content[i];
    if (quoted) { if (c === '"' && content[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && content[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(v => v !== '')) rows.push(row); row = []; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const [header, ...body] = rows;
  return body.map(values => Object.fromEntries(header.map((h, i) => [h, values[i] ?? ''])));
}

async function main() {
  const csv = argValue('csv'); const tier = argValue('approve-tier');
  if (!csv) throw new Error('Supply --csv=<suggestions csv>.');
  const rows = parseCsv(await readFile(path.resolve(process.cwd(), csv), 'utf8'));
  const file = JSON.parse(await readFile(approvalsPath, 'utf8')) as { note?: string; approvals: Array<{ legacyName: string; veridianName: string }> };
  const key = (v: string) => v.normalize('NFKC').trim().toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
  const byLegacy = new Map(file.approvals.map(a => [key(a.legacyName), a] as const));
  let added = 0; let changed = 0;
  for (const r of rows) {
    if (r.tier === 'duplicate_in_veridian') continue; // ambiguous in Veridian itself; never approvable by name
    const mark = (r.approve ?? '').trim();
    const viaTier = tier !== null && r.tier === tier && !/differs on/.test(r.suggestion1Warning ?? '');
    if (!(/^y(es)?$/i.test(mark) || viaTier || [r.suggestion2, r.suggestion3].includes(mark) && mark)) continue;
    const target = /^y(es)?$/i.test(mark) || viaTier ? r.suggestion1 : mark;
    if (!target) continue;
    const existing = byLegacy.get(key(r.legacyName));
    if (existing && existing.veridianName === target) continue;
    if (existing) { existing.veridianName = target; changed++; } else { const entry = { legacyName: r.legacyName, veridianName: target }; file.approvals.push(entry); byLegacy.set(key(r.legacyName), entry); added++; }
  }
  file.approvals.sort((a, b) => a.legacyName.localeCompare(b.legacyName));
  await writeFile(approvalsPath, JSON.stringify(file, null, 2) + '\n', 'utf8');
  console.log(`Approvals file updated: ${added} added, ${changed} changed, ${file.approvals.length} total.`);
  console.log('Commit src/migration/hospitalbooks/legacyDiagnosisNameApprovals.json, then re-run the diagnoses phase (dry run first).');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1; });
