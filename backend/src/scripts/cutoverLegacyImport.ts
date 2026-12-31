import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { initCounterService } from '../services/CounterService';
import { ArchiveReader } from '../migration/hospitalbooks/archiveLoader';
import { buildLookups } from '../migration/hospitalbooks/patientMapper';
import { planPatients } from '../migration/hospitalbooks/patientPlanner';
import { assertApplyAllowed } from '../migration/hospitalbooks/targetGuard';
import { buildAttendanceLookups, PaymentModeValue } from '../migration/hospitalbooks/attendanceMapper';
import { planAttendances } from '../migration/hospitalbooks/attendancePlanner';
import { planWards } from '../migration/hospitalbooks/wardMapper';
import { APPROVED_LEGACY_VITAL_IDS, classifyVital, planVitals } from '../migration/hospitalbooks/vitalsMapper';
import { buildMedicationLookups, normalizeName, planMedications } from '../migration/hospitalbooks/medicationMapper';
import { planNotes } from '../migration/hospitalbooks/notesMapper';
import { planDiagnoses } from '../migration/hospitalbooks/diagnosisMapper';
import { planAdmissions, ImportedInpatientVisit } from '../migration/hospitalbooks/admissionMapper';
import { resolveDefaultPassword } from '../migration/hospitalbooks/defaultPassword';
import { planLabServices, LabTarget } from '../migration/hospitalbooks/labServiceMapper';
import { chunkValues, planGlucoseLabs } from '../migration/hospitalbooks/glucoseLabMapper';
import { CUTOVER_PHASE_ORDER } from '../migration/hospitalbooks/cutoverPhases';
import { dateOf, extractLegacyUsernames, field, text } from '../migration/hospitalbooks/legacyRow';
import { LEGACY_MANUAL_USER_ROLES } from '../migration/hospitalbooks/legacyUserRoleMap';

/**
 * Cutover import from the HospitalBooks archive into Veridian, one phase at a time.
 *
 *   npm run legacy:cutover -- --phase=patients --run-key=<archive run>            (dry run, writes nothing)
 *   npm run legacy:cutover -- --phase=patients --run-key=<run> --apply --confirm-target=<database name>
 *
 * Safe to rerun: legacy rows already in legacy_entity_map are skipped. Existing Veridian records are never overwritten.
 * Run against a TEST copy first; never rehearse against the live hospital database.
 */

const prisma = new PrismaClient();
const argValue = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const BATCH = 500;

/**
 * Keep PostgreSQL IN clauses below its 32,767 bind-parameter ceiling.
 * Deduplicate IDs before querying and preserve every returned row.
 */
async function findManyByIdBatches<T>(
  ids: string[],
  findBatch: (batch: string[]) => Promise<T[]>,
): Promise<T[]> {
  const uniqueIds = [...new Set(ids)];
  const rows: T[] = [];
  for (let i = 0; i < uniqueIds.length; i += BATCH) {
    rows.push(...await findBatch(uniqueIds.slice(i, i + BATCH)));
  }
  return rows;
}

async function runPatients(reader: ArchiveReader, runKey: string, apply: boolean) {
  const [patients, cards, otherInfo] = await Promise.all([
    reader.load('Patients'), reader.load('Patient_Cards'), reader.load('Patient_Other_Info', { optional: true }),
  ]);
  const lookupNames = ['Marital_Status', 'Occupation', 'Education_Level', 'Blood_Groups', 'Titles', 'Patient_Status', 'Payment_Modes', 'Relations'];
  const lookupTables: Record<string, any[]> = {};
  for (const name of lookupNames) lookupTables[name] = await reader.load(name, { optional: true });

  const mapped = await prisma.legacyEntityMap.findMany({
    where: { sourceSystem: 'hospitalbooks', sourceTable: 'Patients' },
    select: { sourceKey: true, targetId: true },
  });
  const existing = await prisma.patient.findMany({ select: { folderNumber: true } });
  const counters = await initCounterService(prisma);

  const legacyUsers = await loadLegacyUserMap(apply);
  const systemUserId = await ensureSystemUser(apply);
  const plan = planPatients({
    patients, cards, otherInfo,
    lookups: buildLookups(lookupTables),
    alreadyMapped: new Map(mapped.map(m => [m.sourceKey, m.targetId])),
    existingFolders: new Set(existing.map(p => p.folderNumber)),
    legacyUsers, systemUserId,
    now: new Date(),
    newId: () => randomUUID(),
    nextFolderNumber: () => counters.nextPatientNumber(),
  });

  console.log('Patients phase plan');
  console.log(JSON.stringify(plan.summary, null, 2));

  const outDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const reportPath = path.join(outDir, `cutover-patients-${apply ? 'apply' : 'dryrun'}-${stamp}.json`);
  // The report holds legacy ids and issue codes only, never names or contact details.
  await writeFile(reportPath, JSON.stringify({
    runKey, apply, summary: plan.summary,
    conflicts: plan.items.filter(i => i.action === 'conflict').map(i => ({ legacyPatientId: i.sourceKey, issues: i.issues })),
    errors: plan.items.filter(i => i.action === 'error').map(i => ({ legacyPatientId: i.sourceKey, issues: i.issues })),
    flagged: plan.items.filter(i => i.action === 'create' && i.issues.length).map(i => ({ legacyPatientId: i.sourceKey, issues: i.issues })),
  }, null, 2), 'utf8');
  console.log(`Report: ${path.relative(process.cwd(), reportPath)}`);

  if (!apply) {
    console.log('Dry run only. Nothing was written.');
    return;
  }

  const toCreate = plan.items.filter(i => i.action === 'create' && i.data && i.targetId);
  let created = 0;
  for (let i = 0; i < toCreate.length; i += BATCH) {
    const chunk = toCreate.slice(i, i + BATCH);
    await prisma.$transaction([
      prisma.patient.createMany({
        data: chunk.map(item => ({ id: item.targetId!, ...item.data!, insuranceDetails: item.data!.insuranceDetails as any, additionalInfo: item.data!.additionalInfo as any })),
      }),
      prisma.legacyEntityMap.createMany({
        data: chunk.map(item => ({ sourceTable: 'Patients', sourceKey: item.sourceKey, targetModel: 'Patient', targetId: item.targetId!, runKey })),
      }),
    ]);
    created += chunk.length;
    console.log(`Created ${created} / ${toCreate.length}`);
  }

  const mappedAfter = await prisma.legacyEntityMap.count({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'Patients' } });
  console.log(`Reconciliation: ${plan.summary.sourceRows} legacy patients; ${mappedAfter} mapped; ${plan.summary.conflicts} conflicts and ${plan.summary.errors} errors need review.`);
}


/**
 * Create the legacy Medisys accounts before any operational rows are imported.
 * Exact usernames are preserved. Existing exact matches are linked but never changed;
 * case-only or ambiguous matches are reported, never merged.
 */
