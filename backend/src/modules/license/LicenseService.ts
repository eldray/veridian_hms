import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LICENSE_MODULES, MODULE_LABELS, type LicenseModule, type LicensePayload, type LicenseState, type LicenseStatus } from './LicenseTypes';
import { verifyLicense } from './LicenseCrypto';
import { LICENSE_PUBLIC_KEYS_PEM } from './licensePublicKey';
import { WorkstationRegistry } from './WorkstationRegistry';

export interface LicenseEnv {
  production: boolean;
  appMajorVersion: number;
  /** Trusted vendor public keys (main, recovery). Empty means this build cannot verify anything. */
  publicKeysPem: readonly string[];
  /** The key text currently installed, if any. */
  installedKey: string | null;
  /** Development only: modules chosen for testing; null means "all". */
  devModules: LicenseModule[] | null;
  /** NHIS facility code on the hospital record, if one exists. */
  hospitalFacilityCode: string | null;
  /** Clock for support-window checks; defaults to now. */
  now?: Date;
}

const blank = (mode: 'production' | 'development', appMajorVersion: number): LicenseStatus => ({
  state: 'unlicensed', active: false, mode, modules: [], facilityName: null, nhisFacilityCode: null,
  maxWorkstations: null, supportUntil: null, supportState: null, supportDaysLeft: null, licenseId: null, issuedAt: null, appMajorVersion, message: '', devOverride: false,
});

/** Days from now to the end of the support date (inclusive of that day); negative once passed. */
export function supportWindow(supportUntil: string | null | undefined, now = new Date()): Pick<LicenseStatus, 'supportState' | 'supportDaysLeft'> {
  if (!supportUntil) return { supportState: null, supportDaysLeft: null };
  const end = new Date(`${supportUntil.slice(0, 10)}T23:59:59.999Z`).getTime();
  if (Number.isNaN(end)) return { supportState: null, supportDaysLeft: null };
  const left = end - now.getTime();
  const days = Math.ceil(left / 86_400_000);
  return { supportState: left < 0 ? 'expired' : days <= 30 ? 'expiring' : 'active', supportDaysLeft: left < 0 ? Math.min(days, -1) : days };
}

const fromPayload = (p: LicensePayload, base: LicenseStatus, now?: Date): LicenseStatus => ({
  ...base, modules: p.modules, facilityName: p.facilityName, nhisFacilityCode: p.nhisFacilityCode ?? null,
  maxWorkstations: p.maxWorkstations ?? null, supportUntil: p.supportUntil ?? null, ...supportWindow(p.supportUntil, now),
  licenseId: p.licenseId, issuedAt: p.issuedAt || null,
});

/** Pure: works out what the facility may use. Everything the app decides about licensing goes through here. */
export function computeLicenseStatus(env: LicenseEnv): LicenseStatus {
  const mode = env.production ? 'production' : 'development';
  const base = blank(mode, env.appMajorVersion);
  const done = (state: LicenseState, active: boolean, message: string, extra: Partial<LicenseStatus> = {}): LicenseStatus =>
    ({ ...base, ...extra, state, active, message });

  // Development: the tester's module choice wins, so each module can be tried on its own.
  if (!env.production && env.devModules) {
    const modules = LICENSE_MODULES.filter((m) => m === 'opd' || env.devModules!.includes(m));
    return done('development', true, 'Development test mode: modules are chosen by the developer.', { modules: [...modules], devOverride: true });
  }

  if (!env.installedKey) {
    return env.production
      ? done('unlicensed', false, 'This copy of Veridian is not activated. Enter the licence key you received.')
      : done('development', true, 'Development mode: all modules are on.', { modules: [...LICENSE_MODULES] });
  }

  if (env.publicKeysPem.length === 0) {
    // A production build with no vendor key cannot check anything; never accept an unchecked key.
    return env.production
      ? done('not_configured', false, 'This build has no vendor licence key configured. Contact the supplier.')
      : done('development', true, 'No vendor public key in this build; all modules are on for development.', { modules: [...LICENSE_MODULES] });
  }

  const result = verifyLicense(env.installedKey, env.publicKeysPem);
  if (!result.ok) return done('invalid', false, 'The licence key is not valid. Check it was copied completely, or ask the supplier for a new one.');
  const p = result.payload;
  const withPayload = (state: LicenseState, active: boolean, message: string) => ({ ...fromPayload(p, base, env.now), state, active, message });

  if (env.appMajorVersion > p.maxMajorVersion) {
    return withPayload('version_not_covered', false, `This licence covers version ${p.maxMajorVersion}.x. Contact the supplier to upgrade to version ${env.appMajorVersion}.`);
  }
  if (p.nhisFacilityCode && env.hospitalFacilityCode && p.nhisFacilityCode.toUpperCase() !== env.hospitalFacilityCode.toUpperCase()) {
    return withPayload('facility_mismatch', false, 'This licence was issued to a different facility.');
  }
  return withPayload('licensed', true, `Licensed to ${p.facilityName}.`);
}

