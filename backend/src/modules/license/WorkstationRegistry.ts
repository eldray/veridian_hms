import fs from 'node:fs';
import path from 'node:path';

export interface WorkstationRecord { id: string; name: string; firstSeen: string; lastSeen: string; }

/** A computer that has not connected for this long no longer counts towards the licence. */
export const WORKSTATION_IDLE_DAYS = 30;
const TOUCH_EVERY_MS = 10 * 60_000;

/**
 * Remembers which computers have used this installation, in a small JSON file beside the licence.
 * Each browser or desktop window sends an id it made for itself (X-Workstation-Id). The first
 * `max` ids are admitted; a further one is refused until one goes idle for 30 days or an admin releases it.
 */
export class WorkstationRegistry {
  private records = new Map<string, WorkstationRecord>();
  private loaded = false;
  private lastSaved = 0;
  constructor(private readonly file: () => string, private readonly now: () => number = Date.now) {}

  private load() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file(), 'utf8'));
      for (const r of Array.isArray(raw) ? raw : []) if (r && typeof r.id === 'string') this.records.set(r.id, r);
    } catch { /* first run */ }
  }
  private save() {
    try {
      fs.mkdirSync(path.dirname(this.file()), { recursive: true });
      fs.writeFileSync(this.file(), JSON.stringify([...this.records.values()], null, 2));
      this.lastSaved = this.now();
    } catch { /* a read-only disk must never lock the hospital out */ }
  }
  private active(): WorkstationRecord[] {
    const cutoff = this.now() - WORKSTATION_IDLE_DAYS * 86_400_000;
    return [...this.records.values()].filter((r) => new Date(r.lastSeen).getTime() >= cutoff);
  }

  list(): WorkstationRecord[] { this.load(); return this.active().sort((a, b) => a.firstSeen.localeCompare(b.firstSeen)); }

  /** Records a visit. Returns false when this is a new computer and the limit is already used up. */
  admit(id: string, max: number | null, name = ''): boolean {
    this.load();
    const clean = id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    if (!clean) return true;
    const stamp = new Date(this.now()).toISOString();
    const known = this.records.get(clean);
    const isActive = known && this.active().some((r) => r.id === clean);
    if (!isActive && max != null && this.active().length >= max) return false;
    if (!known) {
      this.records.set(clean, { id: clean, name: name.slice(0, 80), firstSeen: stamp, lastSeen: stamp });
      this.save();
    } else if (!isActive || this.now() - new Date(known.lastSeen).getTime() > TOUCH_EVERY_MS) {
      known.lastSeen = stamp;
      if (name) known.name = name.slice(0, 80);
      if (this.now() - this.lastSaved > TOUCH_EVERY_MS || !isActive) this.save();
    }
    return true;
  }

  release(id: string): boolean {
    this.load();
    const had = this.records.delete(id);
    if (had) this.save();
    return had;
  }
}