async function runUsers(reader: ArchiveReader, runKey: string, apply: boolean) {
  const menuRows = await reader.load('App_Menu_Users');
  const defaults = await reader.load('User_Defaults', { optional: true });
  const roleRows = await reader.load('UserRolesTable', { optional: true });
  const roleLabels = new Map<string, string>();
  for (const row of roleRows) {
    const id = text(field(row, 'RoleID', 'Role_Id'));
    const label = text(field(row, 'Description', 'RoleName', 'Name'));
    if (id && label) roleLabels.set(id, label);
  }
  const defaultsByUser = new Map<string, Set<string>>();
  for (const row of defaults) {
    const username = text(field(row, 'SysUser_Name', 'Sys_User_Name', 'UserName', 'Username'));
    const roleId = text(field(row, 'RoleID', 'Role_Id'));
    if (!username || !roleId) continue;
    const key = username.trim().toLowerCase();
    const roles = defaultsByUser.get(key) ?? new Set<string>();
    roles.add(roleLabels.get(roleId) ?? '');
    defaultsByUser.set(key, roles);
  }
  const usernames = extractLegacyUsernames(menuRows);
  if (usernames.length === 0) {
    throw new Error(`App_Menu_Users contains ${menuRows.length} rows but no usernames were found. Expected SysUser_Name (or a supported username column); refusing to continue with an empty staff-account phase.`);
  }
  const existingMaps = await prisma.legacyEntityMap.findMany({
    where: { sourceSystem: 'hospitalbooks', sourceTable: 'App_Menu_Users' },
    select: { sourceKey: true, targetId: true },
  });
  const mapped = new Map(existingMaps.map(row => [row.sourceKey, row.targetId]));
  const targetUsers = await prisma.user.findMany({ select: { id: true, username: true, role: true, isActive: true } });
  const exactTarget = new Map(targetUsers.map(user => [user.username, user]));
  const normalizedTargets = new Map<string, string[]>();
  for (const user of targetUsers) {
    const key = user.username.trim().toLowerCase();
    normalizedTargets.set(key, [...(normalizedTargets.get(key) ?? []), user.username]);
  }
  const validRoles = new Set((await prisma.role.findMany({ select: { name: true } })).map(role => role.name));
  const roleFor = (username: string) => {
    const key = username.trim().toLowerCase();
    const manual = LEGACY_MANUAL_USER_ROLES[key];
    if (manual) return manual;
    const sourceRoles = [...(defaultsByUser.get(key) ?? new Set<string>())].filter(Boolean);
    const distinct = [...new Set(sourceRoles.map(value => {
      const normalized = value.trim().toLowerCase().replace(/[^a-z]/g, '');
      if (normalized === 'clearingofficer' || normalized === 'systemadmin') return 'admin';
      if (normalized === 'widwife' || normalized === 'midwife') return 'midwife';
      if (normalized === 'doctor') return 'doctor';
      if (normalized === 'nurse') return 'nurse';
      if (normalized === 'labtechnician' || normalized === 'labtech') return 'lab_tech';
      if (normalized === 'pharmacist') return 'pharmacist';
      if (normalized === 'accounts' || normalized === 'accountant') return 'accounts';
      if (normalized === 'records' || normalized === 'recordsofficer') return 'records';
      return 'records';
    }))];
    return distinct.length === 1 ? distinct[0] : 'records';
  };

  const planned = usernames.map(username => {
    const existingMap = mapped.get(username);
    const exact = exactTarget.get(username);
    const normalized = normalizedTargets.get(username.toLowerCase()) ?? [];
    const systemAccount = /^(nt authority\\|nt service\\)/i.test(username);
    const role = roleFor(username);
    const sourceRoleEvidence = [...(defaultsByUser.get(username.trim().toLowerCase()) ?? new Set<string>())].filter(Boolean);
    const roleConflict = !LEGACY_MANUAL_USER_ROLES[username.trim().toLowerCase()] && new Set(sourceRoleEvidence.map(value => value.trim().toLowerCase())).size > 1;
    const issues: string[] = [];
    if (roleConflict) issues.push('conflicting_legacy_role_evidence');
    if (systemAccount) issues.push('system_account_excluded');
    else if (existingMap && !targetUsers.some(user => user.id === existingMap)) issues.push('stale_user_crosswalk');
    else if (normalized.length && !exact) issues.push('case_variant_target_conflict');
    else if (exact && existingMap && existingMap !== exact.id) issues.push('crosswalk_target_mismatch');
    else if (exact && !exact.isActive) issues.push('existing_target_account_inactive');
    else if (exact && exact.role !== role) issues.push('existing_target_role_differs');
    else if (!validRoles.has(role)) issues.push('target_role_not_seeded');
    return { username, role, targetId: existingMap ?? exact?.id ?? null, action: systemAccount ? 'excluded' as const : issues.length ? 'review' as const : existingMap || exact ? 'link' as const : 'create' as const, issues, sourceRoleEvidence, manualRole: LEGACY_MANUAL_USER_ROLES[username.trim().toLowerCase()] ?? null };
  });
  const summary = {
    sourceMenuRows: menuRows.length,
    distinctUsernames: usernames.length,
    create: planned.filter(item => item.action === 'create').length,
    linkExistingExact: planned.filter(item => item.action === 'link').length,
    alreadyMapped: planned.filter(item => mapped.has(item.username)).length,
    excludedSystemAccounts: planned.filter(item => item.action === 'excluded').length,
    review: planned.filter(item => item.action === 'review').length,
    roleCounts: Object.fromEntries([...new Set(planned.map(item => item.role))].sort().map(role => [role, planned.filter(item => item.role === role && item.action !== 'excluded').length])),
  };
  console.log('Legacy users phase plan');
  console.log(JSON.stringify(summary, null, 2));
  await writeReport('users', apply, {
    runKey, apply, summary,
    // Include the complete account-level plan so reviewers can validate every proposed identity,
    // role source and existing-account crosswalk before authorizing any writes.
    accounts: planned.filter(item => item.action !== 'excluded').map(item => ({
      username: item.username,
      role: item.role,
      action: item.action,
      targetId: item.targetId,
      sourceRoleEvidence: item.sourceRoleEvidence,
      manualRole: item.manualRole,
      issues: item.issues,
    })),
    review: planned.filter(item => item.action === 'review').map(item => ({ username: item.username, issues: item.issues })),
    excluded: planned.filter(item => item.action === 'excluded').map(item => item.username),
    rolePolicy: 'Reviewed manual role decisions take precedence; legacy Clearing Officer maps to Veridian admin (System Admin); Wid-Wife maps to midwife; unknown role evidence receives restricted records role; conflicting role evidence stops for review.',
    passwordPolicy: 'No legacy password material is read or copied. New accounts receive the temporary default password (flagged to be changed at first sign-in) when one is supplied; otherwise a random unusable password hash and a reset by an administrator.',
  });
  if (!apply) { console.log('Dry run only. Nothing was written.'); return; }
  if (summary.review) throw new Error(`Users phase has ${summary.review} identity/role conflicts. Resolve them before applying; no user rows were written.`);

  const defaultPassword = resolveDefaultPassword();
  console.log(defaultPassword ? 'New staff accounts will use the temporary default password and must change it at first sign-in.' : 'No default password given: new staff accounts stay locked until an administrator resets them.');
  let created = 0;
  let linked = 0;
  for (const item of planned.filter(item => item.action === 'create' || item.action === 'link')) {
    const targetId = item.targetId ?? randomUUID();
    const password = item.action === 'create'
      ? await bcrypt.hash(defaultPassword ?? randomBytes(48).toString('hex'), 12)
      : null;
    await prisma.$transaction(async tx => {
      if (item.action === 'create') {
        await tx.user.create({
          data: {
            id: targetId,
            username: item.username,
            fullName: item.username,
            password: password!,
            role: item.role as any,
            roles: { connect: { name: item.role } },
            isActive: true,
            mustChangePassword: defaultPassword !== null,
          },
        });
        created++;
      } else {
        linked++;
      }
      if (!mapped.has(item.username)) {
        await tx.legacyEntityMap.create({
          data: {
            sourceSystem: 'hospitalbooks',
            sourceTable: 'App_Menu_Users',
            sourceKey: item.username,
            targetModel: item.action === 'create' ? 'User' : 'UserExisting',
            targetId,
            runKey,
          },
        });
      }
    });
  }
  console.log(`Reconciliation: ${created} legacy staff accounts created, ${linked} exact existing accounts linked, ${summary.excludedSystemAccounts} system accounts excluded.`);
}

const SYSTEM_USERNAME = 'legacy-import';
const PAYMENT_MODES = ['cash', 'nhis', 'private_insurance', 'corporate'];

/** One inactive account that owns every imported record. It cannot log in (no usable password). */
async function ensureSystemUser(apply: boolean): Promise<string> {
  const found = await prisma.user.findUnique({ where: { username: SYSTEM_USERNAME }, select: { id: true } });
  if (found) return found.id;
  if (!apply) return 'dry-run-system-user';
  const user = await prisma.user.create({
    data: { username: SYSTEM_USERNAME, password: `!disabled-${randomUUID()}`, fullName: 'Legacy import (HospitalBooks)', role: 'admin', isActive: false },
    select: { id: true },
  });
  return user.id;
}