export const moduleLabel = (m: LicenseModule) => MODULE_LABELS[m];

/** Where the key is stored: the desktop app gives a folder that survives reinstalling. */
export function licenseFilePath(): string {
  if (process.env.LICENSE_FILE) return process.env.LICENSE_FILE;
  return path.join(process.env.LICENSE_DIR || process.cwd(), 'veridian.license');
}

export function readInstalledKey(file = licenseFilePath()): string | null {
  try { return fs.readFileSync(file, 'utf8').trim() || null; } catch { return null; }
}

export function writeInstalledKey(key: string, file = licenseFilePath()): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, key.replace(/\s+/g, '') + '\n', { mode: 0o600 });
}

export function parseDevModules(raw: string | undefined | null): LicenseModule[] | null {
  if (raw == null || !String(raw).trim()) return null;
  const wanted = String(raw).split(',').map((s) => s.trim()).filter(Boolean);
  if (wanted.includes('all')) return null;
  return LICENSE_MODULES.filter((m) => wanted.includes(m));
}

export function appMajorVersion(): number {
  try {
    const pkg = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../../package.json', import.meta.url)), 'utf8'));
    const major = parseInt(String(pkg.version).split('.')[0], 10);
    return Number.isInteger(major) && major > 0 ? major : 1;
  } catch { return 1; }
}

/** Process-wide licence state for the running server. */
export class LicenseManager {
  private devModules: LicenseModule[] | null;
  constructor(
    private readonly getHospitalCode: () => Promise<string | null>,
    private readonly opts: { production?: boolean; publicKeysPem?: readonly string[]; file?: string } = {},
  ) {
    this.devModules = parseDevModules(process.env.LICENSE_DEV_MODULES);
  }
  private get production() { return this.opts.production ?? process.env.NODE_ENV === 'production'; }
  private get file() { return this.opts.file ?? licenseFilePath(); }
  readonly workstations = new WorkstationRegistry(() => path.join(path.dirname(this.file), 'veridian.workstations.json'));
  private cache: LicenseStatus | null = null;
  private cachedAt = 0;

  async status(force = false): Promise<LicenseStatus> {
    if (!force && this.cache && Date.now() - this.cachedAt < 5000) return this.cache;
    let code: string | null = null;
    try { code = await this.getHospitalCode(); } catch { code = null; }
    this.cache = computeLicenseStatus({
      production: this.production,
      appMajorVersion: appMajorVersion(),
      publicKeysPem: this.opts.publicKeysPem ?? LICENSE_PUBLIC_KEYS_PEM,
      installedKey: readInstalledKey(this.file),
      devModules: this.production ? null : this.devModules,
      hospitalFacilityCode: code,
    });
    this.cachedAt = Date.now();
    return this.cache;
  }

  async has(module: LicenseModule): Promise<boolean> {
    const s = await this.status();
    return s.active && s.modules.includes(module);
  }

  /** Verifies and saves a key. Returns the new status; the key is only saved if it activates the app. */
  async activate(key: string): Promise<{ saved: boolean; status: LicenseStatus }> {
    const previous = readInstalledKey(this.file);
    writeInstalledKey(key, this.file);
    const status = await this.status(true);
    if (!status.active) {
      if (previous) writeInstalledKey(previous, this.file); else { try { fs.unlinkSync(this.file); } catch { /* none */ } }
      this.cache = null;
      return { saved: false, status: await this.status(true) };
    }
    return { saved: true, status };
  }

  /** Development only. Pass null to switch every module back on. */
  setDevModules(modules: LicenseModule[] | null): void {
    if (this.production) throw new Error('The development module switch is disabled in production.');
    this.devModules = modules;
    this.cache = null;
  }
}
