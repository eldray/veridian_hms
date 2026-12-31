import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { ArchiveReader } from '../migration/hospitalbooks/archiveLoader';
import { dateOf, field, text } from '../migration/hospitalbooks/legacyRow';

const prisma = new PrismaClient();
const arg = (name: string) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;

type Candidate = {
  attendanceId: string;
  valueDate: string;
  dateIds: string[];
  createdOn: Set<string>;
  signs: Array<{ signId: string | null; vitalId: string | null }>;
};

async function main() {
  const runKey = arg('run-key');
  const database = process.env.LEGACY_SQLSERVER_DATABASE;
  if (!runKey) throw new Error('Use --run-key=<completed archive run key>.');
  if (!database) throw new Error('Missing LEGACY_SQLSERVER_DATABASE; set backend/.env to the archive source database.');

  const reader = new ArchiveReader(prisma, database, runKey);
  const [dates, signs, episodes, episodeDetails, vitalList, mappedRows] = await Promise.all([
    reader.load('attendance_vital_dates'),
    reader.load('attendance_vital_signs'),
    reader.load('Attendance_Vital_Episode'),
    reader.load('Attendance_Vital_Details'),
    reader.load('Vital_Signs'),
    prisma.legacyEntityMap.findMany({
      where: { sourceSystem: 'hospitalbooks', sourceTable: 'attendance_vital_dates', runKey },
      select: { sourceKey: true },
    }),
  ]);

  const vitalNames = new Map(vitalList.map(row => [
    text(field(row, 'Vital_ID')) ?? '',
    text(field(row, 'Name')) ?? 'Unknown vital',
  ]));
  const signsByDate = new Map<string, Array<{ signId: string | null; vitalId: string | null }>>();
  for (const row of signs) {
    const dateId = text(field(row, 'date_id'));
    if (!dateId) continue;
    const list = signsByDate.get(dateId) ?? [];
    list.push({ signId: text(field(row, 'sign_id')), vitalId: text(field(row, 'vital_id')) });
    signsByDate.set(dateId, list);
  }

  // Candidate grouping is deliberately diagnostic only: same attendance + exact value_date.
  // It never merges records or changes the existing import.
  const groups = new Map<string, Candidate>();
  let missingAttendance = 0;
  let missingValueDate = 0;
  for (const row of dates) {
    const dateId = text(field(row, 'date_id'));
    const attendanceId = text(field(row, 'attendance_id'));
    const valueDate = dateOf(field(row, 'value_date'));
    if (!attendanceId) { missingAttendance++; continue; }
    if (!valueDate) { missingValueDate++; continue; }
    const isoDate = valueDate.toISOString();
    const key = `${attendanceId}|${isoDate}`;
    const candidate = groups.get(key) ?? {
      attendanceId, valueDate: isoDate, dateIds: [], createdOn: new Set<string>(), signs: [],
    };
    if (dateId) {
      candidate.dateIds.push(dateId);
      candidate.signs.push(...(signsByDate.get(dateId) ?? []));
    }
    const createdOn = dateOf(field(row, 'created_on'));
    if (createdOn) candidate.createdOn.add(createdOn.toISOString());
    groups.set(key, candidate);
  }

  const multiDateGroups = [...groups.values()].filter(group => group.dateIds.length > 1);
  const duplicateVitalGroups = multiDateGroups.filter(group => {
    const ids = group.signs.map(sign => sign.vitalId).filter((id): id is string => !!id);
    return new Set(ids).size !== ids.length;
  });
  const candidates = multiDateGroups.map(group => {
    const vitalCounts = new Map<string, number>();
    for (const sign of group.signs) {
      const id = sign.vitalId ?? '(missing)';
      vitalCounts.set(id, (vitalCounts.get(id) ?? 0) + 1);
    }
    return {
      legacyAttendanceId: group.attendanceId,
      observationTimestamp: group.valueDate,
      legacyDateIds: group.dateIds,
      dateRowCount: group.dateIds.length,
      signRowCount: group.signs.length,
      createdOnTimestamps: [...group.createdOn].sort(),
      vitalMeasurements: [...vitalCounts].map(([vitalId, count]) => ({
        vitalId, name: vitalNames.get(vitalId) ?? 'Unknown vital', count,
      })),
      hasDuplicateVitalIds: [...vitalCounts.values()].some(count => count > 1),
      hasMultipleCreatedOnTimestamps: group.createdOn.size > 1,
    };
  }).sort((a, b) => b.dateRowCount - a.dateRowCount || a.legacyAttendanceId.localeCompare(b.legacyAttendanceId));

  const mappedIds = new Set(mappedRows.map(row => row.sourceKey));
  const candidateDateIds = multiDateGroups.flatMap(group => group.dateIds);
  const report = {
    runKey,
    generatedAt: new Date().toISOString(),
    readOnly: true,
    groupingHypothesis: 'Same legacy attendance_id and exact value_date timestamp; this is a candidate rule for review, not an approved import rule.',
    sourceCounts: {
      legacyVitalDateRows: dates.length,
      legacyVitalSignRows: signs.length,
      normalizedEpisodeRows: episodes.length,
      normalizedEpisodeDetailRows: episodeDetails.length,
      vitalLookupRows: vitalList.length,
      alreadyMappedDateRows: mappedIds.size,
    },
    groupingSummary: {
      distinctAttendanceTimestampGroups: groups.size,
      groupsWithMultipleDateIds: multiDateGroups.length,
      dateRowsInMultiDateGroups: candidateDateIds.length,
      signRowsInMultiDateGroups: multiDateGroups.reduce((sum, group) => sum + group.signs.length, 0),
      multiDateGroupsWithDuplicateVitalIds: duplicateVitalGroups.length,
      multiDateGroupsWithMultipleCreatedOnTimestamps: multiDateGroups.filter(group => group.createdOn.size > 1).length,
      candidateDateRowsAlreadyMapped: candidateDateIds.filter(id => mappedIds.has(id)).length,
      candidateDateRowsNotMapped: candidateDateIds.filter(id => !mappedIds.has(id)).length,
      rowsMissingAttendanceId: missingAttendance,
      rowsMissingValueDate: missingValueDate,
    },
    candidates,
    notes: [
      'The normalized episode tables are included in this archive but may be empty; their actual row counts are reported above.',
      'No target Vitals rows, source archive rows, or legacy entity mappings are created, updated, or deleted.',
      'Do not replace existing imported Vitals records until candidate groups, duplicate measurement IDs, and target-side edits/dependencies have been reconciled.',
    ],
  };

  const outDir = path.resolve(process.cwd(), 'reports', 'legacy-cutover');
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, `vitals-observation-grouping-${runKey}.json`);
  await writeFile(outFile, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ report: outFile, ...report }, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