function parsePaymentModeOverrides(): Record<string, PaymentModeValue> {
  const raw = argValue('payment-mode-map');
  const result: Record<string, PaymentModeValue> = {};
  if (!raw) return result;
  for (const pair of raw.split(',')) {
    const [id, mode] = pair.split(':').map(v => v.trim());
    if (!id || !PAYMENT_MODES.includes(mode)) throw new Error(`Bad --payment-mode-map entry "${pair}". Use <billingModuleId>:<${PAYMENT_MODES.join('|')}>`);
    result[id] = mode as PaymentModeValue;
  }
  return result;
}

function parseStaleDays(): number | null {
  const raw = argValue('close-stale-open-days');
  if (raw === null) return null;
  const days = Number(raw);
  if (!Number.isInteger(days) || days < 1) throw new Error('--close-stale-open-days must be a whole number of days, for example 30');
  return days;
}

async function runAttendances(reader: ArchiveReader, runKey: string, apply: boolean) {
  const attendances = await reader.load('Attendance');
  const lookupTables: Record<string, any[]> = {};
  for (const name of ['Attendance_Status', 'Attendance_Types', 'Outcome', 'OPD_IPD', 'Billing_Modules']) lookupTables[name] = await reader.load(name, { optional: true });

  const patientMapRows = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'Patients' }, select: { sourceKey: true, targetId: true } });
  const mappedRows = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'Attendance' }, select: { sourceKey: true, targetId: true } });
  if (!patientMapRows.length) throw new Error('No imported patients found. Run --phase=patients first.');
  const systemUserId = await ensureSystemUser(apply);
  const legacyUsers = await loadLegacyUserMap(apply);
  const counters = await initCounterService(prisma);

  const plan = planAttendances({
    attendances,
    lookups: buildAttendanceLookups(lookupTables),
    patientMap: new Map(patientMapRows.map(m => [m.sourceKey, m.targetId])),
    alreadyMapped: new Map(mappedRows.map(m => [m.sourceKey, m.targetId])),
    systemUserId, legacyUsers,
    now: new Date(),
    newId: () => randomUUID(),
    nextAttendanceNumber: () => counters.nextAttendanceNumber(),
    paymentModeOverrides: parsePaymentModeOverrides(),
    closeStaleOpenAfterDays: parseStaleDays(),
  });

  console.log('Attendances phase plan');
  console.log(JSON.stringify({ ...plan.summary, decodeTable: undefined }, null, 2));
  console.log('Decode table (confirm before applying; override a payment mode with --payment-mode-map=<moduleId>:<mode>):');
  for (const [line, n] of Object.entries(plan.summary.decodeTable).sort()) console.log(`  ${String(n).padStart(6)}  ${line}`);

  const outDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const reportPath = path.join(outDir, `cutover-attendances-${apply ? 'apply' : 'dryrun'}-${stamp}.json`);
  await writeFile(reportPath, JSON.stringify({
    runKey, apply, summary: plan.summary,
    errors: plan.items.filter(i => i.action === 'error').map(i => ({ legacyAttendanceId: i.sourceKey, issues: i.issues })),
    flagged: plan.items.filter(i => i.action === 'create' && i.issues.some(x => x !== 'open_attendance' && x !== 'stale_open_closed')).map(i => ({ legacyAttendanceId: i.sourceKey, issues: i.issues })),
  }, null, 2), 'utf8');
  console.log(`Report: ${path.relative(process.cwd(), reportPath)}`);

  if (!apply) { console.log('Dry run only. Nothing was written.'); return; }

  const toCreate = plan.items.filter(i => i.action === 'create' && i.data && i.targetId);
  let created = 0;
  for (let i = 0; i < toCreate.length; i += BATCH) {
    const chunk = toCreate.slice(i, i + BATCH);
    await prisma.$transaction([
      prisma.attendance.createMany({ data: chunk.map(item => ({ id: item.targetId!, ...item.data!, clinicalNotes: item.data!.clinicalNotes as any })) }),
      prisma.legacyEntityMap.createMany({ data: chunk.map(item => ({ sourceTable: 'Attendance', sourceKey: item.sourceKey, targetModel: 'Attendance', targetId: item.targetId!, runKey })) }),
    ]);
    created += chunk.length;
    console.log(`Created ${created} / ${toCreate.length}`);
  }
  const mappedAfter = await prisma.legacyEntityMap.count({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'Attendance' } });
  console.log(`Reconciliation: ${plan.summary.sourceRows} legacy attendances; ${mappedAfter} mapped; ${plan.summary.errors} errors need review.`);
}

async function writeReport(name: string, apply: boolean, body: unknown) {
  const outDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const reportPath = path.join(outDir, `cutover-${name}-${apply ? 'apply' : 'dryrun'}-${stamp}.json`);
  await writeFile(reportPath, JSON.stringify(body, null, 2), 'utf8');
  console.log(`Report: ${path.relative(process.cwd(), reportPath)}`);
}


async function loadLegacyUserMap(required: boolean): Promise<Map<string, string>> {
  const rows = await prisma.legacyEntityMap.findMany({
    where: { sourceSystem: 'hospitalbooks', sourceTable: 'App_Menu_Users', targetModel: { in: ['User', 'UserExisting'] } },
    select: { sourceKey: true, targetId: true },
  });
  if (required && !rows.length) throw new Error('No legacy staff crosswalk found. Apply --phase=users before importing operational records.');
  return new Map(rows.map(row => [row.sourceKey.trim().toLowerCase(), row.targetId]));
}

async function mapRows(sourceTable: string) {
  const rows = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable }, select: { sourceKey: true, targetId: true } });
  return new Map(rows.map(r => [r.sourceKey, r.targetId]));
}

/** Wards and beds. A ward already in Veridian with the same name is reused, never changed or duplicated. */
async function runWards(reader: ArchiveReader, runKey: string, apply: boolean) {
  const wards = await reader.load('wards');
  const beds = await reader.load('WardBedsTable', { optional: true });
  const existingWards = await prisma.ward.findMany({ select: { id: true, wardName: true } });
  const existingBeds = await prisma.bed.findMany({ select: { wardId: true, bedNumber: true } });
  const plan = planWards({
    wards, beds, existingWards, existingBeds,
    alreadyMappedWards: await mapRows('wards'), alreadyMappedBeds: await mapRows('WardBedsTable'),
    now: new Date(), newId: () => randomUUID(),
  });
  console.log('Wards phase plan');
  console.log(JSON.stringify(plan.summary, null, 2));
  for (const w of plan.wards) console.log(`  ward ${w.sourceKey} "${w.legacyName ?? ''}": ${w.action}${w.data ? ` -> "${w.data.wardName}" (${w.data.wardType}, ${w.data.totalBeds} beds, GHS ${w.data.dailyCashRate}/day)` : ''}${w.issues.length ? ` [${w.issues.join(', ')}]` : ''}`);
  await writeReport('wards', apply, { runKey, apply, summary: plan.summary, wards: plan.wards.map(w => ({ legacyWardId: w.sourceKey, action: w.action, name: w.legacyName, issues: w.issues, legacySettings: w.legacy })), errors: plan.beds.filter(b => b.action === 'error') });
  if (!apply) { console.log('Dry run only. Nothing was written.'); return; }

  const createWards = plan.wards.filter(w => w.action === 'create');
  const matchedWards = plan.wards.filter(w => w.action === 'matched_existing');
  await prisma.$transaction([
    prisma.ward.createMany({ data: createWards.map(w => ({ id: w.targetId!, ...w.data! })) }),
    prisma.legacyEntityMap.createMany({ data: [
      ...createWards.map(w => ({ sourceTable: 'wards', sourceKey: w.sourceKey, targetModel: 'Ward', targetId: w.targetId!, runKey })),
      ...matchedWards.map(w => ({ sourceTable: 'wards', sourceKey: w.sourceKey, targetModel: 'WardExisting', targetId: w.targetId!, runKey })),
    ] }),
  ]);
  const createBeds = plan.beds.filter(b => b.action === 'create');
  await prisma.$transaction([
    prisma.bed.createMany({ data: createBeds.map(b => ({ id: b.targetId!, wardId: b.wardTargetId!, bedNumber: b.bedNumber })) }),
    prisma.legacyEntityMap.createMany({ data: createBeds.map(b => ({ sourceTable: 'WardBedsTable', sourceKey: b.sourceKey, targetModel: 'Bed', targetId: b.targetId!, runKey })) }),
  ]);
  console.log(`Created ${createWards.length} wards and ${createBeds.length} beds; reused ${matchedWards.length} existing wards.`);
  console.log(`Reconciliation: ${plan.summary.legacyWards} legacy wards, ${plan.summary.legacyBeds} legacy beds; ${plan.summary.errors} errors need review.`);
}

