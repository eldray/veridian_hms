import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const DEFAULT_RUN_KEY = 'hospitalbooks-recopy-2026-12-17';
type Row = Record<string, unknown>;
const normKey = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text ? text.toLowerCase() : null;
};
const fieldKey = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const get = (row: Row, aliases: string[]): unknown => {
  const keys = new Map(Object.keys(row).map(key => [fieldKey(key), key]));
  for (const alias of aliases) {
    const key = keys.get(fieldKey(alias));
    if (key && row[key] !== null && row[key] !== undefined && String(row[key]).trim() !== '') return row[key];
  }
  return null;
};
const value = (v: unknown) => v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim();
const countBy = (items: Array<string | null>) => {
  const counts = new Map<string, number>();
  let missing = 0;
  for (const item of items) {
    if (!item) missing++;
    else counts.set(item, (counts.get(item) ?? 0) + 1);
  }
  return { populated: items.length - missing, missing, distinct: counts.size, counts: [...counts.entries()].map(([key, rows]) => ({ key, rows })).sort((a,b) => b.rows-a.rows || a.key.localeCompare(b.key)) };
};

async function main() {
  const runKey = process.argv.find(v => v.startsWith('--run-key='))?.slice('--run-key='.length) || DEFAULT_RUN_KEY;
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
  const tableByName = new Map(tables.map(t => [t.sourceTable, t]));
  const load = async (tableName: string, required = true): Promise<Row[]> => {
    const table = tableByName.get(tableName);
    if (!table) {
      if (required) throw new Error('Missing archived table dbo.' + tableName);
      return [];
    }
    const rows = await prisma.legacyArchiveRow.findMany({ where: { tableId: table.id }, select: { payload: true } });
    if (BigInt(rows.length) !== table.archivedCount) throw new Error('Archive count mismatch for dbo.' + tableName);
    return rows.map(r => r.payload as Row);
  };

  const [patients, attendances, patientCards, userDefaults, userRoles, physicians] = await Promise.all([
    load('Patients'), load('Attendance'), load('Patient_Cards'), load('User_Defaults', false), load('UserRolesTable', false), load('physicians', false),
  ]);

  const legacyActors = new Map<string, { rawValues: Set<string>; patientRegistrations: number; attendanceCreations: number; patientCardCreations: number }>();
  const addActor = (raw: unknown, field: 'patientRegistrations' | 'attendanceCreations' | 'patientCardCreations') => {
    const rawText = value(raw);
    const key = normKey(raw);
    if (!key || !rawText) return;
    const entry = legacyActors.get(key) ?? { rawValues: new Set<string>(), patientRegistrations: 0, attendanceCreations: 0, patientCardCreations: 0 };
    entry.rawValues.add(rawText);
    entry[field]++;
    legacyActors.set(key, entry);
  };
  for (const row of patients) addActor(get(row, ['Create_By','Created_By','Registered_By','Register_By','User_ID']), 'patientRegistrations');
  for (const row of attendances) addActor(get(row, ['Create_By','Created_By','CreatedBy','User_ID']), 'attendanceCreations');
  for (const row of patientCards) addActor(get(row, ['Create_By','Created_By','User_ID']), 'patientCardCreations');

  const defaultRowsByUsername = new Map<string, Row[]>();
  for (const row of userDefaults) {
    const username = normKey(get(row, ['SysUser_Name','Sys_User_Name','UserName','Username']));
    if (!username) continue;
    const rows = defaultRowsByUsername.get(username) ?? [];
    rows.push(row);
    defaultRowsByUsername.set(username, rows);
  }
  const roleDescription = new Map<string, string>();
  for (const row of userRoles) {
    const id = value(get(row, ['RoleID','Role_Id']));
    const description = value(get(row, ['Description','RoleName','Name']));
    if (id && description) roleDescription.set(id, description);
  }
  const defaultRoleSummary = new Map<string, number>();
  for (const rows of defaultRowsByUsername.values()) {
    for (const row of rows) {
      const roleId = value(get(row, ['RoleID','Role_Id']));
      if (roleId) defaultRoleSummary.set(roleId, (defaultRoleSummary.get(roleId) ?? 0) + 1);
    }
  }

  const targetUsers = await prisma.user.findMany({ select: { id: true, username: true, role: true, isActive: true, email: true, licenseNumber: true } });
  const targetByUsername = new Map<string, typeof targetUsers>();
  const targetByEmail = new Map<string, typeof targetUsers>();
  const targetByLicense = new Map<string, typeof targetUsers>();
  const addTarget = (map: Map<string, typeof targetUsers>, key: string | null, user: typeof targetUsers[number]) => {
    if (!key) return;
    const entries = map.get(key) ?? [];
    entries.push(user);
    map.set(key, entries);
  };
  for (const user of targetUsers) {
    addTarget(targetByUsername, normKey(user.username), user);
    addTarget(targetByEmail, normKey(user.email), user);
    addTarget(targetByLicense, normKey(user.licenseNumber), user);
  }

  const actorCrosswalk = [...legacyActors.entries()].map(([legacyUsername, stats]) => {
    const usernameMatches = targetByUsername.get(legacyUsername) ?? [];
    const defaultRows = defaultRowsByUsername.get(legacyUsername) ?? [];
    const roleIds = [...new Set(defaultRows.map(row => value(get(row, ['RoleID','Role_Id']))).filter((v): v is string => Boolean(v)))];
    const targetStatus = usernameMatches.length === 1 ? {
      match: 'unique_exact_case_insensitive_username',
      targetRole: usernameMatches[0].role,
      targetActive: usernameMatches[0].isActive,
    } : usernameMatches.length > 1 ? { match: 'ambiguous_username' } : { match: 'no_exact_username_match' };
    return {
      legacyUsername: [...stats.rawValues].sort()[0],
      legacyUsernameCaseVariants: stats.rawValues.size,
      patientRegistrations: stats.patientRegistrations,
      attendanceCreations: stats.attendanceCreations,
      patientCardCreations: stats.patientCardCreations,
      userDefaultsRows: defaultRows.length,
      legacyRoleIds: roleIds,
      legacyRoleDescriptions: roleIds.map(id => ({ id, description: roleDescription.get(id) ?? null })),
      target: targetStatus,
    };
  }).sort((a,b) => (b.patientRegistrations+b.attendanceCreations+b.patientCardCreations) - (a.patientRegistrations+a.attendanceCreations+a.patientCardCreations) || a.legacyUsername.localeCompare(b.legacyUsername));

  const physicianIdsUsed = new Set(attendances.map(row => value(get(row, ['physician_id','Physician_ID','Doctor_ID']))).filter((v): v is string => Boolean(v)));
  const physicianSummary = physicians.map(row => {
    const id = value(get(row, ['physician_id','Physician_ID','ID']));
    const email = normKey(get(row, ['email','Email']));
    const code = normKey(get(row, ['code','Code']));
    const emailMatches = email ? targetByEmail.get(email) ?? [] : [];
    const codeMatches = code ? targetByUsername.get(code) ?? [] : [];
    const licenseMatches = code ? targetByLicense.get(code) ?? [] : [];
    return {
      legacyPhysicianId: id,
      referencedByAttendance: Boolean(id && physicianIdsUsed.has(id)),
      targetEmailMatchCount: emailMatches.length,
      targetUsernameCodeMatchCount: codeMatches.length,
      targetLicenseCodeMatchCount: licenseMatches.length,
    };
  });
  const physicianRefsWithoutLookup = [...physicianIdsUsed].filter(id => !physicians.some(row => value(get(row, ['physician_id','Physician_ID','ID'])) === id));

  const targetUserMatchCounts = actorCrosswalk.reduce((acc, item) => {
    const match = item.target.match;
    acc[match] = (acc[match] ?? 0) + 1;
    return acc;
  }, {} as Record<string, number>);
  const output = {
    generatedAt: new Date().toISOString(),
    archive: { sourceServer: run.sourceServer, sourceDatabase: run.sourceDatabase, runKey: run.runKey, completedAt: run.completedAt },
    mode: 'read-only; archive lookups and read-only target User comparison',
    sourceCounts: { patients: patients.length, attendances: attendances.length, patientCards: patientCards.length, userDefaults: userDefaults.length, userRoles: userRoles.length, physicians: physicians.length },
    targetCounts: { users: targetUsers.length },
    userDefaults: {
      distinctLegacyUsernames: defaultRowsByUsername.size,
      rowsWithoutUsername: userDefaults.length - [...defaultRowsByUsername.values()].reduce((sum, rows) => sum + rows.length, 0),
      roleRows: [...defaultRoleSummary.entries()].map(([id, rows]) => ({ legacyRoleId: id, description: roleDescription.get(id) ?? null, rows })),
    },
    actorCrosswalk,
    actorMatchSummary: targetUserMatchCounts,
    physicianCrosswalk: {
      sourcePhysicianRows: physicians.length,
      distinctPhysicianIdsUsedByAttendance: physicianIdsUsed.size,
      physicianIdsUsedWithoutLookupRow: physicianRefsWithoutLookup,
      physicians: physicianSummary,
      matchingRules: 'Compared source physician email to target email and source physician code to target username/licenseNumber; match counts only, no target identifiers exported.',
    },
    safety: [
      'Reads only the completed copied archive snapshot; does not connect to HospitalBooks SQL Server.',
      'Reads target User fields for in-memory matching only; target IDs, usernames, full names, emails and license numbers are not exported.',
      'No target Patient, Attendance, or operational records are queried or modified.',
      'No records are created, updated, merged or deleted.',
    ],
  };

  const outDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outDir, { recursive: true });
  const stamp = output.generatedAt.replace(/[:.]/g, '-');
  const base = path.join(outDir, 'legacy-user-crosswalk-assessment-' + stamp);
  await writeFile(base + '.json', JSON.stringify(output, null, 2), 'utf8');
  const md = [
    '# Legacy user and physician crosswalk assessment',
    '',
    '- Archive: ' + run.sourceServer + '/' + run.sourceDatabase,
    '- Snapshot: ' + run.runKey,
    '- Mode: read-only',
    '',
    '## Counts',
    '- Legacy actors across patient registration, attendance creation and patient card creation: ' + actorCrosswalk.length,
    '- User_Defaults rows: ' + userDefaults.length,
    '- Distinct usernames in User_Defaults: ' + defaultRowsByUsername.size,
    '- Legacy physicians: ' + physicians.length,
    '- Target users: ' + targetUsers.length,
    '',
    '## Legacy role lookup',
    ...output.userDefaults.roleRows.map(row => '- ' + row.legacyRoleId + ' | ' + row.description + ' | ' + row.rows + ' User_Defaults rows'),
    '',
    '## Actor crosswalk',
    '| Legacy username | Patient registrations | Attendance creations | Card creations | User_Defaults rows | Legacy roles | Target match | Target role | Active |',
    '|---|---:|---:|---:|---:|---|---|---|---|',
    ...actorCrosswalk.map(item => '| ' + item.legacyUsername.replace(/\|/g,'/') + ' | ' + item.patientRegistrations + ' | ' + item.attendanceCreations + ' | ' + item.patientCardCreations + ' | ' + item.userDefaultsRows + ' | ' + (item.legacyRoleDescriptions.map(r => r.description ?? r.id).join(', ') || '—') + ' | ' + item.target.match + ' | ' + ('targetRole' in item.target ? item.target.targetRole : '—') + ' | ' + ('targetActive' in item.target ? item.target.targetActive : '—') + ' |'),
    '',
    '## Target match summary',
    ...Object.entries(targetUserMatchCounts).map(([key, count]) => '- ' + key + ': ' + count),
    '',
    '## Physician crosswalk',
    '- Source physician rows: ' + physicians.length,
    '- Distinct physician IDs referenced by attendance: ' + physicianIdsUsed.size,
    '- Physician references without lookup rows: ' + physicianRefsWithoutLookup.length,
    ...physicianSummary.map(item => '- Legacy physician ID ' + item.legacyPhysicianId + ': referenced=' + item.referencedByAttendance + '; email matches=' + item.targetEmailMatchCount + '; code/username matches=' + item.targetUsernameCodeMatchCount + '; code/license matches=' + item.targetLicenseCodeMatchCount),
    '',
    '## Safety',
    ...output.safety.map(item => '- ' + item),
    '',
  ].join('\n');
  await writeFile(base + '.md', md, 'utf8');
  console.log('LEGACY USER / PHYSICIAN CROSSWALK ASSESSMENT COMPLETE');
  console.log(JSON.stringify(output, null, 2));
  console.log('Markdown report: ' + path.relative(process.cwd(), base + '.md'));
  console.log('JSON report: ' + path.relative(process.cwd(), base + '.json'));
}

main().catch(error => {
  console.error('Legacy user crosswalk assessment failed:', error);
  process.exitCode = 1;
}).finally(async () => prisma.$disconnect());
