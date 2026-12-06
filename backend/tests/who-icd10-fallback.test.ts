import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { WhoIcd10Service } from '../src/modules/diagnosis/WhoIcd10Service';

const rows: [string, string][] = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'whoIcd10.json'), 'utf-8'));
const curated: any[] = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'diagnoses.json'), 'utf-8'));

function fakePrisma(initialDiagnoses: any[] = []) {
  const who = new Map<string, string>();
  const diagnoses = [...initialDiagnoses];
  const created: any[] = [];
  const prisma: any = {
    whoIcd10: {
      count: async () => who.size,
      createMany: async ({ data }: any) => { data.forEach((r: any) => who.set(r.code, r.name)); },
      findUnique: async ({ where }: any) => (who.has(where.code) ? { code: where.code, name: who.get(where.code) } : null),
      findMany: async ({ where, take }: any) => {
        const prefix = where.OR[0].code.startsWith as string;
        const words = where.OR[1].AND.map((w: any) => w.name.contains.toLowerCase());
        return [...who].filter(([c, n]) => c.startsWith(prefix) || words.every((w: string) => n.toLowerCase().includes(w)))
          .map(([code, name]) => ({ code, name })).slice(0, take);
      },
    },
    diagnosis: {
      findMany: async ({ where }: any) => diagnoses.filter((d) => where.icdCode.in.includes(d.icdCode)),
      findUnique: async ({ where }: any) => diagnoses.find((d) => d.icdCode === where.icdCode) ?? null,
      create: async ({ data }: any) => { const d = { id: `new-${diagnoses.length}`, ...data }; diagnoses.push(d); created.push(d); return d; },
    },
  };
  return { prisma, created };
}

describe('WHO ICD-10 fallback', () => {
  const whoCodes = new Set(rows.map(([c]) => c));

  it('bundled WHO list is complete and every curated diagnosis uses a WHO code', () => {
    expect(rows.length).toBeGreaterThan(12000);
    const invalid = curated.filter((d) => !whoCodes.has(d.icdCode)).map((d) => d.icdCode);
    expect(invalid).toEqual([]);
  });

  it('finds codes by name words and by code prefix, and marks curated ones', async () => {
    const { prisma } = fakePrisma([{ id: 'c1', icdCode: 'B54', isCurated: true }]);
    const svc = new WhoIcd10Service(prisma);
    const byName = await svc.search('bacterial meningitis');
    expect(byName.some((r) => r.code === 'G00.9')).toBe(true);
    const byCode = await svc.search('B54');
    expect(byCode[0]).toMatchObject({ code: 'B54', inCuratedList: true, diagnosisId: 'c1' });
    expect(await svc.search('a')).toEqual([]);
  });

  it('adopting a WHO code creates a non-curated diagnosis once, and rejects invalid codes', async () => {
    const { prisma, created } = fakePrisma();
    const svc = new WhoIcd10Service(prisma);
    const first = await svc.adopt('g00.9');
    expect(first.created).toBe(true);
    expect(first.diagnosis).toMatchObject({ icdCode: 'G00.9', isCurated: false, morbidityGroup: 'all_other_diseases' });
    const again = await svc.adopt('G00.9');
    expect(again.created).toBe(false);
    expect(created).toHaveLength(1);
    await expect(svc.adopt('ZZZ.99')).rejects.toThrow(/not a valid WHO/);
  });
});