/** One admission for every imported inpatient visit; open stays get their ward and bed and mark the bed occupied. */
async function runAdmissions(_reader: ArchiveReader, runKey: string, apply: boolean) {
  const attendanceRows = await mapRows('Attendance');
  const attendanceMap = new Map([...attendanceRows].filter((entry): entry is [string, string] => entry[1] !== null));
  if (!attendanceMap.size) throw new Error('No imported attendances found. Run --phase=attendances first.');
  const rows = await findManyByIdBatches(
    [...attendanceMap.values()],
    batch => prisma.attendance.findMany({
      where: { encounterCategory: 'ipd', id: { in: batch } },
      select: { id: true, attendanceNumber: true, dateTime: true, finalizedAt: true, createdAt: true, status: true, attendanceType: true, clinicalNotes: true },
    }),
  );
  const visits: ImportedInpatientVisit[] = rows.map(r => {
    const legacy = ((r.clinicalNotes as any)?.legacy ?? {}) as Record<string, any>;
    return {
      id: r.id, legacyAttendanceId: String(legacy.attendanceId ?? ''), attendanceNumber: r.attendanceNumber, dateTime: r.dateTime, finalizedAt: r.finalizedAt, createdAt: r.createdAt,
      status: r.status, attendanceType: r.attendanceType, legacyWardId: legacy.wardId ?? null, legacyBedId: legacy.bedId ?? null, legacyOutcome: legacy.outcome ?? null,
    };
  }).filter(v => v.legacyAttendanceId);
  const plan = planAdmissions({
    visits, alreadyMapped: await mapRows('Admissions'),
    wardMap: await mapRows('wards'), bedMap: await mapRows('WardBedsTable'), newId: () => randomUUID(),
  });
  const stayCounts: Record<string, number> = {};
  for (const v of visits) { const k = v.legacyWardId ?? 'none'; stayCounts[k] = (stayCounts[k] || 0) + 1; }
  console.log('Admissions phase plan');
  console.log(JSON.stringify(plan.summary, null, 2));
  console.log(`Inpatient stays per legacy ward id: ${JSON.stringify(stayCounts)}`);
  await writeReport('admissions', apply, {
    runKey, apply, summary: plan.summary, staysPerLegacyWard: stayCounts,
    flagged: plan.items.filter(i => i.action === 'create' && i.issues.length).map(i => ({ legacyAttendanceId: i.sourceKey, openStay: !i.admission!.dischargeDate, issues: i.issues })),
  });
  if (!apply) { console.log('Dry run only. Nothing was written.'); return; }

  const toCreate = plan.items.filter(i => i.action === 'create' && i.admission);
  let created = 0;
  for (let i = 0; i < toCreate.length; i += BATCH) {
    const chunk = toCreate.slice(i, i + BATCH);
    await prisma.$transaction([
      prisma.admission.createMany({ data: chunk.map(c => ({ id: c.targetId!, ...c.admission! })) }),
      prisma.legacyEntityMap.createMany({ data: chunk.map(c => ({ sourceTable: 'Admissions', sourceKey: c.sourceKey, targetModel: 'Admission', targetId: c.targetId!, runKey })) }),
    ]);
    created += chunk.length;
    console.log(`Created ${created} / ${toCreate.length}`);
  }
  // Attach ward (all stays) and bed (open stays) to the visits: one update per distinct ward/bed pair.
  const groups = new Map<string, { wardId: string | null; bedId: string | null; ids: string[] }>();
  for (const c of toCreate) {
    if (!c.wardId && !c.bedId) continue;
    const key = `${c.wardId}|${c.bedId}`;
    const g = groups.get(key) ?? { wardId: c.wardId, bedId: c.bedId, ids: [] };
    g.ids.push(c.attendanceId);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    for (let i = 0; i < g.ids.length; i += BATCH) {
      await prisma.attendance.updateMany({ where: { id: { in: g.ids.slice(i, i + BATCH) } }, data: { wardId: g.wardId, bedId: g.bedId } });
    }
  }
  const occupiedBeds = [...new Set(toCreate.map(c => c.bedId).filter((b): b is string => !!b))];
  if (occupiedBeds.length) await prisma.bed.updateMany({ where: { id: { in: occupiedBeds } }, data: { isOccupied: true } });
  const wardIds = [...new Set(toCreate.map(c => c.wardId).filter((w): w is string => !!w))];
  for (const wardId of wardIds) {
    await prisma.ward.update({ where: { id: wardId }, data: { occupiedBeds: await prisma.bed.count({ where: { wardId, isOccupied: true } }) } });
  }
  const mappedAfter = await prisma.legacyEntityMap.count({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'Admissions' } });
  console.log(`Reconciliation: ${plan.summary.inpatientVisits} inpatient visits; ${mappedAfter} admissions mapped; ${plan.summary.withBed} open patients placed in a bed.`);
}

