import approvedNameFile from './legacyDiagnosisNameApprovals.json';
import { LegacyRow, dateOf, field, isImplausibleDate, text } from './legacyRow';
import { resolveLegacyActorId } from './legacyActor';

const LEGACY_SYSTEM_START = new Date('2020-09-01T00:00:00Z');

export type CatalogItem = {
  sourceKey: string; action: 'create' | 'matched_existing' | 'already_imported' | 'needs_review'; targetId: string;
  data: null | { name: string; icdCode: string; isActive: boolean; isCurated: false; morbidityGroup: 'all_other_diseases'; description: string | null };
  issues: string[]; code: string; name: string; matchMethod?: 'exact_name' | 'approved_clinical_alias';
};
export type PlannedAttendanceDiagnosis = {
  sourceKey: string; action: 'create' | 'already_imported';
  data: null | { id: string; attendanceId: string; diagnosisId: string; diagnosisType: 'primary' | 'additional'; icdCode: string; date: Date; createdAt: Date; createdById: string };
  issues: string[];
};
export type DiagnosisPlan = {
  catalog: CatalogItem[]; rows: PlannedAttendanceDiagnosis[];
  summary: { legacyDiagnosisRows: number; catalogUsed: number; catalogCreate: number; catalogMatched: number; catalogNeedsReview: number; exactNameMatched: number; clinicalAliasMatched: number; create: number; alreadyImported: number; skipped: number; issueCounts: Record<string, number> };
};

export const normalizeCode = (code: string | null) => (code ?? '').replace(/\s+/g, '').toUpperCase();

/** Formatting-only name key. It deliberately does not perform fuzzy or broad synonym matching. */
export function diagnosisNameKey(value: string): string {
  return value.normalize('NFKC').trim().toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}

/**
 * Only these owner-reviewed aliases collapse to an existing Veridian diagnosis by canonical diagnosis name.
 * Normal/uncomplicated malaria is distinct from severe/complicated malaria.
 * Cerebral malaria is deliberately not included in either group.
 */
