import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const SOURCE_SYSTEM = 'sqlserver';
const SOURCE_DATABASE = 'HospitalBooks';
const RELATED_TABLES = [
  'service_result_templates',
  'service_result_options',
  'Service_Tariff',
  'accreditor_service_exempts',
  'AccreditorServiceTopUps',
  'ANCServiceTable',
  'nhis_opd_claims_options',
] as const;
type Payload = Record<string, unknown>;
function obj(v: Prisma.JsonValue): Payload {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Payload : {};
}
function get(p: Payload, keys: string[]): unknown {
  for (const k of keys) if (p[k] !== null && p[k] !== undefined && String(p[k]).trim()) return p[k];
  return null;
}
function int(v: unknown): number | null {
  if (v === null || v === undefined || !String(v).trim()) return null;
  const n = Number.parseInt(String(v), 10);
  return Number.isFinite(n) ? n : null;
}
function str(v: unknown): string | null { return v === null || v === undefined ? null : String(v).trim() || null; }
function compact(p: Payload): Payload {
  const out: Payload = {};
  for (const [k,v] of Object.entries(p)) {
    if (v !== null && v !== undefined && String(v).trim() !== '') out[k] = String(v).length > 250 ? String(v).slice(0,250) + '…' : v;
  }
  return out;
}
async function main() {
  const [services, attendance, mappings, ...related] = await Promise.all([
    prisma.legacyImportRecord.findMany({where:{sourceSystem:SOURCE_SYSTEM,sourceDatabase:SOURCE_DATABASE,sourceTable:'Service_List'},select:{sourcePrimaryKey:true,payload:true}}),
    prisma.legacyImportRecord.findMany({where:{sourceSystem:SOURCE_SYSTEM,sourceDatabase:SOURCE_DATABASE,sourceTable:'Attendance_Service'},select:{payload:true}}),
    prisma.legacyServiceMapping.findMany({where:{sourceSystem:SOURCE_SYSTEM,sourceDatabase:SOURCE_DATABASE},select:{sourceServiceId:true,mappingStatus:true}}),
    ...RELATED_TABLES.map(sourceTable => prisma.legacyImportRecord.findMany({
      where:{sourceSystem:SOURCE_SYSTEM,sourceDatabase:SOURCE_DATABASE,sourceTable},
      select:{sourcePrimaryKey:true,payload:true},
    })),
  ]);
  const tx = new Map<number,number>();
  for (const row of attendance) {
    const p=obj(row.payload), id=int(get(p,['Service_ID','ServiceId','service_id']));
    if(id!==null) tx.set(id,(tx.get(id)??0)+1);
  }
  const mapped = new Map(mappings.map(m=>[m.sourceServiceId,m.mappingStatus]));
  const unresolved = services.flatMap(row=>{
    const p=obj(row.payload), id=int(get(p,['Service_ID','ServiceId','service_id']))??int(row.sourcePrimaryKey);
    if(id===null || !(tx.get(id)??0) || ['mapped','retired'].includes(mapped.get(id)??'')) return [];
    return [{id,code:str(get(p,['Service_Code','ServiceCode','Code','service_code'])),description:str(get(p,['Service_Description','Service_Name','Description','Name','service_description'])),transactions:tx.get(id)??0,categoryId:str(get(p,['Category_ID','CategoryId'])),financialCategoryId:str(get(p,['FinancialCategoryID','Financial_Category_ID','FinancialCategoryId'])),isTopUp:['1','true','yes','y'].includes(String(get(p,['IsTopUp','is_top_up','Is_Top_Up'])??'').toLowerCase())}];
  }).sort((a,b)=>b.transactions-a.transactions);
  const relatedData = RELATED_TABLES.map((table,i)=>{
    const rows=related[i] as Array<{sourcePrimaryKey:string,payload:Prisma.JsonValue}>;
    const keys=[...new Set(rows.flatMap(r=>Object.keys(obj(r.payload))))];
    const matched=unresolved.map(service=>{
      const matches=rows.filter(row=>{
        const p=obj(row.payload);
        return Object.entries(p).some(([k,v])=>{
          if(v===null||v===undefined) return false;
          const normalized=k.toLowerCase().replace(/[^a-z0-9]/g,'');
          const val=String(v).trim();
          const idField=normalized.includes('service') && (normalized.endsWith('id') || normalized.includes('serviceid'));
          return (idField && int(val)===service.id) || (service.code && ['servicecode','code'].includes(normalized) && val.toLowerCase()===service.code.toLowerCase());
        });
      }).slice(0,12).map(row=>({sourcePrimaryKey:row.sourcePrimaryKey,payload:compact(obj(row.payload))}));
      return matches.length?{legacyServiceId:service.id,legacyCode:service.code,description:service.description,records:matches}:null;
    }).filter(Boolean);
    return {table,rowCount:rows.length,fieldNames:keys,matchedServiceCount:matched.length,matches:matched};
  });
  const report={generatedAt:new Date().toISOString(),note:'Supporting legacy service metadata only. No patient identifiers or operational records are included. Related rows are joined by explicit service ID/code field matches; absence of a match does not prove no relationship.',unresolvedServiceCount:unresolved.length,services:unresolved,relatedTables:relatedData};
  const outputPath=resolve(process.cwd(),process.argv[2]??'tmp/legacy-service-evidence.json');
  await mkdir(resolve(outputPath,'..'),{recursive:true});
  await writeFile(outputPath,JSON.stringify(report,null,2)+'\n','utf8');
  console.log('LEGACY SERVICE EVIDENCE REPORT COMPLETE (READ ONLY)');
  console.log(JSON.stringify({
    outputPath,unresolvedServiceCount:unresolved.length,
    relatedTables:relatedData.map(t=>({table:t.table,stagedRows:t.rowCount,matchedServices:t.matchedServiceCount,fieldNames:t.fieldNames})),
    top20:unresolved.slice(0,20).map(s=>({id:s.id,code:s.code,description:s.description,transactions:s.transactions,topUp:s.isTopUp,category:s.categoryId,financialCategory:s.financialCategoryId,
      evidence:relatedData.filter(t=>t.matches.some(m=>m?.legacyServiceId===s.id)).map(t=>t.table)})),
  },null,2));
  console.log('No mappings, catalogue entries or operational HMS records were changed.');
}
main().catch(e=>{console.error('Evidence report failed:',e);process.exitCode=1;}).finally(async()=>{await prisma.$disconnect();});
