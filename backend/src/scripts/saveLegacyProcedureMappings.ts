
import { PrismaClient } from "@prisma/client";

const p = new PrismaClient();

async function main() {
  const rows = [
    [5759, "ZOOM", "MINOR SUTURING/DRESSING", "cmxchpd9g08q9u87kiy3yfktg", "Dressing And Minor Suturing (PROC-ZOOM07A)"],
    [586, "ASUR19A", "INTERNAL HERNIA REPAIR", "cmxchp9ym07v1u87kc5cngess", "Internal Hernia Repair (PROC-ASUR19A)"],
    [5798, "ASUREXC", "LIPOMA EXCISION", "cmxchpc9r08elu87k1hnwy6k6", "Excision of Soft Tissue Lumps (PROC-ORTH07A)"],
    [591, "ASUR31A", "INCISION,DRAINAGE AND DEBRIDEMENT-GENERAL SURGERY", "cmxchpa5407w9u87ksd0dhj7d", "Incision, Drainage and Debridement (PROC-ASUR31A)"],
    [5684, "ZOOM05A.", "POST OPERATION WOUND", "cmxchpd8508ptu87ko8p2dd3j", "Change of Dressing (PROC-ZOOM05A)"],
    [583, "ASUR08A", "LAPAROTOMY FOR PERITONITIS", "cmxchp9ru07ttu87kdybwf4ev", "Laparotomy for Peritonitis (PROC-ASUR08A)"],
    [587, "ASUR20A", "EXTERNAL HERNIA REPAIR", "cmxchp9z807v5u87k9fa4xjk4", "External Hernia Repair (PROC-ASUR20A)"],
    [5799, "APPE", "LAPAROSCOPIC APPENDECTOMY", "cmxchpdc508r5u87kikbfr8h8", "Laparoscopic Appendectomy (PROC-surg01L)"],
    [590, "ASUR30A", "GENERAL SURGERY EXCISION BIOPSY", "cmxchpa4i07w5u87k2l3k0bqx", "General Surgery Excision Biopsy (PROC-ASUR30A)"],
    [1313, "ASUR13A", "LAPAROTOMY AND AP RESECTION >=12 YRS", "cmxchp9up07udu87k9rru6skn", "Laparotomy and AP Resection (PROC-ASUR13A)"],
    [580, "ASUR05A", "EXCISION OF NECK SWELLINGS", "cmxchp9q107thu87kg0qk0wnz", "Excision of Neck Swellings (PROC-ASUR05A)"],
    [1311, "ASUR11A", "LAPAROTOMY AND COLON RESECTION >=12 YRS", "cmxchp9tg07u5u87k95oxdppk", "Laparotomy and Colon Resection (PROC-ASUR11A)"],
    [581, "ASUR06A", "LAPAROTOMY FOR SOLID ORGAN SURGERY", "cmxchp9ql07tlu87kw867bo9w", "Laparotomy for Solid Organ Surgery (PROC-ASUR06A)"],
    [584, "ASUR15A", "OPERATIONS ON ANUS", "cmxchp9w907ulu87kfzjvwmx0", "Operations on Anus (PROC-ASUR15A)"]
  ] as const;

  const targets = await p.serviceCatalog.findMany({
    where: { id: { in: rows.map(r => r[3]) }, isActive: true },
    select: { id: true }
  });

  const found = new Set(targets.map(t => t.id));
  const missing = rows.filter(r => !found.has(r[3]));

  if (missing.length) {
    throw new Error("Missing or inactive target IDs: " + missing.map(r => r[0]).join(", "));
  }

  await p.$transaction(async tx => {
    for (const [id, code, description, target, targetName] of rows) {
      await tx.legacyServiceMapping.upsert({
        where: {
          sourceSystem_sourceDatabase_sourceServiceId: {
            sourceSystem: "sqlserver",
            sourceDatabase: "HospitalBooks",
            sourceServiceId: id
          }
        },
        create: {
          sourceSystem: "sqlserver",
          sourceDatabase: "HospitalBooks",
          sourceServiceId: id,
          sourceCode: code,
          sourceDescription: description,
          targetServiceCatalogId: target,
          mappingStatus: "mapped",
          mappingNotes: `Mapped to existing Veridian procedure ${targetName}; preserve legacy service ID, code and historical transaction references.`,
          reviewedAt: new Date()
        },
        update: {
          sourceCode: code,
          sourceDescription: description,
          targetServiceCatalogId: target,
          mappingStatus: "mapped",
          mappingNotes: `Mapped to existing Veridian procedure ${targetName}; preserve legacy service ID, code and historical transaction references.`,
          reviewedAt: new Date()
        }
      });

      console.log("SAVED:", id, code);
    }
  });

  console.log("TOTAL SAVED:", rows.length);
}

main()
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => p.$disconnect());
