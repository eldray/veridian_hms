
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
  "evans.kwara": "pharmacist",
  "joel.haruna": "pharmacist",
  "bukari.dawda": "pharmacist",
  "isaac.abalori": "pharmacist",
  "adepa.nhyriaba": "doctor",
  "bismark.mensah": "records",
  "anane.emmanuel": "pharmacist",
  "solomon.gandaa": "doctor",
  "sulemana.abukari": "nurse",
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
  "dr.kamaldeen": "doctor",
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
  "amina.iddi": "midwife",
  "kodom.nuratu": "nurse",
  "konlan.stephen": "doctor",
  "maclean.bawumia": "doctor",
  "terkpernor.derrick": "doctor",
  "tia.moses": "lab_tech",
  "abdallah.iptihaj": "lab_tech",
  "baba.nantomah": "lab_tech",
  "huzeima.abdulai": "lab_tech",
  "hadija.osman": "midwife",
  "asumakai.margaret": "midwife",
  "fatawu7": "lab_tech",
  "pharmacy user": "pharmacist",
  "pharmacy.user": "pharmacist",
  "kumi.freda": "accounts",
  "rita.anane": "pharmacist",
  "mary.adongo": "lab_tech",
  "velda.agriwie": "midwife",
  "rufai.muffick": "midwife",
  "adane.joseph": "lab_tech",
  "enock.fuonin": "pharmacist",
  "salmatu.mumin": "pharmacist",
  "priscilla.owusuaa": "lab_tech",
  "ayisha.alhassan": "accounts",
  "anthony.moasan": "lab_tech",
  "obed.jeremiah": "lab_tech",
  "nayan.kenneth": "doctor",
  "henrietta.adu": "nurse",
  "rebecca.quarshie": "nurse",
  "tenzuuwa.yussif": "doctor",
  "hawa.malechi": "doctor",
  "alhassan.badaria": "doctor",
  "dr.yenzuo": "doctor",
  "kwame nambu": "doctor",
  "adamu.rabiatu": "doctor",
  "husna.musah": "doctor",
  "rashid.kawawa.abu": "doctor",
  "b.lawrencia": "doctor",
  "grace.awinbora": "doctor",
  "hafsat.abdulai": "doctor",
  "sophia.braimah": "doctor",
  "tahiru.mukarama": "doctor",
  "rahaina.daud": "doctor",
  "mohammed.ibrahim": "doctor",
  "dr.adelwin": "doctor",
  "muffick.rufai": "doctor",
  "faruk.alhassan": "doctor",
  "ayisha.mohammed": "doctor",
  "dr.samed": "doctor",
  "nuria.abdallah": "doctor",
  "dr.vicent": "doctor",
  "dr.anemana": "doctor",
  "agnes.akendoba": "doctor",
  "iddrisu.zakaria": "doctor",
  "dr. kelvin antwi": "doctor",
  "ruth.ekua": "doctor",
  "issahaku.yahaya": "doctor",
  "anthony.boakye": "doctor",
  "kyei.francis": "doctor",
  "doctor.joshua": "doctor",
  "john.abebrese": "doctor",
  "agyare.jacob": "doctor",
  "ebenezer.konlan": "doctor",
  "nafisah.tahidu": "doctor",
  "doodaa.alfred": "doctor",
  "harriet.kyei-ntim": "doctor",
  "percy.boakye": "doctor",
  "regina.takyiakwaa": "doctor",
  "dr.huseini": "doctor",
  "osei.monica": "doctor",
  "asiedu.paul": "doctor",
  "charity.adablah": "doctor",
  "paulina.danso": "doctor",
  "philemon.chandiku": "doctor",
  "sijaabom.lazarus": "doctor",
  "amidu.yakubu": "nurse",
  "gabriel.opoku": "doctor",
  "opoku.gabriel": "doctor",
  "billa.aziz": "lab_tech",
  "dr.haruna": "lab_tech",
  "lariba": "lab_tech",
  "eric.ntiamoah": "lab_tech",
  "eric.addo": "lab_tech",
  "nancy.manu": "lab_tech",
  "hannabel.odae": "accounts",
  "felicia.srigboh": "accounts",
  "osei.asibey": "accounts",
  "janet.adusah": "accounts",
  "rebecca.nartey": "accounts",
  "godfred.effah": "accounts",
  "mary.kpana": "accounts",
  "andara.bayensi": "pharmacist",
  "adishetu": "pharmacist",
  "stores.approver": "pharmacist",
  "store.approver": "pharmacist",
  "store.user": "pharmacist",
};