/** Diagnoses on each visit. Legacy diagnoses not in Veridian's list are added as uncurated entries (never touching existing ones). */
async function runDiagnoses(reader: ArchiveReader, runKey: string, apply: boolean) {
  const attendanceMap = await mapRows('Attendance');
  if (!attendanceMap.size) throw new Error('No imported attendances found. Run --phase=attendances first.');
  const [diagnosisList, attendanceDiagnoses, legacyAttendances] = await Promise.all([reader.load('Diagnosis_List'), reader.load('Attendance_Diagnosis'), reader.load('Attendance')]);
  const primaryByAttendance = new Map<string, string>();
  for (const a of legacyAttendances) {
    const id = String((a as any).Attendance_ID ?? ''); const dx = (a as any).Diagnosis_ID;
    if (id && dx !== null && dx !== undefined && String(dx) !== '0') primaryByAttendance.set(id, String(dx));
  }
  const attendanceDateRows = await findManyByIdBatches(
    [...attendanceMap.values()],
    batch => prisma.attendance.findMany({ where: { id: { in: batch } }, select: { id: true, dateTime: true } }),
  );
  const attendanceDates = new Map<string, Date>(attendanceDateRows.map(a => [a.id, a.dateTime]));
  const systemUserId = await ensureSystemUser(apply);
  const legacyUsers = await loadLegacyUserMap(apply);
  const plan = planDiagnoses({
    diagnosisList, attendanceDiagnoses, primaryByAttendance,
    existingDiagnoses: await prisma.diagnosis.findMany({ select: { id: true, name: true, icdCode: true } }),
    alreadyMappedCatalog: await mapRows('Diagnosis_List'), alreadyMappedRows: await mapRows('Attendance_Diagnosis'),
    attendanceMap, attendanceDates, systemUserId, legacyUsers, now: new Date(), newId: () => randomUUID(),
    createInactiveForUnmatched: process.argv.includes('--create-unmatched-diagnoses'),
  });
  console.log('Diagnoses phase plan');
  console.log(JSON.stringify(plan.summary, null, 2));
  await writeReport('diagnoses', apply, {
    runKey, apply, summary: plan.summary,
    newCatalogEntries: plan.catalog.filter(c => c.action === 'create').map(c => ({ legacyDiagnosisId: c.sourceKey, code: c.code, name: c.name, issues: c.issues })),
    matchedByName: plan.catalog.filter(c => c.action === 'matched_existing').map(c => ({ legacyDiagnosisId: c.sourceKey, legacyName: c.name, targetDiagnosisId: c.targetId, targetIcdCode: c.code, matchMethod: c.matchMethod })),
    diagnosisCatalogueReview: plan.catalog.filter(c => c.action === 'needs_review').map(c => ({ legacyDiagnosisId: c.sourceKey, legacyName: c.name, legacyIcdCode: c.code, issues: c.issues })),
    skipped: plan.rows.filter(r => !r.data && r.action === 'create').map(r => ({ legacyRowId: r.sourceKey, issues: r.issues })).slice(0, 2000),
  });
  if (!apply) { console.log('Dry run only. Nothing was written.'); return; }

  const newCatalog = plan.catalog.filter(c => c.action === 'create');
  const matched = plan.catalog.filter(c => c.action === 'matched_existing');
  await prisma.$transaction([
    prisma.diagnosis.createMany({ data: newCatalog.map(c => ({ id: c.targetId, ...c.data! })) }),
    prisma.legacyEntityMap.createMany({ data: [
      ...newCatalog.map(c => ({ sourceTable: 'Diagnosis_List', sourceKey: c.sourceKey, targetModel: 'Diagnosis', targetId: c.targetId, runKey })),
      ...matched.map(c => ({ sourceTable: 'Diagnosis_List', sourceKey: c.sourceKey, targetModel: 'DiagnosisExisting', targetId: c.targetId, runKey })),
    ] }),
  ]);
  const toCreate = plan.rows.filter(r => r.action === 'create' && r.data);
  let created = 0;
  for (let i = 0; i < toCreate.length; i += BATCH) {
    const chunk = toCreate.slice(i, i + BATCH);
    await prisma.$transaction([
      prisma.attendanceDiagnosis.createMany({ data: chunk.map(c => c.data!) }),
      prisma.legacyEntityMap.createMany({ data: chunk.map(c => ({ sourceTable: 'Attendance_Diagnosis', sourceKey: c.sourceKey, targetModel: 'AttendanceDiagnosis', targetId: c.data!.id, runKey })) }),
    ]);
    created += chunk.length;
    if (created % 5000 < BATCH || created === toCreate.length) console.log(`Created ${created} / ${toCreate.length}`);
  }
  console.log(`Reconciliation: ${plan.summary.legacyDiagnosisRows} legacy diagnosis rows; ${await prisma.legacyEntityMap.count({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'Attendance_Diagnosis' } })} mapped; ${plan.summary.skipped} skipped for review.`);
}

/** Vital signs: one Veridian reading per legacy reading date, with each legacy vital placed in its matching field. */
async function runVitals(reader: ArchiveReader, runKey: string, apply: boolean) {
  const attendanceMap = await mapRows('Attendance');
  if (!attendanceMap.size) throw new Error('No imported attendances found. Run --phase=attendances first.');
  const [vitalList, dates, signs] = await Promise.all([reader.load('Vital_Signs'), reader.load('attendance_vital_dates'), reader.load('attendance_vital_signs')]);
  const unapprovedLookupIds = vitalList.map(v => String((v as any).Vital_ID ?? '')).filter(id => id && !APPROVED_LEGACY_VITAL_IDS.has(id));
  if (apply && unapprovedLookupIds.length) {
    throw new Error(`Vitals apply blocked: unreviewed HospitalBooks Vital_ID(s) ${unapprovedLookupIds.join(', ')}. Run the dry-run phase, inspect the complete decode table, approve/map each ID, then retry.`);
  }
  const attendances = await findManyByIdBatches(
    [...attendanceMap.values()],
    batch => prisma.attendance.findMany({ where: { id: { in: batch } }, select: { id: true, attendanceNumber: true, patientId: true, dateTime: true } }),
  );
  const patients = await prisma.patient.findMany({
    where: { id: { in: attendances.map(a => a.patientId).filter((id): id is string => !!id) } },
    select: { id: true, folderNumber: true },
  });
  const patientFolders = new Map(patients.map(patient => [patient.id, patient.folderNumber]));
  const attendanceById = new Map(attendances.map(attendance => [attendance.id, attendance]));
  const systemUserId = await ensureSystemUser(apply);
  const legacyUsers = await loadLegacyUserMap(apply);
  const alreadyMappedRows = await mapRows('attendance_vital_dates');
  const alreadyMapped = new Map([...alreadyMappedRows].filter((entry): entry is [string, string] => entry[1] !== null));
  const attendancePatient = new Map<string, string>(attendances.filter(a => a.patientId !== null).map(a => [a.id, a.patientId as string]));
  const attendanceDates = new Map<string, Date>(attendances.filter(a => a.dateTime !== null).map(a => [a.id, a.dateTime as Date]));
  const plan = planVitals({
    vitalList, dates, signs, attendanceMap,
    attendancePatient, attendanceDates,
    alreadyMapped, systemUserId, legacyUsers, now: new Date(), newId: () => randomUUID(),
  });
  console.log('Vitals phase plan');
  console.log(JSON.stringify(plan.summary, null, 2));
  console.log('Decode table (confirm each legacy vital went to the right field before applying):');
  for (const [line, n] of Object.entries(plan.decodeTable).sort()) console.log(`  ${String(n).padStart(7)}  ${line}`);
  const vitalLookup = new Map(vitalList.map(v => {
    const id = text(field(v, 'Vital_ID')) ?? '';
    return [id, { name: text(field(v, 'Name')) ?? `Vital ${id}`, unit: text(field(v, 'Unit')) }] as const;
  }));
  const datesById = new Map(dates.map(d => [text(field(d, 'date_id')) ?? '', d] as const));
  const signsByDate = new Map<string, typeof signs>();
  for (const sign of signs) {
    const dateId = text(field(sign, 'date_id'));
    if (!dateId) continue;
    const list = signsByDate.get(dateId) ?? [];
    list.push(sign);
    signsByDate.set(dateId, list);
  }
  const issueGuidance: Record<string, string> = {
    fractional_pulse: 'Pulse is stored as an integer in Veridian; the original fractional value is retained in notes.',
    fractional_respiration: 'Respiration is stored as an integer in Veridian; the original fractional value is retained in notes.',
    implausible_temperature: 'Temperature is outside the configured review range of 30–45; the original value and source unit are retained.',
    implausible_pulse: 'Pulse is outside the configured review range of 20–260; the original value and source unit are retained.',
    implausible_respiration: 'Respiration is outside the configured review range of 4–100; the original value and source unit are retained.',
    implausible_spo2: 'SpO₂ is outside the configured review range of 30–100; the original value and source unit are retained.',
    implausible_weight: 'Weight is outside the configured review range of 0.3–400; the original value and source unit are retained.',
    implausible_height: 'Height is outside the configured review range of 20–260; the original value and source unit are retained.',
    incomplete_blood_pressure: 'Only one blood-pressure component was supplied; it is retained in notes rather than a complete BP field.',
    non_numeric_value: 'The source value is not numeric; it is retained in notes.',
    implausible_reading_date: 'The source reading date is outside the accepted date range; attendance date is used.',
    empty_reading: 'No usable vital value was present; this reading is skipped.',
  };
  const flagged = plan.items.filter(item => item.issues.length).map(item => {
    const legacyDate = datesById.get(item.sourceKey);
    const legacyAttendanceId = legacyDate ? text(field(legacyDate, 'attendance_id')) : null;
    const targetAttendanceId = legacyAttendanceId ? attendanceMap.get(legacyAttendanceId) ?? null : null;
    const attendance = targetAttendanceId ? attendanceById.get(targetAttendanceId) : undefined;
    const originalDate = legacyDate ? dateOf(field(legacyDate, 'value_date')) : null;
    const usedAttendanceDateFallback = !originalDate || item.issues.includes('implausible_reading_date');
    const effectiveDate = item.data?.recordedAt ?? (usedAttendanceDateFallback ? attendance?.dateTime ?? null : originalDate);
    const createdOn = legacyDate ? dateOf(field(legacyDate, 'created_on')) : null;
    const sourceValues = (signsByDate.get(item.sourceKey) ?? []).map(sign => {
      const vitalId = text(field(sign, 'vital_id')) ?? '';
      const lookup = vitalLookup.get(vitalId);
      const value = text(field(sign, 'value'));
      const mappedField = vitalId === '10' || vitalId === '11' ? 'glucose lab phase (not a Vitals field)' :
        ({ '1': 'weight', '2': 'bp', '3': 'temperature', '4': 'pulse', '5': 'respiration', '6': 'height', '7': 'systolic', '8': 'diastolic', '9': 'spo2' } as Record<string, string>)[vitalId] ??
        classifyVital(lookup?.name ?? null);
      return {
        legacySignId: text(field(sign, 'sign_id')),
        legacyVitalId: vitalId || null,
        measurement: lookup?.name ?? `Unknown Vital_ID ${vitalId || '(missing)'}`,
        originalValue: value,
        originalUnit: lookup?.unit ?? null,
        mappedTo: mappedField,
      };
    });
    const mapped = item.data ? {
      recordedAt: item.data.recordedAt.toISOString(),
      bloodPressure: item.data.bloodPressure,
      temperature: item.data.temperature,
      pulse: item.data.pulse,
      respiration: item.data.respiration,
      spo2: item.data.spo2,
      weight: item.data.weight,
      height: item.data.height,
      bmi: item.data.bmi,
      muac: item.data.muac,
      notes: item.data.notes,
    } : null;
    return {
      legacyReadingId: item.sourceKey,
      action: item.action,
      issues: item.issues,
      issueExplanations: item.issues.map(issue => ({ code: issue, explanation: issueGuidance[issue] ?? 'Review the source reading before import.' })),
      legacyAttendanceId,
      attendanceNumber: attendance?.attendanceNumber ?? null,
      patientFolderNumber: attendance?.patientId ? patientFolders.get(attendance.patientId) ?? null : null,
      originalReadingDate: originalDate?.toISOString() ?? null,
      usedAttendanceDateFallback,
      attendanceDateFallback: usedAttendanceDateFallback ? attendance?.dateTime?.toISOString() ?? null : null,
      effectiveRecordedAt: effectiveDate?.toISOString() ?? null,
      legacyCreatedOn: createdOn?.toISOString() ?? null,
      sourceValues,
      mappedVitals: mapped,
    };
  });
  await writeReport('vitals', apply, {
    runKey, apply, summary: plan.summary, decodeTable: plan.decodeTable,
    flaggedCount: flagged.length,
    flagged,
  });
  if (!apply) { console.log('Dry run only. Nothing was written.'); return; }

  const toCreate = plan.items.filter(i => i.action === 'create' && i.data);
  let created = 0;
  for (let i = 0; i < toCreate.length; i += BATCH) {
    const chunk = toCreate.slice(i, i + BATCH);
    await prisma.$transaction([
      prisma.vitals.createMany({ data: chunk.map(c => c.data!) }),
      prisma.legacyEntityMap.createMany({ data: chunk.map(c => ({ sourceTable: 'attendance_vital_dates', sourceKey: c.sourceKey, targetModel: 'Vitals', targetId: c.data!.id, runKey })) }),
    ]);
    created += chunk.length;
    if (created % 10000 < BATCH || created === toCreate.length) console.log(`Created ${created} / ${toCreate.length}`);
  }
  console.log(`Reconciliation: ${plan.summary.legacyReadings} legacy vital readings; ${await prisma.legacyEntityMap.count({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'attendance_vital_dates' } })} mapped; ${plan.summary.skipped} skipped for review.`);
}


