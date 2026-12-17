import type { NextFunction, Request, Response } from 'express';
import type { LicenseManager } from './LicenseService';
import type { LicenseModule } from './LicenseTypes';

/** Which licensed module a request belongs to. First match wins; anything unlisted is part of the base OPD product. */
export function requiredModulesFor(method: string, rawPath: string, family?: string): LicenseModule[] | null {
  const p = rawPath.replace(/\/+$/, '') || '/';
  const is = (prefix: string) => p === prefix || p.startsWith(prefix + '/');
  if (is('/wards') || is('/beds') || is('/nursing')) return ['ipd'];
  if (is('/gdrg')) return ['nhis'];
  if (is('/corporate')) return ['insurance'];
  if (/^\/encounters\/[^/]+\/clinical-checks$/.test(p) || is('/insurance-claims/audit')) return ['claimsVetting'];
  if (is('/insurance-claims') || is('/insurance-providers')) {
    const sub = p.split('/')[2];
    if (sub === 'nhis' || family === 'nhis') return ['nhis'];
    if (sub === 'private' || sub === 'corporate' || family === 'private' || family === 'corporate') return ['insurance'];
    return null; // shared claim screens: any claims module is enough, checked by the caller
  }
  return null;
}

const ALWAYS_OPEN = [/^\/license(\/|$)/, /^\/health(\/|$)/];

export function createLicenseGuard(manager: LicenseManager) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (ALWAYS_OPEN.some((re) => re.test(req.path))) return next();
    let status;
    try { status = await manager.status(); } catch { return next(); }
    if (!status.active) {
      return res.status(402).json({ success: false, code: 'LICENSE_REQUIRED', state: status.state, message: status.message });
    }
    const family = String((req.query?.family as string) || (req.body && (req.body as any).family) || '').toLowerCase() || undefined;
    const needed = requiredModulesFor(req.method, req.path, family);
    if (needed) {
      const missing = needed.filter((m) => !status.modules.includes(m));
      if (missing.length) {
        return res.status(403).json({ success: false, code: 'MODULE_NOT_LICENSED', module: missing[0], message: `The ${missing[0]} module is not included in this licence.` });
      }
    } else if (/^\/insurance-(claims|providers)(\/|$)/.test(req.path)
      && !status.modules.some((m) => m === 'nhis' || m === 'insurance')) {
      return res.status(403).json({ success: false, code: 'MODULE_NOT_LICENSED', module: 'nhis', message: 'No insurance or NHIS module is included in this licence.' });
    }
    next();
  };
}
