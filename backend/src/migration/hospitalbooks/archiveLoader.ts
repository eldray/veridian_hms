import { PrismaClient } from '@prisma/client';
import type { LegacyRow } from './legacyRow';

/** Reads rows of one legacy table from a completed archive run. Fails loudly if the archive is incomplete. */
export class ArchiveReader {
  private tables?: Map<string, { id: string; status: string; archivedCount: bigint }>;
  private runId?: string;

  constructor(private readonly prisma: PrismaClient, private readonly database: string, private readonly runKey: string) {}

  private async init() {
    if (this.tables) return;
    const run = await this.prisma.legacyArchiveRun.findUnique({
      where: { sourceSystem_sourceDatabase_runKey: { sourceSystem: 'sqlserver', sourceDatabase: this.database, runKey: this.runKey } },
      select: { id: true, status: true },
    });
    if (!run) throw new Error(`Archive run not found: ${this.database} / ${this.runKey}`);
    if (run.status !== 'completed') throw new Error(`Archive run is not completed (status ${run.status})`);
    this.runId = run.id;
    const tables = await this.prisma.legacyArchiveTable.findMany({
      where: { runId: run.id, sourceSchema: 'dbo' },
      select: { id: true, sourceTable: true, status: true, archivedCount: true },
    });
    this.tables = new Map(tables.map(t => [t.sourceTable, { id: t.id, status: t.status, archivedCount: t.archivedCount }]));
  }

  async load(name: string, options: { optional?: boolean } = {}): Promise<LegacyRow[]> {
    await this.init();
    const table = this.tables!.get(name);
    if (!table || table.status !== 'completed') {
      if (options.optional) return [];
      throw new Error(`Required archive table missing or incomplete: dbo.${name}`);
    }
    const rows: LegacyRow[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await this.prisma.legacyArchiveRow.findMany({
        where: { tableId: table.id },
        orderBy: { id: 'asc' },
        take: 5000,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, payload: true },
      });
      if (!page.length) break;
      for (const row of page) rows.push(row.payload as LegacyRow);
      cursor = page[page.length - 1].id;
    }
    if (BigInt(rows.length) !== table.archivedCount) {
      throw new Error(`Archived row count mismatch for dbo.${name}: expected ${table.archivedCount}, read ${rows.length}`);
    }
    return rows;
  }
}