/** FBS/RBS: migrate glucose readings as completed historical lab results, linked to original visits. */
async function runGlucoseLabs(reader: ArchiveReader, runKey: string, apply: boolean) {
  const attendanceMap = new Map([...await mapRows('Attendance')].filter((entry): entry is [string, string] => entry[1] !== null));
  if (!attendanceMap.size) throw new Error('No imported attendances found. Run --phase=attendances first.');
  const [dates, signs, templates, attendances] = await Promise.all([
    reader.load('attendance_vital_dates'), reader.load('attendance_vital_signs'),
    prisma.labTestTemplate.findMany({ where: { investigationCode: { in: ['INVE46D', 'INVE46F'] } }, select: { id: true, investigationCode: true } }),
    findManyByIdBatches(
      [...attendanceMap.values()],
      batch => prisma.attendance.findMany({ where: { id: { in: batch } }, select: { id: true, dateTime: true } }),
    ),
  ]);
  const templateMap = new Map<string, { id: string }>(templates.map(t => [t.investigationCode, { id: t.id }] as const));
  const serviceRows = templates.length ? await prisma.serviceCatalog.findMany({ where: { labTestTemplateId: { in: templates.map(t => t.id) } }, select: { id: true, labTestTemplateId: true } }) : [];
  const services = new Map<string, string>();
  for (const template of templates) {
    const service = serviceRows.find(row => row.labTestTemplateId === template.id);
    if (service) services.set(template.investigationCode, service.id);
  }
  const attendanceDates = new Map<string, Date>(attendances.filter(a => a.dateTime !== null).map(a => [a.id, a.dateTime as Date] as const));
  const mapped = new Map([...await mapRows('attendance_vital_signs')].filter((entry): entry is [string, string] => entry[1] !== null));
  // Keep each IN clause comfortably below PostgreSQL's 32,767 bind-parameter limit.
  const existing: Array<{ attendanceId: string; templateId: string; completedAt: Date | null; result: unknown }> = [];
  const attendanceIds = [...new Set(attendanceMap.values())];
  for (const batch of chunkValues(attendanceIds, BATCH)) {
    if (!templates.length) break;
    existing.push(...await prisma.labTest.findMany({
      where: { attendanceId: { in: batch }, templateId: { in: templates.map(t => t.id) } },
      select: { attendanceId: true, templateId: true, completedAt: true, result: true },
    }));
  }
  const systemUserId = await ensureSystemUser(apply);
  const legacyUsers = await loadLegacyUserMap(apply);
  const plan = planGlucoseLabs({
    signs, dates, attendanceMap, attendanceDates, templates: templateMap, services,
    alreadyMapped: mapped, existing, systemUserId, legacyUsers, now: new Date(), newId: () => randomUUID(),
  });
  console.log('Glucose laboratory phase plan');
  console.log(JSON.stringify(plan.summary, null, 2));
  console.log('Decode table:', JSON.stringify(plan.decodeTable, null, 2));
  await writeReport('glucose-labs', apply, { runKey, apply, summary: plan.summary, decodeTable: plan.decodeTable, flagged: plan.items.filter(i => i.issues.length).slice(0, 5000).map(i => ({ sourceKey: i.sourceKey, action: i.action, issues: i.issues })) });
  if (!apply) { console.log('Dry run only. Nothing was written.'); return; }
  const toCreate = plan.items.filter(i => i.action === 'create' && i.data);
  for (let i = 0; i < toCreate.length; i += BATCH) {
    const chunk = toCreate.slice(i, i + BATCH);
    await prisma.$transaction([
      prisma.labTest.createMany({ data: chunk.map(c => ({ ...c.data!, result: c.data!.result as any })) }),
      prisma.legacyEntityMap.createMany({ data: chunk.map(c => ({ sourceTable: 'attendance_vital_signs', sourceKey: c.sourceKey, targetModel: 'LabTest', targetId: c.data!.id, runKey })) }),
    ]);
    console.log(`Created ${Math.min(i + BATCH, toCreate.length)} / ${toCreate.length}`);
  }
  console.log(`Reconciliation: ${plan.summary.legacyGlucoseReadings} FBS/RBS readings; ${await prisma.legacyEntityMap.count({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'attendance_vital_signs', targetModel: 'LabTest' } })} mapped.`);
}

