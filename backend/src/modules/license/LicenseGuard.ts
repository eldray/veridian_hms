import type { NextFunction, Request, Response } from 'express';
import type { LicenseManager } from './LicenseService';
import type { LicenseModule } from './LicenseTypes';

/** Which licensed module a request belongs to. First match wins; anything unlisted is part of the base OPD product. */
export interface RequestHints {
  /** Insurance family from the query string or body (nhis, private, corporate). */
  family?: string;
  /** Payer chosen in a request body: cash, nhis, private_insurance or corporate. */
  paymentMode?: string;
  /** Encounter category chosen in a request body: opd, ipd or daycase. */
  category?: string;
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH']);

/** The module a payment mode needs. Cash is part of the base product. */
export function moduleForPaymentMode(mode?: string): LicenseModule | null {
  const m = String(mode || '').toLowerCase();
  if (m === 'nhis') return 'nhis';
  if (m === 'private_insurance' || m === 'private' || m === 'corporate') return 'insurance';
  return null;
}

export function requiredModulesFor(method: string, rawPath: string, hints: string | RequestHints = {}): LicenseModule[] | null {
  const { family, paymentMode, category } = typeof hints === 'string' ? { family: hints } as RequestHints : hints;
  const p = rawPath.replace(/\/+$/, '') || '/';
  const is = (prefix: string) => p === prefix || p.startsWith(prefix + '/');
  if (is('/wards') || is('/beds') || is('/nursing')) return ['ipd'];
  // Admissions, detention, day cases, bed occupancy and ward charges all live under /encounters.
  if (is('/encounters/admissions') || is('/encounters/detention') || is('/encounters/daycase') || is('/encounters/formal-ipd')
    || is('/encounters/bed-occupancy') || is('/encounters/ward-charges')
    || /^\/encounters\/[^/]+\/(convert-to-ipd|convert-detention-to-ipd|ward-charges)$/.test(p)) return ['ipd'];
  if (is('/gdrg')) return ['nhis'];
  if (is('/corporate')) return ['insurance'];
  if (/^\/encounters\/[^/]+\/clinical-checks$/.test(p) || is('/insurance-claims/audit')) return ['claimsVetting'];
  if (is('/insurance-claims') || is('/insurance-providers')) {
    const sub = p.split('/')[2];
    if (sub === 'nhis' || family === 'nhis') return ['nhis'];
    if (sub === 'private' || sub === 'corporate' || family === 'private' || family === 'corporate') return ['insurance'];
    return null; // shared claim screens: any claims module is enough, checked by the caller
  }
  // Creating or changing a record for an insurance payer, or as an inpatient, needs that module.
  if (MUTATING.has(method.toUpperCase())) {
    const payer = moduleForPaymentMode(paymentMode);
    if (payer) return [payer];
    if (category && ['ipd', 'daycase'].includes(category.toLowerCase())) return ['ipd'];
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
    // Computers: only a real, signed licence with a computer count limits them. Development and
    // requests with no id (scripts, health checks) are never counted.
    const wsId = req.header('x-workstation-id');
    if (wsId && status.state === 'licensed' && status.mode === 'production') {
      if (!manager.workstations.admit(wsId, status.maxWorkstations, String(req.header('x-workstation-name') || ''))) {
        return res.status(403).json({
          success: false, code: 'WORKSTATION_LIMIT',
          message: `This licence includes ${status.maxWorkstations} computer(s) and they are all in use. Ask an administrator to release one in Settings > Licence, or contact your supplier to add more.`,
        });
      }
    }
    const body: any = req.body && typeof req.body === 'object' ? req.body : {};
    const family = String((req.query?.family as string) || body.family || '').toLowerCase() || undefined;
    const needed = requiredModulesFor(req.method, req.path, {
      family,
      paymentMode: typeof body.paymentMode === 'string' ? body.paymentMode : undefined,
      category: typeof body.encounterCategory === 'string' ? body.encounterCategory : (typeof body.category === 'string' ? body.category : undefined),
    });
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
