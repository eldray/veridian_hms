import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const BATCH = 500;
const arg = (name: string) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;

async function byIdBatches<T>(ids: string[], query: (batch: string[]) => Promise<T[]>): Promise<T[]> {
  const unique = [...new Set(ids)];
  const result: T[] = [];
  for (let i = 0; i < unique.length; i += BATCH) result.push(...await query(unique.slice(i, i + BATCH)));
  return result;
}

async function main() {
  const runKey = arg('run-key');
  if (!runKey) throw new Error('Use --run-key=<archive run key>.');
  const base = { sourceSystem: 'hospitalbooks', runKey };
  const [attendanceMaps, admissionMaps, wardMaps, bedMaps] = await Promise.all([
    prisma.legacyEntityMap.findMany({ where: { ...base, sourceTable: 'Attendance' }, select: { sourceKey: true, targetId: true } }),
    prisma.legacyEntityMap.findMany({ where: { ...base, sourceTable: 'Admissions' }, select: { sourceKey: true, targetId: true } }),
    prisma.legacyEntityMap.findMany({ where: { ...base, sourceTable: 'wards' }, select: { sourceKey: true, targetId: true, targetModel: true } }),
    prisma.legacyEntityMap.findMany({ where: { ...base, sourceTable: 'WardBedsTable' }, select: { sourceKey: true, targetId: true, targetModel: true } }),
  ]);
  const attendanceMap = new Map(attendanceMaps.map(row => [row.sourceKey, row.targetId]));
  const admissionMap = new Map(admissionMaps.map(row => [row.sourceKey, row.targetId]));
  const wardMap = new Map(wardMaps.map(row => [row.sourceKey, row.targetId]));
  const bedMap = new Map(bedMaps.map(row => [row.sourceKey, row.targetId]));

  const attendances = await byIdBatches([...attendanceMap.values()], ids => prisma.attendance.findMany({
    where: { id: { in: ids }, encounterCategory: 'ipd' },
    select: { id: true, attendanceNumber: true, wardId: true, bedId: true, status: true, clinicalNotes: true },
  }));
  const admissionIds = [...admissionMap.values()];
  const admissions = await byIdBatches(admissionIds, ids => prisma.admission.findMany({
    where: { id: { in: ids } }, select: { id: true, attendanceId: true, admissionNumber: true, dischargeDate: true },
  }));
  const beds = await byIdBatches([...bedMap.values()], ids => prisma.bed.findMany({
    where: { id: { in: ids } }, select: { id: true, wardId: true, bedNumber: true, isOccupied: true },
  }));
  const wards = await byIdBatches([...wardMap.values()], ids => prisma.ward.findMany({
    where: { id: { in: ids } }, select: { id: true, wardName: true },
  }));
  const admissionByAttendance = new Map(admissions.map(row => [row.attendanceId, row]));
  const bedById = new Map(beds.map(row => [row.id, row]));
  const wardIds = new Set(wards.map(row => row.id));

  const totals: Record<string, number> = {
    importedAttendanceMappings: attendanceMaps.length, inpatientAttendancesFound: attendances.length,
    admissionMappings: admissionMaps.length, targetAdmissionsFound: admissions.length,
    wardMappings: wardMaps.length, targetWardsFound: wards.length,
    bedMappings: bedMaps.length, targetBedsFound: beds.length,
    inpatientWithoutAdmission: 0, admissionAttendanceMismatch: 0, missingWardMapping: 0,
    missingTargetWard: 0, wardLinkMismatch: 0, missingBedMapping: 0, missingTargetBed: 0,
    bedLinkMismatch: 0, bedWardMismatch: 0, dischargedWithBed: 0, openWithoutWard: 0,
    openWithoutBed: 0, openWithoutLegacyBedAssignment: 0, attendanceNumbersWithHbPrefix: 0,
  };
  const details: Array<Record<string, unknown>> = [];
  const perLegacyWard: Record<string, number> = {};
  for (const attendance of attendances) {
    const legacy = ((attendance.clinicalNotes as any)?.legacy ?? {}) as Record<string, any>;
    const legacyAttendanceId = String(legacy.attendanceId ?? '');
    const legacyWardId = legacy.wardId == null ? '0' : String(legacy.wardId);
    const legacyBedId = legacy.bedId == null ? '0' : String(legacy.bedId);
    perLegacyWard[legacyWardId] = (perLegacyWard[legacyWardId] ?? 0) + 1;
    const issues: string[] = [];
    const admission = admissionByAttendance.get(attendance.id);
    if (!admission) { totals.inpatientWithoutAdmission++; issues.push('admission_missing'); }
    else if (admissionMap.get(legacyAttendanceId) !== admission.id) { totals.admissionAttendanceMismatch++; issues.push('admission_mapping_mismatch'); }

    const expectedWard = legacyWardId !== '0' ? wardMap.get(legacyWardId) : null;
    if (legacyWardId !== '0' && !expectedWard) { totals.missingWardMapping++; issues.push('ward_mapping_missing'); }
    if (expectedWard && !wardIds.has(expectedWard)) { totals.missingTargetWard++; issues.push('target_ward_missing'); }
    if ((attendance.wardId ?? null) !== (expectedWard ?? null)) { totals.wardLinkMismatch++; issues.push('attendance_ward_link_mismatch'); }

    const expectedBed = legacyBedId !== '0' ? bedMap.get(legacyBedId) : null;
    if (legacyBedId !== '0' && !expectedBed) { totals.missingBedMapping++; issues.push('bed_mapping_missing'); }
    if (expectedBed && !bedById.has(expectedBed)) { totals.missingTargetBed++; issues.push('target_bed_missing'); }
    if ((attendance.bedId ?? null) !== (expectedBed ?? null)) { totals.bedLinkMismatch++; issues.push('attendance_bed_link_mismatch'); }
    if (attendance.bedId && attendance.wardId && bedById.has(attendance.bedId) && bedById.get(attendance.bedId)!.wardId !== attendance.wardId) {
      totals.bedWardMismatch++; issues.push('bed_belongs_to_different_ward');
    }
    if (admission?.dischargeDate && attendance.bedId) { totals.dischargedWithBed++; issues.push('discharged_attendance_still_has_bed'); }
    if (!admission?.dischargeDate && !attendance.wardId) { totals.openWithoutWard++; issues.push('open_stay_without_ward'); }
    if (!admission?.dischargeDate && !attendance.bedId) {
      if (legacyBedId === '0') totals.openWithoutLegacyBedAssignment++;
      else { totals.openWithoutBed++; issues.push('open_stay_without_bed'); }
    }
    if (/^HB-/i.test(attendance.attendanceNumber)) {
      totals.attendanceNumbersWithHbPrefix++;
      issues.push('target_attendance_number_has_hb_prefix');
    }
    if (issues.length) details.push({
      legacyAttendanceId,
      attendanceNumber: attendance.attendanceNumber,
      targetAttendanceId: attendance.id,
      targetAdmissionId: admission?.id ?? null,
      targetAdmissionNumber: admission?.admissionNumber ?? null,
      admissionDischargeDate: admission?.dischargeDate?.toISOString() ?? null,
      legacyWardId,
      legacyBedId,
      targetWardId: attendance.wardId,
      expectedWardId: expectedWard ?? null,
      targetBedId: attendance.bedId,
      targetBedNumber: attendance.bedId ? bedById.get(attendance.bedId)?.bedNumber ?? null : null,
      expectedBedId: expectedBed ?? null,
      expectedBedNumber: expectedBed ? bedById.get(expectedBed)?.bedNumber ?? null : null,
      issues,
    });
  }
  const report = {
    runKey, generatedAt: new Date().toISOString(), readOnly: true,
    totals, staysPerLegacyWard: perLegacyWard,
    mappingModelCounts: {
      wards: wardMaps.reduce((acc, row) => ({ ...acc, [row.targetModel]: (acc[row.targetModel] ?? 0) + 1 }), {} as Record<string, number>),
      beds: bedMaps.reduce((acc, row) => ({ ...acc, [row.targetModel]: (acc[row.targetModel] ?? 0) + 1 }), {} as Record<string, number>),
    },
    issueCount: details.length, issues: details,
  };
  const outDir = path.resolve(process.cwd(), 'reports', 'legacy-cutover');
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, `admission-ward-bed-reconciliation-${runKey}.json`);
  await writeFile(outFile, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ report: outFile, ...report }, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