/** Lab service lines (tests ordered per visit) become completed Veridian lab tests; results fill only the owner-confirmed fields, everything else is kept as legacy text. */
async function runServices(reader: ArchiveReader, runKey: string, apply: boolean) {
  const attendanceMap = new Map([...await mapRows('Attendance')].filter((entry): entry is [string, string] => entry[1] !== null));
  if (!attendanceMap.size) throw new Error('No imported attendances found. Run --phase=attendances first.');
  const [lines, results, resultTemplates] = await Promise.all([
    reader.load('Attendance_Service'), reader.load('attendance_service_results'), reader.load('service_result_templates', { optional: true }),
  ]);
  const mappings = await prisma.legacyServiceMapping.findMany({
    where: { sourceSystem: 'sqlserver', sourceDatabase: 'HospitalBooks', mappingStatus: 'mapped', targetServiceCatalogId: { not: null } },
    select: { sourceServiceId: true, sourceDescription: true, targetServiceCatalogId: true },
  });
  const catalogs = await prisma.serviceCatalog.findMany({
    where: { id: { in: mappings.map(m => m.targetServiceCatalogId!) }, serviceType: 'lab_test', labTestTemplateId: { not: null } },
    select: { id: true, LabTestTemplate: { select: { id: true, investigationCode: true, resultTemplate: true } } },
  });
  const catalogById = new Map(catalogs.map(c => [c.id, c] as const));
  const targets = new Map<string, LabTarget>();
  for (const m of mappings) {
    const catalog = catalogById.get(m.targetServiceCatalogId!); const template = catalog?.LabTestTemplate;
    if (!catalog || !template) continue;
    const fields = (Array.isArray(template.resultTemplate) ? template.resultTemplate : []) as Array<{ fieldName?: string; fieldType?: string; options?: string[] }>;
    targets.set(String(m.sourceServiceId), {
      templateId: template.id, serviceCatalogId: catalog.id, investigationCode: template.investigationCode, description: m.sourceDescription ?? '',
      fields: fields.filter(f => f.fieldName).map(f => ({ fieldName: f.fieldName!, fieldType: f.fieldType ?? 'text', options: f.options })),
    });
  }
  const attendances = await findManyByIdBatches(
    [...attendanceMap.values()],
    batch => prisma.attendance.findMany({ where: { id: { in: batch } }, select: { id: true, dateTime: true } }),
  );
  const attendanceDates = new Map<string, Date>(attendances.filter(a => a.dateTime !== null).map(a => [a.id, a.dateTime as Date] as const));
  const glucoseTemplates = await prisma.labTestTemplate.findMany({ where: { investigationCode: { in: ['INVE46D', 'INVE46F'] } }, select: { id: true } });
  const glucoseTemplateIds = new Set(glucoseTemplates.map(t => t.id));
  const glucoseMaps = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'attendance_vital_signs', targetModel: 'LabTest' }, select: { targetId: true } });
  const existingGlucose = new Set<string>();
  for (const batch of chunkValues(glucoseMaps.map(m => m.targetId), BATCH)) {
    for (const row of await prisma.labTest.findMany({ where: { id: { in: batch } }, select: { attendanceId: true, templateId: true } })) existingGlucose.add(`${row.attendanceId}|${row.templateId}`);
  }
  const alreadyMapped = new Map([...await mapRows('Attendance_Service')].filter((entry): entry is [string, string] => entry[1] !== null));
  const systemUserId = await ensureSystemUser(apply);
  const legacyUsers = await loadLegacyUserMap(apply);
  const plan = planLabServices({
    lines, results, resultTemplates, attendanceMap, attendanceDates, targets, alreadyMapped, existingGlucose, glucoseTemplateIds,
    systemUserId, legacyUsers, now: new Date(), newId: () => randomUUID(),
  });
  console.log(`Lab services phase plan (${targets.size} mapped lab services)`);
  console.log(JSON.stringify(plan.summary, null, 2));
  await writeReport('services', apply, { runKey, apply, summary: plan.summary, flagged: plan.items.filter(i => i.issues.length).slice(0, 5000).map(i => ({ sourceKey: i.sourceKey, action: i.action, issues: i.issues })) });
  if (!apply) { console.log('Dry run only. Nothing was written.'); return; }
  const toCreate = plan.items.filter(i => i.action === 'create' && i.data);
  for (let i = 0; i < toCreate.length; i += BATCH) {
    const chunk = toCreate.slice(i, i + BATCH);
    await prisma.$transaction([
      prisma.labTest.createMany({ data: chunk.map(c => ({ ...c.data!, result: c.data!.result ?? undefined })) }),
      prisma.legacyEntityMap.createMany({ data: chunk.map(c => ({ sourceTable: 'Attendance_Service', sourceKey: c.sourceKey, targetModel: 'LabTest', targetId: c.data!.id, runKey })) }),
    ]);
    console.log(`Created ${Math.min(i + BATCH, toCreate.length)} / ${toCreate.length}`);
  }
  console.log(`Reconciliation: ${plan.summary.labLines} lab service lines; ${await prisma.legacyEntityMap.count({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'Attendance_Service', targetModel: 'LabTest' } })} mapped.`);
}

/** Nursing notes become Veridian nursing notes; symptom, diagnosis and medical notes are added to the matching text fields of the visit. */
async function runNotes(reader: ArchiveReader, runKey: string, apply: boolean) {
  const attendanceMap = await mapRows('Attendance');
  if (!attendanceMap.size) throw new Error('No imported attendances found. Run --phase=attendances first.');
  const [nurseNotes, symptomNotes, diagnosisNotes, medicalNotes, categories] = await Promise.all([
    reader.load('attendance_nurse_notes'), reader.load('attendance_symptoms_notes', { optional: true }), reader.load('attendance_diagnosis_notes', { optional: true }),
    reader.load('MedicalNotesTable', { optional: true }), reader.load('MedicalNotesCategoryTable', { optional: true }),
  ]);
  const attendances = await findManyByIdBatches(
    [...attendanceMap.values()],
    batch => prisma.attendance.findMany({ where: { id: { in: batch } }, select: { id: true, patientId: true, dateTime: true } }),
  );
  const admissionMap = await mapRows('Admissions');
  const admissions = await findManyByIdBatches(
    [...admissionMap.values()],
    batch => prisma.admission.findMany({ where: { id: { in: batch } }, select: { id: true, attendanceId: true } }),
  );
  const alreadyMapped = new Map<string, string>();
  for (const table of ['attendance_nurse_notes', 'attendance_symptoms_notes', 'attendance_diagnosis_notes', 'MedicalNotesTable']) {
    for (const [key, id] of await mapRows(table)) alreadyMapped.set(`${table}|${key}`, id);
  }
  const systemUserId = await ensureSystemUser(apply);
  const legacyUsers = await loadLegacyUserMap(apply);
  const plan = planNotes({
    nurseNotes, symptomNotes, diagnosisNotes, medicalNotes, categories, attendanceMap,
    attendancePatient: new Map(attendances.filter(a => a.patientId).map(a => [a.id, a.patientId as string])),
    attendanceDates: new Map(attendances.map(a => [a.id, a.dateTime])),
    admissionByAttendance: new Map(admissions.map(a => [a.attendanceId, a.id])),
    alreadyMapped, systemUserId, legacyUsers, now: new Date(), newId: () => randomUUID(),
  });
  console.log('Notes phase plan');
  console.log(JSON.stringify(plan.summary, null, 2));
  console.log('Decode table (confirm each note source went to the right place before applying):');
  for (const [line, n] of Object.entries(plan.decodeTable).sort()) console.log(`  ${String(n).padStart(7)}  ${line}`);
  await writeReport('notes', apply, { runKey, apply, summary: plan.summary, decodeTable: plan.decodeTable, nursingSkipped: plan.nursing.filter(n => n.action === 'skipped').slice(0, 3000).map(n => ({ legacyNoteId: n.sourceKey, issues: n.issues })) });
  if (!apply) { console.log('Dry run only. Nothing was written.'); return; }

  const nursingCreate = plan.nursing.filter(n => n.action === 'create' && n.data);
  let created = 0;
  for (let i = 0; i < nursingCreate.length; i += BATCH) {
    const chunk = nursingCreate.slice(i, i + BATCH);
    await prisma.$transaction([
      prisma.nursingNote.createMany({ data: chunk.map(c => c.data!) }),
      prisma.legacyEntityMap.createMany({ data: chunk.map(c => ({ sourceTable: c.sourceTable, sourceKey: c.sourceKey, targetModel: 'NursingNote', targetId: c.data!.id, runKey })) }),
    ]);
    created += chunk.length;
    if (created % 5000 < BATCH || created === nursingCreate.length) console.log(`Nursing notes ${created} / ${nursingCreate.length}`);
  }

  // Add visit notes after whatever the visit field already holds (nothing is overwritten).
  let updated = 0;
  for (let i = 0; i < plan.visits.length; i += 200) {
    const chunk = plan.visits.slice(i, i + 200);
    const current = new Map((await prisma.attendance.findMany({
      where: { id: { in: chunk.map(c => c.attendanceId) } },
      select: { id: true, complaints: true, historyPresentingComplaint: true, physicalExamination: true, assessment: true, treatmentPlan: true, medicalNotes: true },
    })).map(a => [a.id, a as Record<string, any>]));
    await prisma.$transaction([
      ...chunk.map(c => {
        const row = current.get(c.attendanceId) ?? {};
        const data: Record<string, string> = {};
        for (const [name, value] of Object.entries(c.fields)) data[name] = [row[name], value].filter(Boolean).join('\n\n');
        return prisma.attendance.update({ where: { id: c.attendanceId }, data });
      }),
      prisma.legacyEntityMap.createMany({ data: chunk.flatMap(c => c.contributions.map(k => ({ sourceTable: k.sourceTable, sourceKey: k.sourceKey, targetModel: 'AttendanceNotes', targetId: c.attendanceId, runKey }))) }),
    ]);
    updated += chunk.length;
    if (updated % 5000 < 200 || updated === plan.visits.length) console.log(`Visits updated ${updated} / ${plan.visits.length}`);
  }
  console.log(`Reconciliation: ${plan.summary.nursingNotes} legacy nursing notes, ${await prisma.legacyEntityMap.count({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'attendance_nurse_notes' } })} mapped; ${plan.summary.visitsUpdated} visits received symptom, diagnosis or medical notes; ${plan.summary.nursingSkipped + plan.summary.visitNotesSkipped} notes skipped for review.`);
}

