// Builds a ClaimInput from a Veridian attendance and runs the clinical rules over it.
import { PrismaClient } from '@prisma/client';
import { ageInYears } from './model';
import { runClinicalRules } from './engine';
import { ClaimInput, Finding } from './types';

const rxText = (m: { dosage?: string | null; frequency?: string | null; duration?: string | null }) =>
  [m.dosage, m.frequency, m.duration ? `x ${m.duration}` : ''].filter(Boolean).join(' ').trim();

export interface AttendanceChecks {
  attendanceId: string;
  findings: Finding[];
  counts: { high: number; med: number; low: number };
}

export async function loadClaimInput(prisma: PrismaClient, attendanceId: string): Promise<ClaimInput | null> {
  const att = await prisma.attendance.findUnique({
    where: { id: attendanceId },
    include: {
      Patient: { select: { gender: true, dateOfBirth: true } },
      Admission: { select: { admissionType: true } },
      AttendanceDiagnosis: {
        include: { Diagnosis: { include: { gdrgTariffDiagnoses: { include: { gdrgTariff: { select: { gdrgCode: true, description: true } } }, take: 1 } } } },
        orderBy: { createdAt: 'asc' },
      },
      Medication: { where: { status: { not: 'cancelled' } }, include: { StockItem: { select: { drugCode: true, name: true } } } },
      Procedure: { where: { status: { not: 'cancelled' } }, include: { ProcedureTemplate: { select: { name: true, procedureCode: true } } } },
    } as any,
  }) as any;
  if (!att) return null;

  const detention = att.Admission?.admissionType === 'detention_observation';
  const primary = att.AttendanceDiagnosis.find((d: any) => d.diagnosisType === 'primary') ?? att.AttendanceDiagnosis[0];
  const link = primary?.Diagnosis?.gdrgTariffDiagnoses?.[0]?.gdrgTariff;
  const gdrgNames: Record<string, string> = {};
  att.AttendanceDiagnosis.forEach((d: any) => {
    const t = d.Diagnosis?.gdrgTariffDiagnoses?.[0]?.gdrgTariff;
    if (t?.gdrgCode) gdrgNames[String(t.gdrgCode).toUpperCase()] = t.description || '';
  });
  const date = (att.dateTime as Date)?.toISOString?.().slice(0, 10) ?? '';
  const dob = (att.Patient?.dateOfBirth as Date | undefined)?.toISOString?.().slice(0, 10);

  return {
    id: att.attendanceNumber ?? att.id,
    type: att.Admission && !detention ? 'IPD' : 'OPD',
    attendanceType: att.attendanceType === 'antenatal' ? 'ANC' : '',
    sex: att.Patient?.gender === 'female' ? 'F' : att.Patient?.gender === 'male' ? 'M' : '',
    ageYears: ageInYears(dob, date),
    serviceDate: date,
    principalGdrg: detention ? 'ZOOM02A' : link?.gdrgCode ?? '',
    gdrgNames,
    diagnoses: att.AttendanceDiagnosis.map((d: any) => ({
      name: d.Diagnosis?.name ?? '', icd: d.icdCode ?? d.Diagnosis?.icdCode ?? '',
      gdrg: d.Diagnosis?.gdrgTariffDiagnoses?.[0]?.gdrgTariff?.gdrgCode,
    })),
    medicines: att.Medication.map((m: any) => ({
      code: m.StockItem?.drugCode ?? '', name: m.name ?? m.StockItem?.name ?? undefined,
      qty: ['dispensed', 'administered'].includes(String(m.status)) ? Number(m.dispensedQuantity ?? m.quantity ?? 0) : Number(m.quantity ?? 0),
      date: (m.prescribedAt as Date | undefined)?.toISOString?.().slice(0, 10) ?? date,
      prescription: rxText(m),
    })),
    procedures: att.Procedure.map((p: any) => ({ code: p.ProcedureTemplate?.procedureCode ?? '', name: p.ProcedureTemplate?.name ?? '' })),
  };
}

export async function checkAttendance(prisma: PrismaClient, attendanceId: string): Promise<AttendanceChecks | null> {
  const input = await loadClaimInput(prisma, attendanceId);
  if (!input) return null;
  const findings = runClinicalRules(input);
  const counts = { high: 0, med: 0, low: 0 };
  findings.forEach((f) => { counts[f.severity] += 1; });
  return { attendanceId, findings, counts };
}
