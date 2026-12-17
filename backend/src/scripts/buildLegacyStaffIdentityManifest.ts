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
const proposedNameFromUsername = (username: string): string | null => {
  const parts = username.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[._\s-]+/).filter(Boolean);
  if (parts.length < 2) return null;
  return parts.map(part => part.toLowerCase() === 'dr' ? 'Dr.' : part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()).join(' ');
};
const usernameTokens = (username: string): string[] =>
  username.toLowerCase().split(/[._\s-]+/).filter(Boolean).sort();
const proposedRoleFromLegacyEvidence = (roles: Array<{ id: string; description: string | null }>): string | null => {
  const labels = roles.map(role => (role.description ?? '').toLowerCase());
  if (labels.some(label => label.includes('doctor'))) return 'doctor';
  if (labels.some(label => label.includes('nurse'))) return 'nurse';
  if (labels.some(label => label.includes('wid-wife') || label.includes('midwife'))) return 'midwife';
  if (labels.some(label => label.includes('clearing officer'))) return 'accounts';
  return null;
};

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
      proposedFullName: [...(identity?.names ?? [])][0] ?? proposedNameFromUsername(activity.username),
      proposedFullNameIsVerified: Boolean(identity?.names.size),
      proposedVeridianRole: proposedRoleFromLegacyEvidence(roles),
      targetAccountDecision: 'NOT_CREATED',
      requestedAccountActive: true,
      accountProvisioningStatus: 'PENDING_VALIDATED_IDENTITY_ROLE_AND_PASSWORD',
      reviewStatus: 'REQUIRES_HUMAN_IDENTITY_AND_ROLE_REVIEW',
      approvedVeridianUsername: '',
      approvedVeridianRole: '',
      reviewerNotes: '',
    };
  }).sort((a, b) => b.activity.totalAttributedActions - a.activity.totalAttributedActions || a.legacyUsername.localeCompare(b.legacyUsername));

  const duplicateGroups = new Map<string, string[]>();
  for (const item of manifest) {
    const signature = usernameTokens(item.legacyUsername).join('|');
    const group = duplicateGroups.get(signature) ?? [];
    group.push(item.legacyUsername);
    duplicateGroups.set(signature, group);
  }
  const possibleDuplicateUsernameGroups = [...duplicateGroups.values()].filter(group => group.length > 1);
  const possibleDuplicateUsernamePairs: Array<{ usernames: string[]; reason: string }> = [];
  for (let i = 0; i < manifest.length; i++) {
    for (let j = i + 1; j < manifest.length; j++) {
      const left = new Set(usernameTokens(manifest[i].legacyUsername));
      const right = new Set(usernameTokens(manifest[j].legacyUsername));
      const smaller = left.size <= right.size ? left : right;
      const larger = left.size <= right.size ? right : left;
      if (smaller.size >= 2 && [...smaller].every(token => larger.has(token))) {
        possibleDuplicateUsernamePairs.push({
          usernames: [manifest[i].legacyUsername, manifest[j].legacyUsername],
          reason: left.size === right.size ? 'same normalized name tokens; order or case differs' : 'one username token set is contained in the other; manual identity check required',
        });
      }
    }
  }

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
      accountsRequestedActive: manifest.filter(item => item.requestedAccountActive).length,
      possibleDuplicateUsernameGroups: possibleDuplicateUsernameGroups.length,
      possibleDuplicateUsernamePairs: possibleDuplicateUsernamePairs.length,
    },
    manifest,
    possibleDuplicateUsernameGroups,
    possibleDuplicateUsernamePairs,
    physicianReferenceSummary: physicianRows,
    safety: [
      'Reads only the completed copied archive snapshot; does not connect to the operational HospitalBooks SQL Server.',
      'Does not read target Veridian users or modify target records.',
      'Does not read, export, or migrate passwords, hashes, salts, tokens, or other credentials.',
      'No Veridian accounts are created or modified by this report.',
      'All 69 account records are marked as requested active, but activation is not applied until provisioning.',
      'Proposed names derived from usernames are unverified; source identity names take precedence only when present.',
      'Legacy role labels are evidence only; proposed Veridian roles are suggestions and require approval.',
      'No passwords or credentials are generated; a valid password or password-setup flow is required before sign-in.',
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