const APPROVED_CLINICAL_ALIAS_TARGET_NAMES: Record<string, string> = {
  // Exact name matching runs first. These explicit clinical aliases resolve to canonical diagnosis names;
  // neither source nor target ICD-10 codes select a target diagnosis.
  abdominalcramps: "Abdominal and pelvic pain",
  abdominalpain: "Abdominal and pelvic pain",
  abrasionofteeth: "Abrasion of teeth",
  abrasions: "Superficial injury of unspecified body region",
  abruptioplacentae: "Placental abruption",
  acutemastoiditis: "Acute mastoiditis",
  acuteosteomyelitis: "Other acute osteomyelitis",
  acutesepticarthritis: "Septic arthritis, unspecified",
  allergicconjunctivitis: "Acute atopic conjunctivitis",
  allstrabismus: "Strabismus, unspecified",
  anaemia: "Anaemia, unspecified",
  anomaliesofteethposition: "Anomalies of tooth position",
  anorexia: "Anorexia",
  antiphospholipidsyndromeaps: "Antiphospholipid syndrome",
  appendicitis: "Appendicitis, unspecified",
  arthritis: "Arthritis, unspecified",
  aspirationpneumonia: "Aspiration pneumonitis due to food or vomit",
  bacteriagastroenteritis: "Bacterial gastroenteritis, unspecified",
  bacterialgastroenteritis: "Bacterial gastroenteritis, unspecified",
  benignneoplasmofovary: "Benign neoplasm of ovary",
  benignprostatehyperplasia: "Hyperplasia of prostate",
  bronchiectasis: "Bronchiectasis",
  bronchiolitis: "Acute bronchiolitis",
  bronchitis: "Bronchitis, unspecified as acute or chronic",
  burns: "Burn of unspecified body region, unspecified degree",
  carbuncles: "Cutaneous abscess, unspecified",
  cerebralmalaria: "Severe malaria with cerebral involvement",
  chronicskinulcer12years: "Chronic ulcer of skin, not elsewhere classified",
  cirrhosis: "Cirrhosis of liver, unspecified",
  complicatedmalaria: "Other severe and complicated malaria due to Plasmodium falciparum",
  conjuctivitis: "Conjunctivitis, unspecified",
  deepveinthrombosisdvt: "Deep vein thrombosis of lower extremity",
  dyshidroticeczemapompholyx: "Dyshidrosis (pompholyx)",
  embeddedimpacedteethwithsymptoms: "Embedded teeth",
  endometriosis: "Endometriosis, unspecified",
  enteritis: "Enteritis, unspecified origin",
  epidydimoorchitis: "Epididymo-orchitis without abscess",
  epiglottitis: "Acute epiglottitis",
  folliculitis: "Folliculitis, unspecified",
  epistaxis: "Epistaxis",
  excessivevomitinginpregnancy: "Excessive vomiting in pregnancy, unspecified",
  eyelidabcess: "Hordeolum (Stye)",
  eyelidlaceration: "Open wound of eyelid and periocular area",
  furunculosis: "Cutaneous abscess, unspecified",
  foodpoisoning: "Foodborne bacterial intoxication, unspecified",
  gallstones: "Cholelithiasis (Gallstones)",
  gastritis: "Gastritis, unspecified",
  ginginvitis: "Chronic gingivitis",
  glaucoma: "Glaucoma, unspecified",
  goiter: "Goitre, nontoxic, unspecified",
  gonorrhoea: "Gonococcal infection, unspecified",
  heartdisease12years: "Heart disease, unspecified",
  helicobacterinfection: "Helicobacter pylori intestinal infection",
  hepatitischronic: "Chronic hepatitis, unspecified",
  herpeszoster: "Herpes zoster (Shingles)",
  hptretinopathy: "Hypertensive retinopathy",
  hypertensiveretinopathy: "Hypertensive retinopathy",
  hypovolaemicshock2gastroenteritis: "Hypovolaemic shock",
  infectivedermatitis: "Infective dermatitis",
  irritantcontactdermatitis: "Irritant contact dermatitis, unspecified cause",
  lacerationofface: "Open wound of other parts of head",
  lipoma: "Lipoma, unspecified site",
  lumbarspondylosis: "Other spondylosis",
  lymphoadinits: "Nonspecific lymphadenitis, unspecified",
  malaria: "Malaria, unspecified",
  migraineheadache: "Migraine, unspecified",
  minorlaceration: "Open wound of unspecified body region",
  mucopurulentconjunctivitis: "Bacterial conjunctivitis, unspecified",
  myalgia: "Myalgia (Muscle pain)",
  nasolacrimaldrainageblockage: "Stenosis of lacrimal passages",
  normalmalaria: "Malaria, unspecified",
  onychocryptosisnailingrowth: "Ingrowing nail",
  othercausesofconvulsion: "Other and unspecified convulsions",
  otitisexterna: "Otitis externa, unspecified",
  parasiticdisease12yrs: "Unspecified parasitic disease",
  paraumbilicalhernia: "Umbilical hernia",
  perianalabscess: "Anal abscess",
  periodontitis: "Chronic periodontitis",
  peripheralneuropathy: "Peripheral neuropathy, unspecified",
  pneumoniainpregnancy: "Respiratory diseases complicating pregnancy, childbirth and the puerperium",
  polycysticovariansyndromepcos: "Polycystic ovarian syndrome",
  postpartumhypertension: "Unspecified maternal hypertension",
  puerperalsepsis: "Puerperal sepsis",
  pseudocyesis: "Pseudocyesis",
  pyelonephritis: "Pyelonephritis, unspecified",
  retainedprimaryteeth: "Disturbance of tooth eruption",
  retinopathy: "Retinopathy, unspecified",
  scalppsoriasis: "Psoriasis, unspecified",
  secondaryinfertilityanovulation: "Female infertility associated with anovulation",
  septicwoundonrighttoe: "Local infection of skin and subcutaneous tissue, unspecified",
  severecomplicatedmalaria: "Other severe and complicated malaria due to Plasmodium falciparum",
  severemalaria: "Other severe and complicated malaria due to Plasmodium falciparum",
  shigellosis: "Shigellosis, unspecified",
  shigelosis: "Shigellosis, unspecified",
  shock12years: "Shock, unspecified",
  sicklecelldisease: "Sickle-cell disease without crisis",
  skinsepsis: "Pyoderma",
  spontaneousabortion: "Spontaneous abortion without complication",
  stress: "Stress, not elsewhere classified",
  supernumeraryteeth: "Supernumerary teeth",
  tonsilitis: "Acute tonsillitis, unspecified",
  typhoidfever: "Enteric Fever/Typhoid fever",
  uncomplicatedmalaria: "Malaria, unspecified",
  unilateralinguinalherniawithoutobstructionorgangrene: "Inguinal hernia, unilateral",
  unspecifiedlocalskinwoundinfection: "Local infection of skin and subcutaneous tissue, unspecified",
  urinaryretention: "Retention of urine",
  uterinefibroids: "Uterine fibroid (Leiomyoma)",
  uterovaginalprolapse: "Uterine prolapse, unspecified",
  viralhepatitisacute: "Acute viral hepatitis, unspecified",
  vvf: "Vesicovaginal fistula",
};

