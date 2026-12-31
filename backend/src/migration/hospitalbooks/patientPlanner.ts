import { LegacyRow, field, text } from './legacyRow';
import { LegacyLookups, MappedPatient, mapPatient } from './patientMapper';

export type PatientAction = 'create' | 'already_imported' | 'conflict' | 'error';

export type PlannedPatient = {
  sourceKey: string;
  action: PatientAction;
  targetId: string | null;
  data: MappedPatient | null;
  issues: string[];
};

export type PatientPlan = {
  items: PlannedPatient[];
  summary: {
    sourceRows: number;
    create: number;
    alreadyImported: number;
    conflicts: number;
    errors: number;
    issueCounts: Record<string, number>;
  };
};

function groupBy(rows: LegacyRow[], keyName: string): Map<string, LegacyRow[]> {
  const groups = new Map<string, LegacyRow[]>();
  for (const row of rows) {
    const key = text(field(row, keyName));
    if (key === null) continue;
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

/**
 * Pure planning step: decides, for every legacy patient, whether it will be created, was already imported,
 * conflicts with an existing Veridian patient, or cannot be imported. Nothing is written here.
 */
export function planPatients(input: {
  patients: LegacyRow[];
  cards: LegacyRow[];
  otherInfo: LegacyRow[];
  lookups: LegacyLookups;
  alreadyMapped: Map<string, string>; // legacy Patient_ID -> Veridian patient id
  existingFolders: Set<string>; // folder numbers already in Veridian (any source)
  now: Date;
  newId: () => string;
  legacyUsers?: Map<string, string>;
  systemUserId?: string;
  /** Veridian-native patient number generator; never reuse HospitalBooks Folder_No. */
  nextFolderNumber: () => string;
}): PatientPlan {
  const cardsByPatient = groupBy(input.cards, 'Patient_ID');
  const otherByPatient = groupBy(input.otherInfo, 'Patient_ID');
  const seenFolders = new Set<string>();
  const items: PlannedPatient[] = [];
  const issueCounts: Record<string, number> = {};
  const count = (issue: string) => { issueCounts[issue] = (issueCounts[issue] || 0) + 1; };

  for (const row of input.patients) {
    const sourceKey = text(field(row, 'Patient_ID'));
    if (sourceKey === null) {
      items.push({ sourceKey: '(missing)', action: 'error', targetId: null, data: null, issues: ['missing_patient_id'] });
      count('missing_patient_id');
      continue;
    }

    const existingTarget = input.alreadyMapped.get(sourceKey);
    if (existingTarget) {
      items.push({ sourceKey, action: 'already_imported', targetId: existingTarget, data: null, issues: [] });
      continue;
    }

    const mapped = mapPatient(row, {
      cards: cardsByPatient.get(sourceKey) ?? [],
      otherInfo: otherByPatient.get(sourceKey)?.[0] ?? null,
      lookups: input.lookups,
      now: input.now,
      folderNumber: input.nextFolderNumber(),
      legacyUsers: input.legacyUsers,
      systemUserId: input.systemUserId,
    });
    const issues = [...mapped.issues];

    if (!mapped.data) {
      issues.forEach(count);
      items.push({ sourceKey, action: 'error', targetId: null, data: null, issues });
      continue;
    }

    const folderKey = mapped.data.folderNumber.toLowerCase();
    if (seenFolders.has(folderKey)) issues.push('duplicate_folder_in_source');
    if (input.existingFolders.has(mapped.data.folderNumber)) issues.push('folder_exists_in_veridian');
    issues.forEach(count);

    if (issues.includes('duplicate_folder_in_source') || issues.includes('folder_exists_in_veridian')) {
      items.push({ sourceKey, action: 'conflict', targetId: null, data: mapped.data, issues });
      continue;
    }

    seenFolders.add(folderKey);
    items.push({ sourceKey, action: 'create', targetId: input.newId(), data: mapped.data, issues });
  }

  const tally = (action: PatientAction) => items.filter(item => item.action === action).length;
  return {
    items,
    summary: {
      sourceRows: input.patients.length,
      create: tally('create'),
      alreadyImported: tally('already_imported'),
      conflicts: tally('conflict'),
      errors: tally('error'),
      issueCounts,
    },
  };
}