const activityBasedRoleProposals: Record<string, { role: string; evidence: string }> = {
  "jennifer.baoteng": { role: "accounts", evidence: "2,275 finance/payment actor records" },
  "clementina.ababio": { role: "accounts", evidence: "1,173 finance/payment actor records" },
  "robert.jaato": { role: "accounts", evidence: "864 finance/payment actor records" },
  "isaac.awortwe": { role: "accounts", evidence: "1,054 finance/payment actor records" },
  "monica.faah": { role: "accounts", evidence: "456 finance/payment actor records" },
  "kwame.nelson": { role: "accounts", evidence: "376 finance/payment actor records" },
  "daniel.badger": { role: "accounts", evidence: "327 finance/payment actor records" },
  "miriam acolatse": { role: "accounts", evidence: "315 finance/payment actor records" },
  "christian.whyte": { role: "accounts", evidence: "277 finance/payment actor records" },
  "ofori.bertha": { role: "accounts", evidence: "55 finance/payment actor records; same-person variant kept separate" },
  "jennifer.assan": { role: "accounts", evidence: "54 finance/payment actor records" },
  "yaa.sarah": { role: "accounts", evidence: "35 finance/payment actor records" },
  "mohammed.adam": { role: "lab_tech", evidence: "2,126 laboratory result/configuration actor records" },
  "eric.biyalam": { role: "lab_tech", evidence: "1,511 laboratory result/configuration actor records" },
  "asutani.augustine": { role: "lab_tech", evidence: "135 laboratory result/configuration actor records; verify bench-work versus configuration duties" },
  "suweidu.yakubu": { role: "lab_tech", evidence: "92 laboratory result/configuration actor records" }
};

const confirmedNameOrderVariantGroups = [
  ["Abdul.Wahab", "Wahab.Abdul"],
  ["Agnes .donkor", "Agnes.Donkor"],
  ["Amina.Iddi", "Iddi.Amina"],
  ["Amoah.Constance", "constance.amoah"],
  ["Belinda.Yeboah", "Yeboah.Belinda"],
  ["bertha.ofori", "OFORI.BERTHA"],
  ["cecilia.serwaa", "serwaa.cecilia"],
  ["dauda.iddrisu", "IDDRISU.DAUDA"],
  ["DUODU.THOMAS", "THOMAS.DUODU"],
  ["Felicia.Srigboh", "Srigboh.Felicia"],
  ["GABRIEL.OPOKU", "opoku.gabriel"],
  ["ken.kuleke", "kuleke.ken"],
  ["manu.rose", "ROSE.MANU"],
  ["Muffick.Rufai", "Rufai.Muffick"],
  ["OPOKU.SARAH", "SARAH.OPOKU"]
];

