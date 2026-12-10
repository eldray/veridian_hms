import { PrismaClient } from "@prisma/client";

const p = new PrismaClient();

const rows = [
  { id: 1359, code: "INVE122", description: "MALARIA CARD TEST (DIPSTIK ASSAY/RAPID CARD)", target: "cmxchp73807dtu87kjr0bbu6q", targetCode: "INVE122", count: 729 },
  { id: 1382, code: "INVE149", description: "TYPHI DOT", target: "cmxchp82t07jlu87kwx068fls", targetCode: "INVE149", count: 524 },
  { id: 747, code: "INVE56D", description: "GLUCOSE-6-PHOSPHATE DEHYDROGENASE (G6PD)", target: "cmxchp6jx07axu87konc0jits", targetCode: "INVE56D", count: 492 },
  { id: 1343, code: "INVE105", description: "HEPATITIS C SCREENING", target: "cmxchp6ro07c5u87kmh481htv", targetCode: "INVE105", count: 320 },
  { id: 731, code: "HB", description: "HAEMOGLOBIN ESTIMATION (HB)", target: "cmxchp6lg07b5u87k1pel2iqv", targetCode: "INVE60D", count: 291 },
  { id: 735, code: "INVE66D", description: "HIGH VAGINAL SWAB ROUTINE EXAMINATION", target: "cmxchp6t107cdu87kags7dgpo", targetCode: "INVE66D", count: 204 },
  { id: 615, code: "HINVES10", description: "LIVER FUNCTION TEST (LFT)", target: "cmxchp70z07dhu87k80w9l2c6", targetCode: "INVE74D", count: 142 },
  { id: 1350, code: "INVE112", description: "RENAL FUNCTION TEST", target: "cmxchp7i107fpu87kceqda3jp", targetCode: "INVE112", count: 136 },
  { id: 680, code: "INVE113", description: "SEMEN ANALYSIS", target: "cmxchp7jx07g5u87k54aknwz7", targetCode: "INVE113", count: 128 },
  { id: 748, code: "INVE75D", description: "LIPID PROFILE", target: "cmxchp70607ddu87k7kg6ldnt", targetCode: "INVE75D", count: 76 },
  { id: 1335, code: "INVE07E", description: "SERUM ELECTROLYTE (NA+, K+)", target: "cmxchp7n307gtu87kscz4van9", targetCode: "INVE07E", count: 17 },
  { id: 679, code: "HINVES74", description: "HCV", target: "cmxchp6ro07c5u87kmh481htv", targetCode: "INVE105", count: 13 },
  { id: 734, code: "INVE65D", description: "HIGH VAGINAL SWAB FOR C/S", target: "cmxchp6sc07c9u87kqgcvneco", targetCode: "INVE65D", count: 13 },
];

async function main() {
  for (const r of rows) {
    const target = await p.serviceCatalog.findUnique({ where: { id: r.target } });
    if (!target || target.code !== r.targetCode || !target.isActive) {
      throw new Error(`Target validation failed for legacy ID ${r.id}`);
    }
  }

  for (const r of rows) {
    await p.legacyServiceMapping.upsert({
      where: {
        sourceSystem_sourceDatabase_sourceServiceId: {
          sourceSystem: "sqlserver",
          sourceDatabase: "HospitalBooks",
          sourceServiceId: r.id,
        },
      },
      create: {
        sourceSystem: "sqlserver",
        sourceDatabase: "HospitalBooks",
        sourceServiceId: r.id,
        sourceCode: r.code,
        sourceDescription: r.description,
        targetServiceCatalogId: r.target,
        mappingStatus: "mapped",
        mappingNotes: `${r.count} historical transactions. Mapped to active Veridian ${r.targetCode} catalogue service; original legacy ID and transaction references retained.`,
      },
      update: {
        sourceCode: r.code,
        sourceDescription: r.description,
        targetServiceCatalogId: r.target,
        mappingStatus: "mapped",
        mappingNotes: `${r.count} historical transactions. Mapped to active Veridian ${r.targetCode} catalogue service; original legacy ID and transaction references retained.`,
      },
    });
  }

  console.log("SAVED DIAGNOSTIC MAPPINGS:");
  console.log(JSON.stringify(
    await p.legacyServiceMapping.findMany({
      where: {
        sourceSystem: "sqlserver",
        sourceDatabase: "HospitalBooks",
        sourceServiceId: { in: rows.map(r => r.id) },
      },
      orderBy: { sourceServiceId: "asc" },
    }),
    null,
    2
  ));
}

main().catch(console.error).finally(() => p.$disconnect());
