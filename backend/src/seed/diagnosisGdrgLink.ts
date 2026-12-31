/**
 * seed_diagnosis_gdrg_links.ts
 *
 * Matches every diagnosis in the diagnoses seed data to its correct GDRG(s)
 * following the NHIA Tariffs Operation Manual 2022 rules:
 *
 * MATCHING LOGIC (from Manual Sections 7.3–7.5 and Annex C):
 * ─────────────────────────────────────────────────────────────
 * 1. Age split: codes ending 'A' = adults (≥12 yrs), 'C' = children (<12 yrs).
 *    One GDRGTariffDiagnosis row is created per age group that applies.
 *    For most medical conditions BOTH rows are created (adult MEDI + child PAED).
 *
 * 2. MDC assignment by primary diagnosis category:
 *    • Surgical/procedural → ASUR (adult) / PSUR (child)
 *    • Medical conditions  → MEDI (adult) / PAED (child)
 *    • OB/GYN             → OBGY
 *    • Dental              → DENT
 *    • ENT                 → ENTH
 *    • Eye                 → OPHT
 *    • Orthopaedics/trauma → ORTH
 *    • Reconstructive      → RSUR
 *    • OPD consultation    → OPDC (general OPD is always the fallback)
 *
 * 3. isPrimary = true marks the SINGLE most common / clinically obvious GDRG
 *    for that diagnosis — used for auto-resolution tie-breaking in GDRGResolver.
 *
 * 4. For diagnoses that are BOTH OPD (OPDC) AND inpatient (MEDI/PAED), we link
 *    both so the resolver can pick based on encounterCategory.
 *
 * HOW TO RUN:
 *   npx ts-node seed_diagnosis_gdrg_links.ts
 * 
 *   npx ts-node src/seed/seed_diagnosis_gdrg_links.ts 
 * 
 *   OR compile and run with your existing seed runner.
 *
 * PREREQUISITES: All Diagnosis and GDRGTariff rows must already exist in the DB.
 */

import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

// ─────────────────────────────────────────────────────────────────────────────
// TYPE: one mapping record
// ─────────────────────────────────────────────────────────────────────────────
interface DiagnosisGDRGMapping {
  icdCode: string;          // must match Diagnosis.icdCode exactly
  gdrgCodes: string[];      // all applicable GDRG codes from the tariff manual
  isPrimaryGdrg: string;    // the single best GDRG (auto-resolve tie-break)
  mappedIcdCode?: string;   // override if annex C lists a slightly different ICD
  notes?: string;
  /** Candidate mapping only; never seeded into automatic claim resolution until Annex C is verified. */
  status?: 'verified' | 'provisional';
}

// ─────────────────────────────────────────────────────────────────────────────
// MASTER MAPPING TABLE
// Derived from NHIA Tariffs Manual 2022 Annex C, Sections 7–9, and the
// clinical grouping rules described in the manual.
//
// Convention for gdrgCodes arrays:
//   [adult GDRG, child GDRG, optional OPD code]
//   OPDC06A/OPDC06C = General OPD (always applicable as fallback)
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Any diagnosis can end in a detention for observation and treatment, which NHIS bills as ZOOM02
 * (adult / child) whatever the diagnosis. Every seeded diagnosis therefore also links both, never as
 * the primary G-DRG. The principal-G-DRG resolver only picks them for a detention stay and the age band
 * chooses between them.
 */
export const DETENTION_GDRG_CODES = ['ZOOM02A', 'ZOOM02C'] as const;
export const withDetentionGdrgs = (codes: readonly string[]): string[] =>
  Array.from(new Set([...codes, ...DETENTION_GDRG_CODES]));

