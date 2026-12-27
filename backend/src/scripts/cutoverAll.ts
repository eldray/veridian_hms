import 'dotenv/config';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { assertApplyAllowed } from '../migration/hospitalbooks/targetGuard';
import { CUTOVER_PHASE_ORDER } from '../migration/hospitalbooks/cutoverPhases';

/**
 * One command for the whole HospitalBooks -> Veridian migration.
 *
 *   Rehearsal / preview (archives the old system, then dry-runs the phases that can be previewed on their own):
 *     npm run legacy:cutover-all
 *
 *   The real run (archive, then every phase in order, stopping at the first problem):
 *     npm run legacy:cutover-all -- --apply --confirm-target=<database name> --backed-up
 *
 *   Resume after a stop, reusing the same archive:
 *     npm run legacy:cutover-all -- --apply --confirm-target=<db> --backed-up --run-key=<key> --skip-archive --from=<phase>
 *
 *   Undo everything it imported, in the safe order:
 *     npm run legacy:cutover-all -- --rollback --apply --confirm-target=<db>
 *
 * Other options: --only=patients,wards   --from=<phase>   --close-stale-open-days=30   --payment-mode-map=<moduleId>:<mode>,...
 * Each phase is also still runnable on its own with legacy:cutover. The shared phase registry drives this script;
 * add new phases there and provide matching import and rollback handlers. The historical prescription state and directions repairs
 * run automatically only for their original archive run key, after the prescriptions phase.
 */

const PHASES: string[] = [...CUTOVER_PHASE_ORDER];
// This repair is specific to the already-imported archive whose prescription state was misclassified.
// New archive runs use the corrected mapper and must not be subjected to this historical repair.
const PRESCRIPTION_REPAIR_RUN_KEY = 'hospitalbooks-recopy-2026-12-17';
// Phases whose dry run does not need earlier phases to have been applied first.
const INDEPENDENT_PHASES = new Set(['patients', 'wards']);

const argValue = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const flag = (name: string) => process.argv.includes(`--${name}`);

type StepResult = { step: string; ok: boolean; seconds: number; reconciliation: string[] };
const results: StepResult[] = [];

function run(step: string, script: string, args: string[]): Promise<StepResult> {
  console.log(`\n=== ${step} ===`);
  const started = Date.now();
  const reconciliation: string[] = [];
  return new Promise(resolve => {
    const child = spawn('npm', ['run', script, '--', ...args], { shell: true, stdio: ['inherit', 'pipe', 'inherit'] });
    let buffer = '';
    child.stdout.on('data', (chunk: Buffer) => {
      process.stdout.write(chunk);
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (/^Reconciliation:|^ARCHIVE COMPLETE|^Rolled back|^Created \d+ wards/.test(line)) {
          reconciliation.push(line.trim());
          continue;
        }
        // Preserve the key audit totals emitted by the guarded historical repairs
        // in the master summary, including already-correct/idempotent reruns.
        if (/^\s*"(?:total|eligible|repaired|expectedPrescribed|expectedDispenseDateCleared|unexpectedStatus|unexpectedDispenseDate|linkedDoses|linkedClaims|linkedStockTransactions|archiveRequests|mappedRows|eligibleForCorrection|alreadyCorrect|manuallyChanged|missingSource|missingTarget|changed|alreadyRepairedBeforeApply)"\s*:/.test(line)) {
          reconciliation.push(line.trim());
        }
      }
    });
    child.on('close', code => {
      const result = { step, ok: code === 0, seconds: Math.round((Date.now() - started) / 1000), reconciliation };
      results.push(result);
      resolve(result);
    });
  });
}

