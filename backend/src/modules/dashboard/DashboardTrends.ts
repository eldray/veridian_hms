import { Prisma, PrismaClient } from '@prisma/client';
import { DAY_MS, resolveTrendRange } from './trendRange';
import type { TrendView } from './trendViews';

export type TrendDay = {
  date: string; general: number; maternal: number; emergency: number; total: number; collections: number | null;
  labRequested: number | null; labCompleted: number | null; scansRequested: number | null; scansCompleted: number | null; dispensed: number | null;
};
export type DashboardTrends = {
  startDate: string; endDate: string; views: TrendView[]; days: TrendDay[];
  byPaymentMode: Array<{ mode: string; count: number }>;
  collectionsByMethod: Array<{ method: string; amount: number }> | null;
  totals: {
    attendances: number | null; collections: number | null; averagePerDay: number | null; busiestDay: { date: string; total: number } | null;
    labRequested: number | null; labCompleted: number | null; scansRequested: number | null; scansCompleted: number | null; dispensed: number | null;
  };
};

const MATERNAL_TYPES = ['antenatal', 'postnatal', 'delivery'];
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Daily visit counts (and collections, when allowed) for the dashboard charts. Days with no activity are included as zeros. */
export async function getDashboardTrends(prisma: PrismaClient, opts: { startDate?: string; endDate?: string; views: TrendView[]; now?: Date }): Promise<DashboardTrends> {
  const { start, end } = resolveTrendRange(opts.startDate, opts.endDate, opts.now);
  const endExclusive = new Date(end.getTime() + DAY_MS);
  const has = (v: TrendView) => opts.views.includes(v);
  const includeFinance = has('collections');
  const dailyCounts = async (sql: Prisma.Sql) => (await prisma.$queryRaw<Array<{ day: Date; n: bigint }>>(sql)).map(r => ({ day: ymd(new Date(r.day)), n: Number(r.n) }));

  const visitRows = !has('visits') ? [] : await prisma.$queryRaw<Array<{ day: Date; kind: string; n: bigint }>>(Prisma.sql`
    SELECT date_trunc('day', "dateTime") AS day,
           CASE WHEN "attendanceType"::text = 'emergency_acute' THEN 'emergency'
                WHEN "attendanceType"::text IN (${Prisma.join(MATERNAL_TYPES)}) THEN 'maternal'
                ELSE 'general' END AS kind,
           COUNT(*) AS n
    FROM "Attendance"
    WHERE "dateTime" >= ${start} AND "dateTime" < ${endExclusive}
    GROUP BY 1, 2`);
  const loadModeRows = async (): Promise<Array<{ paymentMode: string | null; _count: { _all: number } }>> =>
    (await prisma.attendance.groupBy({ by: ['paymentMode'], where: { dateTime: { gte: start, lt: endExclusive } }, _count: { _all: true } })) as Array<{ paymentMode: string | null; _count: { _all: number } }>;
  const modeRows = has('visits') ? await loadModeRows() : [];

  let collectionRows: Array<{ day: Date; amount: Prisma.Decimal | null }> = [];
  let methodRows: Array<{ paymentMethod: string; _sum: { amount: Prisma.Decimal | null } }> = [];
  if (includeFinance) {
    collectionRows = await prisma.$queryRaw(Prisma.sql`
      SELECT date_trunc('day', "transactionDate") AS day, SUM("amount") AS amount
      FROM "Payment"
      WHERE "isVoided" = false AND "transactionDate" >= ${start} AND "transactionDate" < ${endExclusive}
      GROUP BY 1`);
    methodRows = await prisma.payment.groupBy({ by: ['paymentMethod'], where: { isVoided: false, transactionDate: { gte: start, lt: endExclusive } }, _sum: { amount: true } }) as any;
  }

  const range = (col: string, table: string, extra = Prisma.empty) => Prisma.sql`
    SELECT date_trunc('day', ${Prisma.raw(`"${col}"`)}) AS day, COUNT(*) AS n FROM ${Prisma.raw(`"${table}"`)}
    WHERE ${Prisma.raw(`"${col}"`)} >= ${start} AND ${Prisma.raw(`"${col}"`)} < ${endExclusive} ${extra} GROUP BY 1`;
  const notCancelled = Prisma.sql`AND "status"::text <> 'cancelled'`;
  const labRequested = has('lab') ? await dailyCounts(range('requestedAt', 'LabTest', notCancelled)) : null;
  const labCompleted = has('lab') ? await dailyCounts(range('completedAt', 'LabTest', Prisma.sql`AND "status"::text = 'completed'`)) : null;
  const scansRequested = has('scans') ? await dailyCounts(range('requestedAt', 'Scan', notCancelled)) : null;
  const scansCompleted = has('scans') ? await dailyCounts(range('completedAt', 'Scan', Prisma.sql`AND "status"::text = 'completed'`)) : null;
  const dispensed = has('dispensing') ? await dailyCounts(range('dispensedAt', 'Medication', Prisma.sql`AND "status"::text <> 'cancelled'`)) : null;

  const byDay = new Map<string, TrendDay>();
  for (let t = start.getTime(); t <= end.getTime(); t += DAY_MS) {
    const date = ymd(new Date(t));
    byDay.set(date, { date, general: 0, maternal: 0, emergency: 0, total: 0, collections: includeFinance ? 0 : null,
      labRequested: labRequested ? 0 : null, labCompleted: labCompleted ? 0 : null, scansRequested: scansRequested ? 0 : null, scansCompleted: scansCompleted ? 0 : null, dispensed: dispensed ? 0 : null });
  }
  for (const row of visitRows) {
    const day = byDay.get(ymd(new Date(row.day)));
    if (!day) continue;
    const n = Number(row.n);
    if (row.kind === 'emergency') day.emergency += n; else if (row.kind === 'maternal') day.maternal += n; else day.general += n;
    day.total += n;
  }
  for (const row of collectionRows) {
    const day = byDay.get(ymd(new Date(row.day)));
    if (day) day.collections = Math.round(Number(row.amount ?? 0) * 100) / 100;
  }
  const fill = (rows: Array<{ day: string; n: number }> | null, key: 'labRequested' | 'labCompleted' | 'scansRequested' | 'scansCompleted' | 'dispensed') => {
    for (const r of rows ?? []) { const d = byDay.get(r.day); if (d) d[key] = (d[key] ?? 0) + r.n; }
  };
  fill(labRequested, 'labRequested'); fill(labCompleted, 'labCompleted'); fill(scansRequested, 'scansRequested'); fill(scansCompleted, 'scansCompleted'); fill(dispensed, 'dispensed');
  const days = [...byDay.values()];
  const sum = (key: 'labRequested' | 'labCompleted' | 'scansRequested' | 'scansCompleted' | 'dispensed') => (days[0]?.[key] === null ? null : days.reduce((t, d) => t + (d[key] ?? 0), 0));
  const attendances = days.reduce((sum, d) => sum + d.total, 0);
  const busiest = days.reduce<TrendDay | null>((best, d) => (!best || d.total > best.total ? d : best), null);
  return {
    startDate: ymd(start), endDate: ymd(end), views: opts.views, days,
    byPaymentMode: modeRows.map(r => ({ mode: String(r.paymentMode ?? 'cash'), count: r._count._all })).sort((a, b) => b.count - a.count),
    collectionsByMethod: includeFinance ? methodRows.map(r => ({ method: String(r.paymentMethod), amount: Math.round(Number(r._sum.amount ?? 0) * 100) / 100 })).sort((a, b) => b.amount - a.amount) : null,
    totals: {
      attendances: has('visits') ? attendances : null,
      collections: includeFinance ? Math.round(days.reduce((s, d) => s + (d.collections ?? 0), 0) * 100) / 100 : null,
      averagePerDay: has('visits') ? (days.length ? Math.round((attendances / days.length) * 10) / 10 : 0) : null,
      busiestDay: has('visits') && busiest && busiest.total > 0 ? { date: busiest.date, total: busiest.total } : null,
      labRequested: sum('labRequested'), labCompleted: sum('labCompleted'), scansRequested: sum('scansRequested'), scansCompleted: sum('scansCompleted'), dispensed: sum('dispensed'),
    },
  };
}
