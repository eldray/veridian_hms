import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { LICENSE_MODULES, type LicenseModule, type LicensePayload } from './LicenseTypes';

const b64u = (buf: Buffer) => buf.toString('base64url');

export function generateLicenseKeyPair(): { publicKeyPem: string; privateKeyPem: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

/** A licence key is `VRD1.<payload>.<signature>` (base64url), easy to paste from an email. */
export function signLicense(payload: LicensePayload, privateKeyPem: string): string {
  const body = b64u(Buffer.from(JSON.stringify(payload), 'utf8'));
  const signature = sign(null, Buffer.from(body, 'utf8'), createPrivateKey(privateKeyPem));
  return `VRD1.${body}.${b64u(signature)}`;
}

export type VerifyResult =
  | { ok: true; payload: LicensePayload; /** Which trusted public key signed it (0 = main, 1 = recovery). */ signedBy: number }
  | { ok: false; reason: 'malformed' | 'bad_signature' | 'bad_payload' };

export function verifyLicense(key: string, publicKeys: string | readonly string[]): VerifyResult {
  const parts = String(key || '').replace(/\s+/g, '').split('.');
  if (parts.length !== 3 || parts[0] !== 'VRD1') return { ok: false, reason: 'malformed' };
  const [, body, sig] = parts;
  const keys = typeof publicKeys === 'string' ? [publicKeys] : publicKeys;
  let signedBy = -1;
  keys.forEach((pem, index) => {
    if (signedBy >= 0) return;
    try {
      if (verify(null, Buffer.from(body, 'utf8'), createPublicKey(pem), Buffer.from(sig, 'base64url'))) signedBy = index;
    } catch { /* try the next key */ }
  });
  if (signedBy < 0) return { ok: false, reason: 'bad_signature' };
  try {
    const payload = normalisePayload(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')));
    return payload ? { ok: true, payload, signedBy } : { ok: false, reason: 'bad_payload' };
  } catch {
    return { ok: false, reason: 'bad_payload' };
  }
}

/** Checks the shape of a signed payload. OPD is always included. */
export function normalisePayload(raw: any): LicensePayload | null {
  if (!raw || raw.v !== 1) return null;
  if (typeof raw.facilityName !== 'string' || !raw.facilityName.trim()) return null;
  if (typeof raw.licenseId !== 'string' || !raw.licenseId) return null;
  if (!Array.isArray(raw.modules)) return null;
  const modules = new Set<LicenseModule>(['opd']);
  for (const m of raw.modules) {
    if (!(LICENSE_MODULES as readonly string[]).includes(m)) return null;
    modules.add(m as LicenseModule);
  }
  const maxMajorVersion = Number(raw.maxMajorVersion);
  if (!Number.isInteger(maxMajorVersion) || maxMajorVersion < 1) return null;
  return {
    v: 1,
    facilityName: raw.facilityName.trim(),
    nhisFacilityCode: raw.nhisFacilityCode ? String(raw.nhisFacilityCode).trim() : undefined,
    modules: LICENSE_MODULES.filter((m) => modules.has(m)),
    maxWorkstations: raw.maxWorkstations == null ? undefined : Number(raw.maxWorkstations),
    maxMajorVersion,
    issuedAt: String(raw.issuedAt || ''),
    supportUntil: raw.supportUntil ? String(raw.supportUntil) : undefined,
    licenseId: raw.licenseId,
  };
}