const confirmedDepartmentalAccountGroups = [
  {
    group: "Pharmacy departmental accounts",
    usernames: ["Pharmacy User", "Pharmacy.User"],
    proposedRole: "pharmacist",
    note: "User confirmed both accounts belong to pharmacy; preserve both exact usernames and all historical activity. This is a departmental identity grouping, not a database account merge."
  }
];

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
 const runKey=process.argv.find(v=>v.startsWith('--run-key='))?.slice(10)||DEFAULT_RUN_KEY;
 const database=process.env.LEGACY_SQLSERVER_DATABASE;
 if(!database) throw new Error('Missing LEGACY_SQLSERVER_DATABASE');
 const run=await prisma.legacyArchiveRun.findUnique({where:{sourceSystem_sourceDatabase_runKey:{sourceSystem:'sqlserver',sourceDatabase:database,runKey}},select:{id:true,status:true,sourceServer:true,sourceDatabase:true,runKey:true,completedAt:true}});
 if(!run||run.status!=='completed') throw new Error('Completed archive run not found: '+database+' / '+runKey);
 const tables=await prisma.legacyArchiveTable.findMany({where:{runId:run.id,sourceSchema:'dbo',status:'completed'},select:{id:true,sourceTable:true,archivedCount:true}});
 const byName=new Map(tables.map(t=>[t.sourceTable,t]));
 const menu=byName.get('App_Menu_Users');
 if(!menu) throw new Error('Archive missing dbo.App_Menu_Users');
 const menuRows=await prisma.legacyArchiveRow.findMany({where:{tableId:menu.id},select:{payload:true}});
 if(BigInt(menuRows.length)!==menu.archivedCount) throw new Error('App_Menu_Users archive count mismatch');
 const usernames=[...new Set(menuRows.map(r=>clean((r.payload as Record<string,unknown>).Name)).filter((v):v is string=>Boolean(v)))].sort((a,b)=>a.localeCompare(b));
 const sql = "SELECT btrim(e.value) AS username, t.\"sourceTable\" AS \"sourceTable\", e.key AS \"fieldName\", COUNT(*)::bigint AS records FROM legacy_archive_rows r JOIN legacy_archive_tables t ON t.\"id\"=r.\"tableId\" CROSS JOIN LATERAL jsonb_each_text(r.payload) e(key,value) WHERE t.\"runId\"=$1 AND t.\"sourceSchema\"='dbo' AND t.status='completed' AND lower(regexp_replace(e.key,'[^a-zA-Z0-9]','','g'))=ANY($2::text[]) AND NULLIF(btrim(e.value),'') IS NOT NULL GROUP BY btrim(e.value),t.\"sourceTable\",e.key ORDER BY btrim(e.value),t.\"sourceTable\",e.key";
 const activity=await prisma.$queryRawUnsafe<Array<{username:string;sourceTable:string;fieldName:string;records:bigint}>>(sql,run.id,actorKeys.map(k=>k.replace(/[^a-z0-9]/g,'')));
 const load=async(name:string)=>{const t=byName.get(name);if(!t)return [] as Record<string,unknown>[];const rows=await prisma.legacyArchiveRow.findMany({where:{tableId:t.id},select:{payload:true}});return rows.map(r=>r.payload as Record<string,unknown>);};
 const [defaults,roleDefs]=await Promise.all([load('User_Defaults'),load('UserRolesTable')]);
 const labels=new Map<string,string>();
 for(const r of roleDefs){const id=clean(r.RoleID??r.Role_Id),label=clean(r.Description??r.RoleName??r.Name);if(id&&label)labels.set(id,label);}
 const defaultsByName=new Map<string,Array<{roleId:string|null;roleLabel:string|null}>>();
 for(const r of defaults){const u=clean(r.SysUser_Name??r.Sys_User_Name??r.UserName??r.Username);if(!u)continue;const id=clean(r.RoleID??r.Role_Id);const list=defaultsByName.get(norm(u))??[];list.push({roleId:id,roleLabel:id?labels.get(id)??null:null});defaultsByName.set(norm(u),list);}
 const activityByName=new Map<string,Array<{sourceTable:string;fieldName:string;records:number;category:string}>>();
 const totals=new Map<string,number>(), modules=new Map<string,Map<string,number>>();
 for(const r of activity){const key=norm(r.username),count=Number(r.records),cat=category(r.sourceTable);const list=activityByName.get(key)??[];list.push({sourceTable:r.sourceTable,fieldName:r.fieldName,records:count,category:cat});activityByName.set(key,list);totals.set(key,(totals.get(key)??0)+count);const m=modules.get(key)??new Map<string,number>();m.set(cat,(m.get(cat)??0)+count);modules.set(key,m);}
 const departmentalUsernames = new Set(confirmedDepartmentalAccountGroups.flatMap(g => g.usernames.map(norm)));
 const manifest=usernames.map(username=>{const key=norm(username),isSystem=/^(nt authority\\|nt service\\)/i.test(username),shared=departmentalUsernames.has(key)||/^(obgy|store[. ]user|store[. ]approver|stores|stores[.]approver|shamrock)$/i.test(username);const manualRole=manualRoles[key]??null;const activityProposal=activityBasedRoleProposals[key]??null;const proposedRole=isSystem?null:manualRole??activityProposal?.role??'records';return {legacyUsername:username,accountClassification:isSystem?'system_account_review_exclude_from_staff_provisioning':shared?'shared_or_departmental_account_review':'individual_or_unclassified_account',manuallyAssignedVeridianRole:manualRole,activityBasedRoleProposal:activityProposal?.role??null,proposedVeridianRole:proposedRole,roleAssignmentBasis:isSystem?'SYSTEM_ACCOUNT_EXCLUDED':manualRole?'MANUALLY_SUPPLIED_ROLE':activityProposal?'ACTIVITY_EVIDENCE_PROPOSAL':'DEFAULT_BASIC_RECORDS_ROLE',roleAssignmentNote:isSystem?'System/service account; do not provision as staff.':manualRole?'Retains the manually supplied role as a review proposal.':activityProposal?activityProposal.evidence+'. Activity is evidence for review, not confirmation of job title.':'No reliable job-role evidence; proposes restricted basic Records access as the least-privilege holding role until verified.',legacyDefaultRoles:defaultsByName.get(key)??[],activity:{totalAttributedRecords:totals.get(key)??0,byCategory:Object.fromEntries([...(modules.get(key)??new Map())].sort(([a],[b])=>a.localeCompare(b))),bySourceField:(activityByName.get(key)??[]).sort((a,b)=>b.records-a.records)},reviewStatus:isSystem?'SYSTEM_ACCOUNT_EXCLUDED':manualRole?'MANUAL_ROLE_SUPPLIED_IDENTITY_AND_STATUS_REVIEW_REQUIRED':activityProposal?'ACTIVITY_EVIDENCE_PROPOSAL_REVIEW_REQUIRED':'BASIC_RECORDS_ROLE_PROPOSED_REVIEW_REQUIRED',targetAccountDecision:'NOT_CREATED',approvedVeridianUsername:'',approvedVeridianRole:'',reviewerNotes:''};});
 const caseVariants=new Map<string,string[]>();for(const u of usernames){const a=caseVariants.get(norm(u))??[];a.push(u);caseVariants.set(norm(u),a);}
 const tokenGroups=new Map<string,string[]>();for(const u of usernames){const sig=u.toLowerCase().split(/[._\s-]+/).filter(Boolean).sort().join('|');const a=tokenGroups.get(sig)??[];a.push(u);tokenGroups.set(sig,a);}
 const confirmedVariantKeys = new Set([...confirmedNameOrderVariantGroups.flat(), ...confirmedDepartmentalAccountGroups.flatMap(g => g.usernames)].map(norm));
 const possibleVariants=[...tokenGroups.values()].filter(g=>g.length>1&&!g.every(u=>confirmedVariantKeys.has(norm(u))));
 const output={generatedAt:new Date().toISOString(),archive:{sourceServer:run.sourceServer,sourceDatabase:run.sourceDatabase,runKey:run.runKey,completedAt:run.completedAt},mode:'read-only full Medisys account inventory, archived actor-field reconciliation, and basic-role proposals',activityFieldPolicy:{matchedKeys:actorKeys,note:'Activity counts are attributed records, not proof of current employment, job title, or final clinical authorship.'},counts:{appMenuUserRows:menuRows.length,distinctMedisysUsernames:usernames.length,usernamesWithActivity:manifest.filter(x=>x.activity.totalAttributedRecords>0).length,usernamesWithoutActivity:manifest.filter(x=>!x.activity.totalAttributedRecords).length,withManualRole:manifest.filter(x=>x.manuallyAssignedVeridianRole).length,withActivityBasedRoleProposal:manifest.filter(x=>x.roleAssignmentBasis==='ACTIVITY_EVIDENCE_PROPOSAL').length,requiringRole:manifest.filter(x=>['DEFAULT_BASIC_RECORDS_ROLE','ACTIVITY_EVIDENCE_PROPOSAL'].includes(x.roleAssignmentBasis)).length,proposedBasicRecordsRole:manifest.filter(x=>x.roleAssignmentBasis==='DEFAULT_BASIC_RECORDS_ROLE').length,accountsWithProposedRole:manifest.filter(x=>Boolean(x.proposedVeridianRole)).length,caseVariantGroups:[...caseVariants.values()].filter(g=>g.length>1).length,possibleNameOrderVariantGroups:possibleVariants.length,systemAccounts:manifest.filter(x=>x.accountClassification.startsWith('system_')).length,sharedAccounts:manifest.filter(x=>x.accountClassification.startsWith('shared_')).length,targetAccountsCreatedOrModified:0},manifest,possibleNameOrderVariants:possibleVariants,confirmedSamePersonUsernameGroups:confirmedNameOrderVariantGroups,confirmedDepartmentalAccountGroups,safety:['Reads only the completed copied archive; never connects to operational HospitalBooks SQL Server.','Does not create, modify, activate, deactivate, or delete Veridian users.','Does not read or export passwords, hashes, salts, tokens, or credentials.','Preserves exact username spelling/casing; confirmed same-person and departmental groups are documented, but account rows and historical transactions are never merged or rewritten.','The manually supplied roles are review inputs only; legacy RoleID values are not automatically mapped to Veridian roles.','Actor/audit counts can include workflow, configuration, and administrative actions.','No account is approved for provisioning by this report. Proposed roles are review recommendations only.','Every non-system username receives a role proposal: manually supplied role, activity-based role proposal where evidence is strong, or restricted basic Records holding role where evidence is insufficient. None is written to Veridian users.']};
 const outDir=path.resolve(process.cwd(),'tmp');await mkdir(outDir,{recursive:true});const stamp=output.generatedAt.replace(/[:.]/g,'-');const base=path.join(outDir,'legacy-staff-full-account-reconciliation-'+stamp);
 await writeFile(base+'.json',JSON.stringify(output,null,2),'utf8');
 const unassignedActivityLines = manifest
  .filter(x => x.roleAssignmentBasis === 'DEFAULT_BASIC_RECORDS_ROLE')
  .sort((a, b) => b.activity.totalAttributedRecords - a.activity.totalAttributedRecords || a.legacyUsername.localeCompare(b.legacyUsername))
  .map(x => {
    const topCategory = (Object.entries(x.activity.byCategory) as [string, number][]).sort((a, b) => b[1] - a[1])[0];
    const topSource = x.activity.bySourceField[0];
    return '| ' + x.legacyUsername.replace(/\|/g, '/') + ' | ' + x.activity.totalAttributedRecords + ' | ' +
      (topCategory ? topCategory[0] + ' (' + topCategory[1] + ')' : 'No attributed activity') + ' | ' +
      (topSource ? topSource.sourceTable + '.' + topSource.fieldName + ' (' + topSource.records + ')' : '—') + ' |';
  });
 const lines=['# Legacy Medisys full account reconciliation','','- Archive: '+run.sourceServer+'/'+run.sourceDatabase,'- Snapshot: '+run.runKey,'- Mode: read-only; no target account changes','- Distinct Medisys usernames: '+output.counts.distinctMedisysUsernames,'- With activity: '+output.counts.usernamesWithActivity,'- Without activity: '+output.counts.usernamesWithoutActivity,'- With manually assigned roles: '+output.counts.withManualRole,'- With activity-based role proposals: '+output.counts.withActivityBasedRoleProposal,'- Requiring role review (activity proposals plus basic Records holding proposals): '+output.counts.requiringRole,'- Target accounts created or modified: 0','','| Username | Classification | Proposed role | Assignment basis | Legacy roles | Activity records | Review |','|---|---|---|---|---|---:|---|',...manifest.map(x=>'| '+x.legacyUsername.replace(/\|/g,'/')+' | '+x.accountClassification+' | '+(x.proposedVeridianRole??'EXCLUDED')+' | '+x.roleAssignmentBasis+' | '+(x.legacyDefaultRoles.map(r=>r.roleLabel??r.roleId??'unknown').join('; ')||'—')+' | '+x.activity.totalAttributedRecords+' | '+x.reviewStatus+' |'),'','## Unassigned accounts: most frequent recorded activity','','| Username | Activity records | Most frequent activity category | Leading source table and actor field |','|---|---:|---|---|',...unassignedActivityLines,'','## Confirmed same-person username groups',...confirmedNameOrderVariantGroups.map(g=>'- '+g.join(' / ')),'','## Confirmed departmental account groups',...confirmedDepartmentalAccountGroups.map(g=>'- **'+g.group+'** ('+g.proposedRole+'): '+g.usernames.join(' / ')+' — '+g.note),'','## Possible username variants (manual verification required)',...(possibleVariants.length?possibleVariants.map(g=>'- '+g.join(' / ')):['- None identified.']),'','## Safety',...output.safety.map(s=>'- '+s),''].join('\n');
 await writeFile(base+'.md',lines,'utf8');console.log('LEGACY MEDISYS FULL ACCOUNT RECONCILIATION COMPLETE (READ ONLY)');console.log(JSON.stringify(output.counts,null,2));console.log('Markdown: '+path.relative(process.cwd(),base+'.md'));console.log('JSON: '+path.relative(process.cwd(),base+'.json'));
}

main()
  .catch(e => {
    console.error('Legacy full account reconciliation failed:', e);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
