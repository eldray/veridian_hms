import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const DEFAULT_RUN_KEY = 'hospitalbooks-recopy-2026-12-17';
type Row = Record<string, unknown>;

const keyOf = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const result = String(value).trim().toLowerCase();
  return result || null;
};
const fieldKey = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const get = (row: Row, aliases: string[]): unknown => {
  const keys = new Map(Object.keys(row).map(key => [fieldKey(key), key]));
  for (const alias of aliases) {
    const key = keys.get(fieldKey(alias));
    if (key && row[key] !== null && row[key] !== undefined && String(row[key]).trim()) return row[key];
  }
  return null;
};
const clean = (value: unknown): string | null =>
  value === null || value === undefined || !String(value).trim() ? null : String(value).trim();
const usernameAliases = ['SysUser_Name', 'Sys_User_Name', 'UserName', 'Username', 'LoginName', 'Login_ID', 'User_ID', 'Create_By', 'Created_By'];
const nameAliases = ['FullName', 'Full_Name', 'StaffName', 'Staff_Name', 'EmployeeName', 'Employee_Name', 'DisplayName', 'Name', 'Physician_Name', 'Doctor_Name'];

async function main() {
  const runKey = process.argv.find(value => value.startsWith('--run-key='))?.slice('--run-key='.length) || DEFAULT_RUN_KEY;
  const database = process.env.LEGACY_SQLSERVER_DATABASE;
  if (!database) throw new Error('Missing LEGACY_SQLSERVER_DATABASE');

  const run = await prisma.legacyArchiveRun.findUnique({
    where: { sourceSystem_sourceDatabase_runKey: { sourceSystem: 'sqlserver', sourceDatabase: database, runKey } },
    select: { id: true, status: true, sourceServer: true, sourceDatabase: true, runKey: true, completedAt: true },
  });
  if (!run || run.status !== 'completed') throw new Error('Completed archive run not found: ' + database + ' / ' + runKey);

  const tables = await prisma.legacyArchiveTable.findMany({
    where: { runId: run.id, sourceSchema: 'dbo', status: 'completed' },
    select: { id: true, sourceTable: true, archivedCount: true },
  });
  const tableByName = new Map(tables.map(table => [table.sourceTable, table]));
  const load = async (tableName: string, required = false): Promise<Row[]> => {
    const table = tableByName.get(tableName);
    if (!table) {
      if (required) throw new Error('Missing archived table dbo.' + tableName);
      return [];
    }
    const rows = await prisma.legacyArchiveRow.findMany({ where: { tableId: table.id }, select: { payload: true } });
    if (BigInt(rows.length) !== table.archivedCount) throw new Error('Archive count mismatch for dbo.' + tableName);
    return rows.map(row => row.payload as Row);
  };

  const [patients, attendances, cards, defaults, roleRows, physicians, staff] = await Promise.all([
    load('Patients', true), load('Attendance', true), load('Patient_Cards', true),
    load('User_Defaults'), load('UserRolesTable'), load('physicians'), load('Staff'),
  ]);

  const actors = new Map<string, { username: string; registrations: number; attendanceCreations: number; cardCreations: number }>();
  const addActor = (raw: unknown, field: 'registrations' | 'attendanceCreations' | 'cardCreations') => {
    const username = clean(raw);
    const key = keyOf(raw);
    if (!username || !key) return;
    const current = actors.get(key) ?? { username, registrations: 0, attendanceCreations: 0, cardCreations: 0 };
    current[field]++;
    actors.set(key, current);
  };
  for (const row of patients) addActor(get(row, ['Create_By', 'Created_By', 'Registered_By', 'Register_By', 'User_ID']), 'registrations');
  for (const row of attendances) addActor(get(row, ['Create_By', 'Created_By', 'CreatedBy', 'User_ID']), 'attendanceCreations');
  for (const row of cards) addActor(get(row, ['Create_By', 'Created_By', 'User_ID']), 'cardCreations');

  const roleDescriptions = new Map<string, string>();
  for (const row of roleRows) {
    const id = clean(get(row, ['RoleID', 'Role_Id']));
    const description = clean(get(row, ['Description', 'RoleName', 'Name']));
    if (id && description) roleDescriptions.set(id, description);
  }

  const sourceIdentityRows = [...defaults, ...staff];
  const identities = new Map<string, { names: Set<string>; sourceTables: Set<string>; roleIds: Set<string> }>();
  for (const row of sourceIdentityRows) {
    const username = keyOf(get(row, usernameAliases));
    if (!username) continue;
    const identity = identities.get(username) ?? { names: new Set<string>(), sourceTables: new Set<string>(), roleIds: new Set<string>() };
    const name = clean(get(row, nameAliases));
    const roleId = clean(get(row, ['RoleID', 'Role_Id']));
    if (name) identity.names.add(name);
    if (roleId) identity.roleIds.add(roleId);
    identity.sourceTables.add(defaults.includes(row) ? 'User_Defaults' : 'Staff');
    identities.set(username, identity);
  }

  const physicianIdsUsed = new Set(attendances.map(row => clean(get(row, ['physician_id', 'Physician_ID', 'Doctor_ID']))).filter((value): value is string => Boolean(value)));
  const physicianRows = physicians.map(row => ({
    id: clean(get(row, ['physician_id', 'Physician_ID', 'ID'])),
    name: clean(get(row, nameAliases)),
    code: clean(get(row, ['Code', 'Physician_Code', 'Doctor_Code'])),
    referenced: Boolean(clean(get(row, ['physician_id', 'Physician_ID', 'ID'])) && physicianIdsUsed.has(clean(get(row, ['physician_id', 'Physician_ID', 'ID']))!)),
  }));

  const manifest = [...actors.entries()].map(([usernameKey, activity]) => {
    const identity = identities.get(usernameKey);
    const roles = [...(identity?.roleIds ?? [])].map(id => ({ id, description: roleDescriptions.get(id) ?? null }));
    const physicianMatches = physicianRows.filter(physician => physician.code && keyOf(physician.code) === usernameKey);
    return {
      legacyUsername: activity.username,
      possibleLegacyNames: [...(identity?.names ?? [])].sort(),
      identityEvidenceTables: [...(identity?.sourceTables ?? [])].sort(),
      activity: {
        patientRegistrations: activity.registrations,
        attendanceCreations: activity.attendanceCreations,
        patientCardCreations: activity.cardCreations,
        totalAttributedActions: activity.registrations + activity.attendanceCreations + activity.cardCreations,
      },
      legacyRoles: roles,
      physicianCodeMatches: physicianMatches.map(physician => ({ physicianId: physician.id, name: physician.name, referencedByAttendance: physician.referenced })),
      targetAccountDecision: 'NOT_CREATED',
      reviewStatus: 'REQUIRES_HUMAN_IDENTITY_AND_ROLE_REVIEW',
      approvedVeridianUsername: '',
      approvedVeridianRole: '',
      activateAccount: '',
      reviewerNotes: '',
    };
  }).sort((a, b) => b.activity.totalAttributedActions - a.activity.totalAttributedActions || a.legacyUsername.localeCompare(b.legacyUsername));

  const output = {
    generatedAt: new Date().toISOString(),
    archive: { sourceServer: run.sourceServer, sourceDatabase: run.sourceDatabase, runKey: run.runKey, completedAt: run.completedAt },
    mode: 'read-only staff identity manifest; archived source evidence only',
    counts: {
      legacyActors: manifest.length,
      actorsWithPossibleNames: manifest.filter(item => item.possibleLegacyNames.length > 0).length,
      actorsWithLegacyRoleEvidence: manifest.filter(item => item.legacyRoles.length > 0).length,
      legacyPhysicianRows: physicians.length,
      physicianIdsReferencedByAttendance: physicianIdsUsed.size,
      targetAccountsCreated: 0,
    },
    manifest,
    physicianReferenceSummary: physicianRows,
    safety: [
      'Reads only the completed copied archive snapshot; does not connect to the operational HospitalBooks SQL Server.',
      'Does not read target Veridian users or modify target records.',
      'Does not read, export, or migrate passwords, hashes, salts, tokens, or other credentials.',
      'No Veridian accounts are created, activated, assigned roles, or granted permissions.',
      'Legacy role labels are evidence only; no automatic mapping to Veridian roles is made.',
      'Blank approval columns are intentionally reserved for human review before any account creation.',
    ],
  };

  const outputDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outputDir, { recursive: true });
  const stamp = output.generatedAt.replace(/[:.]/g, '-');
  const base = path.join(outputDir, 'legacy-staff-identity-manifest-' + stamp);
  await writeFile(base + '.json', JSON.stringify(output, null, 2), 'utf8');

  const lines = [
    '# Legacy staff identity manifest',
    '',
    '- Archive: ' + run.sourceServer + '/' + run.sourceDatabase,
    '- Snapshot: ' + run.runKey,
    '- Mode: read-only; no target account changes',
    '- Legacy actors: ' + manifest.length,
    '- Actors with possible names: ' + output.counts.actorsWithPossibleNames,
    '- Actors with legacy role evidence: ' + output.counts.actorsWithLegacyRoleEvidence,
    '- Target accounts created: 0',
    '',
    '| Legacy username | Possible name(s) | Registrations | Attendance creations | Card creations | Legacy role evidence | Review | Approved username | Approved role | Activate? |',
    '|---|---|---:|---:|---:|---|---|---|---|---|',
    ...manifest.map(item => '| ' + item.legacyUsername.replace(/\|/g, '/') + ' | ' + (item.possibleLegacyNames.join('; ').replace(/\|/g, '/') || '—') + ' | ' + item.activity.patientRegistrations + ' | ' + item.activity.attendanceCreations + ' | ' + item.activity.patientCardCreations + ' | ' + (item.legacyRoles.map(role => role.description ?? role.id).join(', ') || '—') + ' | REVIEW REQUIRED |  |  |  |'),
    '',
    '## Physician reference evidence',
    ...physicianRows.map(item => '- Physician ID ' + (item.id ?? 'unknown') + ': ' + (item.name ?? 'name unavailable') + '; code=' + (item.code ?? 'none') + '; referenced by attendance=' + item.referenced),
    '',
    '## Safety',
    ...output.safety.map(item => '- ' + item),
    '',
  ].join('\n');
  await writeFile(base + '.md', lines, 'utf8');
  console.log('LEGACY STAFF IDENTITY MANIFEST COMPLETE (READ ONLY)');
  console.log(JSON.stringify(output, null, 2));
  console.log('Markdown report: ' + path.relative(process.cwd(), base + '.md'));
  console.log('JSON report: ' + path.relative(process.cwd(), base + '.json'));
}

main().catch(error => {
  console.error('Legacy staff identity manifest failed:', error);
  process.exitCode = 1;
}).finally(async () => prisma.$disconnect());