async function writeSummary(extra: Record<string, unknown>) {
  const dir = path.resolve(process.cwd(), 'tmp');
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `cutover-all-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  await writeFile(file, JSON.stringify({ ...extra, steps: results }, null, 2), 'utf8');
  console.log(`\nSummary written to ${path.relative(process.cwd(), file)}`);
}

function printSummary() {
  console.log('\n=== SUMMARY ===');
  for (const r of results) {
    console.log(`${r.ok ? 'OK    ' : 'FAILED'}  ${r.step} (${r.seconds}s)`);
    for (const line of r.reconciliation) console.log(`          ${line}`);
  }
}

async function main() {
  const apply = flag('apply');
  const rollback = flag('rollback');
  const only = argValue('only')?.split(',').map(s => s.trim()).filter(Boolean) ?? null;
  const from = argValue('from');
  for (const p of [...(only ?? []), ...(from ? [from] : [])]) if (!PHASES.includes(p)) throw new Error(`Unknown phase "${p}". Phases: ${PHASES.join(', ')}`);

  const target = assertApplyAllowed({ apply, confirmTarget: argValue('confirm-target') });
  if (apply && !rollback && !flag('backed-up')) {
    throw new Error('Add --backed-up to confirm you have taken a backup of the Veridian database first (Settings -> Backup).');
  }

  let phases = PHASES.filter(p => (only ? only.includes(p) : true) && (from ? PHASES.indexOf(p) >= PHASES.indexOf(from) : true));
  const selectedPhases = [...phases];

  if (rollback) {
    console.log(`Rollback of imported phases on database "${target}" (${apply ? 'APPLY' : 'dry run'})`);
    for (const phase of [...phases].reverse()) {
      const r = await run(`rollback ${phase}`, 'legacy:cutover-rollback', [`--phase=${phase}`, ...(apply ? ['--apply', `--confirm-target=${target}`] : [])]);
      if (!r.ok) break;
    }
    printSummary();
    await writeSummary({ mode: 'rollback', apply, target });
    process.exitCode = results.every(r => r.ok) ? 0 : 1;
    return;
  }

  const database = process.env.LEGACY_SQLSERVER_DATABASE;
  if (!database) throw new Error('Missing LEGACY_SQLSERVER_DATABASE in .env');
  const skipArchive = flag('skip-archive');
  const runKey = argValue('run-key') ?? `hospitalbooks-cutover-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  if (skipArchive && !argValue('run-key')) throw new Error('--skip-archive needs --run-key=<existing archive key>');
  console.log(`Migration ${apply ? 'APPLY' : 'preview'}: legacy database ${database} -> Veridian database "${target}". Archive run key: ${runKey}`);

  if (!skipArchive) {
    const archived = await run('archive old system (read-only on the old server)', 'legacy:archive', ['--execute', `--run-key=${runKey}`]);
    if (!archived.ok) { printSummary(); await writeSummary({ mode: 'migrate', apply, target, runKey }); process.exitCode = 1; return; }
  }

  if (!apply) {
    phases = phases.filter(p => INDEPENDENT_PHASES.has(p));
    console.log(`\nPreview mode: only ${phases.join(' and ')} can be previewed before earlier phases are applied. Use --apply to run everything.`);
  }

  const extra: string[] = [];
  const stale = argValue('close-stale-open-days');
  const modeMap = argValue('payment-mode-map');
  for (const phase of phases) {
    const args = [`--phase=${phase}`, `--run-key=${runKey}`];
    if (phase === 'attendances') {
      if (stale) args.push(`--close-stale-open-days=${stale}`);
      if (modeMap) args.push(`--payment-mode-map=${modeMap}`);
    }
    if (apply) args.push('--apply', `--confirm-target=${target}`);
    args.push(...extra);
    const r = await run(`${apply ? 'apply' : 'preview'} ${phase}`, 'legacy:cutover', args);
    if (!r.ok) {
      printSummary();
      console.log(`\nStopped at "${phase}". Fix the problem, then resume with:\n  npm run legacy:cutover-all -- ${apply ? `--apply --confirm-target=${target} --backed-up ` : ''}--run-key=${runKey} --skip-archive --from=${phase}`);
      await writeSummary({ mode: 'migrate', apply, target, runKey });
      process.exitCode = 1;
      return;
    }
  }
  // Repair the known historical prescription import only. Both repair scripts are
  // dry-run by default and idempotent; --apply is passed only when this whole
  // cutover was explicitly invoked with --apply and the backup/target guards passed.
  if (selectedPhases.includes('prescriptions') && runKey === PRESCRIPTION_REPAIR_RUN_KEY) {
    const repairArgs = apply ? ['--apply', `--confirm-target=${target}`] : [];
    const repaired = await run(
      `${apply ? 'apply' : 'preview'} historical prescription dispensing-state repair`,
      'legacy:prescriptions-repair',
      repairArgs,
    );
    if (!repaired.ok) {
      printSummary();
      await writeSummary({ mode: 'migrate', apply, target, runKey });
      process.exitCode = 1;
      return;
    }
  }
  if (selectedPhases.includes('prescriptions') && runKey === PRESCRIPTION_REPAIR_RUN_KEY) {
    const repairArgs = [`--run-key=${runKey}`, ...(apply ? ['--apply', `--confirm-target=${target}`, '--backed-up'] : [])];
    const repaired = await run(
      `${apply ? 'apply' : 'preview'} historical prescription directions repair`,
      'legacy:prescriptions-directions-repair',
      repairArgs,
    );
    if (!repaired.ok) {
      printSummary();
      await writeSummary({ mode: 'migrate', apply, target, runKey });
      process.exitCode = 1;
      return;
    }
  }

  printSummary();
  await writeSummary({ mode: 'migrate', apply, target, runKey });
  console.log(apply ? '\nMigration finished. Check the Reconciliation lines above, then open a few patients in the app.' : '\nPreview finished. Nothing was written to Veridian (the archive copy is the only thing stored).');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
