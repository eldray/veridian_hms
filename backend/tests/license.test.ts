import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateLicenseKeyPair, signLicense, verifyLicense } from '../src/modules/license/LicenseCrypto';
import { computeLicenseStatus, LicenseManager, parseDevModules, supportWindow } from '../src/modules/license/LicenseService';
import { requiredModulesFor, createLicenseGuard } from '../src/modules/license/LicenseGuard';
import { WorkstationRegistry } from '../src/modules/license/WorkstationRegistry';
import { BUNDLES, validateModules } from '../src/scripts/licenseTool';
import type { LicensePayload } from '../src/modules/license/LicenseTypes';

const pair = generateLicenseKeyPair();
const other = generateLicenseKeyPair();
const payload = (over: Partial<LicensePayload> = {}): LicensePayload => ({
  v: 1, facilityName: 'Test Hospital', modules: ['opd', 'ipd', 'nhis'], maxMajorVersion: 1,
  issuedAt: '2026-12-17', licenseId: 'VRD-TEST0001', ...over,
});
const env = (over: any = {}) => ({
  production: true, appMajorVersion: 1, publicKeysPem: [pair.publicKeyPem], installedKey: null as string | null,
  devModules: null, hospitalFacilityCode: null, ...over,
});

describe('licence keys', () => {
  it('verifies a key signed by the vendor and keeps OPD in every licence', () => {
    const key = signLicense(payload({ modules: ['nhis'] }), pair.privateKeyPem);
    const r = verifyLicense(key, pair.publicKeyPem);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.payload.modules).toEqual(['opd', 'nhis']);
  });
  it('rejects a key signed by someone else, an edited key and junk', () => {
    const forged = signLicense(payload(), other.privateKeyPem);
    expect(verifyLicense(forged, pair.publicKeyPem)).toEqual({ ok: false, reason: 'bad_signature' });
    const good = signLicense(payload(), pair.privateKeyPem).split('.');
    const edited = Buffer.from(JSON.stringify({ ...payload(), modules: ['opd', 'ipd', 'nhis', 'insurance', 'claimsVetting'] })).toString('base64url');
    expect(verifyLicense(`${good[0]}.${edited}.${good[2]}`, pair.publicKeyPem).ok).toBe(false);
    expect(verifyLicense('hello', pair.publicKeyPem)).toEqual({ ok: false, reason: 'malformed' });
  });
  it('accepts a key pasted with line breaks', () => {
    const key = signLicense(payload(), pair.privateKeyPem);
    expect(verifyLicense(key.replace(/(.{40})/g, '$1\n'), pair.publicKeyPem).ok).toBe(true);
  });
});

describe('main and recovery keys', () => {
  const recovery = generateLicenseKeyPair();
  const trusted = [pair.publicKeyPem, recovery.publicKeyPem];
  it('accepts a licence signed by either the main key or the recovery key, and says which', () => {
    const main = verifyLicense(signLicense(payload(), pair.privateKeyPem), trusted);
    const rec = verifyLicense(signLicense(payload(), recovery.privateKeyPem), trusted);
    expect(main).toMatchObject({ ok: true, signedBy: 0 });
    expect(rec).toMatchObject({ ok: true, signedBy: 1 });
  });
  it('after losing the main key, recovery-signed licences still activate and a stranger\'s do not', () => {
    const e = (installedKey: string) => computeLicenseStatus({ production: true, appMajorVersion: 1, publicKeysPem: trusted, installedKey, devModules: null, hospitalFacilityCode: null });
    expect(e(signLicense(payload(), recovery.privateKeyPem)).state).toBe('licensed');
    expect(e(signLicense(payload(), other.privateKeyPem)).state).toBe('invalid');
  });
});

describe('licence status', () => {
  const key = (over: Partial<LicensePayload> = {}) => signLicense(payload(over), pair.privateKeyPem);
  it('production without a key is locked', () => {
    const s = computeLicenseStatus(env());
    expect(s).toMatchObject({ state: 'unlicensed', active: false, modules: [] });
  });
  it('production with a valid key opens exactly the bought modules', () => {
    const s = computeLicenseStatus(env({ installedKey: key() }));
    expect(s).toMatchObject({ state: 'licensed', active: true, facilityName: 'Test Hospital' });
    expect(s.modules).toEqual(['opd', 'ipd', 'nhis']);
  });
  it('production never trusts a key when the build has no vendor key', () => {
    expect(computeLicenseStatus(env({ installedKey: key(), publicKeysPem: [] }))).toMatchObject({ state: 'not_configured', active: false });
  });
  it('rejects a forged key, a newer major version and another facility', () => {
    expect(computeLicenseStatus(env({ installedKey: signLicense(payload(), other.privateKeyPem) })).state).toBe('invalid');
    expect(computeLicenseStatus(env({ installedKey: key(), appMajorVersion: 2 })).state).toBe('version_not_covered');
    expect(computeLicenseStatus(env({ installedKey: key({ nhisFacilityCode: 'FAC1' }), hospitalFacilityCode: 'FAC2' })).state).toBe('facility_mismatch');
    expect(computeLicenseStatus(env({ installedKey: key({ nhisFacilityCode: 'fac1' }), hospitalFacilityCode: 'FAC1' })).state).toBe('licensed');
  });
  it('development is fully open, can be narrowed to test one module, and ignores nothing in production', () => {
    expect(computeLicenseStatus(env({ production: false })).modules).toHaveLength(5);
    const narrow = computeLicenseStatus(env({ production: false, devModules: ['ipd'] }));
    expect(narrow).toMatchObject({ active: true, devOverride: true });
    expect(narrow.modules).toEqual(['opd', 'ipd']);
    // A dev override can never open a production build.
    expect(computeLicenseStatus(env({ production: true, devModules: ['ipd'] })).active).toBe(false);
  });
  it('parses the dev module list', () => {
    expect(parseDevModules(undefined)).toBeNull();
    expect(parseDevModules('all')).toBeNull();
    expect(parseDevModules('ipd, nhis,bogus')).toEqual(['ipd', 'nhis']);
    expect(parseDevModules('opd')).toEqual(['opd']);
  });
});