/** Owner-approved spelling/wording corrections from legacyDiagnosisNameApprovals.json (by name, never by ICD code). */
const OWNER_APPROVED_NAME_TARGETS: Record<string, string> = Object.fromEntries(
  ((approvedNameFile as { approvals?: Array<{ legacyName: string; veridianName: string }> }).approvals ?? [])
    .filter(entry => entry.legacyName && entry.veridianName)
    .map(entry => [diagnosisNameKey(entry.legacyName), entry.veridianName] as const),
);

type ExistingDiagnosis = { id: string; name: string; icdCode: string };
type DiagnosisMatch = { target: ExistingDiagnosis; method: 'exact_name' | 'approved_clinical_alias' };

/** Exact normalized names win. Only then are the small, explicit clinical aliases considered. */
export function resolveLegacyDiagnosisMatch(
  legacyName: string,
  existingDiagnoses: ExistingDiagnosis[],
): DiagnosisMatch | null {
  const key = diagnosisNameKey(legacyName);
  const exact = existingDiagnoses.filter(d => diagnosisNameKey(d.name) === key);
  if (exact.length === 1) return { target: exact[0], method: 'exact_name' };
  if (exact.length > 1) return null;

  const aliasName = APPROVED_CLINICAL_ALIAS_TARGET_NAMES[key] ?? OWNER_APPROVED_NAME_TARGETS[key];
  if (!aliasName) return null;
  const targetNameKey = diagnosisNameKey(aliasName);
  const aliases = existingDiagnoses.filter(d => diagnosisNameKey(d.name) === targetNameKey);
  return aliases.length === 1 ? { target: aliases[0], method: 'approved_clinical_alias' } : null;
}

