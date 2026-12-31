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
 * Only these owner-reviewed aliases collapse to an existing Veridian diagnosis.
 * Normal/uncomplicated malaria is distinct from severe/complicated malaria.
 * Cerebral malaria is deliberately not included in either group.
 */
const APPROVED_CLINICAL_ALIAS_TARGET_CODES: Record<string, string> = {
  // Exact name matching runs first. These explicit clinical aliases are name-based only;
  // source ICD-10 values are never used to select a target diagnosis.
  abdominalcramps: 'R10',
  abdominalpain: 'R10',
  abrasionofteeth: 'K03.1',
  abrasions: 'T14.0',
  abruptioplacentae: 'O45.9',
  acutemastoiditis: 'H70.0',
  acuteosteomyelitis: 'M86.1',
  acutesepticarthritis: 'M00.9',
  allergicconjunctivitis: 'H10.1',
  allstrabismus: 'H50.9',
  anaemia: 'D64.9',
  anomaliesofteethposition: 'K07.3',
  anorexia: 'R63.0',
  antiphospholipidsyndromeaps: 'D68.6',
  appendicitis: 'K35.8',
  arthritis: 'M13.9',
  aspirationpneumonia: 'J69.0',
  bacteriagastroenteritis: 'A04.9',
  bacterialgastroenteritis: 'A04.9',
  benignneoplasmofovary: 'D27',
  benignprostatehyperplasia: 'N40',
  bronchiectasis: 'J47',
  bronchiolitis: 'J21.9',
  bronchitis: 'J40',
  burns: 'T30.0',
  carbuncles: 'L02.9',
  cerebralmalaria: 'B50.0',
  chronicskinulcer12years: 'L98.4',
  cirrhosis: 'K74.6',
  complicatedmalaria: 'B50.8',
  conjuctivitis: 'H10.9',
  deepveinthrombosisdvt: 'I80.2',
  dyshidroticeczemapompholyx: 'L30.1',
  embeddedimpacedteethwithsymptoms: 'K01.0',
  endometriosis: 'N80.9',
  enteritis: 'A09.9',
  epidydimoorchitis: 'N45.9',
  epiglottitis: 'J05.1',
  folliculitis: 'L73.9',
  epistaxis: 'R04.0',
  excessivevomitinginpregnancy: 'O21.9',
  eyelidabcess: 'H00.0',
  eyelidlaceration: 'S01.1',
  furunculosis: 'L02.9',
  foodpoisoning: 'A05.9',
  gallstones: 'K80.2',
  gastritis: 'K29.7',
  ginginvitis: 'K05.1',
  glaucoma: 'H40.9',
  goiter: 'E04.9',
  gonorrhoea: 'A54.9',
  heartdisease12years: 'I51.9',
  helicobacterinfection: 'A04.8',
  hepatitischronic: 'K73.9',
  herpeszoster: 'B02.9',
  hptretinopathy: 'H35.0',
  hypertensiveretinopathy: 'H35.0',
  hypovolaemicshock2gastroenteritis: 'R57.1',
  infectivedermatitis: 'L30.3',
  irritantcontactdermatitis: 'L24.9',
  lacerationofface: 'S01.8',
  lipoma: 'D17.9',
  lumbarspondylosis: 'M47.8',
  lymphoadinits: 'I88.9',
  malaria: 'B54',
  migraineheadache: 'G43.9',
  minorlaceration: 'T14.1',
  mucopurulentconjunctivitis: 'H10.0',
  myalgia: 'M79.1',
  nasolacrimaldrainageblockage: 'H04.5',
  normalmalaria: 'B54',
  onychocryptosisnailingrowth: 'L60.0',
  othercausesofconvulsion: 'R56.8',
  otitisexterna: 'H60.9',
  parasiticdisease12yrs: 'B89',
  paraumbilicalhernia: 'K42.9',
  perianalabscess: 'K61.0',
  periodontitis: 'K05.3',
  peripheralneuropathy: 'G62.9',
  pneumoniainpregnancy: 'O99.5',
  polycysticovariansyndromepcos: 'E28.2',
  postpartumhypertension: 'O16',
  puerperalsepsis: 'O85',
  pseudocyesis: 'F45.8',
  pyelonephritis: 'N12',
  retainedprimaryteeth: 'K00.6',
  retinopathy: 'H35.9',
  scalppsoriasis: 'L40.9',
  secondaryinfertilityanovulation: 'N97.0',
  septicwoundonrighttoe: 'L08.9',
  severecomplicatedmalaria: 'B50.8',
  severemalaria: 'B50.8',
  shigellosis: 'A03.9',
  shigelosis: 'A03.9',
  shock12years: 'R57.9',
  sicklecelldisease: 'D57.1',
  skinsepsis: 'L08.0',
  spontaneousabortion: 'O03.9',
  stress: 'Z73.3',
  supernumeraryteeth: 'K00.1',
  tonsilitis: 'J03.9',
  typhoidfever: 'A01.0',
  uncomplicatedmalaria: 'B54',
  unilateralinguinalherniawithoutobstructionorgangrene: 'K40.9',
  unspecifiedlocalskinwoundinfection: 'L08.9',
  urinaryretention: 'R33',
  uterinefibroids: 'D25.9',
  uterovaginalprolapse: 'N81.4',
  viralhepatitisacute: 'B17.9',
  vvf: 'N82.0',
};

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

  const aliasCode = APPROVED_CLINICAL_ALIAS_TARGET_CODES[key];
  if (!aliasCode) return null;
  const aliases = existingDiagnoses.filter(d => normalizeCode(d.icdCode) === aliasCode);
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
}): DiagnosisPlan {
  const issueCounts: Record<string, number> = {};
  const count = (i: string) => { issueCounts[i] = (issueCounts[i] || 0) + 1; };
  const used = new Set(input.attendanceDiagnoses.map(r => text(field(r, 'Diagnosis_ID'))).filter((v): v is string => !!v));
  const catalogTarget = new Map<string, { id: string; code: string }>();
  const catalog: CatalogItem[] = [];
  let exactNameMatched = 0;
  let clinicalAliasMatched = 0;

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
      catalogCreate: 0, catalogMatched: catalog.filter(c => c.action === 'matched_existing').length,
      catalogNeedsReview: catalog.filter(c => c.action === 'needs_review').length,
      exactNameMatched, clinicalAliasMatched,
      create, alreadyImported: rows.filter(r => r.action === 'already_imported').length, skipped: rows.filter(r => r.action === 'create' && !r.data).length, issueCounts,
    },
  };
}