/**
 * Prescriptions become historical Medication records (shown on the visit, never in the pharmacy queue):
 * not stopped -> prescribed, stopped -> cancelled. A request date is not evidence of dispensing.
 * Linked to a stock item only when the name matches exactly one.
 */
async function runPrescriptions(reader: ArchiveReader, runKey: string, apply: boolean) {
  const attendanceMap = await mapRows('Attendance');
  if (!attendanceMap.size) throw new Error('No imported attendances found. Run --phase=attendances first.');
  const requests = await reader.load('attendance_product_requests');
  const lookupTables: Record<string, any[]> = {};
  for (const name of ['Products', 'Product_Types', 'Product_Packages', 'Packages', 'DosageTable', 'FrequencyTable', 'ROATable', 'ProductFormTable']) lookupTables[name] = await reader.load(name, { optional: true });
  const attendances = await findManyByIdBatches(
    [...attendanceMap.values()],
    batch => prisma.attendance.findMany({ where: { id: { in: batch } }, select: { id: true, dateTime: true } }),
  );
  const stockByName = new Map<string, string | null>();
  for (const item of await prisma.stockItem.findMany({ select: { id: true, name: true } })) {
    const key = normalizeName(item.name);
    if (!key) continue;
    stockByName.set(key, stockByName.has(key) ? null : item.id);
  }
  const systemUserId = await ensureSystemUser(apply);
  const legacyUsers = await loadLegacyUserMap(apply);
  const plan = planMedications({
    requests, lookups: buildMedicationLookups(lookupTables), attendanceMap, attendanceDates: new Map(attendances.map(a => [a.id, a.dateTime])),
    stockByName, alreadyMapped: await mapRows('attendance_product_requests'), systemUserId, legacyUsers, now: new Date(), newId: () => randomUUID(),
  });
  console.log('Prescriptions phase plan');
  console.log(JSON.stringify(plan.summary, null, 2));
  for (const [line, n] of Object.entries(plan.decodeTable).sort()) console.log(`  ${String(n).padStart(7)}  ${line}`);
  await writeReport('prescriptions', apply, { runKey, apply, summary: plan.summary, decodeTable: plan.decodeTable, flagged: plan.items.filter(i => i.issues.some(x => x !== 'stock_item_not_matched')).slice(0, 5000).map(i => ({ legacyRequestId: i.sourceKey, action: i.action, issues: i.issues })) });
  if (!apply) { console.log('Dry run only. Nothing was written.'); return; }

  const toCreate = plan.items.filter(i => i.action === 'create' && i.data);
  let created = 0;
  for (let i = 0; i < toCreate.length; i += BATCH) {
    const chunk = toCreate.slice(i, i + BATCH);
    await prisma.$transaction([
      prisma.medication.createMany({ data: chunk.map(c => c.data!) }),
      prisma.legacyEntityMap.createMany({ data: chunk.map(c => ({ sourceTable: 'attendance_product_requests', sourceKey: c.sourceKey, targetModel: 'Medication', targetId: c.data!.id, runKey })) }),
    ]);
    created += chunk.length;
    if (created % 10000 < BATCH || created === toCreate.length) console.log(`Created ${created} / ${toCreate.length}`);
  }
  console.log(`Reconciliation: ${plan.summary.legacyRequests} legacy prescriptions; ${await prisma.legacyEntityMap.count({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'attendance_product_requests' } })} mapped; ${plan.summary.skipped} skipped for review.`);
}

const PHASES: Record<string, (reader: ArchiveReader, runKey: string, apply: boolean) => Promise<void>> = {
  users: runUsers,
  patients: runPatients,
  attendances: runAttendances,
  wards: runWards,
  admissions: runAdmissions,
  diagnoses: runDiagnoses,
  vitals: runVitals,
  notes: runNotes,
  prescriptions: runPrescriptions,
  'glucose-labs': runGlucoseLabs,
  services: runServices,
};

// Fail fast if a new migration handler is not added to the shared orchestrator
// and rollback registry, or if the registry names a phase without a handler.
const missingRegisteredPhases = CUTOVER_PHASE_ORDER.filter(phase => !PHASES[phase]);
const unregisteredPhases = Object.keys(PHASES).filter(
  phase => !CUTOVER_PHASE_ORDER.includes(phase as (typeof CUTOVER_PHASE_ORDER)[number]),
);
if (missingRegisteredPhases.length || unregisteredPhases.length) {
  throw new Error(
    `HospitalBooks cutover phase registry mismatch. Missing handlers: ${missingRegisteredPhases.join(', ') || 'none'}; unregistered handlers: ${unregisteredPhases.join(', ') || 'none'}.`,
  );
}

async function main() {
  const phase = argValue('phase');
  const runKey = argValue('run-key');
  const apply = process.argv.includes('--apply');
  const database = process.env.LEGACY_SQLSERVER_DATABASE;
  if (!phase || !PHASES[phase]) throw new Error(`Use --phase=<${Object.keys(PHASES).join('|')}>`);
  if (!runKey) throw new Error('Use --run-key=<archive run key>');
  if (!database) throw new Error('Missing LEGACY_SQLSERVER_DATABASE');

  const target = assertApplyAllowed({ apply, confirmTarget: argValue('confirm-target') });
  console.log(`Cutover import: phase ${phase}, archive ${database}/${runKey}, target database "${target}", ${apply ? 'APPLY' : 'dry run'}`);
  await PHASES[phase](new ArchiveReader(prisma, database, runKey), runKey, apply);
}

main()
  .catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
