// Full WHO ICD-10 reference list used as a fallback when a diagnosis is not in the curated list.
// A WHO code picked by a clinician becomes a Diagnosis row flagged isCurated=false: it can be
// recorded correctly, but has no GDRG link or rule coverage until an admin promotes it.
import fs from 'fs';
import path from 'path';
import { PrismaClient } from '@prisma/client';

export interface WhoIcd10Row { code: string; name: string }

// Narrow shim for the WhoIcd10 delegate so this file does not depend on the generated client version.
interface WhoDelegate {
  count(): Promise<number>;
  createMany(args: { data: WhoIcd10Row[]; skipDuplicates?: boolean }): Promise<unknown>;
  findMany(args: any): Promise<WhoIcd10Row[]>;
  findUnique(args: { where: { code: string } }): Promise<WhoIcd10Row | null>;
}

const NOT_CURATED_GROUP = 'all_other_diseases';

export const normaliseIcd = (raw: string): string => String(raw || '').trim().toUpperCase();

export class WhoIcd10Service {
  private who: WhoDelegate;
  private loading: Promise<void> | null = null;

  constructor(private prisma: PrismaClient) {
    this.who = (prisma as unknown as { whoIcd10: WhoDelegate }).whoIcd10;
  }

  /** Loads the bundled WHO list the first time it is needed (empty table). */
  async ensureLoaded(): Promise<void> {
    if (!this.loading) {
      this.loading = (async () => {
        if ((await this.who.count()) > 0) return;
        const dataDir = process.env.SEED_DATA_DIR || path.join(__dirname, '..', '..', 'data');
        const file = path.join(dataDir, 'whoIcd10.json');
        if (!fs.existsSync(file)) throw new Error(`WHO ICD-10 data file not found: ${file}`);
        const rows: [string, string][] = JSON.parse(fs.readFileSync(file, 'utf-8'));
        for (let i = 0; i < rows.length; i += 2000) {
          await this.who.createMany({
            data: rows.slice(i, i + 2000).map(([code, name]) => ({ code, name })),
            skipDuplicates: true,
          });
        }
      })().catch((e) => { this.loading = null; throw e; });
    }
    return this.loading;
  }

  /** Search WHO codes by code prefix or words in the name. Marks codes already in the curated list. */
  async search(query: string, limit = 25) {
    const q = String(query || '').trim();
    if (q.length < 2) return [];
    await this.ensureLoaded();
    const words = q.split(/\s+/).filter(Boolean).slice(0, 5);
    const rows = await this.who.findMany({
      where: {
        OR: [
          { code: { startsWith: normaliseIcd(q) } },
          { AND: words.map((w) => ({ name: { contains: w, mode: 'insensitive' } })) },
        ],
      },
      orderBy: { code: 'asc' },
      take: Math.min(Math.max(limit, 1), 60),
    });
    if (!rows.length) return [];
    const curated = await this.prisma.diagnosis.findMany({
      where: { icdCode: { in: rows.map((r) => r.code) } },
      select: { id: true, icdCode: true, isCurated: true } as any,
    }) as unknown as Array<{ id: string; icdCode: string; isCurated: boolean }>;
    const byCode = new Map(curated.map((d) => [d.icdCode, d]));
    return rows.map((r) => {
      const d = byCode.get(r.code);
      return { code: r.code, name: r.name, diagnosisId: d?.id ?? null, inCuratedList: d ? d.isCurated : false, inDatabase: !!d };
    });
  }

  /** Returns the Diagnosis row for a WHO code, creating a non-curated one if needed. */
  async adopt(rawCode: string) {
    const code = normaliseIcd(rawCode);
    await this.ensureLoaded();
    const existing = await this.prisma.diagnosis.findUnique({ where: { icdCode: code } });
    if (existing) return { diagnosis: existing, created: false };
    const who = await this.who.findUnique({ where: { code } });
    if (!who) throw new Error(`${code} is not a valid WHO ICD-10 code`);
    const diagnosis = await this.prisma.diagnosis.create({
      data: {
        name: who.name,
        icdCode: who.code,
        description: 'Added from the full WHO ICD-10 list (not in the curated list)',
        tariffCode: `DIAG-${who.code.replace('.', '')}`,
        morbidityGroup: NOT_CURATED_GROUP as any,
        isChronic: false,
        isNHISCovered: true,
        isCurated: false,
      } as any,
    });
    return { diagnosis, created: true };
  }

  /** Non-curated diagnoses ranked by use, for the monthly "promote to curated list" review. */
  async usageReport(from?: Date, to?: Date) {
    const rows = await this.prisma.diagnosis.findMany({
      where: { isCurated: false } as any,
      select: { id: true, icdCode: true, name: true, createdAt: true, _count: { select: { attendanceDiagnoses: true, gdrgTariffDiagnoses: true } } },
    });
    const dateFilter = from || to ? { createdAt: { gte: from, lte: to } } : {};
    const used = await this.prisma.attendanceDiagnosis.groupBy({
      by: ['diagnosisId'],
      where: { diagnosisId: { in: rows.map((r) => r.id) }, ...dateFilter },
      _count: { _all: true },
    });
    const useBy = new Map(used.map((u) => [u.diagnosisId, u._count._all]));
    return rows
      .map((r) => ({
        id: r.id, icdCode: r.icdCode, name: r.name,
        timesUsed: useBy.get(r.id) ?? 0,
        totalUses: r._count.attendanceDiagnoses,
        hasGdrgLink: r._count.gdrgTariffDiagnoses > 0,
      }))
      .sort((a, b) => b.timesUsed - a.timesUsed || a.icdCode.localeCompare(b.icdCode));
  }
}
