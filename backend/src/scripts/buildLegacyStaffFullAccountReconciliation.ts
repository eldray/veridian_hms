
import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const DEFAULT_RUN_KEY = 'hospitalbooks-recopy-2026-12-17';

const manualRoles: Record<string, string> = {
  "fouzia.alhassan": "records",
  "emmanuel.appiah": "admin",
  "ziblim.baba": "records",
  "hussein.latif": "records",
  "saaka.sikena": "accounts",
  "gabriel.oyetayo": "pharmacist",
  "gifty.hodo": "nurse",
  "abdul.nasir": "records",
  "kariyamah": "accounts",
  "millicent.osei": "records",
  "muslima.abdul-hanan": "lab_tech",
  "ibrahim.aisha": "midwife",
  "seidu.zulfawu": "midwife",
  "martin.barnes": "records",
  "philomina.dagero": "pharmacist",
  "usumanu.shamsiyatu": "midwife",
  "issah.sumani": "nurse",
  "caleb.gbati": "nurse",
  "osman.khadijah": "records",
  "leila.yakubu": "nurse",
  "sa": "super_admin",
  "cephas.inusah": "nurse",
  "user.stores": "records",
  "yvonne.anaalie": "nurse",
  "vida.mpor": "nurse",
  "felicia.mens": "doctor",
  "mohammed.basimah": "pharmacist",
  "albert.guah": "pharmacist",
  "emma.angme": "nurse",
  "issah.fuseini": "nurse",
  "rayan.maltiti": "nurse",
  "janet.alaadi": "pharmacist",
  "victoria.peprah": "midwife",
  "angela.sefah": "nurse",
  "bertrand": "doctor",
  "amoah.constance": "midwife",
  "felix.bawonoma": "nurse",
  "adepa.nhyiraba": "nurse",
  "dr.asomma": "doctor",
  "abdul.wahab": "records",
  "alhassan.abiba": "nurse",
  "constance.amoah": "midwife",
  "sunny.afe": "doctor",
  "bavuuro.podole.vida": "doctor",
  "peter.tampah": "doctor",
  "iddi.abdulai": "records",
  "abdulai.mariam": "midwife",
  "shahaban.sulemana": "nurse",
  "dr. aiman sumani": "doctor",
  "walha": "lab_tech",
  "zakaria.sulemana": "doctor",
  "bilemark.lawrencia": "midwife",
  "dorcas.tendana": "midwife",
  "mark.anlaakuu": "doctor",
  "alice.iddi": "nurse",
  "ayisha.kuipo": "midwife",
  "seidu.akonyam": "nurse",
  "amidu.abdul-aziz": "nurse",
  "belinda.yeboah": "midwife",
  "mpor.janet": "nurse",
  "yeboah.belinda": "midwife",
  "abdul.aziz": "nurse",
  "abendin.pius": "doctor",
  "aziza.baba": "records",
  "iddi.amina": "midwife",
  "kodom.nuratu": "nurse",
  "konlan.stephen": "doctor",
  "maclean.bawumia": "doctor",
  "terkpernor.derrick": "doctor"
};

const actorKeys = [
  'create_by',
  'created_by',
  'createdby',
  'modify_by',
  'modifyby',
  'updatedby',
  'updated_by',
  'loguser',
  'postinguser',
  'acceptedby',
  'action_by',
  'processed_user',
  'created_user',
  'usercreated',
  'approved_by',
  'posted',
  'request_user',
  'modified_by'
];

const norm = (v: string) => v.trim().toLowerCase();

const clean = (v: unknown) =>
  v == null || !String(v).trim() ? null : String(v).trim();

