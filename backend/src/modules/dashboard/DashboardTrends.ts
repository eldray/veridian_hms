import { Prisma, PrismaClient } from '@prisma/client';
import { DAY_MS, resolveTrendRange } from './trendRange';

export type TrendDay = { date: string; general: number; maternal: number; emergency: number; total: number; collections: number | null };
export type DashboardTrends = {
  startDate: string; endDate: string; days: TrendDay[];
  byPaymentMode: Array<{ mode: string; count: number }>;
  collectionsByMethod: Array<{ method: string; amount: number }> | null;
  totals: { attendances: number; collections: number | null; averagePerDay: number; busiestDay: { date: string; total: number } | null };
};

const MATERNAL_TYPES = ['antenatal', 'postnatal', 'delivery'];
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Daily visit counts (and collections, when allowed) for the dashboard charts. Days with no activity are included as zeros. */
export async function getDashboardTrends(prisma: PrismaClient, opts: { startDate?: string; endDate?: string; includeFinance: boolean; now?: Date }): Promise<DashboardTrends> {
  const { start, end } = resolveTrendRange(opts.startDate, opts.endDate, opts.now);
  const endExclusive = new Date(end.getTime() + DAY_MS);

  const visitRows = await prisma.$queryRaw<Array<{ day: Date; kind: string; n: bigint }>>(Prisma.sql`
    SELECT date_trunc('day', "dateTime") AS day,
           CASE WHEN "attendanceType"::text = 'emergency_acute' THEN 'emergency'
                WHEN "attendanceType"::text IN (${Prisma.join(MATERNAL_TYPES)}) THEN 'maternal'
                ELSE 'general' END AS kind,
           COUNT(*) AS n
    FROM "Attendance"
    WHERE "dateTime" >= ${start} AND "dateTime" < ${endExclusive}
    GROUP BY 1, 2`);
  const modeRows = await prisma.attendance.groupBy({ by: ['paymentMode'], where: { dateTime: { gte: start, lt: endExclusive } }, _count: { _all: true } });

  let collectionRows: Array<{ day: Date; amount: Prisma.Decimal | null }> = [];
  let methodRows: Array<{ paymentMethod: string; _sum: { amount: Prisma.Decimal | null } }> = [];
  if (opts.includeFinance) {
    collectionRows = await prisma.$queryRaw(Prisma.sql`
      SELECT date_trunc('day', "transactionDate") AS day, SUM("amount") AS amount
      FROM "Payment"
      WHERE "isVoided" = false AND "transactionDate" >= ${start} AND "transactionDate" < ${endExclusive}
      GROUP BY 1`);
    methodRows = await prisma.payment.groupBy({ by: ['paymentMethod'], where: { isVoided: false, transactionDate: { gte: start, lt: endExclusive } }, _sum: { amount: true } }) as any;
  }

  const byDay = new Map<string, TrendDay>();
  for (let t = start.getTime(); t <= end.getTime(); t += DAY_MS) {
    const date = ymd(new Date(t));
    byDay.set(date, { date, general: 0, maternal: 0, emergency: 0, total: 0, collections: opts.includeFinance ? 0 : null });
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
  const days = [...byDay.values()];
  const attendances = days.reduce((sum, d) => sum + d.total, 0);
  const busiest = days.reduce<TrendDay | null>((best, d) => (!best || d.total > best.total ? d : best), null);
  return {
    startDate: ymd(start), endDate: ymd(end), days,
    byPaymentMode: modeRows.map(r => ({ mode: String(r.paymentMode ?? 'cash'), count: r._count._all })).sort((a, b) => b.count - a.count),
    collectionsByMethod: opts.includeFinance ? methodRows.map(r => ({ method: String(r.paymentMethod), amount: Math.round(Number(r._sum.amount ?? 0) * 100) / 100 })).sort((a, b) => b.amount - a.amount) : null,
    totals: {
      attendances,
      collections: opts.includeFinance ? Math.round(days.reduce((s, d) => s + (d.collections ?? 0), 0) * 100) / 100 : null,
      averagePerDay: days.length ? Math.round((attendances / days.length) * 10) / 10 : 0,
      busiestDay: busiest && busiest.total > 0 ? { date: busiest.date, total: busiest.total } : null,
    },
  };
}