export const MAPPINGS: DiagnosisGDRGMapping[] = [

  // ══════════════════════════════════════════════════════════════
  // SECTION 1: COMMUNICABLE — IMMUNIZABLE
  // ══════════════════════════════════════════════════════════════

  // Polio → MEDI11A (paralytic conditions) adult; PAED19C child
  // OPD → OPDC06A/C
  { icdCode: 'A80.9', gdrgCodes: ['MEDI11A', 'PAED19C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI11A', notes: 'Annex C: Polio is listed under MEDI11 Paralytic Conditions (adult) and PAED19 Paralytic Conditions (child).' },

  // General meningitis/systemic infection mappings; TB meningitis is separately grouped under MEDI10/PAED18.
  { icdCode: 'A39.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A39.0 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A39.4', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A39.4 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'G00.9', gdrgCodes: ['MEDI30A', 'PAED38C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI30A', notes: 'Annex C: MEDI30 lists G00 bacterial meningitis; PAED38 lists G00. Retain adult and paediatric links.', status: 'verified' },
  { icdCode: 'G00.1', gdrgCodes: ['MEDI30A', 'PAED38C'], isPrimaryGdrg: 'MEDI30A', notes: 'Annex C: MEDI30 lists G00 bacterial meningitis; PAED38 lists G00. Retain adult and paediatric links.', status: 'verified' },
  { icdCode: 'G00.2', gdrgCodes: ['MEDI30A', 'PAED38C'], isPrimaryGdrg: 'MEDI30A', notes: 'Annex C: MEDI30 lists G00 bacterial meningitis; PAED38 lists G00. Retain adult and paediatric links.', status: 'verified' },
  { icdCode: 'G00.3', gdrgCodes: ['MEDI30A', 'PAED38C'], isPrimaryGdrg: 'MEDI30A', notes: 'Annex C: MEDI30 lists G00 bacterial meningitis; PAED38 lists G00. Retain adult and paediatric links.', status: 'verified' },
  { icdCode: 'G03.9', gdrgCodes: ['MEDI30A', 'PAED38C'], isPrimaryGdrg: 'MEDI30A', notes: 'Annex C explicitly lists G03.9 under MEDI30 and PAED38 meningitis groupings.', status: 'verified' },
  { icdCode: 'A87.9', gdrgCodes: ['MEDI30A', 'PAED38C'], isPrimaryGdrg: 'MEDI30A', notes: 'Annex C lists A87 viral meningitis under MEDI30 and PAED38; this subcode is within the listed A87 category.', status: 'verified' },
  { icdCode: 'A17.0', gdrgCodes: ['MEDI10A', 'PAED18C'], isPrimaryGdrg: 'MEDI10A', notes: 'Annex C: TB meningitis is listed under MEDI10 Non-Traumatic Coma (adult) and PAED18 Non-Traumatic Coma (child).' },

  // Neonatal tetanus → PAED14C (neonatal septicaemia / severe neonatal infections)
  { icdCode: 'A33', gdrgCodes: ['PAED14C'], isPrimaryGdrg: 'PAED14C', notes: 'Annex C: Neonatal tetanus is listed under PAED14 Neonatal Septicaemia / Severe neonatal infections.' },

  // Pertussis → MEDI31A (localised infections) adult; PAED39C child
  { icdCode: 'A37.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A37.0 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A37.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A37.9 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },

  // Diphtheria → MEDI31A adult; PAED39C child
  { icdCode: 'A36.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A36.9 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },

  // Measles → MEDI31A adult; PAED39C child
  { icdCode: 'B05.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact B05.9 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },

  // Yellow fever → MEDI30A adult; PAED38C child
  { icdCode: 'A95.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A95.9 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },

  // Tetanus → MEDI30A (systemic infections, as per manual section 4.1)
  { icdCode: 'A35', gdrgCodes: ['MEDI30A'], isPrimaryGdrg: 'MEDI30A', notes: 'Annex C lists A35 under adult MEDI30 Systemic Infections; it is not listed in paediatric PAED38.' , status: 'verified' },

  // Tuberculosis → MEDI31A adult; PAED39C child (per manual: pneumonia/TB = localised infection)
  { icdCode: 'A15.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A15.0 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A15.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A15.1 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A15.2', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A15.2 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A15.3', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A15.3 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A15.6', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A15.6 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A16.2', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A16.2 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A19.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A19.9 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },

  // ══════════════════════════════════════════════════════════════
  // SECTION 2: COMMUNICABLE — NON-IMMUNIZABLE
  // ══════════════════════════════════════════════════════════════

  // NHIA Annex C lists B54 under malaria (MEDI28/PAED36), B50 under blackwater
  // fever (MEDI29/PAED37), and B50.0 separately under cerebral malaria
  // (MEDI41/PAED46). Do not extend the B54 grouping to B50.8, B51.9 or B52.9.
  { icdCode: 'B50.8', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: ICD-10 defines B50.8 as other severe/complicated falciparum malaria; Annex C does not list this exact subcode under MEDI28 or PAED36, and MEDI29/PAED37 are restricted to blackwater fever. Retain OPD fallback only pending NHIA clarification.', status: 'provisional' },
  { icdCode: 'B51.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: Annex C lists B54 under malaria but does not list B51.9; do not infer an inpatient family link from the broad malaria category.', status: 'provisional' },
  { icdCode: 'B52.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: Annex C lists B54 under malaria but does not list B52.9; do not infer an inpatient family link from the broad malaria category.', status: 'provisional' },
  { icdCode: 'B54', gdrgCodes: ['MEDI28A', 'PAED36C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI28A', notes: 'Annex C explicitly lists B54 under adult MEDI28 Malaria and paediatric PAED36 Malaria.', status: 'verified' },

  // Cerebral malaria has its own exact adult and paediatric groupings.
  { icdCode: 'B50.0', gdrgCodes: ['MEDI41A', 'PAED46C'], isPrimaryGdrg: 'MEDI41A', notes: 'Annex C explicitly lists B50.0 under MEDI41 and PAED46 Cerebral Malaria.', status: 'verified' },

  // Typhoid / Paratyphoid → MEDI31A adult; PAED39C child
  { icdCode: 'A01.0', gdrgCodes: ['MEDI30A', 'PAED38C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI30A', notes: 'Annex C lists A01.0 under adult MEDI30 Systemic Infections and paediatric PAED38 Severe Infections; procedure tariffs remain linked only through completed procedures.', status: 'verified' },
  { icdCode: 'A01.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: this subcode is not explicitly identified in the reviewed Annex C entries; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A01.2', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: this subcode is not explicitly identified in the reviewed Annex C entries; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A01.3', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: this subcode is not explicitly identified in the reviewed Annex C entries; retain general OPD fallback only.', status: 'provisional' },

  // Cholera → MEDI23A (diarrhoea/vomiting) adult; PAED31C child
  { icdCode: 'A00.9', gdrgCodes: ['MEDI23A', 'PAED31C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI23A' },

  // Diarrhoeal diseases → MEDI23A adult; PAED31C child
  { icdCode: 'A03.0', gdrgCodes: ['MEDI23A'], isPrimaryGdrg: 'MEDI23A', notes: 'Annex C lists the A03 Shigellosis family under adult MEDI23; the paediatric PAED31 entry is specifically A03.9.' },
  { icdCode: 'A03.1', gdrgCodes: ['MEDI23A'], isPrimaryGdrg: 'MEDI23A', notes: 'Annex C lists the A03 Shigellosis family under adult MEDI23; the paediatric PAED31 entry is specifically A03.9.' },
  { icdCode: 'A03.2', gdrgCodes: ['MEDI23A'], isPrimaryGdrg: 'MEDI23A', notes: 'Annex C lists the A03 Shigellosis family under adult MEDI23; the paediatric PAED31 entry is specifically A03.9.' },
  { icdCode: 'A03.3', gdrgCodes: ['MEDI23A'], isPrimaryGdrg: 'MEDI23A', notes: 'Annex C lists the A03 Shigellosis family under adult MEDI23; the paediatric PAED31 entry is specifically A03.9.' },
  { icdCode: 'A03.8', gdrgCodes: ['MEDI23A'], isPrimaryGdrg: 'MEDI23A', notes: 'Annex C lists the A03 Shigellosis family under adult MEDI23; the paediatric PAED31 entry is specifically A03.9.' },
  { icdCode: 'A03.9', gdrgCodes: ['MEDI23A', 'PAED31C'], isPrimaryGdrg: 'MEDI23A' },
  { icdCode: 'A04.5', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A04.5 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A06.0', gdrgCodes: ['MEDI23A'], isPrimaryGdrg: 'MEDI23A', notes: 'Annex C lists A06.0 under adult MEDI23; no exact paediatric PAED31 entry was identified.', status: 'verified' },
  { icdCode: 'A06.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A06.1 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A06.4', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional diagnosis-only mapping: Annex C references A06.4 in specific ASUR procedure groups; surgical tariffs must come from the completed procedure mapping, not a medical diagnosis link.', status: 'provisional' },
  { icdCode: 'A07.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A07.1 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A07.2', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A07.2 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A08.4', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A08.4 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A09', gdrgCodes: ['MEDI23A', 'PAED31C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI23A' },

  // Viral hepatitis → MEDI24A (liver diseases) adult; PAED32C child
  { icdCode: 'B15.9', gdrgCodes: ['MEDI24A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI24A', notes: 'Annex C lists B15 acute hepatitis A under adult MEDI24, but PAED32 does not list B15. Retain adult MEDI24 only; no paediatric link is evidenced.', status: 'verified' },
  { icdCode: 'B16.9', gdrgCodes: ['MEDI24A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI24A', notes: 'Annex C lists B16 acute hepatitis B under adult MEDI24, but PAED32 does not list B16. Retain adult MEDI24 only; no paediatric link is evidenced.', status: 'verified' },
  { icdCode: 'B18.1', gdrgCodes: ['MEDI24A', 'PAED32C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI24A', notes: 'Annex C lists B18 chronic viral hepatitis under both adult MEDI24 and paediatric PAED32; retain both age-band links.', status: 'verified' },
  { icdCode: 'B18.2', gdrgCodes: ['MEDI24A', 'PAED32C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI24A', notes: 'Annex C lists B18 chronic viral hepatitis under both adult MEDI24 and paediatric PAED32; retain both age-band links.', status: 'verified' },
  { icdCode: 'Z22', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: Z22 is a carrier/status code and is not listed among the hepatitis diagnosis indications in adult MEDI24 or paediatric PAED32. Do not infer active liver disease from carrier status; retain general OPD fallbacks pending NHIA clarification.', status: 'provisional' },

  // Schistosomiasis: Annex C names B65.9 only as an indication for ASUR28 genitourinary surgery.
  // Do not assign that surgical tariff from diagnosis alone; keep OPD fallback until a
  // matching completed procedure is recorded and retain the diagnosis mapping as provisional.
  { icdCode: 'B65.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: B65.9 appears in Annex C only as an ASUR28 procedure indication; no MEDI31/PAED39 diagnosis-only link is established. Surgical G-DRG must come from the completed procedure.', status: 'provisional' },

  // Guinea worm: no exact diagnosis-to-G-DRG entry was identified in Annex C.
  { icdCode: 'B72', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact B72 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },

  // Onchocerciasis / filariasis: do not infer MEDI31/PAED39 from a broad infection family.
  { icdCode: 'B73', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact B73 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'B74.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact B74.9 mapping not confirmed in Annex C; retain general OPD fallback only. B74 is mentioned as an indication in specific surgical groups, which does not establish a diagnosis-only medical grouping.', status: 'provisional' },

  // Buruli ulcer (A31.1): no exact MEDI35/PAED43 diagnosis mapping was identified in Annex C.
  { icdCode: 'A31.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A31.1 mapping not confirmed in Annex C; retain general OPD fallback only.', status: 'provisional' },

  // Leprosy: no exact A30.9 diagnosis mapping identified in Annex C.
  { icdCode: 'A30.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact A30.9 diagnosis-to-G-DRG mapping not identified in Annex C; retain general OPD fallbacks only.', status: 'provisional' },

  // HIV/AIDS → MEDI38A (retroviral / immunosuppression) adult; PAED45C child
  { icdCode: 'B24', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: Annex C lists B20 and its B20.0–B20.9 disease subcodes under MEDI38/PAED45, but does not list B24. Do not infer HIV disease grouping from this distinct code; retain general OPD fallbacks pending NHIA clarification.', status: 'provisional' },
  { icdCode: 'B20.0', gdrgCodes: ['MEDI38A', 'PAED45C'], isPrimaryGdrg: 'MEDI38A' },
  { icdCode: 'Z21', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: Annex C lists B20 and its B20.0–B20.9 disease subcodes under MEDI38/PAED45, but does not list Z21. Do not infer HIV disease grouping from this distinct code; retain general OPD fallbacks pending NHIA clarification.', status: 'provisional' },

  // Mumps: do not infer a localised-infection grouping from the broad viral-infection family.
  { icdCode: 'B26.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact B26.9 diagnosis-to-G-DRG mapping not identified in Annex C; retain general OPD fallbacks only.', status: 'provisional' },

  // Helminth infections: MEDI26 lists B83.9 (helminthiasis) and B89 (parasitic disease),
  // but that does not validate these distinct ICD-10 subcodes as MEDI31/PAED39 indications.
  { icdCode: 'B76.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact B76.9 diagnosis-to-G-DRG mapping not identified in Annex C. MEDI26 generic B83.9/B89 entries do not establish this exact subcode mapping.', status: 'provisional' },
  { icdCode: 'B77.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact B77.9 diagnosis-to-G-DRG mapping not identified in Annex C. MEDI26 generic B83.9/B89 entries do not establish this exact subcode mapping.', status: 'provisional' },
  { icdCode: 'B79', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact B79 diagnosis-to-G-DRG mapping not identified in Annex C; retain general OPD fallbacks only.', status: 'provisional' },

  // Chickenpox → MEDI31A; PAED39C
  { icdCode: 'B01.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A' },

  // URTI → MEDI31A (localised infections, per manual pneumonia/URTI rule); PAED39C
  { icdCode: 'J06.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: J06.9 is not explicitly listed in the reviewed MEDI31/PAED39 rows; retain general OPD fallbacks only.', status: 'provisional' },
  { icdCode: 'J00', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: J00 is not explicitly listed in the reviewed MEDI31/PAED39 rows; retain general OPD fallbacks only.', status: 'provisional' },
  { icdCode: 'J01.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Verified: Annex C lists J01 acute sinusitis under adult MEDI31 and paediatric PAED39; J01.9 is within that listed ICD-10 category.', status: 'verified' },
  { icdCode: 'J32.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Verified: Annex C explicitly lists J32.9 under adult MEDI31 and paediatric PAED39 chronic/localised infections.', status: 'verified' },
  { icdCode: 'J02.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Verified: Annex C explicitly lists J02.9 under adult MEDI31 and paediatric PAED39.', status: 'verified' },
  { icdCode: 'J02.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: Annex C lists J02.9 pharyngitis, not J02.0; do not infer the grouping across distinct ICD-10 subcodes.', status: 'provisional' },
  { icdCode: 'J03.9', gdrgCodes: ['ENTH08A', 'ENTH08C', 'OPDC04A', 'OPDC04C'], isPrimaryGdrg: 'OPDC04A' },
  { icdCode: 'J04.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: J04.0 is not explicitly listed in the reviewed MEDI31/PAED39 rows; retain general OPD fallbacks only.', status: 'provisional' },
  { icdCode: 'J20.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },

  // Pneumonia → MEDI31A (per manual: pneumonia billed under localised infection); PAED39C
  { icdCode: 'J18.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Verified: Annex C explicitly lists J18.9 under adult MEDI31 and paediatric PAED39.', status: 'verified' },
  { icdCode: 'J18.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: Annex C lists J18.9, not J18.1, under localised infections. Do not infer the inpatient group across distinct ICD-10 subcodes.', status: 'provisional' },
  { icdCode: 'J18.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: Annex C lists J18.9, not J18.0, under localised infections. Do not infer the inpatient group across distinct ICD-10 subcodes.', status: 'provisional' },
  { icdCode: 'J13', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: exact J13 mapping not identified in the MEDI31/PAED39 localised-infection rows; retain OPD fallbacks only.', status: 'provisional' },
  // Annex C lists J21/J21.9 under PAED30 Obstructive Airway Disease; no adult MEDI22 J21 entry is listed.
  { icdCode: 'J21.9', gdrgCodes: ['PAED30C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'PAED30C', notes: 'Verified: Annex C lists J21 acute bronchiolitis and J21.9 under PAED30 Obstructive Airway Disease <12 years. No adult J21 entry is listed in MEDI22.', status: 'verified' },

  // Septicaemia → MEDI30A (systemic infections); PAED38C
  { icdCode: 'A40.9', gdrgCodes: ['MEDI30A', 'PAED38C'], isPrimaryGdrg: 'MEDI30A', notes: 'Annex C lists A40 streptococcal septicaemia under MEDI30 and PAED38; this subcode is within the listed A40 category.', status: 'verified' },
  { icdCode: 'A41.0', gdrgCodes: ['MEDI30A', 'PAED38C'], isPrimaryGdrg: 'MEDI30A', notes: 'Annex C lists A41 other septicaemia under MEDI30 and PAED38; this subcode is within the listed A41 category.', status: 'verified' },
  { icdCode: 'A41.9', gdrgCodes: ['MEDI30A', 'PAED38C'], isPrimaryGdrg: 'MEDI30A', notes: 'Annex C explicitly lists A41.9 under MEDI30 and PAED38; retain both age-band links.', status: 'verified' },

  // ══════════════════════════════════════════════════════════════
  // SECTION 3: NON-COMMUNICABLE
  // ══════════════════════════════════════════════════════════════

  // Malnutrition → MEDI05A adult; PAED05C child
  { icdCode: 'E43', gdrgCodes: ['MEDI05A', 'PAED05C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI05A', notes: 'Annex C lists E43 under adult MEDI05 and paediatric PAED05; retain both age-band links.', status: 'verified' },
  { icdCode: 'E44.0', gdrgCodes: ['PAED05C'], isPrimaryGdrg: 'PAED05C', notes: 'Annex C lists E44 under paediatric PAED05 but does not list E44 under adult MEDI05; retain paediatric link only.', status: 'verified' },
  { icdCode: 'E44.1', gdrgCodes: ['PAED05C'], isPrimaryGdrg: 'PAED05C', notes: 'Annex C lists E44 under paediatric PAED05 but does not list E44 under adult MEDI05; retain paediatric link only.', status: 'verified' },
  { icdCode: 'E46', gdrgCodes: ['PAED05C'], isPrimaryGdrg: 'PAED05C', notes: 'Annex C lists E46 under paediatric PAED05; adult MEDI05 lists E43 and E55.9 only.', status: 'verified' },
  { icdCode: 'E64.0', gdrgCodes: ['PAED05C'], isPrimaryGdrg: 'PAED05C', notes: 'Annex C lists E64 under paediatric PAED05; adult MEDI05 does not list E64.', status: 'verified' },

  // Obesity → MEDI04A (other endocrine); PAED04C
  { icdCode: 'E66.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: obesity E66.9 is not listed under adult MEDI04 or paediatric PAED04 in Annex C; retain general OPD fallbacks pending NHIA clarification.', status: 'provisional' },
  { icdCode: 'E66', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: obesity E66 is not listed under adult MEDI04 or paediatric PAED04 in Annex C; retain general OPD fallbacks pending NHIA clarification.', status: 'provisional' },
  { icdCode: 'E66.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: obesity E66.0 is not listed under adult MEDI04 or paediatric PAED04 in Annex C; retain general OPD fallbacks pending NHIA clarification.', status: 'provisional' },

  // Anaemia → MEDI06A adult; PAED06C child
  { icdCode: 'D50.9', gdrgCodes: ['MEDI06A', 'PAED06C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI06A', notes: 'Annex C explicitly lists D50.9 under adult MEDI06 and paediatric PAED06.', status: 'verified' },
  { icdCode: 'D51.9', gdrgCodes: ['MEDI06A', 'PAED06C'], isPrimaryGdrg: 'MEDI06A', notes: 'Annex C lists D51.9 under both adult MEDI06 and paediatric PAED06.', status: 'verified' },
  { icdCode: 'D52.9', gdrgCodes: ['MEDI06A', 'PAED06C'], isPrimaryGdrg: 'MEDI06A', notes: 'Annex C lists D52 folate-deficiency anaemia under both adult MEDI06 and paediatric PAED06.', status: 'verified' },

  // Other nutritional diseases → MEDI04A (other endocrine/nutritional); PAED04C
  { icdCode: 'E01.8', gdrgCodes: ['MEDI01A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI01A', status: 'verified', notes: 'Verified adult link only: Annex C MEDI01 explicitly lists E01.8. PAED01 does not list E01.8; no paediatric link is inferred.' },
  { icdCode: 'E02', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: E02 subclinical iodine-deficiency hypothyroidism is not listed in the reviewed MEDI01, MEDI04, PAED01 or PAED04 entries. Keep general OPD fallbacks only.' },
  { icdCode: 'E50.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: E50.9 is not listed in the reviewed adult MEDI05 or paediatric PAED05/PAED04 entries; do not infer a vitamin-deficiency grouping from neighbouring codes.', status: 'provisional' },
  { icdCode: 'E55.9', gdrgCodes: ['MEDI05A', 'PAED05C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI05A', notes: 'Annex C lists E55.9 vitamin D deficiency under both adult MEDI05 and paediatric PAED05; correct the prior MEDI04/PAED04 assignment.', status: 'verified' },
  { icdCode: 'E54', gdrgCodes: ['PAED05C'], isPrimaryGdrg: 'PAED05C', notes: 'Annex C lists E54 (scurvy) under paediatric PAED05; adult MEDI05 lists E43 and E55.9 only.', status: 'verified' },
  { icdCode: 'E52', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: E52 is not listed in the reviewed adult MEDI05 or paediatric PAED05/PAED04 entries; retain general OPD fallbacks pending NHIA clarification.', status: 'provisional' },

  // Hypertension → MEDI32A adult; PAED40C child
  { icdCode: 'I10', gdrgCodes: ['MEDI32A', 'PAED40C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI32A', notes: 'Verified: Annex C lists I10 essential (primary) hypertension under adult MEDI32 and paediatric PAED40.', status: 'verified' },
  { icdCode: 'I11.9', gdrgCodes: ['MEDI32A', 'PAED40C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI32A', notes: 'Verified: Annex C lists I11 hypertensive heart disease under adult MEDI32 and paediatric PAED40.', status: 'verified' },
  { icdCode: 'I12.9', gdrgCodes: ['MEDI32A', 'PAED40C'], isPrimaryGdrg: 'MEDI32A', notes: 'Verified: Annex C lists I12 hypertensive renal disease under adult MEDI32 and paediatric PAED40.', status: 'verified' },

  // General heart disease → MEDI07A adult; PAED15C child. Age-band links are limited to exact Annex C entries.
  { icdCode: 'I20.9', gdrgCodes: ['MEDI33A', 'PAED41C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI33A', notes: 'Verified: Annex C lists I20 angina pectoris under adult MEDI33 and paediatric PAED41.', status: 'verified' },
  { icdCode: 'I20.8', gdrgCodes: ['MEDI33A', 'PAED41C'], isPrimaryGdrg: 'MEDI33A', notes: 'Verified: ICD-10 I20.8 is a specified angina code within the I20 family explicitly listed under adult MEDI33 and paediatric PAED41.', status: 'verified' },
  { icdCode: 'I20.0', gdrgCodes: ['MEDI33A', 'PAED41C'], isPrimaryGdrg: 'MEDI33A', notes: 'Verified: Annex C explicitly lists I20.0 unstable angina under adult MEDI33 and paediatric PAED41.', status: 'verified' },
  { icdCode: 'I21.9', gdrgCodes: ['MEDI33A', 'PAED41C'], isPrimaryGdrg: 'MEDI33A', notes: 'Verified: Annex C lists I21 acute myocardial infarction under adult MEDI33 and paediatric PAED41.', status: 'verified' },
  { icdCode: 'I21.0', gdrgCodes: ['MEDI33A', 'PAED41C'], isPrimaryGdrg: 'MEDI33A', notes: 'Verified: ICD-10 I21.0 is an acute myocardial infarction subcode within the I21 family explicitly listed under adult MEDI33 and paediatric PAED41.', status: 'verified' },
  { icdCode: 'I21.4', gdrgCodes: ['MEDI33A', 'PAED41C'], isPrimaryGdrg: 'MEDI33A', notes: 'Verified: ICD-10 I21.4 is an acute myocardial infarction subcode within the I21 family explicitly listed under adult MEDI33 and paediatric PAED41.', status: 'verified' },
  { icdCode: 'I25.9', gdrgCodes: ['MEDI33A', 'PAED41C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI33A', notes: 'Verified: Annex C lists I25 chronic ischaemic heart disease under adult MEDI33 and paediatric PAED41.', status: 'verified' },
  { icdCode: 'I50.9', gdrgCodes: ['MEDI07A', 'PAED15C'], isPrimaryGdrg: 'MEDI07A', notes: 'Verified: Annex C lists I50.9 under adult MEDI07 and paediatric PAED15.', status: 'verified' },
  { icdCode: 'I50.1', gdrgCodes: ['MEDI07A'], isPrimaryGdrg: 'MEDI07A', notes: 'Verified: Annex C lists I50.1 under adult MEDI07; paediatric PAED15 does not list I50.1.', status: 'verified' },
  { icdCode: 'I48.9', gdrgCodes: ['MEDI07A'], isPrimaryGdrg: 'MEDI07A', notes: 'Verified: Annex C lists the I48 arrhythmia family under adult MEDI07; paediatric PAED15 does not list I48.', status: 'verified' },
  { icdCode: 'I48.0', gdrgCodes: ['MEDI07A'], isPrimaryGdrg: 'MEDI07A', notes: 'Verified: Annex C lists the I48 arrhythmia family under adult MEDI07; paediatric PAED15 does not list I48.', status: 'verified' },
  { icdCode: 'I48.2', gdrgCodes: ['MEDI07A'], isPrimaryGdrg: 'MEDI07A', notes: 'Verified: Annex C lists the I48 arrhythmia family under adult MEDI07; paediatric PAED15 does not list I48.', status: 'verified' },
  { icdCode: 'I46.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: I46.9 is not listed in the reviewed adult MEDI07 or paediatric PAED15 heart-disease entries; retain general OPD fallback only pending NHIA clarification.', status: 'provisional' },
  { icdCode: 'I42.9', gdrgCodes: ['MEDI07A', 'PAED15C'], isPrimaryGdrg: 'MEDI07A', notes: 'Verified: Annex C lists I42 cardiomyopathy under adult MEDI07 and paediatric PAED15.', status: 'verified' },
  { icdCode: 'I09.9', gdrgCodes: ['MEDI07A'], isPrimaryGdrg: 'MEDI07A', notes: 'Verified: Annex C lists the I09 family under adult MEDI07; paediatric PAED15 does not list I09.', status: 'verified' },
  { icdCode: 'R07', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: chest-pain symptom code R07 is not listed as a heart-disease diagnosis in the reviewed adult MEDI07 or paediatric PAED15 entries; retain general OPD fallback only.', status: 'provisional' },
  // Congenital heart disease
  { icdCode: 'Q24.9', gdrgCodes: ['MEDI07A', 'PAED15C'], isPrimaryGdrg: 'PAED15C', notes: 'Verified: Annex C explicitly lists Q24.9 under adult MEDI07 and paediatric PAED15.', status: 'verified' },
  { icdCode: 'Q21.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: Q21.0 is not listed in the reviewed adult MEDI07 or paediatric PAED15 congenital-heart-disease entries; only Q24.9 is listed. Retain general OPD fallback only.', status: 'provisional' },
  { icdCode: 'Q21.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: Q21.1 is not listed in the reviewed adult MEDI07 or paediatric PAED15 congenital-heart-disease entries; only Q24.9 is listed. Retain general OPD fallback only.', status: 'provisional' },

  // Stroke → MEDI14A adult; PAED22C child
  { icdCode: 'I64', gdrgCodes: ['MEDI14A', 'PAED18C'], isPrimaryGdrg: 'MEDI14A', status: 'verified', notes: 'Verified: Annex C lists I64 under adult MEDI14 and paediatric PAED18 (Non-Traumatic Coma); PAED22 does not list I64.' },

  // Diabetes — simple: Annex C lists E10 and E11 under adult MEDI02. PAED02 lists E14 and E10 (uncontrolled blood glucose); do not extend that paediatric entry to E10.9 or E11.9 without an exact match.
  { icdCode: 'E10.9', gdrgCodes: ['MEDI02A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI02A', status: 'verified', notes: 'Verified adult link only: Annex C MEDI02 lists E10 insulin-dependent diabetes. PAED02 lists E10 as uncontrolled blood glucose, not the E10.9 uncomplicated subtype; no paediatric link is inferred.' },
  { icdCode: 'E11.9', gdrgCodes: ['MEDI02A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI02A', status: 'verified', notes: 'Verified adult link only: Annex C MEDI02 lists E11 non-insulin-dependent diabetes. PAED02 does not list E11; no paediatric link is inferred.' },
  { icdCode: 'Z92.2', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: Z92.2 is a history/status code, not a diabetes diagnosis listed under MEDI02 or PAED02. Keep general OPD fallbacks only.' },
  // The reviewed MEDI03/PAED03 entries list specific diabetes complication codes. These catalogue subcodes are not exact Annex C entries; do not infer an inpatient grouping.
  { icdCode: 'E10.3', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: E10.3 is not an exact code listed in MEDI03 or PAED03. Keep general OPD fallbacks only pending NHIA clarification.' },
  { icdCode: 'E10.4', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: E10.4 is not an exact code listed in MEDI03 or PAED03. Keep general OPD fallbacks only pending NHIA clarification.' },
  { icdCode: 'E10.6', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: E10.6 is not an exact code listed in MEDI03 or PAED03. Keep general OPD fallbacks only pending NHIA clarification.' },
  { icdCode: 'E10.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: MEDI03 lists E14.1 diabetes ketoacidosis, not E10.1. Keep general OPD fallbacks only pending NHIA clarification.' },
  { icdCode: 'E10.2', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: E10.2 is not an exact code listed in MEDI03 or PAED03. Keep general OPD fallbacks only pending NHIA clarification.' },
  { icdCode: 'E11.3', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: E11.3 is not an exact code listed in MEDI03 or PAED03. Keep general OPD fallbacks only pending NHIA clarification.' },
  { icdCode: 'E11.4', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: E11.4 is not an exact code listed in MEDI03 or PAED03. Keep general OPD fallbacks only pending NHIA clarification.' },
  { icdCode: 'E11.6', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: E11.6 is not an exact code listed in MEDI03 or PAED03. Keep general OPD fallbacks only pending NHIA clarification.' },
  { icdCode: 'E11.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: MEDI03 lists E14.1 diabetes ketoacidosis, not E11.1. Keep general OPD fallbacks only pending NHIA clarification.' },
  { icdCode: 'E11.2', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: E11.2 is not an exact code listed in MEDI03 or PAED03. Keep general OPD fallbacks only pending NHIA clarification.' },

  // Rheumatism / arthritis → OPDC06A/C OPD; MEDI for admitted
  { icdCode: 'M06.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'M05.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'M19.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'M17.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'M16.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'M10.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },

  // Sickle cell disease → MEDI16A adult; PAED24C child
  { icdCode: 'D57.3', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: Annex C lists D57.0 haemoglobinopathy with crisis under MEDI16/PAED24, but does not list D57.3 sickle-cell trait. Do not infer a crisis tariff from trait status; retain general OPD fallbacks pending NHIA clarification.', status: 'provisional' },

  // Asthma → MEDI22A (obstructive airway) adult; PAED30C child
  { icdCode: 'J45.9', gdrgCodes: ['MEDI22A', 'PAED30C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI22A' },
  { icdCode: 'J45', gdrgCodes: ['MEDI22A', 'PAED30C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },

  // COPD → MEDI22A; PAED30C
  { icdCode: 'J44.9', gdrgCodes: ['MEDI22A', 'PAED30C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI22A' },
  { icdCode: 'J44.1', gdrgCodes: ['MEDI22A', 'PAED30C'], isPrimaryGdrg: 'MEDI22A' },
  { icdCode: 'J43.9', gdrgCodes: ['MEDI22A', 'PAED30C'], isPrimaryGdrg: 'MEDI22A' },
  { icdCode: 'J42', gdrgCodes: ['MEDI22A', 'PAED30C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI22A' },

  // Cancers
  // Breast → MEDI39A (chemo) or ASUR23A (mastectomy); OPD OPDC06A
  { icdCode: 'C50.9', gdrgCodes: ['ASUR23A', 'MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  // Cervical → MEDI39A / MEDI40A; OBGY39A (Wertheim's)
  { icdCode: 'C53.9', gdrgCodes: ['MEDI39A', 'MEDI40A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A', notes: 'Invasive cervical cancer retains its medical oncology groups. OBGY39 is linked from the completed Wertheim procedure rather than inferred from C53.9 alone.' },
  // Lymphoma → MEDI39A; PAED47C/PAED51C
  { icdCode: 'C81.9', gdrgCodes: ['MEDI39A', 'PAED51C', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C85.9', gdrgCodes: ['MEDI39A', 'PAED47C', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C83.7', gdrgCodes: ['PAED51C', 'MEDI39A'], isPrimaryGdrg: 'PAED51C' },
  // Prostate
  { icdCode: 'C61', gdrgCodes: ['MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  // HCC / liver cancer
  { icdCode: 'C22.0', gdrgCodes: ['MEDI24A', 'MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI24A' },
  { icdCode: 'C22.9', gdrgCodes: ['MEDI24A', 'MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI24A' },
  // All other cancers → MEDI39A
  { icdCode: 'C00.9', gdrgCodes: ['MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C02.9', gdrgCodes: ['MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C06.9', gdrgCodes: ['MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C15.9', gdrgCodes: ['MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C16.9', gdrgCodes: ['MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C18.9', gdrgCodes: ['MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C20', gdrgCodes: ['MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C25.9', gdrgCodes: ['MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C32.9', gdrgCodes: ['MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C34.9', gdrgCodes: ['MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C56', gdrgCodes: ['MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A', notes: 'Ovarian malignancy retains the medical oncology group; OBGY20 is procedure-driven and must come from a completed abdominal hysterectomy.' },
  { icdCode: 'C67.9', gdrgCodes: ['MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C64', gdrgCodes: ['MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C43.9', gdrgCodes: ['MEDI18A', 'MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI18A' },
  { icdCode: 'C73', gdrgCodes: ['MEDI39A', 'ASUR01A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C91.0', gdrgCodes: ['PAED49C', 'MEDI39A'], isPrimaryGdrg: 'PAED49C' },
  { icdCode: 'C92.0', gdrgCodes: ['MEDI39A', 'PAED47C'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C91.1', gdrgCodes: ['MEDI39A', 'PAED47C'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C92.1', gdrgCodes: ['MEDI39A', 'PAED47C'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C90.0', gdrgCodes: ['MEDI39A', 'OPDC06A'], isPrimaryGdrg: 'MEDI39A' },
  { icdCode: 'C69.2', gdrgCodes: ['PAED52C', 'OPHT01A', 'OPDC06A'], isPrimaryGdrg: 'PAED52C' },
  { icdCode: 'D24', gdrgCodes: ['ASUR23A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },

  // ══════════════════════════════════════════════════════════════
  // SECTION 4: MENTAL HEALTH
  // ══════════════════════════════════════════════════════════════
  // All psychiatric → MEDI30A (systemic) or OPDC06A. Manual groups most
  // psychiatric as MEDI30 (systemic illness) for inpatient admissions.
  { icdCode: 'F20.9', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'MEDI30A' },
  { icdCode: 'F25.9', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'MEDI30A' },
  { icdCode: 'F23.9', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'MEDI30A' },
  { icdCode: 'F22.0', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F31.3', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F31.2', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F31.9', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F32.9', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F33.9', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F41.1', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F41.0', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F41.9', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F42.9', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F43.1', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F43.0', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F43.2', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F44.9', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F48.9', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F10.2', gdrgCodes: ['MEDI36A', 'OPDC06A'], isPrimaryGdrg: 'MEDI36A' },
  { icdCode: 'F12.2', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F17.2', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F11.2', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F84.0', gdrgCodes: ['MEDI30A', 'PAED38C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'PAED38C' },
  { icdCode: 'F84.5', gdrgCodes: ['MEDI30A', 'PAED38C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'PAED38C' },
  { icdCode: 'F90.9', gdrgCodes: ['MEDI30A', 'PAED38C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'PAED38C' },
  { icdCode: 'F79', gdrgCodes: ['MEDI30A', 'PAED38C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'PAED38C' },
  { icdCode: 'F91.3', gdrgCodes: ['PAED38C', 'OPDC06C'], isPrimaryGdrg: 'OPDC06C' },
  { icdCode: 'F91.9', gdrgCodes: ['PAED38C', 'OPDC06C'], isPrimaryGdrg: 'OPDC06C' },
  { icdCode: 'F81.9', gdrgCodes: ['PAED38C', 'OPDC06C'], isPrimaryGdrg: 'OPDC06C' },
  { icdCode: 'F95.2', gdrgCodes: ['MEDI30A', 'PAED38C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'Q90.9', gdrgCodes: ['PAED38C', 'OPDC06C'], isPrimaryGdrg: 'PAED38C' },

  // Annex C: MEDI12 lists G40 (epilepsy) and R56; PAED20 lists G41 and R56.8,
  // but does not list G40 or R56.0. Keep these mappings adult-only.
  { icdCode: 'G40.9', gdrgCodes: ['MEDI12A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI12A', notes: 'Verified: Annex C lists G40 epilepsy under adult MEDI12; PAED20 does not list G40.', status: 'verified' },
  { icdCode: 'G40.3', gdrgCodes: ['MEDI12A'], isPrimaryGdrg: 'MEDI12A', notes: 'Verified at the G40 epilepsy group level in adult MEDI12; no paediatric G40 entry is listed under PAED20.', status: 'verified' },
  { icdCode: 'G40.1', gdrgCodes: ['MEDI12A'], isPrimaryGdrg: 'MEDI12A', notes: 'Verified at the G40 epilepsy group level in adult MEDI12; no paediatric G40 entry is listed under PAED20.', status: 'verified' },
  { icdCode: 'R56.0', gdrgCodes: ['MEDI12A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI12A', notes: 'Verified at the R56 convulsions group level in adult MEDI12. PAED20 lists R56.8 specifically, not R56.0.', status: 'verified' },

  // Annex C lists cerebral palsy under adult MEDI11 and MEDI14; the paediatric
  // entry is G80.9 under PAED22 only (not PAED19).
  { icdCode: 'G80.9', gdrgCodes: ['MEDI11A', 'MEDI14A', 'PAED22C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI11A', notes: 'Verified: Annex C lists G80 under adult MEDI11 and MEDI14, and G80.9 under paediatric PAED22.', status: 'verified' },
  { icdCode: 'G80.0', gdrgCodes: ['MEDI11A', 'MEDI14A'], isPrimaryGdrg: 'MEDI11A', notes: 'Verified at the G80 cerebral palsy group level under adult MEDI11 and MEDI14; no exact paediatric G80.0 entry is listed.', status: 'verified' },
  { icdCode: 'G80.1', gdrgCodes: ['MEDI11A', 'MEDI14A'], isPrimaryGdrg: 'MEDI11A', notes: 'Verified at the G80 cerebral palsy group level under adult MEDI11 and MEDI14; no exact paediatric G80.1 entry is listed.', status: 'verified' },

  // ══════════════════════════════════════════════════════════════
  // SECTION 5: SPECIALIZED CONDITIONS
  // ══════════════════════════════════════════════════════════════

  // Eye infections → OPDC05A/C OPD; OPHT procedures if surgical
  { icdCode: 'H10.9', gdrgCodes: ['OPDC05A', 'OPDC05C', 'OPHT03A', 'OPHT03C'], isPrimaryGdrg: 'OPDC05A' },
  { icdCode: 'H10.1', gdrgCodes: ['OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPDC05A' },
  { icdCode: 'H10.0', gdrgCodes: ['OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPDC05A' },
  { icdCode: 'B30.9', gdrgCodes: ['OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPDC05A' },
  { icdCode: 'H00.0', gdrgCodes: ['OPHT12A', 'OPHT12C', 'OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPHT12A' },
  { icdCode: 'H16.0', gdrgCodes: ['OPHT07A', 'OPHT07C', 'OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPHT07A' },
  { icdCode: 'H01.0', gdrgCodes: ['OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPDC05A' },

  // Cataract → OPHT10A/C; with IOL → OPHT18A
  { icdCode: 'H26.9', gdrgCodes: ['OPHT10A', 'OPHT10C', 'OPHT18A', 'OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPHT10A' },
  { icdCode: 'H25.9', gdrgCodes: ['OPHT10A', 'OPHT10C', 'OPHT18A', 'OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPHT10A' },

  // Glaucoma → OPHT09A/C OPD; OPDC05 for consultation
  { icdCode: 'H40.9', gdrgCodes: ['OPHT09A', 'OPHT09C', 'OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPDC05A' },
  { icdCode: 'H40.1', gdrgCodes: ['OPHT09A', 'OPHT09C', 'OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPDC05A' },
  { icdCode: 'H40.0', gdrgCodes: ['OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPDC05A' },

  // Trachoma → OPDC05A/C; OPHT06A/C eyelid (for trichiasis surgery)
  { icdCode: 'A71.9', gdrgCodes: ['OPHT06A', 'OPHT06C', 'OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPDC05A' },

  // Otitis media → OPDC04A/C ENT; ENTH14 if abscess/drainage needed
  { icdCode: 'H66.9', gdrgCodes: ['OPDC04A', 'OPDC04C', 'ENTH14A', 'ENTH14C'], isPrimaryGdrg: 'OPDC04A' },
  { icdCode: 'H65.0', gdrgCodes: ['OPDC04A', 'OPDC04C'], isPrimaryGdrg: 'OPDC04A' },
  { icdCode: 'H66.0', gdrgCodes: ['OPDC04A', 'OPDC04C'], isPrimaryGdrg: 'OPDC04A' },
  { icdCode: 'H66.1', gdrgCodes: ['OPDC04A', 'OPDC04C'], isPrimaryGdrg: 'OPDC04A' },
  { icdCode: 'H70.9', gdrgCodes: ['ENTH05A', 'ENTH05C', 'OPDC04A', 'OPDC04C'], isPrimaryGdrg: 'ENTH05A' },

  // Other ear infections → OPDC04A/C; ENTH20 for OPD procedures
  { icdCode: 'H60.9', gdrgCodes: ['OPDC04A', 'OPDC04C', 'ENTH20A', 'ENTH20C'], isPrimaryGdrg: 'OPDC04A' },
  { icdCode: 'H60.5', gdrgCodes: ['OPDC04A', 'OPDC04C', 'ENTH20A', 'ENTH20C'], isPrimaryGdrg: 'OPDC04A' },
  { icdCode: 'H61.2', gdrgCodes: ['ENTH20A', 'ENTH20C', 'OPDC04A', 'OPDC04C'], isPrimaryGdrg: 'ENTH20A' },

  // Dental caries → DENT03/04/05
  { icdCode: 'K02.9', gdrgCodes: ['DENT03A', 'DENT03C', 'DENT04A', 'DENT04C', 'DENT05A', 'DENT05C', 'OPDC03A', 'OPDC03C'], isPrimaryGdrg: 'DENT04A' },

  // Dental swellings/abscess → DENT10A/C (I&D)
  { icdCode: 'K04.7', gdrgCodes: ['DENT10A', 'DENT10C', 'OPDC03A', 'OPDC03C'], isPrimaryGdrg: 'DENT10A' },

  // Traumatic oral conditions → DENT15A/C (suturing)
  { icdCode: 'S09.9', gdrgCodes: ['DENT15A', 'DENT15C'], isPrimaryGdrg: 'DENT15A' },

  // Periodontal diseases → DENT06/07
  { icdCode: 'K05.6', gdrgCodes: ['DENT06A', 'DENT06C', 'DENT07A', 'DENT07C', 'OPDC03A', 'OPDC03C'], isPrimaryGdrg: 'DENT06A' },
  { icdCode: 'K06.8', gdrgCodes: ['DENT07A', 'DENT07C', 'OPDC03A', 'OPDC03C'], isPrimaryGdrg: 'OPDC03A' },

  // Other oral conditions
  { icdCode: 'B37.0', gdrgCodes: ['OPDC03A', 'OPDC03C', 'DENT24A', 'DENT24C'], isPrimaryGdrg: 'OPDC03A' },
  { icdCode: 'K13.7', gdrgCodes: ['DENT11A', 'DENT11C', 'OPDC03A', 'OPDC03C'], isPrimaryGdrg: 'OPDC03A' },

  // Cerebral palsy (already above in mental health)
  // Liver diseases → MEDI24A; PAED32C
  { icdCode: 'K74.6', gdrgCodes: ['MEDI24A', 'PAED32C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI24A', notes: 'Verified: Annex C lists K74 (fibrosis and cirrhosis of liver) under both adult MEDI24 and paediatric PAED32.', status: 'verified' },
  { icdCode: 'K70.9', gdrgCodes: ['MEDI24A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI24A', notes: 'Verified: Annex C lists K70 alcoholic liver disease under adult MEDI24; PAED32 does not list K70. Remove the unsupported paediatric link.', status: 'verified' },
  { icdCode: 'K70.3', gdrgCodes: ['MEDI24A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI24A', notes: 'Verified at the K70 alcoholic liver disease family level under adult MEDI24; PAED32 does not list K70. Remove the unsupported paediatric link.', status: 'verified' },
  { icdCode: 'K76.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: K76.0 fatty liver is not listed in the reviewed adult MEDI24 or paediatric PAED32 diagnosis entries. Do not infer a general liver-disease G-DRG from an unlisted K76 subcode.' },
  { icdCode: 'K76.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: K76.9 unspecified liver disease is not listed in the reviewed adult MEDI24 or paediatric PAED32 diagnosis entries. Do not infer a general liver-disease G-DRG from an unlisted K76 subcode.' },

  // UTI → MEDI31A (localised); PAED39C
  { icdCode: 'N39.0', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'N10', gdrgCodes: ['MEDI19A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI19A', status: 'verified', notes: 'Verified adult link only: Annex C lists N10 acute tubulo-interstitial nephritis under adult MEDI19. PAED27 lists N00 and N04, not N10; no paediatric link is inferred.' },
  { icdCode: 'N30.0', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'R30.0', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },

  // Skin diseases → MEDI18A adult; PAED26C child
  { icdCode: 'L01.0', gdrgCodes: ['PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'PAED39C', notes: 'Verified: Annex C lists L01 impetigo under paediatric PAED39; no adult MEDI31 listing.', status: 'verified' },
  { icdCode: 'L02.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: skin abscess L02.9 is not explicitly listed in the reviewed MEDI18, MEDI31, PAED26 or PAED39 entries.', status: 'provisional' },
  { icdCode: 'L03.1', gdrgCodes: ['MEDI31A', 'PAED39C'], isPrimaryGdrg: 'MEDI31A', notes: 'Verified: L03 cellulitis is explicitly listed under adult MEDI31 and paediatric PAED39.', status: 'verified' },
  { icdCode: 'L03.2', gdrgCodes: ['MEDI31A', 'PAED39C'], isPrimaryGdrg: 'MEDI31A', notes: 'Verified: L03 cellulitis is explicitly listed under adult MEDI31 and paediatric PAED39.', status: 'verified' },
  { icdCode: 'L03.9', gdrgCodes: ['MEDI31A', 'PAED39C'], isPrimaryGdrg: 'MEDI31A', notes: 'Verified: L03 cellulitis is explicitly listed under adult MEDI31 and paediatric PAED39.', status: 'verified' },
  { icdCode: 'L20.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: atopic dermatitis L20.9 is not the exact severe eczema code L30.9 listed under MEDI18/PAED26.', status: 'provisional' },
  { icdCode: 'L25.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: unspecified contact dermatitis L25.9 is not the exact allergic skin condition L23.9 listed under PAED26.', status: 'provisional' },
  { icdCode: 'L40.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: psoriasis L40.9 is not listed in the reviewed skin or localised-infection groups.', status: 'provisional' },
  { icdCode: 'L70.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: acne L70.0 is not listed in the reviewed skin or localised-infection groups.', status: 'provisional' },
  { icdCode: 'L50.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: urticaria L50.9 is not listed in the reviewed skin or localised-infection groups.', status: 'provisional' },
  { icdCode: 'L29.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: pruritus L29.9 has no explicit link in the reviewed skin or localised-infection groups.', status: 'provisional' },
  { icdCode: 'B35.4', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: dermatophytosis B35.4 is not listed in the reviewed MEDI18, MEDI31, PAED26 or PAED39 entries.', status: 'provisional' },
  { icdCode: 'B35.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: tinea capitis B35.0 is not listed in the reviewed MEDI18, MEDI31, PAED26 or PAED39 entries.', status: 'provisional' },
  { icdCode: 'B35.3', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: tinea pedis B35.3 is not listed in the reviewed MEDI18, MEDI31, PAED26 or PAED39 entries.', status: 'provisional' },
  { icdCode: 'B36.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: pityriasis versicolor B36.0 is not listed in the reviewed MEDI18, MEDI31, PAED26 or PAED39 entries.', status: 'provisional' },
  { icdCode: 'B86', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: scabies B86 is not listed in the reviewed MEDI18, MEDI31, PAED26 or PAED39 entries.', status: 'provisional' },
  { icdCode: 'B85.2', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: pediculosis B85.2 is not listed in the reviewed MEDI18, MEDI31, PAED26 or PAED39 entries.', status: 'provisional' },
  { icdCode: 'B37.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: unspecified candidiasis B37.9 is not listed in the reviewed MEDI18, MEDI31, PAED26 or PAED39 entries.', status: 'provisional' },
  { icdCode: 'B02.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Verified: Annex C lists B02 herpes zoster under adult MEDI31 and paediatric PAED39.', status: 'verified' },
  { icdCode: 'B02.3', gdrgCodes: ['OPHT06A', 'OPHT06C', 'MEDI18A', 'PAED26C'], isPrimaryGdrg: 'OPHT06A' },
  { icdCode: 'B00.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Verified: Annex C lists B00 herpes simplex infections under adult MEDI31 and paediatric PAED39.', status: 'verified' },
  { icdCode: 'B07', gdrgCodes: ['MEDI18A', 'PAED26C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'B08.1', gdrgCodes: ['MEDI18A', 'PAED26C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'A46', gdrgCodes: ['MEDI31A', 'PAED39C'], isPrimaryGdrg: 'MEDI31A' },
  { icdCode: 'D23.9', gdrgCodes: ['ASUR30A', 'MEDI18A', 'OPDC06A'], isPrimaryGdrg: 'ASUR30A' },
  { icdCode: 'E70.3', gdrgCodes: ['MEDI18A', 'PAED26C', 'OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPDC05A' },

  // Ulcer → MEDI35A adult; PAED43C child
  { icdCode: 'L89.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: pressure ulcer L89.9 is not the chronic skin ulcer code L98.4 listed under MEDI35.', status: 'provisional' },
  { icdCode: 'L97', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: lower-limb ulcer L97 is not the exact L98.4 chronic skin ulcer code listed under MEDI35.', status: 'provisional' },

  // Kidney diseases → MEDI19A (without RF) or MEDI20A (with RF); PAED27C/28C
  { icdCode: 'N00.9', gdrgCodes: ['MEDI19A', 'PAED27C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI19A', status: 'verified', notes: 'Verified: Annex C lists N00 acute nephritic syndrome under adult MEDI19 and paediatric PAED27.' },
  { icdCode: 'N18.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: N18.1 is not listed in the reviewed adult MEDI19/20/21 or paediatric PAED27/28/29 entries. Keep general OPD fallbacks only.' },
  { icdCode: 'N18.2', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: N18.2 is not listed in the reviewed adult MEDI19/20/21 or paediatric PAED27/28/29 entries. Keep general OPD fallbacks only.' },
  { icdCode: 'N18.3', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: N18.3 is not listed in the reviewed adult MEDI19/20/21 or paediatric PAED27/28/29 entries. Keep general OPD fallbacks only.' },
  { icdCode: 'N18.4', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: N18.4 is not listed in the reviewed adult MEDI19/20/21 or paediatric PAED27/28/29 entries. Keep general OPD fallbacks only.' },
  { icdCode: 'N18.5', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: N18.5 chronic kidney disease stage 5 is not itself proof of dialysis and is not listed as an exact diagnosis in MEDI19/20/21 or PAED27/28/29. Do not infer a dialysis G-DRG from CKD stage alone; retain OPD fallbacks only.' },
  { icdCode: 'N17.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: adult acute renal failure tariffs split MEDI20 without dialysis and MEDI21 with dialysis; paediatric PAED29 is specifically with dialysis. N17.9 alone does not establish dialysis status, so retain general OPD fallbacks only pending the documented care pathway.' },
  { icdCode: 'N04.9', gdrgCodes: ['MEDI19A', 'PAED27C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI19A', status: 'verified', notes: 'Verified: Annex C lists N04 nephrotic syndrome under adult MEDI19 and paediatric PAED27.' },

  // ══════════════════════════════════════════════════════════════
  // SECTION 6: OBSTETRICS & GYNAECOLOGY
  // ══════════════════════════════════════════════════════════════

  // Gynaecological conditions → OPDC08A / OBGY procedures
  { icdCode: 'N94.9', gdrgCodes: ['OPDC08A', 'OPDC06A'], isPrimaryGdrg: 'OPDC08A', notes: 'Gynaecology outpatient diagnosis; no exact Annex C inpatient OBGY grouping confirmed.', status: 'provisional' },
  { icdCode: 'N83.2', gdrgCodes: ['OPDC08A', 'OPDC06A'], isPrimaryGdrg: 'OPDC08A', notes: 'Ovarian cyst: retain outpatient mapping; no exact Annex C inpatient OBGY grouping confirmed.', status: 'provisional' },
  { icdCode: 'N92.0', gdrgCodes: ['OBGY26A', 'OPDC08A'], isPrimaryGdrg: 'OBGY26A', notes: 'Verified: Annex C lists N92.0 under OBGY26 hysteroscopy; this tariff requires the corresponding completed procedure.', status: 'verified' },
  { icdCode: 'N94.6', gdrgCodes: ['OPDC08A', 'OPDC06A'], isPrimaryGdrg: 'OPDC08A', notes: 'Dysmenorrhoea: retain outpatient mapping; no exact Annex C inpatient OBGY grouping confirmed.', status: 'provisional' },
  { icdCode: 'N80.9', gdrgCodes: ['OBGY01A', 'OBGY02A', 'OBGY03A', 'OBGY05A', 'OBGY11A', 'OBGY14A', 'OBGY20A', 'OPDC08A'], isPrimaryGdrg: 'OBGY01A', notes: 'Verified: Annex C lists the N80 endometriosis group under OBGY01, OBGY02, OBGY03, OBGY05, OBGY11, OBGY14 and OBGY20; surgical tariffs require the corresponding completed procedure.', status: 'verified' },
  { icdCode: 'D25.9', gdrgCodes: ['OBGY03A', 'OBGY14A', 'OBGY36A', 'OPDC08A'], isPrimaryGdrg: 'OBGY36A', notes: 'Verified: Annex C lists D25.9 under OBGY03, OBGY14 and OBGY36; surgical tariffs require the corresponding completed procedure.', status: 'verified' },
  { icdCode: 'D26.0', gdrgCodes: ['OBGY05A', 'OPDC08A'], isPrimaryGdrg: 'OBGY05A', notes: 'Verified: Annex C lists D26.0 benign cervical lesions under OBGY05 cauterization.', status: 'verified' },
  { icdCode: 'N73.9', gdrgCodes: ['OBGY01A', 'OBGY02A', 'OBGY04A', 'OBGY09A', 'MEDI31A', 'OPDC08A'], isPrimaryGdrg: 'OBGY09A', notes: 'Verified: Annex C lists N73.9 under OBGY01, OBGY02, OBGY04 and OBGY09; OBGY01/02/04 require the corresponding procedure.', status: 'verified' },
  { icdCode: 'N97.9', gdrgCodes: ['OPDC08A', 'OPDC06A'], isPrimaryGdrg: 'OPDC08A' },
  { icdCode: 'N87.0', gdrgCodes: ['OBGY23A', 'OPDC08A'], isPrimaryGdrg: 'OBGY23A' },
  { icdCode: 'N87.1', gdrgCodes: ['OBGY23A', 'OPDC08A'], isPrimaryGdrg: 'OBGY23A' },
  { icdCode: 'N87.2', gdrgCodes: ['OBGY23A', 'OPDC08A'], isPrimaryGdrg: 'OBGY23A' },

  // Pregnancy complications
  { icdCode: 'O00.9', gdrgCodes: ['OBGY01A'], isPrimaryGdrg: 'OBGY01A' },
  { icdCode: 'O20.9', gdrgCodes: ['OPDC02A'], isPrimaryGdrg: 'OPDC02A', notes: 'Early-pregnancy bleeding; Annex C specifically lists O20.0 under OBGY09, not this unspecified code. Keep outpatient antenatal mapping until confirmed.', status: 'provisional' },
  { icdCode: 'O20.0', gdrgCodes: ['OBGY09A'], isPrimaryGdrg: 'OBGY09A' },
  { icdCode: 'O03.4', gdrgCodes: ['OBGY06A'], isPrimaryGdrg: 'OBGY06A', notes: 'Verified: Annex C lists O03 spontaneous abortion under OBGY06 MVA/EOU. OBGY07 is reserved for molar pregnancy (O02.0).', status: 'verified' },
  { icdCode: 'O21.1', gdrgCodes: ['OBGY09A'], isPrimaryGdrg: 'OBGY09A' },
  { icdCode: 'O98.6', gdrgCodes: ['MEDI28A', 'OPDC02A'], isPrimaryGdrg: 'OPDC02A', notes: 'Infectious/parasitic disease complicating pregnancy; exact Annex C OBGY grouping not confirmed. Retain only the applicable OPD/ANC link until reviewed.', status: 'provisional' },
  { icdCode: 'O14.9', gdrgCodes: ['OBGY40A', 'OPDC02A'], isPrimaryGdrg: 'OBGY40A', notes: 'Verified: Annex C lists O14.9 pre-eclampsia under OBGY40.', status: 'verified' },
  { icdCode: 'O14.0', gdrgCodes: ['OBGY40A', 'OPDC02A'], isPrimaryGdrg: 'OBGY40A', notes: 'Pre-eclampsia mapped to the Annex C OBGY40 pre-eclampsia/eclampsia group.', status: 'verified' },
  { icdCode: 'O14.1', gdrgCodes: ['OBGY40A', 'OPDC02A'], isPrimaryGdrg: 'OBGY40A', notes: 'Pre-eclampsia is linked to the Annex C OBGY40 eclampsia/pre-eclampsia group; procedure-independent obstetric management.', status: 'verified' },
  { icdCode: 'O15.9', gdrgCodes: ['OBGY40A'], isPrimaryGdrg: 'OBGY40A' },
  { icdCode: 'O46.9', gdrgCodes: ['OPDC02A'], isPrimaryGdrg: 'OPDC02A', notes: 'Antepartum haemorrhage; no exact Annex C OBGY09 mapping confirmed. Keep outpatient antenatal mapping pending review.', status: 'provisional' },
  { icdCode: 'O44.0', gdrgCodes: ['OBGY32A', 'OPDC02A'], isPrimaryGdrg: 'OBGY32A', notes: 'Verified: Annex C lists placenta previa under OBGY32 Caesarean-section indications; OBGY32 requires the completed procedure.', status: 'verified' },
  { icdCode: 'O45.9', gdrgCodes: ['OBGY32A', 'OPDC02A'], isPrimaryGdrg: 'OBGY32A', notes: 'Verified: Annex C lists placental abruption under OBGY32 Caesarean-section indications; OBGY32 requires the completed procedure.', status: 'verified' },
  { icdCode: 'O42.9', gdrgCodes: ['OPDC02A'], isPrimaryGdrg: 'OPDC02A', notes: 'Premature rupture of membranes; no exact Annex C medical-management mapping confirmed. Keep outpatient antenatal mapping pending review.', status: 'provisional' },
  { icdCode: 'O48', gdrgCodes: ['OBGY32A', 'OPDC02A'], isPrimaryGdrg: 'OBGY32A', notes: 'Verified: Annex C lists prolonged pregnancy (O48) under OBGY32 Caesarean-section indications; OBGY32 requires the completed procedure.', status: 'verified' },
  { icdCode: 'O66.9', gdrgCodes: ['OBGY32A', 'OPDC02A'], isPrimaryGdrg: 'OBGY32A', notes: 'Verified: Annex C lists other obstructed labour (O66/O66.9) under OBGY32 Caesarean-section indications; OBGY32 requires the completed procedure.', status: 'verified' },
  { icdCode: 'O68', gdrgCodes: ['OBGY29A', 'OBGY32A', 'OPDC02A'], isPrimaryGdrg: 'OBGY32A', notes: 'Verified: Annex C lists fetal distress (O68) under OBGY29 and OBGY32; the delivery tariff must match the procedure actually performed.', status: 'verified' },
  { icdCode: 'O80', gdrgCodes: ['OBGY34A'], isPrimaryGdrg: 'OBGY34A' },
  { icdCode: 'O82', gdrgCodes: ['OBGY32A'], isPrimaryGdrg: 'OBGY32A' },
  { icdCode: 'O81.0', gdrgCodes: ['OBGY29A'], isPrimaryGdrg: 'OBGY29A' },
  { icdCode: 'O81.4', gdrgCodes: ['OBGY29A'], isPrimaryGdrg: 'OBGY29A' },
  { icdCode: 'O72.1', gdrgCodes: ['OBGY38A', 'OBGY01A', 'OBGY08A', 'OBGY21A', 'OPDC02A'], isPrimaryGdrg: 'OBGY38A', notes: 'Post-partum haemorrhage: OBGY38 is the tariff named Post-Partum Haemorrhage in Annex B; Annex C also lists O72.1 under OBGY01, OBGY08 and OBGY21 for the corresponding procedures.', status: 'verified' },
  { icdCode: 'O73.0', gdrgCodes: ['OBGY06A', 'OPDC02A'], isPrimaryGdrg: 'OBGY06A', notes: 'Verified: Annex C lists retained placenta without haemorrhage (O73) under OBGY06 MVA/EOU.', status: 'verified' },
  { icdCode: 'O86.0', gdrgCodes: ['MEDI31A', 'OPDC02A'], isPrimaryGdrg: 'OPDC02A', notes: 'Obstetric surgical wound infection; Annex C lists O86.1 under OBGY09, not O86.0. Keep OBGY inpatient link out pending review.', status: 'provisional' },
  
  { icdCode: 'Z39.0', gdrgCodes: ['OPDC02A'], isPrimaryGdrg: 'OPDC02A' },

  // Anaemia in pregnancy
  { icdCode: 'O99.0', gdrgCodes: ['MEDI06A', 'OPDC02A'], isPrimaryGdrg: 'OPDC02A', notes: 'Anaemia complicating pregnancy; exact Annex C OBGY grouping is not listed. Retain outpatient/ANC mapping pending review.', status: 'provisional' },

  // Postpartum depression (also in mental health)
  { icdCode: 'F53.0', gdrgCodes: ['MEDI30A', 'OPDC06A'], isPrimaryGdrg: 'MEDI30A', notes: 'Puerperal mental/behavioural disorder remains in the medical mental-health group; do not assign the general OBGY09 obstetric medical-management tariff.' },

  // ══════════════════════════════════════════════════════════════
  // SECTION 7: REPRODUCTIVE TRACT
  // ══════════════════════════════════════════════════════════════

  { icdCode: 'A54.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'A51.0', gdrgCodes: ['MEDI31A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'A51.3', gdrgCodes: ['MEDI31A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'A60.9', gdrgCodes: ['MEDI31A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'A56.0', gdrgCodes: ['MEDI31A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'A59.0', gdrgCodes: ['MEDI31A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'B37.3', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: vulvovaginal candidiasis B37.3 is not explicitly identified in the reviewed Annex C localised-infection entries; do not infer STD grouping.', status: 'provisional' },
  { icdCode: 'N34.2', gdrgCodes: ['MEDI31A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'R36', gdrgCodes: ['MEDI31A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'N89.8', gdrgCodes: ['OPDC06A'], isPrimaryGdrg: 'OPDC06A', notes: 'Other noninflammatory vaginal disorder; no exact Annex C inpatient OBGY mapping confirmed.', status: 'provisional' },
  { icdCode: 'A64', gdrgCodes: ['MEDI31A', 'OPDC06A'], isPrimaryGdrg: 'MEDI31A', notes: 'Verified: Annex C lists A64 (unspecified sexually transmitted disease) under MEDI31 Localised Infections for adult medicine; no paediatric MEDI31-family link is listed.', status: 'verified' },
  { icdCode: 'N40', gdrgCodes: ['OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'N41.9', gdrgCodes: ['MEDI31A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'N48.4', gdrgCodes: ['OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'N50.8', gdrgCodes: ['OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'N43.3', gdrgCodes: ['ASUR22A', 'OPDC06A'], isPrimaryGdrg: 'ASUR22A' },
  { icdCode: 'N46', gdrgCodes: ['OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'Z31.4', gdrgCodes: ['OPDC06A', 'OPDC08A'], isPrimaryGdrg: 'OPDC08A' },

  // ══════════════════════════════════════════════════════════════
  // SECTION 8: INJURIES
  // ══════════════════════════════════════════════════════════════

  // Road traffic → ORTH04/12/17 depending on fracture; MEDI for head
  { icdCode: 'V89.2', gdrgCodes: ['ORTH04A', 'ORTH04C', 'MEDI08A', 'PAED16C'], isPrimaryGdrg: 'ORTH04A' },
  { icdCode: 'S06.9', gdrgCodes: ['ORTH24A', 'ORTH24C', 'MEDI08A', 'PAED16C'], isPrimaryGdrg: 'ORTH24A' },
  { icdCode: 'S72.9', gdrgCodes: ['ORTH12A', 'ORTH12C', 'ORTH17A', 'ORTH17C'], isPrimaryGdrg: 'ORTH17A' },
  { icdCode: 'S82.9', gdrgCodes: ['ORTH12A', 'ORTH12C', 'ORTH17A', 'ORTH17C'], isPrimaryGdrg: 'ORTH17A' },

  // Home injuries
  { icdCode: 'S52.9', gdrgCodes: ['ORTH04A', 'ORTH04C', 'ORTH12A', 'ORTH12C'], isPrimaryGdrg: 'ORTH04A' },
  { icdCode: 'S42.0', gdrgCodes: ['ORTH04A', 'ORTH04C'], isPrimaryGdrg: 'ORTH04A' },
  { icdCode: 'S93.4', gdrgCodes: ['ORTH04A', 'ORTH04C', 'ORTH01A', 'ORTH01C'], isPrimaryGdrg: 'ORTH01A' },
  { icdCode: 'S63.5', gdrgCodes: ['ORTH04A', 'ORTH04C', 'ORTH01A', 'ORTH01C'], isPrimaryGdrg: 'ORTH01A' },
  { icdCode: 'W18', gdrgCodes: ['ORTH04A', 'ORTH04C'], isPrimaryGdrg: 'ORTH04A' },
  { icdCode: 'S01.9', gdrgCodes: ['ASUR31A', 'PSUR06C', 'ZOOM07A', 'ZOOM07C'], isPrimaryGdrg: 'ZOOM07A' },
  { icdCode: 'S80.9', gdrgCodes: ['ZOOM07A', 'ZOOM07C'], isPrimaryGdrg: 'ZOOM07A' },
  { icdCode: 'T17.2', gdrgCodes: ['ENTH13A', 'ENTH13C'], isPrimaryGdrg: 'ENTH13A' },
  { icdCode: 'T16', gdrgCodes: ['ENTH13A', 'ENTH13C'], isPrimaryGdrg: 'ENTH13A' },
  { icdCode: 'T15.9', gdrgCodes: ['OPHT03A', 'OPHT03C'], isPrimaryGdrg: 'OPHT03A' },

  // Occupational injuries
  { icdCode: 'S61', gdrgCodes: ['ZOOM07A', 'ZOOM07C', 'ORTH05A', 'ORTH05C'], isPrimaryGdrg: 'ZOOM07A' },

  // Burns → RSUR procedures; PSUR26C/27C/28C for children
  { icdCode: 'T22.0', gdrgCodes: ['RSUR03A', 'RSUR03C', 'PSUR26C', 'PSUR27C'], isPrimaryGdrg: 'RSUR03A' },
  { icdCode: 'T20.0', gdrgCodes: ['RSUR03A', 'RSUR03C', 'PSUR26C', 'PSUR27C'], isPrimaryGdrg: 'RSUR03A' },

  // Dog bite → MEDI37A (animal bites) adult; PAED44C child
  { icdCode: 'W54', gdrgCodes: ['MEDI37A', 'PAED44C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI37A' },

  // Human bites
  { icdCode: 'W56', gdrgCodes: ['MEDI37A', 'PAED44C'], isPrimaryGdrg: 'MEDI37A' },

  // Snake bite → MEDI08A (poisoning/animal bites) adult; PAED16C child
  { icdCode: 'T63.0', gdrgCodes: ['MEDI08A', 'PAED16C'], isPrimaryGdrg: 'MEDI08A' },

  // Other animal bites
  { icdCode: 'W53', gdrgCodes: ['MEDI37A', 'PAED44C'], isPrimaryGdrg: 'MEDI37A' },
  { icdCode: 'W55', gdrgCodes: ['MEDI37A', 'PAED44C'], isPrimaryGdrg: 'MEDI37A' },
  { icdCode: 'T63.2', gdrgCodes: ['MEDI08A', 'PAED16C'], isPrimaryGdrg: 'MEDI08A' },

  // Poisoning/occupational
  { icdCode: 'T60.9', gdrgCodes: ['MEDI08A', 'PAED16C'], isPrimaryGdrg: 'MEDI08A' },
  { icdCode: 'T58', gdrgCodes: ['MEDI08A', 'PAED16C'], isPrimaryGdrg: 'MEDI08A' },
  { icdCode: 'T56.0', gdrgCodes: ['MEDI08A', 'PAED16C'], isPrimaryGdrg: 'MEDI08A' },

  // Sexual abuse → PSUR29C/30C for children; ASUR31A adult
  { icdCode: 'T74.2', gdrgCodes: ['ASUR31A', 'PSUR29C', 'PSUR30C'], isPrimaryGdrg: 'ASUR31A' },

  // Domestic violence → ZOOM07A/C (dressing) or appropriate surgical
  { icdCode: 'Y08', gdrgCodes: ['ZOOM07A', 'ZOOM07C', 'ASUR31A'], isPrimaryGdrg: 'ZOOM07A' },

  // PUO → MEDI31A; PAED39C
  { icdCode: 'R50.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'R50.8', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },

  // Brought in dead → no GDRG (R99 is excluded from tariff per manual)
  // { icdCode: 'R99', gdrgCodes: [], isPrimaryGdrg: '' }, // intentionally excluded

  // All other diseases (catch-all)
  { icdCode: 'Z03.8', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },

  // ══════════════════════════════════════════════════════════════
  // EXTRA: commonly seen conditions not in sections 1-8 above
  // ══════════════════════════════════════════════════════════════

  // Thyroid diseases → MEDI01A adult; PAED01C child; surgery ASUR01A
  { icdCode: 'E03.9', gdrgCodes: ['MEDI01A', 'PAED01C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI01A', status: 'verified', notes: 'Verified: Annex C explicitly lists E03.9 hypothyroidism under both adult MEDI01 and paediatric PAED01.' },
  { icdCode: 'E03.1', gdrgCodes: ['PAED01C'], isPrimaryGdrg: 'PAED01C', status: 'verified', notes: 'Verified paediatric link only: Annex C PAED01 explicitly lists E03.1 congenital hypothyroidism. Adult MEDI01 lists E03.9, not E03.1; no adult link is inferred.' },
  { icdCode: 'E05.9', gdrgCodes: ['MEDI01A', 'PAED01C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI01A', status: 'verified', notes: 'Verified: Annex C explicitly lists E05.9 thyrotoxicosis under both adult MEDI01 and paediatric PAED01.' },
  { icdCode: 'E05.0', gdrgCodes: ['MEDI01A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI01A', status: 'verified', notes: 'Verified adult link only: adult MEDI01 lists E05 thyrotoxicosis/hyperthyroidism. PAED01 lists E05.9 specifically, not E05.0; no paediatric link is inferred.' },
  

  // Pulmonary embolism → MEDI34A adult; PAED42C child
  { icdCode: 'I26.9', gdrgCodes: ['MEDI34A', 'PAED42C'], isPrimaryGdrg: 'MEDI34A' },

  // Annex C explicitly lists G82.2 and G82.5 under MEDI11 and PAED19.
  { icdCode: 'G82.2', gdrgCodes: ['MEDI11A', 'PAED19C'], isPrimaryGdrg: 'MEDI11A', notes: 'Verified: Annex C lists G82.2 under adult MEDI11 and paediatric PAED19.', status: 'verified' },
  { icdCode: 'G82.5', gdrgCodes: ['MEDI11A', 'PAED19C'], isPrimaryGdrg: 'MEDI11A', notes: 'Verified: Annex C lists G82.5 under adult MEDI11 and paediatric PAED19.', status: 'verified' },

  // Syncope is explicitly listed in adult MEDI13 and paediatric PAED21.
  { icdCode: 'R55', gdrgCodes: ['MEDI13A', 'PAED21C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI13A', notes: 'Verified: Annex C lists R55 syncope and collapse under adult MEDI13 and paediatric PAED21.', status: 'verified' },

  // Shock → MEDI27A; PAED35C
  { icdCode: 'E86', gdrgCodes: ['MEDI27A', 'PAED35C'], isPrimaryGdrg: 'MEDI27A' },

  // Appendicitis → ASUR (laparotomy) adult; PSUR12C child
  { icdCode: 'K35.8', gdrgCodes: ['ASUR08A', 'PSUR12C'], isPrimaryGdrg: 'ASUR08A' },
  { icdCode: 'K35.2', gdrgCodes: ['ASUR08A', 'PSUR12C'], isPrimaryGdrg: 'ASUR08A' },

  // Hernia → ASUR20A (external hernia repair) adult; PSUR07C/08C child
  { icdCode: 'K40.9', gdrgCodes: ['ASUR20A', 'PSUR07C'], isPrimaryGdrg: 'ASUR20A' },
  { icdCode: 'K42.9', gdrgCodes: ['ASUR20A', 'PSUR07C'], isPrimaryGdrg: 'ASUR20A' },
  { icdCode: 'K43.9', gdrgCodes: ['ASUR19A', 'PSUR08C'], isPrimaryGdrg: 'ASUR19A' },

  // Haemorrhoids / anal fissure → ASUR15A
  { icdCode: 'K64.9', gdrgCodes: ['ASUR15A'], isPrimaryGdrg: 'ASUR15A' },
  { icdCode: 'K60.0', gdrgCodes: ['ASUR15A'], isPrimaryGdrg: 'ASUR15A' },

  // Cholecystitis / gallstones → ASUR17A (biliary surgery)
  { icdCode: 'K81.0', gdrgCodes: ['ASUR17A', 'PSUR19C'], isPrimaryGdrg: 'ASUR17A' },
  { icdCode: 'K81.1', gdrgCodes: ['ASUR17A', 'PSUR19C'], isPrimaryGdrg: 'ASUR17A' },
  { icdCode: 'K80.2', gdrgCodes: ['ASUR17A'], isPrimaryGdrg: 'ASUR17A' },

  // Pancreatitis → ASUR18A adult; PSUR surgical child; MEDI for medical Mx
  { icdCode: 'K85.9', gdrgCodes: ['ASUR18A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: the manual section 3.6 adds chronic pancreatitis, not acute K85 pancreatitis, to MEDI26. Retain ASUR18A only as a procedure-dependent surgical candidate; diagnosis alone must not select a surgical tariff.' },
  { icdCode: 'K86.1', gdrgCodes: ['MEDI26A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI26A', status: 'verified', notes: 'Verified adult link only: NHIA Tariffs Operation Manual v2022 section 3.6 adds chronic pancreatitis to adult MEDI26. No paediatric chronic-pancreatitis addition is stated.' },

  // GI bleeding → MEDI25A; PAED33C
  // K64.9 is seeded as haemorrhoids in diagnoses.json; do not also map it as GI bleeding.
  { icdCode: 'K25.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: K25 gastric ulcer is not listed in the reviewed adult MEDI25/MEDI26 or paediatric PAED33/PAED34 entries. Do not broaden the manual K27 peptic-ulcer entry to K25 without NHIA confirmation.' },
  { icdCode: 'K26.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', status: 'provisional', notes: 'Provisional: K26 duodenal ulcer is not listed in the reviewed adult MEDI25/MEDI26 or paediatric PAED33/PAED34 entries. Do not broaden the manual K27 peptic-ulcer entry to K26 without NHIA confirmation.' },
  { icdCode: 'K27.9', gdrgCodes: ['MEDI26A', 'PAED34C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI26A', status: 'verified', notes: 'Verified: Annex C explicitly lists K27 peptic ulcer under adult MEDI26 and paediatric PAED34.' },

  // Non-specific abdominal → MEDI26A; PAED34C
  { icdCode: 'R10.1', gdrgCodes: ['MEDI26A', 'PAED34C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'R10.2', gdrgCodes: ['MEDI26A', 'PAED34C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },

  // Diarrhoea and vomiting symptoms → MEDI23A; PAED31C
  { icdCode: 'R11', gdrgCodes: ['MEDI23A', 'PAED31C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'R19', gdrgCodes: ['MEDI23A', 'PAED31C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },

  // Osteomyelitis → ORTH20A; ORTH20C
  { icdCode: 'M86.9', gdrgCodes: ['ORTH20A', 'ORTH20C'], isPrimaryGdrg: 'ORTH20A' },
  { icdCode: 'M00.9', gdrgCodes: ['ORTH15A', 'ORTH15C', 'MEDI31A'], isPrimaryGdrg: 'MEDI31A' },

  // Antenatal → OPDC02A
  { icdCode: 'Z34.0', gdrgCodes: ['OPDC02A'], isPrimaryGdrg: 'OPDC02A' },

  // Neonatal conditions → PAED07-14C
  { icdCode: 'P36.9', gdrgCodes: ['PAED14C'], isPrimaryGdrg: 'PAED14C' },
  { icdCode: 'P59.9', gdrgCodes: ['PAED09C'], isPrimaryGdrg: 'PAED09C' },
  { icdCode: 'P59.8', gdrgCodes: ['PAED08C'], isPrimaryGdrg: 'PAED08C' },
  { icdCode: 'P22.0', gdrgCodes: ['PAED12C', 'PAED13C'], isPrimaryGdrg: 'PAED12C' },
  { icdCode: 'P21.9', gdrgCodes: ['PAED11C'], isPrimaryGdrg: 'PAED11C' },
  { icdCode: 'P07.1', gdrgCodes: ['PAED10C'], isPrimaryGdrg: 'PAED10C' },
  { icdCode: 'P07.3', gdrgCodes: ['PAED10C'], isPrimaryGdrg: 'PAED10C' },
  { icdCode: 'P52.9', gdrgCodes: ['PAED07C'], isPrimaryGdrg: 'PAED07C' },

  // Cleft lip/palate → PSUR18C child; RSUR11A adult
  { icdCode: 'Q36.9', gdrgCodes: ['RSUR11A', 'PSUR18C'], isPrimaryGdrg: 'PSUR18C' },
  { icdCode: 'Q35.9', gdrgCodes: ['RSUR11A', 'PSUR18C'], isPrimaryGdrg: 'PSUR18C' },

  // Spina bifida / hydrocephalus → ASUR29A/PSUR32C (craniotomy/neurosurgery)
  { icdCode: 'Q05.9', gdrgCodes: ['ASUR29A', 'PSUR32C'], isPrimaryGdrg: 'PSUR32C' },
  { icdCode: 'Q03.9', gdrgCodes: ['ASUR29A', 'PSUR32C'], isPrimaryGdrg: 'PSUR32C' },

  // Various general OPD catch-all symptoms
  { icdCode: 'R51', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  
  { icdCode: 'R53', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'R60.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'R06.0', gdrgCodes: ['MEDI22A', 'PAED30C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'R05', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'R31', gdrgCodes: ['MEDI19A', 'PAED27C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'K59.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'R42', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: Annex C lists R42 as an indication for the ENTH21 vestibulometry procedure, not as a diagnosis-only MEDI13/PAED21 grouping. Keep OPD fallback only; the procedure-origin tariff requires the completed investigation/procedure.', status: 'provisional' },
  { icdCode: 'Z00.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'Z23', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'Z20.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'Z22.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'T67.0', gdrgCodes: ['MEDI08A', 'PAED16C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI08A' },

  // Musculoskeletal / misc
  { icdCode: 'M54.5', gdrgCodes: ['ORTH24A', 'ORTH24C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'M54.2', gdrgCodes: ['ORTH24A', 'ORTH24C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'M54.3', gdrgCodes: ['ORTH24A', 'ORTH24C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'M51.9', gdrgCodes: ['ORTH24A', 'ORTH24C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'M51.1', gdrgCodes: ['ORTH24A', 'ORTH24C'], isPrimaryGdrg: 'ORTH24A' },
  { icdCode: 'M81.0', gdrgCodes: ['MEDI31A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'M79.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'M71.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'M77.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'G56.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'M32.9', gdrgCodes: ['MEDI31A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'M34.9', gdrgCodes: ['MEDI31A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },

  // Parkinson / Alzheimer / Dementia
  { icdCode: 'G20', gdrgCodes: ['MEDI11A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'G30.9', gdrgCodes: ['MEDI11A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'F03', gdrgCodes: ['MEDI11A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },

  // Migraine / headache
  { icdCode: 'G43.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'G43.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'G44.2', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A' },

  // Varicose veins / DVT
  { icdCode: 'I83.9', gdrgCodes: ['ASUR25A'], isPrimaryGdrg: 'ASUR25A' },
  { icdCode: 'I80.2', gdrgCodes: ['MEDI34A', 'PAED42C', 'OPDC06A'], isPrimaryGdrg: 'MEDI34A' },

  // ENT procedures for tonsillitis etc.
  
  // Refractive error / eye OPD
  { icdCode: 'H52.7', gdrgCodes: ['OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPDC05A' },
  { icdCode: 'H52.1', gdrgCodes: ['OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPDC05A' },
  { icdCode: 'H52.4', gdrgCodes: ['OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPDC05A' },

  // Albinism (skin/eye)
  
  // Multiple sclerosis / GBS / Myasthenia
  { icdCode: 'G35', gdrgCodes: ['MEDI11A', 'OPDC06A'], isPrimaryGdrg: 'MEDI11A' },
  { icdCode: 'G61.0', gdrgCodes: ['MEDI11A', 'PAED19C'], isPrimaryGdrg: 'MEDI11A', notes: 'Verified: Annex C lists G61.0 Guillain-Barre syndrome under adult MEDI11 and paediatric PAED19.', status: 'verified' },
  { icdCode: 'G70.0', gdrgCodes: ['MEDI11A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'G51.0', gdrgCodes: ['MEDI31A', 'OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'G50.0', gdrgCodes: ['OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'G25.0', gdrgCodes: ['OPDC06A'], isPrimaryGdrg: 'OPDC06A' },
  { icdCode: 'G04.9', gdrgCodes: ['MEDI30A', 'PAED38C'], isPrimaryGdrg: 'MEDI30A' },

  // Intestinal obstruction → ASUR10/11 (bowel resection); PSUR child
  { icdCode: 'K56.6', gdrgCodes: ['ASUR10A', 'PSUR11C'], isPrimaryGdrg: 'ASUR10A' },

  // IBD / IBS / colitis → MEDI26A
  { icdCode: 'K51.9', gdrgCodes: ['MEDI25A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI25A', status: 'verified', notes: 'Verified adult link only: Annex C explicitly lists K51 ulcerative colitis under adult MEDI25. PAED33 does not list K51; no paediatric link is inferred.' },
  { icdCode: 'K50.9', gdrgCodes: ['MEDI25A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI25A', status: 'verified', notes: 'Verified adult link only: Annex C explicitly lists K50 Crohn disease under adult MEDI25. PAED33 does not list K50; no paediatric link is inferred.' },
  { icdCode: 'K58', gdrgCodes: ['MEDI25A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI25A', status: 'verified', notes: 'Verified adult link only: Annex C explicitly lists K58 irritable bowel syndrome under adult MEDI25. PAED33 does not list K58; no paediatric link is inferred.' },
  // Non-infective gastroenteritis/colitis (K52) is listed under MEDI26; no paediatric K52 link is listed in Annex C.
  { icdCode: 'K52.9', gdrgCodes: ['MEDI26A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI26A', notes: 'Verified adult link: Annex C lists K52 (other non-infective gastroenteritis and colitis) under MEDI26. K52 is not listed in PAED34, so no paediatric link is seeded.', status: 'verified' },

  // Systemic conditions (general)
  { icdCode: 'E87.8', gdrgCodes: ['MEDI04A', 'PAED04C'], isPrimaryGdrg: 'MEDI04A' },
  { icdCode: 'E87.6', gdrgCodes: ['MEDI04A', 'PAED04C'], isPrimaryGdrg: 'MEDI04A' },
  { icdCode: 'E87.5', gdrgCodes: ['MEDI04A', 'PAED04C'], isPrimaryGdrg: 'MEDI04A' },
  { icdCode: 'E87.1', gdrgCodes: ['MEDI04A', 'PAED04C'], isPrimaryGdrg: 'MEDI04A' },
  { icdCode: 'E87.0', gdrgCodes: ['MEDI04A', 'PAED04C'], isPrimaryGdrg: 'MEDI04A' },

  // ENT without procedure
  { icdCode: 'H90.3', gdrgCodes: ['OPDC04A', 'OPDC04C'], isPrimaryGdrg: 'OPDC04A' },
  { icdCode: 'H90.1', gdrgCodes: ['OPDC04A', 'OPDC04C'], isPrimaryGdrg: 'OPDC04A' },
  { icdCode: 'H72.9', gdrgCodes: ['ENTH05A', 'ENTH05C', 'OPDC04A', 'OPDC04C'], isPrimaryGdrg: 'OPDC04A' },
  // PROVISIONAL UMBRELLA MAPPINGS FOR CATALOGUE COMPLETENESS.
  // These are candidate groups, not Annex C verified mappings; notes require review.
  { icdCode: 'A20.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Communicable umbrella provisional; named/systemic infection may map to different family.', status: 'provisional' },
  { icdCode: 'A21.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Communicable umbrella provisional; named/systemic infection may map to different family.', status: 'provisional' },
  { icdCode: 'A22.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Communicable umbrella provisional; named/systemic infection may map to different family.', status: 'provisional' },
  { icdCode: 'A23.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Communicable umbrella provisional; named/systemic infection may map to different family.', status: 'provisional' },
  { icdCode: 'A38', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Communicable umbrella provisional; named/systemic infection may map to different family.', status: 'provisional' },
  { icdCode: 'B06.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Communicable umbrella provisional; named/systemic infection may map to different family.', status: 'provisional' },
  { icdCode: 'B27.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Communicable umbrella provisional; named/systemic infection may map to different family.', status: 'provisional' },
  { icdCode: 'A66.9', gdrgCodes: ['PAED43C'], isPrimaryGdrg: 'PAED43C', notes: 'Verified paediatric link: Annex C lists A66 (yaws) under PAED43 (ulcer of skin). No adult A66 link added because the adult row does not list it.', status: 'verified' },
  { icdCode: 'H33.2', gdrgCodes: ['OPHT12A', 'OPHT12C', 'OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPHT12A', notes: 'Eye specialty grouping provisional; procedure/pathology may alter group.', status: 'provisional' },
  { icdCode: 'H00.1', gdrgCodes: ['OPHT12A', 'OPHT12C', 'OPDC05A', 'OPDC05C'], isPrimaryGdrg: 'OPDC05A', notes: 'Verified at the H00.1 chalazion group level: Annex C lists H00.19 under OPHT12 incision and curettage; OPHT12 requires the completed procedure. Eye OPD links remain available when no procedure is performed.', status: 'verified' },
  { icdCode: 'J30', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Respiratory/allergy umbrella provisional; validate Annex C.', status: 'provisional' },
  { icdCode: 'J91', gdrgCodes: ['MEDI22A', 'PAED30C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI22A', notes: 'Respiratory group provisional; severity/pleural procedures may change group. Validate Annex C.', status: 'provisional' },
  { icdCode: 'J93.1', gdrgCodes: ['ASUR03A', 'PSUR34C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'ASUR03A', notes: 'Verified at the J93 pneumothorax group level: Annex C lists J93.9 under ASUR03 thoracostomy/chest tube and PSUR34 for children; these surgical tariffs require the completed procedure.', status: 'verified' },
  { icdCode: 'J96.9', gdrgCodes: ['MEDI22A', 'PAED30C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI22A', notes: 'Respiratory group provisional; severity/pleural procedures may change group. Validate Annex C.', status: 'provisional' },
  { icdCode: 'K21.9', gdrgCodes: ['PSUR14C'], isPrimaryGdrg: 'PSUR14C', notes: 'Verified against NHIA Tariffs Operation Manual v22 Annex C: K21.9 (gastro-oesophageal reflux) is listed under PSUR14 paediatric thoracotomy and oesophageal surgery. Resolver requires a completed procedure before selecting this surgical tariff; no adult link is listed.', status: 'verified' },
  { icdCode: 'K21.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: K21.0 reflux oesophagitis is not listed as a diagnosis under MEDI26/PAED34. K21.9 appears only as a procedure indication under paediatric PSUR14; it does not establish an adult medical or paediatric diagnosis-only link.', status: 'provisional' },
  { icdCode: 'K29.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: K29 gastritis is not an exact diagnosis listed under adult MEDI26 or paediatric PAED34. Do not treat gastritis as interchangeable with the manual-listed dyspepsia diagnosis K30.', status: 'provisional' },
  { icdCode: 'K29.5', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: K29 gastritis is not an exact diagnosis listed under adult MEDI26 or paediatric PAED34. Do not treat gastritis as interchangeable with the manual-listed dyspepsia diagnosis K30.', status: 'provisional' },
  { icdCode: 'Z86.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'History/status code; OPD fallback only, not automatically principal inpatient diagnosis.', status: 'provisional' },
  { icdCode: 'A04.7', gdrgCodes: ['MEDI23A', 'PAED31C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI23A', notes: 'Verified: Annex C lists A04.7 under MEDI23 and PAED31 (diarrhoea/vomiting).', status: 'verified' },
  { icdCode: 'A05.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Communicable umbrella provisional; named/systemic infection may map to different family.', status: 'provisional' },
  { icdCode: 'A16.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Communicable umbrella provisional; named/systemic infection may map to different family.', status: 'provisional' },
  { icdCode: 'A17.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Communicable umbrella provisional; named/systemic infection may map to different family.', status: 'provisional' },
  { icdCode: 'A49.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Communicable umbrella provisional; named/systemic infection may map to different family.', status: 'provisional' },
  { icdCode: 'B34.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Communicable umbrella provisional; named/systemic infection may map to different family.', status: 'provisional' },
  { icdCode: 'B55.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Communicable umbrella provisional; named/systemic infection may map to different family.', status: 'provisional' },
  { icdCode: 'B57', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Communicable umbrella provisional; named/systemic infection may map to different family.', status: 'provisional' },
  { icdCode: 'B59', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Communicable umbrella provisional; named/systemic infection may map to different family.', status: 'provisional' },
  { icdCode: 'B60', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Communicable umbrella provisional; named/systemic infection may map to different family.', status: 'provisional' },
  { icdCode: 'D64.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: D64.9 unspecified anaemia is not listed in the reviewed adult MEDI06 or paediatric PAED06 entries. Retain general OPD fallbacks only pending NHIA clarification.', status: 'provisional' },
  { icdCode: 'D63.8', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: D63.8 anaemia in other chronic diseases is not listed in the reviewed adult MEDI06 or paediatric PAED06 entries. Retain general OPD fallbacks only pending NHIA clarification.', status: 'provisional' },
  { icdCode: 'E16.2', gdrgCodes: ['MEDI02A', 'PAED02C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI02A', notes: 'Provisional metabolic grouping; validate Annex C.', status: 'provisional' },
  { icdCode: 'E78.5', gdrgCodes: ['MEDI04A', 'PAED04C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI04A', notes: 'Provisional metabolic umbrella; validate Annex C.', status: 'provisional' },
  { icdCode: 'E88.9', gdrgCodes: ['PAED07C'], isPrimaryGdrg: 'PAED07C', notes: 'Verified paediatric link: Annex C lists E88.9 (metabolic diseases) under PAED07 other neonatal diseases. No adult MEDI04 link added.', status: 'verified' },
  { icdCode: 'I49.9', gdrgCodes: ['MEDI07A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI07A', notes: 'Verified adult link: Annex C lists I49 (other cardiac arrhythmias) under MEDI07. No paediatric I49 link added.', status: 'verified' },
  { icdCode: 'I47.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: I47.9 is not listed in the reviewed adult MEDI07 or paediatric PAED15 heart-disease entries; retain general OPD fallback only pending exact NHIA evidence.', status: 'provisional' },
  { icdCode: 'I95.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: I95.9 is not listed in the reviewed adult MEDI07 or paediatric PAED15 heart-disease entries; retain general OPD fallback only pending exact NHIA evidence.', status: 'provisional' },
  { icdCode: 'J11.1', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Respiratory/allergy umbrella provisional; validate Annex C.', status: 'provisional' },
  { icdCode: 'J22', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Respiratory/allergy umbrella provisional; validate Annex C.', status: 'provisional' },
  { icdCode: 'J30.4', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Respiratory/allergy umbrella provisional; validate Annex C.', status: 'provisional' },
  { icdCode: 'J90', gdrgCodes: ['ASUR03A', 'PSUR34C'], isPrimaryGdrg: 'ASUR03A', notes: 'Verified against NHIA Tariffs Operation Manual v22 Annex C: J90 (pleural effusion) is listed under ASUR03 thoracostomy/chest tube insertion and PSUR34 paediatric thoracostomy. Resolver requires a completed procedure before selecting these surgical tariffs.', status: 'verified' },
  { icdCode: 'K11.7', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Provisional localized disease/OPD group; validate specialty mapping.', status: 'provisional' },
  { icdCode: 'K12.1', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI31A', notes: 'Provisional localized disease/OPD group; validate specialty mapping.', status: 'provisional' },
  { icdCode: 'K30', gdrgCodes: ['MEDI26A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI26A', notes: 'Verified adult link: Annex C explicitly lists K30 (dyspepsia) under MEDI26. No paediatric K30 link added.', status: 'verified' },
  { icdCode: 'K62.5', gdrgCodes: ['MEDI25A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI25A', notes: 'Verified adult link: Annex C includes K62 (other diseases of anus and rectum) under MEDI25 gastrointestinal tract bleeding.', status: 'verified' },
  { icdCode: 'K70.1', gdrgCodes: ['MEDI24A', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI24A', notes: 'Verified adult link: Annex C lists K70 (alcoholic liver disease) under MEDI24. K70 is not listed in PAED32.', status: 'verified' },
  { icdCode: 'K76.8', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: K76.8 other specified liver diseases is not listed in the reviewed adult MEDI24 or paediatric PAED32 diagnosis entries. Do not infer a general liver-disease G-DRG from an unlisted K76 subcode.', status: 'provisional' },
  { icdCode: 'L23.9', gdrgCodes: ['PAED26C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'PAED26C', notes: 'Verified: Annex C lists L23.9 under paediatric PAED26; the adult MEDI31 entry does not list L23.9.', status: 'verified' },
  { icdCode: 'L30.9', gdrgCodes: ['MEDI18A', 'PAED26C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI18A', notes: 'Verified: Annex C lists L30.9 under MEDI18 and PAED26 (skin/subcutaneous diseases).', status: 'verified' },
  { icdCode: 'M25.5', gdrgCodes: ['MEDI30A', 'PAED38C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI30A', notes: 'Verified: Annex C lists M25 (other joint disorders) under MEDI30 and PAED38 severe/systemic infections; not ORTH24.', status: 'verified' },
  { icdCode: 'M25.6', gdrgCodes: ['MEDI30A', 'PAED38C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI30A', notes: 'Verified: Annex C lists M25 (other joint disorders) under MEDI30 and PAED38; not ORTH24.', status: 'verified' },
  { icdCode: 'M25.4', gdrgCodes: ['MEDI30A', 'PAED38C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI30A', notes: 'Verified: Annex C lists M25 (other joint disorders) under MEDI30 and PAED38; not ORTH24.', status: 'verified' },
  { icdCode: 'M54.9', gdrgCodes: ['ORTH24A', 'ORTH24C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'ORTH24A', notes: 'Musculoskeletal provisional; injuries/procedures may require specific ORTH/ASUR/PSUR group.', status: 'provisional' },
  { icdCode: 'M79.9', gdrgCodes: ['ORTH24A', 'ORTH24C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'ORTH24A', notes: 'Musculoskeletal provisional; injuries/procedures may require specific ORTH/ASUR/PSUR group.', status: 'provisional' },
  { icdCode: 'N93.9', gdrgCodes: ['OBGY23A', 'OBGY26A', 'OPDC08A'], isPrimaryGdrg: 'OBGY23A', notes: 'Verified: Annex C lists N93.9 under OBGY23 and OBGY26; these surgical tariffs require the corresponding completed procedure.', status: 'verified' },
  { icdCode: 'O23.9', gdrgCodes: ['OBGY09A', 'OPDC02A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional OBGY grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'O99.8', gdrgCodes: ['OBGY09A', 'OPDC02A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional OBGY grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'P28.9', gdrgCodes: ['PAED07C'], isPrimaryGdrg: 'PAED07C', notes: 'Neonatal grouping provisional; exact diagnosis may select another PAED tariff.', status: 'provisional' },
  { icdCode: 'P70.4', gdrgCodes: ['PAED07C'], isPrimaryGdrg: 'PAED07C', notes: 'Neonatal grouping provisional; exact diagnosis may select another PAED tariff.', status: 'provisional' },
  { icdCode: 'R09.8', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Symptom/sign mapped to OPD fallback; not automatically a principal inpatient diagnosis.', status: 'provisional' },
  { icdCode: 'R10', gdrgCodes: ['MEDI26A', 'PAED34C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI26A', notes: 'Verified: Annex C includes R10.4 abdominal pain under MEDI26 and R10.8 abdominal pain under PAED34; R10.84 is an R10.8 code.', status: 'verified' },
  { icdCode: 'R19.8', gdrgCodes: ['PSUR23C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'PSUR23C', notes: 'Verified: Annex C lists R19.8 ruptured solid abdominal viscus under PSUR23 laparotomy for haemoperitoneum; the tariff requires the completed procedure and is paediatric-only.', status: 'verified' },
  { icdCode: 'R23.8', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Symptom/sign mapped to OPD fallback; not automatically a principal inpatient diagnosis.', status: 'provisional' },
  { icdCode: 'R25', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Symptom/sign mapped to OPD fallback; not automatically a principal inpatient diagnosis.', status: 'provisional' },
  { icdCode: 'R32', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Symptom/sign mapped to OPD fallback; not automatically a principal inpatient diagnosis.', status: 'provisional' },
  { icdCode: 'R63.4', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Symptom/sign mapped to OPD fallback; not automatically a principal inpatient diagnosis.', status: 'provisional' },
  { icdCode: 'R63.5', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Symptom/sign mapped to OPD fallback; not automatically a principal inpatient diagnosis.', status: 'provisional' },
  { icdCode: 'S00.9', gdrgCodes: ['ORTH24A', 'ORTH24C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'ORTH24A', notes: 'Verified: Annex C lists S00 superficial injury of head under ORTH24 conservative management of head and spinal injuries; ORTH24 is available for adult and child age bands.', status: 'verified' },
  { icdCode: 'S13.4', gdrgCodes: ['ORTH24A', 'ORTH24C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'ORTH24A', notes: 'Injury provisional; region/severity/procedure determines final ORTH/ASUR/PSUR group.', status: 'provisional' },
  { icdCode: 'S16', gdrgCodes: ['ORTH24A', 'ORTH24C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'ORTH24A', notes: 'Injury provisional; region/severity/procedure determines final ORTH/ASUR/PSUR group.', status: 'provisional' },
  { icdCode: 'S43.4', gdrgCodes: ['ORTH04A', 'ORTH04C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'ORTH04A', notes: 'Verified at the S43 shoulder-girdle injury group level: Annex C lists S43 under ORTH04 closed reduction; the surgical tariff requires the corresponding completed procedure.', status: 'verified' },
  { icdCode: 'T14.9', gdrgCodes: ['ORTH24A', 'ORTH24C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'ORTH24A', notes: 'Injury provisional; region/severity/procedure determines final ORTH/ASUR/PSUR group.', status: 'provisional' },
  { icdCode: 'R03.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Symptom/sign mapped to OPD fallback; not automatically a principal inpatient diagnosis.', status: 'provisional' },
  { icdCode: 'E78.0', gdrgCodes: ['MEDI04A', 'PAED04C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI04A', notes: 'Provisional metabolic umbrella; validate Annex C.', status: 'provisional' },
  { icdCode: 'D57.0', gdrgCodes: ['MEDI16A', 'PAED24C'], isPrimaryGdrg: 'MEDI16A', notes: 'Verified: Annex C lists D57.0 haemoglobinopathy with crisis under MEDI16 and PAED24.', status: 'verified' },
  { icdCode: 'R12', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Symptom/sign mapped to OPD fallback; not automatically a principal inpatient diagnosis.', status: 'provisional' },
  { icdCode: 'R73.0', gdrgCodes: ['MEDI04A', 'PAED04C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI04A', notes: 'Provisional metabolic umbrella; validate Annex C.', status: 'provisional' },
  { icdCode: 'N76.0', gdrgCodes: ['OBGY09A', 'OPDC08A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional gynaecology grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'N76.1', gdrgCodes: ['OBGY09A', 'OPDC08A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional gynaecology grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'N72', gdrgCodes: ['OBGY05A', 'OBGY09A', 'OPDC08A'], isPrimaryGdrg: 'OBGY09A', notes: 'Verified: Annex C lists N72 under OBGY05 cauterization and OBGY09 expectant management; OBGY05 requires the completed procedure.', status: 'verified' },
  { icdCode: 'N75.1', gdrgCodes: ['OBGY10A', 'OBGY11A', 'OBGY12A', 'OPDC08A'], isPrimaryGdrg: 'OBGY12A', notes: 'Verified at the N75 Bartholin-gland disease group level: Annex C lists N75.9 under OBGY10, OBGY11 and OBGY12; these tariffs require the corresponding completed procedure.', status: 'verified' },
  { icdCode: 'N81.4', gdrgCodes: ['OBGY13A', 'OBGY14A', 'OPDC08A'], isPrimaryGdrg: 'OBGY13A', notes: 'Verified: Annex C lists the N81 female genital prolapse group under OBGY13 and OBGY14; surgical tariffs require the corresponding completed procedure.', status: 'verified' },
  { icdCode: 'N81.1', gdrgCodes: ['OBGY13A', 'OBGY14A', 'OBGY22A', 'OPDC08A'], isPrimaryGdrg: 'OBGY13A', notes: 'Verified: Annex C lists N81.1 under OBGY13, OBGY14 and OBGY22; surgical tariffs require the corresponding completed procedure.', status: 'verified' },
  { icdCode: 'N81.6', gdrgCodes: ['OBGY13A', 'OBGY22A', 'OPDC08A'], isPrimaryGdrg: 'OBGY13A', notes: 'Verified: Annex C lists N81.6 under OBGY13 and OBGY22; surgical tariffs require the corresponding completed procedure.', status: 'verified' },
  { icdCode: 'N91.2', gdrgCodes: ['OBGY09A', 'OPDC08A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional gynaecology grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'N92.6', gdrgCodes: ['OBGY03A', 'OBGY14A', 'OPDC08A'], isPrimaryGdrg: 'OBGY03A', notes: 'Verified: Annex C lists the N92 excessive/frequent/irregular menstruation group under OBGY03 and OBGY14; surgical tariffs require the corresponding completed procedure.', status: 'verified' },
  { icdCode: 'N95.0', gdrgCodes: ['OBGY09A', 'OPDC08A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional gynaecology grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'N95.1', gdrgCodes: ['OBGY09A', 'OPDC08A'], isPrimaryGdrg: 'OBGY09A', notes: 'Verified: Annex C lists N95.1 menopausal disorders under OBGY09.', status: 'verified' },
  { icdCode: 'N95.2', gdrgCodes: ['OBGY09A', 'OPDC08A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional gynaecology grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'N84', gdrgCodes: ['OBGY03A', 'OBGY14A', 'OBGY23A', 'OBGY24A', 'OBGY25A', 'OPDC08A'], isPrimaryGdrg: 'OBGY25A', notes: 'Verified: Annex C lists N84 under OBGY03, OBGY14, OBGY23, OBGY24 and OBGY25; surgical tariffs require the corresponding completed procedure.', status: 'verified' },
  { icdCode: 'N93.0', gdrgCodes: ['OBGY23A', 'OBGY26A', 'OPDC08A'], isPrimaryGdrg: 'OBGY23A', notes: 'Verified at the N93 abnormal uterine/vaginal bleeding group level: Annex C lists N93.9 under OBGY23 and OBGY26; these tariffs require the corresponding completed procedure.', status: 'verified' },
  { icdCode: 'N94.3', gdrgCodes: ['OBGY09A', 'OPDC08A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional gynaecology grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'N83.5', gdrgCodes: ['OBGY09A', 'OPDC08A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional gynaecology grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'N80.0', gdrgCodes: ['OBGY01A', 'OBGY02A', 'OBGY03A', 'OBGY05A', 'OBGY11A', 'OBGY14A', 'OBGY20A', 'OPDC08A'], isPrimaryGdrg: 'OBGY01A', notes: 'Verified: Annex C lists the N80 endometriosis group under OBGY01, OBGY02, OBGY03, OBGY05, OBGY11, OBGY14 and OBGY20; surgical tariffs require the corresponding completed procedure.', status: 'verified' },
  { icdCode: 'N90.9', gdrgCodes: ['OBGY12A', 'OPDC08A'], isPrimaryGdrg: 'OBGY12A', notes: 'Verified: Annex C lists N90.9 under OBGY12 incision and drainage; the tariff requires the corresponding completed procedure.', status: 'verified' },
  { icdCode: 'Z30.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'History/status code; OPD fallback only, not automatically principal inpatient diagnosis.', status: 'provisional' },
  { icdCode: 'Z30.4', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'History/status code; OPD fallback only, not automatically principal inpatient diagnosis.', status: 'provisional' },
  { icdCode: 'Z32.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'History/status code; OPD fallback only, not automatically principal inpatient diagnosis.', status: 'provisional' },
  { icdCode: 'N96', gdrgCodes: ['OBGY09A', 'OPDC08A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional gynaecology grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'O10.9', gdrgCodes: ['OBGY32A', 'OPDC02A'], isPrimaryGdrg: 'OBGY32A', notes: 'Verified: Annex C lists O10 pre-existing hypertension complicating pregnancy among OBGY32 Caesarean-section indications; OBGY32 is selectable only when the procedure is performed.', status: 'verified' },
  { icdCode: 'O13', gdrgCodes: ['OBGY09A', 'OPDC02A'], isPrimaryGdrg: 'OBGY09A', notes: 'Verified: Annex C lists O13 gestational hypertension without significant proteinuria under OBGY09.', status: 'verified' },
  { icdCode: 'O11', gdrgCodes: ['OBGY09A', 'OPDC02A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional OBGY grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'O12.1', gdrgCodes: ['OBGY09A', 'OPDC02A'], isPrimaryGdrg: 'OBGY09A', notes: 'Verified: Annex C lists O12 gestational oedema/proteinuria under OBGY09.', status: 'verified' },
  { icdCode: 'O24.4', gdrgCodes: ['OBGY09A', 'OPDC02A'], isPrimaryGdrg: 'OBGY09A', notes: 'Verified at the O24 diabetes-in-pregnancy group level in Annex C (O24.9); inpatient OBGY09 is the medical-management group. A performed operation is mapped from its procedure, not inferred from this diagnosis.', status: 'verified' },
  { icdCode: 'O30.0', gdrgCodes: ['OBGY09A', 'OPDC02A'], isPrimaryGdrg: 'OBGY09A', notes: 'Verified at the O30 multiple-gestation group level in Annex C (O30.9); inpatient OBGY09 is the medical-management group. A performed operation is mapped from its procedure.', status: 'verified' },
  { icdCode: 'O32.1', gdrgCodes: ['OBGY32A', 'OPDC02A'], isPrimaryGdrg: 'OBGY32A', notes: 'Verified at the O32 malpresentation group level: Annex C lists O32.9 among OBGY32 Caesarean-section indications; OBGY32 requires the completed procedure.', status: 'verified' },
  { icdCode: 'O41.0', gdrgCodes: ['OBGY09A', 'OPDC02A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional OBGY grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'O36.5', gdrgCodes: ['OBGY09A', 'OPDC02A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional OBGY grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'O47.9', gdrgCodes: ['OBGY09A', 'OPDC02A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional OBGY grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'O70.9', gdrgCodes: ['OBGY09A', 'OPDC02A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional OBGY grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'O71.9', gdrgCodes: ['OBGY01A', 'OBGY12A', 'OBGY21A', 'OPDC02A'], isPrimaryGdrg: 'OBGY21A', notes: 'Verified: Annex C lists O71.9 under OBGY01, OBGY12 and OBGY21; surgical tariffs require the corresponding completed procedure.', status: 'verified' },
  { icdCode: 'O90.9', gdrgCodes: ['OBGY01A', 'OBGY21A', 'OPDC02A'], isPrimaryGdrg: 'OBGY21A', notes: 'Verified: Annex C lists O90.9 under OBGY01 and OBGY21; surgical tariffs require the corresponding completed procedure.', status: 'verified' },
  { icdCode: 'O91.2', gdrgCodes: ['OBGY09A', 'OPDC02A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional OBGY grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'O92.2', gdrgCodes: ['OBGY09A', 'OPDC02A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional OBGY grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'O99.2', gdrgCodes: ['OBGY09A', 'OPDC02A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional OBGY grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'O99.4', gdrgCodes: ['OBGY09A', 'OPDC02A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional OBGY grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'O98.4', gdrgCodes: ['OBGY09A', 'OPDC02A'], isPrimaryGdrg: 'OBGY09A', notes: 'Provisional OBGY grouping; exact Annex C validation needed.', status: 'provisional' },
  { icdCode: 'C44.9', gdrgCodes: ['MEDI18A', 'PAED26C', 'OPDC06A'], isPrimaryGdrg: 'MEDI18A', notes: 'Provisional skin disease umbrella; carcinoma subtype validation required.', status: 'provisional' },
  { icdCode: 'N30.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional urinary infection grouping; validate exact Annex C.', status: 'provisional' },
  { icdCode: 'N39.9', gdrgCodes: ['MEDI31A', 'PAED39C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional genitourinary grouping; validate exact Annex C.', status: 'provisional' },
  { icdCode: 'A04.8', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Catalogue-only placeholder for search/test completeness; no NHIA Annex C diagnosis-to-G-DRG mapping verified. Not seeded into automatic claim resolution; validate the correct principal G-DRG before NHIS billing.', status: 'provisional' },
  { icdCode: 'B68.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Catalogue-only placeholder for search/test completeness; no NHIA Annex C diagnosis-to-G-DRG mapping verified. Not seeded into automatic claim resolution; validate the correct principal G-DRG before NHIS billing.', status: 'provisional' },
  { icdCode: 'B69.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Catalogue-only placeholder for search/test completeness; no NHIA Annex C diagnosis-to-G-DRG mapping verified. Not seeded into automatic claim resolution; validate the correct principal G-DRG before NHIS billing.', status: 'provisional' },
  { icdCode: 'B78.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Catalogue-only placeholder for search/test completeness; no NHIA Annex C diagnosis-to-G-DRG mapping verified. Not seeded into automatic claim resolution; validate the correct principal G-DRG before NHIS billing.', status: 'provisional' },
  { icdCode: 'B80', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Catalogue-only placeholder for search/test completeness; no NHIA Annex C diagnosis-to-G-DRG mapping verified. Not seeded into automatic claim resolution; validate the correct principal G-DRG before NHIS billing.', status: 'provisional' },
  { icdCode: 'B81.4', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Catalogue-only placeholder for search/test completeness; no NHIA Annex C diagnosis-to-G-DRG mapping verified. Not seeded into automatic claim resolution; validate the correct principal G-DRG before NHIS billing.', status: 'provisional' },
  { icdCode: 'B81.8', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Catalogue-only placeholder for search/test completeness; no NHIA Annex C diagnosis-to-G-DRG mapping verified. Not seeded into automatic claim resolution; validate the correct principal G-DRG before NHIS billing.', status: 'provisional' },
  { icdCode: 'B82.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Catalogue-only placeholder for search/test completeness; no NHIA Annex C diagnosis-to-G-DRG mapping verified. Not seeded into automatic claim resolution; validate the correct principal G-DRG before NHIS billing.', status: 'provisional' },
  { icdCode: 'B82.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Catalogue-only placeholder for search/test completeness; no NHIA Annex C diagnosis-to-G-DRG mapping verified. Not seeded into automatic claim resolution; validate the correct principal G-DRG before NHIS billing.', status: 'provisional' },
  { icdCode: 'B83.9', gdrgCodes: ['MEDI26A', 'PAED34C', 'OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'MEDI26A', notes: 'Verified: Annex C lists B83.9 helminthiasis under MEDI26 (adult) and PAED34 (child); age split selects the applicable group.', status: 'verified' },
  { icdCode: 'K29.6', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Catalogue-only placeholder for search/test completeness; no NHIA Annex C diagnosis-to-G-DRG mapping verified. Not seeded into automatic claim resolution; validate the correct principal G-DRG before NHIS billing.', status: 'provisional' },
  { icdCode: 'B98.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Catalogue-only placeholder for search/test completeness; no NHIA Annex C diagnosis-to-G-DRG mapping verified. Not seeded into automatic claim resolution; validate the correct principal G-DRG before NHIS billing.', status: 'provisional' },

  // WHO-verified catalogue additions; exact Annex C inpatient families remain provisional.
  { icdCode: 'O21.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A04.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'H35.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'B17.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'B89', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'D17.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'D27', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'D57.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'D68.6', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'E04.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'E28.2', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'G62.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'H04.5', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'H50.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'H70.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'J40', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'J47', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'J69.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'J05.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'K00.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'K00.6', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'K01.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'K03.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'K07.3', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'K29.7', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'K61.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'K73.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'I88.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'L08.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'L24.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'L30.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'L30.3', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'L60.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'L98.4', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'M13.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'M47.8', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'M86.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'N45.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'N82.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'N97.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'O03.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'O16', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'O85', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'R04.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'R33', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'R56.8', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'R57.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'R57.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'S01.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'S01.8', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'T14.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'T30.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'H35.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'I51.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'R63.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'N12', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'A09.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'K05.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'T14.1', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'Z73.3', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'O99.5', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'L08.0', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'K05.3', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 diagnosis is verified, but diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },

  { icdCode: 'O60', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 preterm labour and delivery category verified; diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'F45.8', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 pseudocyesis code verified; diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
  { icdCode: 'L73.9', gdrgCodes: ['OPDC06A', 'OPDC06C'], isPrimaryGdrg: 'OPDC06A', notes: 'Provisional: WHO ICD-10 follicular disorder code verified; diagnosis-specific NHIA Annex C inpatient grouping is not confirmed; general OPD fallback only.', status: 'provisional' },
];



// Every diagnosis must be billable in an ordinary OPD attendance. Verified mappings keep
// their clinical/inpatient links; provisional mappings seed ONLY their outpatient links
// until the exact Annex C clinical grouping is confirmed. OPDC06 is the general OPD
// fallback used by primary care hospitals. The resolver still chooses ANC, specialty OPD,
// day-case, or inpatient families from the actual attendance and completed procedures.
export function getSeedableDiagnosisGdrgCodes(mapping: DiagnosisGDRGMapping): string[] {
  const outpatientLinks = mapping.gdrgCodes.filter((code) => code.startsWith('OPDC'));
  const verifiedClinicalLinks = mapping.status === 'provisional'
    ? []
    : mapping.gdrgCodes.filter((code) => !code.startsWith('OPDC'));
  return Array.from(new Set([
    ...verifiedClinicalLinks,
    ...outpatientLinks,
    'OPDC06A',
    'OPDC06C',
  ]));
}

// ─────────────────────────────────────────────────────────────────────────────
// SEED RUNNER
// ─────────────────────────────────────────────────────────────────────────────

async function seedDiagnosisGDRGLinks() {
  console.log('🔗 Starting Diagnosis ↔ GDRG link seeding...\n');

  let created = 0;
  let diagnosisNotFound = 0;
  let gdrgNotFound = 0;
  const errors: string[] = [];

  // Pre-fetch all diagnoses and tariffs into Maps for O(1) lookup
  const allDiagnoses = await prisma.diagnosis.findMany({
    select: { id: true, icdCode: true, name: true }
  });
  const diagnosisMap = new Map(allDiagnoses.map(d => [d.icdCode, d]));

  const allTariffs = await prisma.gDRGTariff.findMany({
    select: { id: true, gdrgCode: true, description: true }
  });
  const tariffMap = new Map(allTariffs.map(t => [t.gdrgCode, t]));

  console.log(`📋 Found ${allDiagnoses.length} diagnoses and ${allTariffs.length} GDRG tariffs in DB\n`);

  // Diagnosis rows added outside the curated catalogue still need a safe OPD route.
  // They receive the general age-split OPD tariffs below, while R99 remains non-claimable.
  const mappedIcdCodes = new Set(MAPPINGS.map((mapping) => mapping.icdCode));
  const unmappedCatalogueDiagnoses = allDiagnoses.filter(
    (diagnosis) => diagnosis.icdCode !== 'R99' && !mappedIcdCodes.has(diagnosis.icdCode)
  );

  // Remove any stale tariff links left by an earlier seed for the explicitly
  // non-claimable brought-in-dead diagnosis.
  const broughtInDead = diagnosisMap.get('R99');
  if (broughtInDead) {
    await prisma.gDRGTariffDiagnosis.deleteMany({ where: { diagnosisId: broughtInDead.id } });
  }

  for (const mapping of MAPPINGS) {
    // Every diagnosis receives its general OPD fallback plus detention (ZOOM02). Provisional
    // entries contribute only OPDC links; their unverified inpatient candidates are excluded.
    const linkCodes = withDetentionGdrgs(getSeedableDiagnosisGdrgCodes(mapping));
    const diagnosis = diagnosisMap.get(mapping.icdCode);
    if (!diagnosis) {
      diagnosisNotFound++;
      errors.push(`⚠️  Diagnosis not found: ICD ${mapping.icdCode}`);
      continue;
    }

    const missingTariffs = linkCodes.filter((code) => !tariffMap.has(code));
    if (missingTariffs.length) {
      gdrgNotFound += missingTariffs.length;
      missingTariffs.forEach((code) => errors.push(`⚠️  GDRG not found: ${code} (for ICD ${mapping.icdCode})`));
      continue; // Never delete existing links when the replacement mapping is incomplete.
    }

    const desiredTariffIds = linkCodes
      .map((code) => tariffMap.get(code)!.id);

    // The mapping table is the source of truth for each diagnosis. Remove obsolete
    // links left by earlier seeds before writing the current adult/child alternatives.
    await prisma.gDRGTariffDiagnosis.deleteMany({
      where: {
        diagnosisId: diagnosis.id,
        ...(desiredTariffIds.length ? { gdrgTariffId: { notIn: desiredTariffIds } } : {}),
      },
    });

    for (const gdrgCode of linkCodes) {
      const tariff = tariffMap.get(gdrgCode);
      if (!tariff) {
        gdrgNotFound++;
        errors.push(`⚠️  GDRG not found: ${gdrgCode} (for ICD ${mapping.icdCode})`);
        continue;
      }

      // A provisional diagnosis can drive OPD only until its clinical family mapping is
      // verified. Mark both age variants of the general OPD fallback as eligible; the resolver
      // selects the correct one for the patient's age. Specialty/ANC OPDC links retain their
      // own mapping rank when present.
      const isPrimary = gdrgCode === mapping.isPrimaryGdrg ||
        (mapping.status === 'provisional' && gdrgCode.startsWith('OPDC'));

      try {
        await prisma.gDRGTariffDiagnosis.upsert({
          where: {
            gdrgTariffId_diagnosisId: {
              gdrgTariffId: tariff.id,
              diagnosisId: diagnosis.id,
            }
          },
          update: {
            isPrimary,
            mappedIcdCode: mapping.mappedIcdCode ?? mapping.icdCode,
          },
          create: {
            gdrgTariffId: tariff.id,
            diagnosisId: diagnosis.id,
            isPrimary,
            mappedIcdCode: mapping.mappedIcdCode ?? mapping.icdCode,
          }
        });
        created++;
      } catch (err: any) {
        errors.push(`❌ DB error for ICD ${mapping.icdCode} → ${gdrgCode}: ${err.message}`);
      }
    }
  }

  // Any user-selected WHO/custom diagnosis outside the curated mapping table receives
  // the general adult/child OPD fallback. Preserve manually configured clinical links and
  // do not guess an inpatient family; the curated JSON coverage is enforced by unit tests.
  const fallbackCodes = ['OPDC06A', 'OPDC06C'];
  for (const diagnosis of unmappedCatalogueDiagnoses) {
    for (const gdrgCode of fallbackCodes) {
      const tariff = tariffMap.get(gdrgCode);
      if (!tariff) {
        gdrgNotFound++;
        errors.push(`⚠️  OPD fallback tariff not found: ${gdrgCode} (for ICD ${diagnosis.icdCode})`);
        continue;
      }
      try {
        await prisma.gDRGTariffDiagnosis.upsert({
          where: {
            gdrgTariffId_diagnosisId: {
              gdrgTariffId: tariff.id,
              diagnosisId: diagnosis.id,
            }
          },
          // Preserve any existing admin-selected ranking on a pre-existing link.
          update: { mappedIcdCode: diagnosis.icdCode },
          create: {
            gdrgTariffId: tariff.id,
            diagnosisId: diagnosis.id,
            isPrimary: false,
            mappedIcdCode: diagnosis.icdCode,
          }
        });
        created++;
      } catch (err: any) {
        errors.push(`❌ DB error for custom ICD ${diagnosis.icdCode} → ${gdrgCode}: ${err.message}`);
      }
    }
  }

  // ── Summary ──────────────────────────────────────────────────
  console.log('\n════════════════════════════════════════════');
  console.log('✅  SEED COMPLETE');
  console.log(`    Links created/updated : ${created}`);
  console.log(`    Diagnoses not found   : ${diagnosisNotFound}`);
  console.log(`    Additional diagnoses with OPD fallback: ${unmappedCatalogueDiagnoses.length}`);
  console.log(`    GDRGs not found       : ${gdrgNotFound}`);
  console.log(`    Mappings processed    : ${MAPPINGS.length}`);
  console.log('════════════════════════════════════════════\n');

  if (errors.length > 0) {
    console.log('⚠️  Warnings / Errors:');
    errors.forEach(e => console.log('   ' + e));
  }

  await prisma.$disconnect();
  if (errors.length > 0 || diagnosisNotFound > 0 || gdrgNotFound > 0) {
    throw new Error(`Diagnosis G-DRG seeding incomplete: ${errors.length} error(s), ${diagnosisNotFound} diagnoses missing, ${gdrgNotFound} tariffs missing.`);
  }
  return { success: true, diagnoses: allDiagnoses.length, mappings: MAPPINGS.length, links: created };
}

// ✅ Export the function
export { seedDiagnosisGDRGLinks };

// ✅ Only auto-run when executed directly (Windows-safe)
const isDirectRun = (() => {
  if (!process.argv[1]) return false;
  const scriptPath = process.argv[1].replace(/\\/g, '/').toLowerCase();
  const modulePath = new URL(import.meta.url).pathname
    .replace(/^\/([A-Z]:)/, '$1')  // strip leading slash on Windows
    .replace(/\\/g, '/')
    .toLowerCase();
  return scriptPath.endsWith(modulePath.split('/').pop() ?? '__never__') &&
    scriptPath.includes(modulePath.split('/').slice(-2, -1)[0] ?? '__never__');
})();

if (isDirectRun) {
  seedDiagnosisGDRGLinks().catch(async (e) => {
    console.error('Fatal error:', e);
    await prisma.$disconnect();
    process.exit(1);
  });
}