const category = (table: string) => {
  const n = table.toLowerCase();

  if (
    n.includes('service_result') ||
    n.includes('result_template') ||
    n.includes('result_option')
  ) return 'laboratory_results_or_configuration';

  if (/vital|nurse|medicalnotes|diagnosis|symptom|physicalexam|odq|fluid|drug_admin/.test(n)) {
    return 'clinical_and_nursing';
  }

  if (/inventory|item_|productrefill|request|store/.test(n)) {
    return 'pharmacy_inventory_and_requisitions';
  }

  if (/cash|invoice|pmt|collection/.test(n)) {
    return 'finance_and_payments';
  }

  if (n.includes('claim')) return 'claims';
  if (n.includes('queue')) return 'patient_flow_and_queue';
  if (n.includes('attendance_service')) return 'service_workflow';
  if (/patient|attendance/.test(n)) return 'patient_and_attendance_operations';

  return 'other_recorded_activity';
};

async function main() {
  const runKey =
    process.argv.find(v => v.startsWith('--run-key='))?.slice(10) ||
    DEFAULT_RUN_KEY;

  const database = process.env.LEGACY_SQLSERVER_DATABASE;

  if (!database) {
    throw new Error('Missing LEGACY_SQLSERVER_DATABASE');
  }

  const run = await prisma.legacyArchiveRun.findUnique({
    where: {
      sourceSystem_sourceDatabase_runKey: {
        sourceSystem: 'sqlserver',
        sourceDatabase: database,
        runKey
      }
    },
    select: {
      id: true,
      status: true,
      sourceServer: true,
      sourceDatabase: true,
      runKey: true,
      completedAt: true
    }
  });

  if (!run || run.status !== 'completed') {
    throw new Error('Completed archive run not found: ' + database + ' / ' + runKey);
  }

  const tables = await prisma.legacyArchiveTable.findMany({
    where: {
      runId: run.id,
      sourceSchema: 'dbo',
      status: 'completed'
    },
    select: {
      id: true,
      sourceTable: true,
      archivedCount: true
    }
  });

  const byName = new Map(tables.map(t => [t.sourceTable, t]));
  const menu = byName.get('App_Menu_Users');

  if (!menu) {
    throw new Error('Archive missing dbo.App_Menu_Users');
  }

  const menuRows = await prisma.legacyArchiveRow.findMany({
    where: { tableId: menu.id },
    select: { payload: true }
  });

  if (BigInt(menuRows.length) !== menu.archivedCount) {
    throw new Error('App_Menu_Users archive count mismatch');
  }

  const usernames = [
    ...new Set(
      menuRows
        .map(r => clean((r.payload as Record<string, unknown>).Name))
        .filter((v): v is string => Boolean(v))
    )
  ].sort((a, b) => a.localeCompare(b));

  const sql =
    "SELECT btrim(e.value) AS username, t.\"sourceTable\" AS \"sourceTable\", e.key AS \"fieldName\", COUNT(*)::bigint AS records " +
    "FROM legacy_archive_rows r " +
    "JOIN legacy_archive_tables t ON t.\"id\"=r.\"tableId\" " +
    "CROSS JOIN LATERAL jsonb_each_text(r.payload) e(key,value) " +
    "WHERE t.\"runId\"=$1 AND t.\"sourceSchema\"='dbo' AND t.status='completed' " +
    "AND lower(regexp_replace(e.key,'[^a-zA-Z0-9]','','g'))=ANY($2::text[]) " +
    "AND NULLIF(btrim(e.value),'') IS NOT NULL " +
    "GROUP BY btrim(e.value),t.\"sourceTable\",e.key " +
    "ORDER BY btrim(e.value),t.\"sourceTable\",e.key";

  const activity = await prisma.$queryRawUnsafe<
    Array<{
      username: string;
      sourceTable: string;
      fieldName: string;
      records: bigint;
    }>
  >(
    sql,
    run.id,
    actorKeys.map(k => k.replace(/[^a-z0-9]/g, ''))
  );

  const load = async (name: string) => {
    const t = byName.get(name);

    if (!t) return [] as Record<string, unknown>[];

    const rows = await prisma.legacyArchiveRow.findMany({
      where: { tableId: t.id },
      select: { payload: true }
    });

    return rows.map(r => r.payload as Record<string, unknown>);
  };

  const [defaults, roleDefs] = await Promise.all([
    load('User_Defaults'),
    load('UserRolesTable')
  ]);

  const labels = new Map<string, string>();

  for (const r of roleDefs) {
    const id = clean(r.RoleID ?? r.Role_Id);
    const label = clean(r.Description ?? r.RoleName ?? r.Name);

    if (id && label) labels.set(id, label);
  }

  const defaultsByName = new Map<
    string,
    Array<{ roleId: string | null; roleLabel: string | null }>
  >();

  for (const r of defaults) {
    const u = clean(
      r.SysUser_Name ??
      r.Sys_User_Name ??
      r.UserName ??
      r.Username
    );

    if (!u) continue;

    const id = clean(r.RoleID ?? r.Role_Id);
    const list = defaultsByName.get(norm(u)) ?? [];

    list.push({
      roleId: id,
      roleLabel: id ? labels.get(id) ?? null : null
    });

    defaultsByName.set(norm(u), list);
  }

  const activityByName = new Map<
    string,
    Array<{
      sourceTable: string;
      fieldName: string;
      records: number;
      category: string;
    }>
  >();

  const totals = new Map<string, number>();
  const modules = new Map<string, Map<string, number>>();

  for (const r of activity) {
    const key = norm(r.username);
    const count = Number(r.records);
    const cat = category(r.sourceTable);

    const list = activityByName.get(key) ?? [];

    list.push({
      sourceTable: r.sourceTable,
      fieldName: r.fieldName,
      records: count,
      category: cat
    });

    activityByName.set(key, list);
    totals.set(key, (totals.get(key) ?? 0) + count);

    const m = modules.get(key) ?? new Map<string, number>();
    m.set(cat, (m.get(cat) ?? 0) + count);
    modules.set(key, m);
  }

  // Build the account inventory and proposed Veridian roles.
  const manifest = usernames.map(username => {
    const key = norm(username);

    const isSystem = /^(nt authority|nt service)/i.test(username);

    const shared =
      /^(obgy|pharmacy[. ]user|store[. ]user|store[. ]approver|stores|stores[.]approver|shamrock|fatawu7)$/i.test(username);

    const manualRole = manualRoles[key] ?? null;
    const proposedRole = isSystem ? null : manualRole ?? 'records';

    return {
      legacyUsername: username,

      accountClassification: isSystem
        ? 'system_account_review_exclude_from_staff_provisioning'
        : shared
          ? 'shared_or_departmental_account_review'
          : 'individual_or_unclassified_account',

      manuallyAssignedVeridianRole: manualRole,
      proposedVeridianRole: proposedRole,

      roleAssignmentBasis: isSystem
        ? 'SYSTEM_ACCOUNT_EXCLUDED'
        : manualRole
          ? 'MANUALLY_SUPPLIED_ROLE'
          : 'DEFAULT_BASIC_RECORDS_ROLE',

      roleAssignmentNote: isSystem
        ? 'System/service account; do not provision as staff.'
        : manualRole
          ? 'Retains the manually supplied role as a review proposal.'
          : 'No reliable staff identity/role supplied; proposes the basic Records role without granting clinical, pharmacy, finance, HR, administrator, or platform privileges.',

      legacyDefaultRoles: defaultsByName.get(key) ?? [],

      activity: {
        totalAttributedRecords: totals.get(key) ?? 0,

        byCategory: Object.fromEntries(
          [...(modules.get(key) ?? new Map())]
            .sort(([a], [b]) => a.localeCompare(b))
        ),

        bySourceField: (activityByName.get(key) ?? [])
          .sort((a, b) => b.records - a.records)
      },

      reviewStatus: isSystem
        ? 'SYSTEM_ACCOUNT_EXCLUDED'
        : manualRole
          ? 'MANUAL_ROLE_SUPPLIED_IDENTITY_AND_STATUS_REVIEW_REQUIRED'
          : 'BASIC_RECORDS_ROLE_PROPOSED_REVIEW_REQUIRED',

      targetAccountDecision: 'NOT_CREATED',
      approvedVeridianUsername: '',
      approvedVeridianRole: '',
      reviewerNotes: ''
    };
  });

  // Preserve manually supplied assignments that do not match an archived username.
  const inventoryNames = new Set(usernames.map(norm));

  const unmatchedManualRoleAssignments = Object.entries(manualRoles)
    .filter(([username]) => !inventoryNames.has(norm(username)))
    .map(([legacyUsername, veridianRole]) => ({
      legacyUsername,
      veridianRole,
      reviewStatus: 'MANUAL_ROLE_ASSIGNMENT_NOT_FOUND_IN_APP_MENU_USERS'
    }))
    .sort((a, b) => a.legacyUsername.localeCompare(b.legacyUsername));

  // Identify exact case variants and possible reordered-name variants.
  const caseVariants = new Map<string, string[]>();

  for (const u of usernames) {
    const a = caseVariants.get(norm(u)) ?? [];
    a.push(u);
    caseVariants.set(norm(u), a);
  }

  const tokenGroups = new Map<string, string[]>();

  for (const u of usernames) {
    const sig = u
      .toLowerCase()
      .split(/[._\s-]+/)
      .filter(Boolean)
      .sort()
      .join('|');

    const a = tokenGroups.get(sig) ?? [];
    a.push(u);
    tokenGroups.set(sig, a);
  }

  const possibleVariants = [...tokenGroups.values()].filter(g => g.length > 1);

  const output = {
    generatedAt: new Date().toISOString(),

    archive: {
      sourceServer: run.sourceServer,
      sourceDatabase: run.sourceDatabase,
      runKey: run.runKey,
      completedAt: run.completedAt
    },

    mode:
      'read-only full Medisys account inventory, archived actor-field reconciliation, unmatched manual-role audit, and basic-role proposals',

    activityFieldPolicy: {
      matchedKeys: actorKeys,
      note:
        'Activity counts are attributed records, not proof of current employment, job title, or final clinical authorship.'
    },

    counts: {
      appMenuUserRows: menuRows.length,
      distinctMedisysUsernames: usernames.length,

      usernamesWithActivity:
        manifest.filter(x => x.activity.totalAttributedRecords > 0).length,

      usernamesWithoutActivity:
        manifest.filter(x => !x.activity.totalAttributedRecords).length,

      withManualRole:
        manifest.filter(x => x.manuallyAssignedVeridianRole).length,

      suppliedManualRoleAssignments: Object.keys(manualRoles).length,

      matchedManualRoleAssignments:
        Object.keys(manualRoles).length - unmatchedManualRoleAssignments.length,

      unmatchedManualRoleAssignments: unmatchedManualRoleAssignments.length,

      requiringRole:
        manifest.filter(
          x =>
            !x.manuallyAssignedVeridianRole &&
            !x.accountClassification.startsWith('system_')
        ).length,

      proposedBasicRecordsRole:
        manifest.filter(
          x => x.roleAssignmentBasis === 'DEFAULT_BASIC_RECORDS_ROLE'
        ).length,

      accountsWithProposedRole:
        manifest.filter(x => Boolean(x.proposedVeridianRole)).length,

      caseVariantGroups:
        [...caseVariants.values()].filter(g => g.length > 1).length,

      possibleNameOrderVariantGroups: possibleVariants.length,

      systemAccounts:
        manifest.filter(x =>
          x.accountClassification.startsWith('system_')
        ).length,

      sharedAccounts:
        manifest.filter(x =>
          x.accountClassification.startsWith('shared_')
        ).length,

      targetAccountsCreatedOrModified: 0
    },

    manifest,
    unmatchedManualRoleAssignments,
    possibleNameOrderVariants: possibleVariants,

    safety: [
      'Reads only the completed copied archive; never connects to operational HospitalBooks SQL Server.',
      'Does not create, modify, activate, deactivate, or delete Veridian users.',
      'Does not read or export passwords, hashes, salts, tokens, or credentials.',
      'Preserves exact username spelling/casing; possible variants are flagged, never merged.',
      'The manually supplied roles are review inputs only; legacy RoleID values are not automatically mapped to Veridian roles.',
      'Actor/audit counts can include workflow, configuration, and administrative actions.',
      'No account is approved for provisioning by this report. Proposed roles are review recommendations only.',
      'Accounts without a manually supplied role receive a proposed basic Records role; this is not written to Veridian users.'
    ]
  };

  const outDir = path.resolve(process.cwd(), 'tmp');
  await mkdir(outDir, { recursive: true });

  const stamp = output.generatedAt.replace(/[:.]/g, '-');
  const base = path.join(
    outDir,
    'legacy-staff-full-account-reconciliation-' + stamp
  );

  await writeFile(base + '.json', JSON.stringify(output, null, 2), 'utf8');

  const lines = [
    '# Legacy Medisys full account reconciliation',
    '',
    '- Archive: ' + run.sourceServer + '/' + run.sourceDatabase,
    '- Snapshot: ' + run.runKey,
    '- Mode: read-only; no target account changes',
    '- Distinct Medisys usernames: ' + output.counts.distinctMedisysUsernames,
    '- With activity: ' + output.counts.usernamesWithActivity,
    '- Without activity: ' + output.counts.usernamesWithoutActivity,
    '- With manually assigned roles in inventory: ' + output.counts.withManualRole,
    '- Manually supplied role assignments: ' + output.counts.suppliedManualRoleAssignments,
    '- Matched manual role assignments: ' + output.counts.matchedManualRoleAssignments,
    '- Unmatched manual role assignments: ' + output.counts.unmatchedManualRoleAssignments,
    '- Requiring role assignment: ' + output.counts.requiringRole,
    '- Proposed basic Records roles: ' + output.counts.proposedBasicRecordsRole,
    '- Accounts with proposed roles: ' + output.counts.accountsWithProposedRole,
    '- Target accounts created or modified: 0',
    '',
    '| Username | Classification | Proposed role | Basis | Legacy roles | Activity records | Review |',
    '|---|---|---|---|---|---:|---|',

    ...manifest.map(x =>
      '| ' +
      x.legacyUsername.replace(/\|/g, '/') +
      ' | ' +
      x.accountClassification +
      ' | ' +
      (x.proposedVeridianRole ?? 'EXCLUDED') +
      ' | ' +
      x.roleAssignmentBasis +
      ' | ' +
      (x.legacyDefaultRoles
        .map(r => r.roleLabel ?? r.roleId ?? 'unknown')
        .join('; ') || '—') +
      ' | ' +
      x.activity.totalAttributedRecords +
      ' | ' +
      x.reviewStatus +
      ' |'
    ),

    '',
    '## Possible username variants (manual verification required)',

    ...possibleVariants.map(g => '- ' + g.join(' / ')),

    '',
    '## Manual role assignments not found in the account inventory (review required)',

    ...unmatchedManualRoleAssignments.map(
      x =>
        '- ' +
        x.legacyUsername +
        ' → ' +
        x.veridianRole +
        ' (' +
        x.reviewStatus +
        ')'
    ),

    '',
    '## Safety',

    ...output.safety.map(s => '- ' + s),

    ''
  ].join('\n');

  await writeFile(base + '.md', lines, 'utf8');

  console.log('LEGACY MEDISYS FULL ACCOUNT RECONCILIATION COMPLETE (READ ONLY)');
  console.log(JSON.stringify(output.counts, null, 2));
  console.log('Markdown: ' + path.relative(process.cwd(), base + '.md'));
  console.log('JSON: ' + path.relative(process.cwd(), base + '.json'));
}

main()
  .catch(e => {
    console.error('Legacy full account reconciliation failed:', e);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