describe('module routing', () => {
  it('maps endpoints to the module that owns them', () => {
    expect(requiredModulesFor('GET', '/wards')).toEqual(['ipd']);
    expect(requiredModulesFor('POST', '/nursing/tasks')).toEqual(['ipd']);
    expect(requiredModulesFor('GET', '/beds/')).toEqual(['ipd']);
    expect(requiredModulesFor('GET', '/gdrg/search')).toEqual(['nhis']);
    expect(requiredModulesFor('GET', '/insurance-claims/nhis')).toEqual(['nhis']);
    expect(requiredModulesFor('GET', '/insurance-claims/private')).toEqual(['insurance']);
    expect(requiredModulesFor('POST', '/insurance-claims/corporate/generate')).toEqual(['insurance']);
    expect(requiredModulesFor('GET', '/corporate/accounts')).toEqual(['insurance']);
    expect(requiredModulesFor('GET', '/insurance-claims/batches', 'nhis')).toEqual(['nhis']);
    expect(requiredModulesFor('GET', '/insurance-claims/batches', 'corporate')).toEqual(['insurance']);
    expect(requiredModulesFor('GET', '/insurance-claims/audit/missing-items')).toEqual(['claimsVetting']);
    expect(requiredModulesFor('GET', '/encounters/abc123/clinical-checks')).toEqual(['claimsVetting']);
  });
  it('puts admissions, detention, day cases, bed use and ward charges behind IPD', () => {
    for (const [m, p] of [['POST', '/encounters/admissions'], ['GET', '/encounters/admissions/stats'], ['GET', '/encounters/detention'],
      ['GET', '/encounters/daycase'], ['POST', '/encounters/abc/convert-to-ipd'], ['POST', '/encounters/abc/convert-detention-to-ipd'],
      ['GET', '/encounters/formal-ipd'], ['GET', '/encounters/bed-occupancy'], ['POST', '/encounters/ward-charges/generate'], ['GET', '/encounters/abc/ward-charges']]) {
      expect(requiredModulesFor(m, p), `${m} ${p}`).toEqual(['ipd']);
    }
  });
  it('puts a visit or patient for an insurance payer, or as an inpatient, behind the matching module', () => {
    expect(requiredModulesFor('POST', '/encounters', { paymentMode: 'nhis' })).toEqual(['nhis']);
    expect(requiredModulesFor('PUT', '/patients/1', { paymentMode: 'private_insurance' })).toEqual(['insurance']);
    expect(requiredModulesFor('POST', '/encounters', { paymentMode: 'corporate' })).toEqual(['insurance']);
    expect(requiredModulesFor('POST', '/encounters', { category: 'ipd' })).toEqual(['ipd']);
    expect(requiredModulesFor('POST', '/encounters', { paymentMode: 'cash', category: 'opd' })).toBeNull();
    expect(requiredModulesFor('GET', '/patients', { paymentMode: 'nhis' })).toBeNull(); // reading is not blocked
  });
  it('leaves everything else in the base OPD product', () => {
    for (const p of ['/patients', '/encounters/worklist/waiting', '/lab-tests', '/stock-items', '/bills', '/appointments', '/insurance-claims']) {
      expect(requiredModulesFor('GET', p), p).toBeNull();
    }
  });
});