export function planDiagnoses(input: {
  diagnosisList: LegacyRow[]; attendanceDiagnoses: LegacyRow[];
  /** legacy Attendance_ID -> legacy Diagnosis_ID the clinician marked as the visit's main diagnosis */
  primaryByAttendance: Map<string, string>;
  existingDiagnoses: ExistingDiagnosis[];
  alreadyMappedCatalog: Map<string, string>; alreadyMappedRows: Map<string, string>;
  attendanceMap: Map<string, string>; attendanceDates: Map<string, Date>;
  systemUserId: string; legacyUsers?: Map<string, string>; now: Date; newId: () => string;
  /**
   * Owner-approved fallback: a used legacy diagnosis with no name match (even after approved aliases) is added to the
   * catalogue as an INACTIVE, non-curated entry so no visit loses its diagnosis. Legacy ICD codes are untrusted, so the
   * entry gets a clearly non-ICD placeholder code (UNVERIFIED-<id>). Legacy diagnoses with the same name share one entry.
   */
  createInactiveForUnmatched?: boolean;
}): DiagnosisPlan {
  const issueCounts: Record<string, number> = {};
  const count = (i: string) => { issueCounts[i] = (issueCounts[i] || 0) + 1; };
  const used = new Set(input.attendanceDiagnoses.map(r => text(field(r, 'Diagnosis_ID'))).filter((v): v is string => !!v));
  const catalogTarget = new Map<string, { id: string; code: string }>();
  const catalog: CatalogItem[] = [];
  let exactNameMatched = 0;
  let clinicalAliasMatched = 0;
  const inactiveByName = new Map<string, { id: string; code: string }>();

  for (const row of input.diagnosisList) {
    const key = text(field(row, 'Diagnosis_ID'));
    if (!key || !used.has(key)) continue;
    const name = text(field(row, 'Name')) ?? `Legacy diagnosis ${key}`;
    const rawCode = normalizeCode(text(field(row, 'Code')));
    const issues: string[] = [];
    const mapped = input.alreadyMappedCatalog.get(key);
    if (mapped) {
      const mappedTarget = input.existingDiagnoses.find(d => d.id === mapped);
      catalogTarget.set(key, { id: mapped, code: mappedTarget?.icdCode ?? rawCode });
      catalog.push({ sourceKey: key, action: 'already_imported', targetId: mapped, data: null, issues, code: mappedTarget?.icdCode ?? rawCode, name });
      continue;
    }

    const match = resolveLegacyDiagnosisMatch(name, input.existingDiagnoses);
    if (match) {
      const code = normalizeCode(match.target.icdCode);
      catalogTarget.set(key, { id: match.target.id, code });
      if (match.method === 'exact_name') exactNameMatched++;
      else clinicalAliasMatched++;
      catalog.push({ sourceKey: key, action: 'matched_existing', targetId: match.target.id, data: null, issues, code, name, matchMethod: match.method });
      continue;
    }

    // Never match by the HospitalBooks ICD code alone and never create an unverified
    // diagnosis using that potentially incorrect code. Hold the source entry for catalogue review.
    const nameKey = diagnosisNameKey(name);
    const isPlaceholder = nameKey === 'unknown';
    if (input.createInactiveForUnmatched && !isPlaceholder) {
      const shared = inactiveByName.get(nameKey);
      if (shared) {
        catalogTarget.set(key, shared);
        issues.push('shares_inactive_legacy_diagnosis_with_same_name'); count('shares_inactive_legacy_diagnosis_with_same_name');
        catalog.push({ sourceKey: key, action: 'matched_existing', targetId: shared.id, data: null, issues, code: shared.code, name });
        continue;
      }
      const id = input.newId(); const code = `UNVERIFIED-${key}`;
      inactiveByName.set(nameKey, { id, code }); catalogTarget.set(key, { id, code });
      issues.push('created_inactive_legacy_diagnosis'); count('created_inactive_legacy_diagnosis');
      catalog.push({ sourceKey: key, action: 'create', targetId: id, issues, code, name,
        data: { name, icdCode: code, isActive: false, isCurated: false, morbidityGroup: 'all_other_diseases', description: 'Imported from HospitalBooks; no matching Veridian diagnosis. ICD code not verified.' } });
      continue;
    }
    issues.push('diagnosis_requires_name_or_approved_alias_mapping');
    count('diagnosis_requires_name_or_approved_alias_mapping');
    catalog.push({ sourceKey: key, action: 'needs_review', targetId: '', data: null, issues, code: rawCode, name });
  }

  const seenFirst = new Map<string, string>(); // attendance -> first legacy row id, when no primary is marked
  const sorted = [...input.attendanceDiagnoses].sort((a, b) => Number(text(field(a, 'ID')) ?? 0) - Number(text(field(b, 'ID')) ?? 0));
  const hasMarkedPrimary = new Set<string>();
  for (const r of sorted) {
    const att = text(field(r, 'Attendance_ID')); const dx = text(field(r, 'Diagnosis_ID'));
    if (att && dx && input.primaryByAttendance.get(att) === dx) hasMarkedPrimary.add(att);
    if (att && !seenFirst.has(att)) seenFirst.set(att, text(field(r, 'ID')) ?? '');
  }

  const rows: PlannedAttendanceDiagnosis[] = [];
  for (const r of sorted) {
    const key = text(field(r, 'ID'));
    if (!key) { count('diagnosis_row_missing_id'); continue; }
    if (input.alreadyMappedRows.has(key)) { rows.push({ sourceKey: key, action: 'already_imported', data: null, issues: [] }); continue; }
    const att = text(field(r, 'Attendance_ID')); const dx = text(field(r, 'Diagnosis_ID'));
    const attendanceId = att ? input.attendanceMap.get(att) : undefined;
    const target = dx ? catalogTarget.get(dx) : undefined;
    const issues: string[] = [];
    if (!attendanceId) { issues.push('attendance_not_imported'); count('attendance_not_imported'); rows.push({ sourceKey: key, action: 'create', data: null, issues }); continue; }
    if (!target) { issues.push('diagnosis_not_in_approved_catalogue_mapping'); count('diagnosis_not_in_approved_catalogue_mapping'); rows.push({ sourceKey: key, action: 'create', data: null, issues }); continue; }
    const visitDate = input.attendanceDates.get(attendanceId) ?? input.now;
    const createdAt = dateOf(field(r, 'Create_Dt')) ?? visitDate;
    let date = dateOf(field(r, 'Diagnosis_Dt'));
    if (!date || isImplausibleDate(date, input.now, LEGACY_SYSTEM_START)) { if (date) { issues.push('implausible_diagnosis_date'); count('implausible_diagnosis_date'); } date = visitDate; }
    const isPrimary = hasMarkedPrimary.has(att!) ? input.primaryByAttendance.get(att!) === dx : seenFirst.get(att!) === key;
    rows.push({ sourceKey: key, action: 'create', issues, data: { id: input.newId(), attendanceId, diagnosisId: target.id, diagnosisType: isPrimary ? 'primary' : 'additional', icdCode: target.code, date, createdAt: isImplausibleDate(createdAt, input.now, LEGACY_SYSTEM_START) ? visitDate : createdAt, createdById: resolveLegacyActorId(r, input.legacyUsers, input.systemUserId) } });
  }

  const create = rows.filter(r => r.action === 'create' && r.data).length;
  return {
    catalog, rows,
    summary: {
      legacyDiagnosisRows: input.attendanceDiagnoses.length, catalogUsed: catalog.length,
      catalogCreate: catalog.filter(c => c.action === 'create').length, catalogMatched: catalog.filter(c => c.action === 'matched_existing').length,
      catalogNeedsReview: catalog.filter(c => c.action === 'needs_review').length,
      exactNameMatched, clinicalAliasMatched,
      create, alreadyImported: rows.filter(r => r.action === 'already_imported').length, skipped: rows.filter(r => r.action === 'create' && !r.data).length, issueCounts,
    },
  };
}