describe('licence manager', () => {
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'veridian-lic-'));
  const mk = (file: string, over: any = {}) => new LicenseManager(async () => null, { production: true, publicKeysPem: [pair.publicKeyPem], file, ...over });
  it('activates a good key, persists it, and refuses a bad one without losing the old key', async () => {
    const file = path.join(dir(), 'veridian.license');
    const m = mk(file);
    expect((await m.status()).state).toBe('unlicensed');
    const bad = await m.activate('VRD1.abc.def');
    expect(bad.saved).toBe(false);
    expect(fs.existsSync(file)).toBe(false);

    const good = signLicense(payload(), pair.privateKeyPem);
    expect((await m.activate(good)).saved).toBe(true);
    expect(await m.has('ipd')).toBe(true);
    expect(await m.has('insurance')).toBe(false);
    // a fresh process reads the same file
    expect((await mk(file).status()).state).toBe('licensed');

    const forged = signLicense(payload({ modules: ['opd', 'insurance'] }), other.privateKeyPem);
    expect((await m.activate(forged)).saved).toBe(false);
    expect((await mk(file).status()).modules).toEqual(['opd', 'ipd', 'nhis']);
  });
  it('lets development switch modules but refuses in production', async () => {
    const dev = new LicenseManager(async () => null, { production: false, publicKeysPem: [], file: path.join(dir(), 'x') });
    dev.setDevModules(['nhis']);
    expect((await dev.status(true)).modules).toEqual(['opd', 'nhis']);
    dev.setDevModules(null);
    expect((await dev.status(true)).modules).toHaveLength(5);
    expect(() => mk(path.join(dir(), 'y')).setDevModules(['ipd'])).toThrow();
  });
});

describe('issuing rules', () => {
  it('bundles match the price list and vetting needs something to vet', () => {
    expect(BUNDLES['opd-ipd']).toEqual(['opd', 'ipd']);
    expect(BUNDLES['hospital']).toEqual(['opd', 'ipd', 'nhis']);
    expect(BUNDLES['hospital-plus']).toHaveLength(5);
    for (const modules of Object.values(BUNDLES)) expect(validateModules(modules)).toBeNull();
    expect(validateModules(['opd', 'claimsVetting'])).toMatch(/nhis or insurance/);
  });
});

describe('support window', () => {
  const now = new Date('2026-12-19T10:00:00Z');
  it('is active, expiring (30 days or less) or expired, and never blocks use', () => {
    expect(supportWindow(undefined, now)).toEqual({ supportState: null, supportDaysLeft: null });
    expect(supportWindow('2027-12-19', now).supportState).toBe('active');
    expect(supportWindow('2027-01-10', now).supportState).toBe('expiring');
    expect(supportWindow('2026-12-18', now).supportState).toBe('expired');
    const key = signLicense(payload({ supportUntil: '2026-01-01' }), pair.privateKeyPem);
    const st = computeLicenseStatus(env({ installedKey: key, now }));
    expect(st.supportState).toBe('expired');
    expect(st.active).toBe(true);
  });
});

describe('computer limit', () => {
  const mk = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-'));
    let t = Date.parse('2026-12-19T10:00:00Z');
    const reg = new WorkstationRegistry(() => path.join(dir, 'w.json'), () => t);
    return { dir, reg, advance: (days: number) => { t += days * 86_400_000; } };
  };
  it('admits up to the limit, refuses a new one, lets known ones back in', () => {
    const { reg } = mk();
    expect(reg.admit('pc-1', 2)).toBe(true);
    expect(reg.admit('pc-2', 2)).toBe(true);
    expect(reg.admit('pc-3', 2)).toBe(false);
    expect(reg.admit('pc-1', 2)).toBe(true);
    expect(reg.list()).toHaveLength(2);
  });
  it('frees a seat when released or after 30 idle days, and survives a restart', () => {
    const { dir, reg, advance } = mk();
    reg.admit('pc-1', 1);
    expect(reg.admit('pc-2', 1)).toBe(false);
    expect(reg.release('pc-1')).toBe(true);
    expect(reg.admit('pc-2', 1)).toBe(true);
    advance(31);
    expect(reg.admit('pc-3', 1)).toBe(true);
    const again = new WorkstationRegistry(() => path.join(dir, 'w.json'));
    expect(again.list().map((r) => r.id)).toContain('pc-3');
  });
  it('does not limit when the licence has no count', () => {
    const { reg } = mk();
    for (let i = 0; i < 5; i++) expect(reg.admit(`pc-${i}`, null)).toBe(true);
  });
  it('the guard answers 403 WORKSTATION_LIMIT only for a signed production licence', async () => {
    const { reg } = mk();
    const run = async (status: any, id = 'pc-9') => {
      const guard = createLicenseGuard({ status: async () => status, workstations: reg } as any);
      let code: any = null; let nexted = false;
      const res: any = { status: (c: number) => ({ json: (b: any) => { code = [c, b.code]; } }) };
      const req: any = { path: '/patients', method: 'GET', query: {}, body: {}, header: (n: string) => (n === 'x-workstation-id' ? id : undefined) };
      await guard(req, res, () => { nexted = true; });
      return { code, nexted };
    };
    const licensed = { active: true, state: 'licensed', mode: 'production', modules: ['opd'], maxWorkstations: 1 };
    expect((await run(licensed, 'pc-1')).nexted).toBe(true);
    expect((await run(licensed, 'pc-2')).code).toEqual([403, 'WORKSTATION_LIMIT']);
    expect((await run({ ...licensed, state: 'development', mode: 'development' }, 'pc-3')).nexted).toBe(true);
  });
});
