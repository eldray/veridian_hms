// backend/src/modules/insuranceClaim/claimit/ClaimItClient.ts
//
// The outbound HTTP for CLAIM-it, the NHIS claims server each facility runs.
//
// Three things about this API are unlike the NHIS eligibility client in ../settings and are easy to
// get wrong, so they are called out where they are implemented:
//   - POST /token takes `username` and `password` as QUERY parameters, not a body, and returns no
//     expiry, so the cache lifetime is assumed rather than advertised.
//   - every other call sends the token as a bare `Authorization: <token>` header, not `Bearer <token>`.
//   - a rejected token comes back as HTTP 406 with `{ failed: true }`, not 401.
//
// Credentials are read from the process environment only. They are deliberately NOT stored on the
// hospital or provider rows: the URL of a token request carries them in cleartext, so anything that
// logs a request line logs the password, and a DB column would sit in every backup and pg_dump.
//
// Nothing is sent anywhere until the master switch is on. Without credentials the client reports
// 'skipped' and the claim keeps its existing manual XML route, so the app stays usable end to end.

import axios from 'axios';
import crypto from 'crypto';
import prisma from '../../../core/database/prisma.client';
import { config } from '../../../config';
import type { ClaimItClaim } from './ClaimItClaimBuilder';

export interface ClaimItValidationIssue {
  code?: string;
  info?: string;
  help?: string;
}

export interface ClaimItReportClaim {
  index?: number;
  claimID?: string;
  cost?: string;
  initCost?: string;
  diff?: string;
  outcome?: string;
  errors?: ClaimItValidationIssue[];
  warnings?: ClaimItValidationIssue[];
}

/** `Claims-Import-Report` from the CLAIM-it Integration API OpenAPI document. */
export interface ClaimItMonthSummary {
  claimMonth: string;
  passedClaims: number;
  warnedClaims: number;
  failedClaims: number;
  totalVolume: number;
  totalCost: number;
  updatedCostDiff: number;
}

export interface ClaimItReport {
  reportDate?: string;
  importMode?: string;
  importOption?: string;
  totalVolume?: number;
  totalUpdatedCostDiff?: number;
  monthSummaries?: ClaimItMonthSummary[];
  passedClaims?: number;
  failedClaims?: number;
  warnedClaims?: number;
  savedClaims?: number;
  totalCost?: number;
  timeTaken?: string;
  success?: number | boolean;
  claims?: Array<{ claim?: ClaimItReportClaim }>;
  /** Populated only when CLAIM-it answered in a shape that is not the documented report. */
  rawResponse?: string;
}

/**
 * CLAIM-it's desktop/import workflow can return its standalone HTML import report rather than the
 * JSON report documented for the integration API. Read the same per-claim outcome and validation
 * text from that report so operators see the actual CLAIM-it feedback.
 */
export const parseClaimItHtmlReport = (html: string): ClaimItReport | null => {
  if (!/ClaimIt Import Report|outcome-rows|rel=['"]otrow['"]/i.test(html)) return null;

  const decode = (value: string): string => value
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/\s+/g, ' ')
    .trim();

  const number = (value: string): number | undefined => {
    const parsed = Number(value.replace(/,/g, '').trim());
    return value.trim() && Number.isFinite(parsed) ? parsed : undefined;
  };

  const rows: ClaimItReportClaim[] = [];
  const rowPattern = /<tr\b(?=[^>]*\bclass\s*=\s*['"][^'"]*\b(SAVED|WARNING|ERROR|UPDATED|PASSED)\b[^'"]*['"])(?=[^>]*\brel\s*=\s*['"]otrow['"])[^>]*>([\s\S]*?)<\/tr>/gi;
  let match: RegExpExecArray | null;
  while ((match = rowPattern.exec(html))) {
    const cells = [...match[2].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) => cell[1]);
    if (cells.length < 7) continue;
    const outcome = decode(cells[2]).toUpperCase();
    const details = cells[6] || '';
    const errors: ClaimItValidationIssue[] = [];
    const warnings: ClaimItValidationIssue[] = [];
    const issuePattern = /<li\b[^>]*class\s*=\s*['"][^'"]*\b(ERROR|WARNING)\b[^'"]*['"][^>]*>/gi;
    let issueMatch: RegExpExecArray | null;
    while ((issueMatch = issuePattern.exec(details))) {
      // Help text can contain its own nested list. Balance LI tags to retain the full
      // top-level validation item (including its help) as one issue.
      const innerStart = issuePattern.lastIndex;
      const liTokens = /<\/?li\b[^>]*>/gi;
      liTokens.lastIndex = innerStart;
      let depth = 1;
      let closeAt = details.length;
      let token: RegExpExecArray | null;
      while ((token = liTokens.exec(details))) {
        if (/^<\s*\//.test(token[0])) depth -= 1;
        else depth += 1;
        if (depth === 0) {
          closeAt = token.index;
          issuePattern.lastIndex = liTokens.lastIndex;
          break;
        }
      }
      const inner = details.slice(innerStart, closeAt);
      const helpMatch = inner.match(/<div\b[^>]*class\s*=\s*['"][^'"]*\bhelp\b[^'"]*['"][^>]*>([\s\S]*?)<\/div>/i);
      const infoHtml = inner
        .replace(/<div\b[^>]*class\s*=\s*['"][^'"]*\bhelp\b[^'"]*['"][^>]*>[\s\S]*?<\/div>/gi, ' ')
        .replace(/<em\b[^>]*>[\s\S]*?<\/em>/gi, ' ');
      const issue = { info: decode(infoHtml), help: helpMatch ? decode(helpMatch[1]) : '' };
      (issueMatch[1].toUpperCase() === 'WARNING' ? warnings : errors).push(issue);
    }

    const claim: ClaimItReportClaim = {
      index: number(decode(cells[0])) ,
      claimID: decode(cells[1]),
      outcome,
      cost: decode(cells[3]) === '-' ? undefined : decode(cells[3]),
      initCost: decode(cells[4]) === '-' ? undefined : decode(cells[4]),
      diff: decode(cells[5]) === '-' ? undefined : decode(cells[5]),
      errors,
      warnings,
    };
    rows.push(claim);
  }

  if (!rows.length) return null;
  const overview = html.match(/<table\b[^>]*class\s*=\s*['"][^'"]*\boverview\b[^'"]*['"][^>]*>([\s\S]*?)<\/table>/i)?.[1] ?? '';
  const overviewRows = [...overview.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((row) =>
    [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) => decode(cell[1])),
  );
  const monthSummaries = overviewRows
    .filter((cells) => cells.length >= 7 && cells[0] && cells[0].toLowerCase() !== 'totals')
    .map((cells) => ({
      claimMonth: cells[0],
      passedClaims: number(cells[1]) ?? 0,
      warnedClaims: number(cells[2]) ?? 0,
      failedClaims: number(cells[3]) ?? 0,
      totalVolume: number(cells[4]) ?? 0,
      totalCost: number(cells[5]) ?? 0,
      updatedCostDiff: number(cells[6]) ?? 0,
    }));
  const totalCells = overviewRows.find((cells) => cells[0]?.toLowerCase() === 'totals') ?? [];
  const reportDateMatch = html.match(/Report Date<\/th>\s*<th[^>]*>([\s\S]*?)<\/th>/i);
  const importModeMatch = html.match(/Import Mode<\/th>\s*<th[^>]*>([\s\S]*?)<\/th>/i);
  const importOptionMatch = html.match(/Import Option<\/th>\s*<th[^>]*>([\s\S]*?)<\/th>/i);
  const passedClaims = number(totalCells[1]) ?? rows.filter((row) => /^(SAVED|UPDATED|PASSED)$/.test(String(row.outcome))).length;
  const warnedClaims = number(totalCells[2]) ?? rows.filter((row) => /^WARNING/.test(String(row.outcome))).length;
  const failedClaims = number(totalCells[3]) ?? rows.filter((row) => /^ERROR/.test(String(row.outcome))).length;
  const totalVolume = number(totalCells[4]) ?? rows.length;
  const totalCost = number(totalCells[5]);
  const totalUpdatedCostDiff = number(totalCells[6]);
  const savedClaims = rows.filter((row) => /^SAVED/.test(String(row.outcome))).length;

  return {
    reportDate: reportDateMatch ? decode(reportDateMatch[1]) : undefined,
    importMode: importModeMatch ? decode(importModeMatch[1]) : undefined,
    importOption: importOptionMatch ? decode(importOptionMatch[1]) : undefined,
    passedClaims,
    warnedClaims,
    failedClaims,
    savedClaims,
    totalVolume,
    totalCost,
    totalUpdatedCostDiff,
    monthSummaries,
    success: failedClaims === 0,
    claims: rows.map((claim) => ({ claim })),
  };
};

/**
 * CLAIM-it's XML API can return the same import report as XML rather than JSON.
 * Parse the root counters and each claim line so a successful import is not shown as
 * an unrecognised/unknown response simply because Axios returned a string.
 */
export const parseClaimItXmlReport = (xml: string): ClaimItReport | null => {
  if (!/<response\b/i.test(xml) || !/<claims\b/i.test(xml)) return null;
  const decode = (value: string): string => value
    .replace(/^\s*<!\[CDATA\[/i, '').replace(/\]\]>\s*$/i, '')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'").replace(/&amp;/gi, '&')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)))
    .trim();
  const innerXml = (source: string, name: string): string | undefined =>
    source.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '\\s*>', 'i'))?.[1];
  const tag = (source: string, name: string): string | undefined => {
    const value = innerXml(source, name);
    return value == null ? undefined : decode(value.replace(/<[^>]+>/g, ' '));
  };
  const numeric = (source: string, name: string): number | undefined => {
    const value = tag(source, name);
    if (value == null || value === '') return undefined;
    const parsed = Number(value.replace(/,/g, ''));
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const issueList = (source: string, container: string): ClaimItValidationIssue[] => {
    const body = innerXml(source, container) ?? '';
    const entries = [...body.matchAll(/<(?:entry|error|warning)\b[^>]*>([\s\S]*?)<\/(?:entry|error|warning)\s*>/gi)];
    return entries.map((entry) => ({
      code: tag(entry[1], 'code') ?? '',
      info: tag(entry[1], 'info') ?? tag(entry[1], 'message') ?? '',
      help: tag(entry[1], 'help') ?? '',
    })).filter((item) => item.code || item.info || item.help);
  };
  const claimsBody = innerXml(xml, 'claims') ?? '';
  const rows = [...claimsBody.matchAll(/<claim\b[^>]*>([\s\S]*?)<\/claim\s*>/gi)].map((match, index) => {
    const source = match[1];
    return {
      index: numeric(source, 'index') ?? index + 1,
      claimID: tag(source, 'claimID') ?? tag(source, 'refID'),
      outcome: tag(source, 'outcome')?.toUpperCase(),
      cost: tag(source, 'cost'),
      initCost: tag(source, 'initCost'),
      diff: tag(source, 'diff'),
      errors: issueList(source, 'errors'),
      warnings: issueList(source, 'warnings'),
    } as ClaimItReportClaim;
  });
  const passedClaims = numeric(xml, 'passedClaims') ?? rows.filter((row) => /^(SAVED|UPDATED|PASS)/i.test(row.outcome ?? '')).length;
  const warnedClaims = numeric(xml, 'warnedClaims') ?? rows.filter((row) => /^WARN/i.test(row.outcome ?? '')).length;
  const failedClaims = numeric(xml, 'failedClaims') ?? rows.filter((row) => /^(ERROR|FAIL)/i.test(row.outcome ?? '')).length;
  const totalCost = numeric(xml, 'totalCost') ?? rows.reduce((sum, row) => sum + (Number(row.cost) || 0), 0);
  const totalVolume = numeric(xml, 'totalVolume') ?? rows.length;
  if (!rows.length && passedClaims + warnedClaims + failedClaims === 0) return null;
  return {
    reportDate: tag(xml, 'reportDate'),
    passedClaims, warnedClaims, failedClaims,
    savedClaims: numeric(xml, 'savedClaims') ?? rows.filter((row) => /^SAVED/i.test(row.outcome ?? '')).length,
    totalVolume, totalCost, timeTaken: tag(xml, 'timeTaken'),
    success: failedClaims === 0,
    claims: rows.map((claim) => ({ claim })),
    rawResponse: xml.slice(0, 4000),
  };
};

export interface ClaimItReadiness {');
    const match = source.match(new RegExp('<(?:[\\\\w.-]+:)?' + escaped + '\\\\b[^>]*>([\\\\s\\\\S]*?)<\\\\/(?:[\\\\w.-]+:)?' + escaped + '\\\\s*>', 'i'));
    return match ? decode(match[1].replace(/<[^>]+>/g, ' ')) : undefined;
  };
  const numeric = (source: string, name: string): number | undefined => {
    const value = tag(source, name);
    if (value == null || value === '') return undefined;
    const parsed = Number(value.replace(/,/g, ''));
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const issueList = (source: string, container: string): ClaimItValidationIssue[] => {
    const body = source.match(new RegExp('<(?:[\\\\w.-]+:)?' + container + '\\\\b[^>]*>([\\\\s\\\\S]*?)<\\\\/(?:[\\\\w.-]+:)?' + container + '\\\\s*>', 'i'))?.[1] ?? '';
    const entries = [...body.matchAll(/<(?:[\\w.-]+:)?(?:entry|error|warning)\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?(?:entry|error|warning)\\s*>/gi)];
    return entries.map((entry) => ({
      code: tag(entry[1], 'code') ?? '',
      info: tag(entry[1], 'info') ?? tag(entry[1], 'message') ?? '',
      help: tag(entry[1], 'help') ?? '',
    })).filter((item) => item.code || item.info || item.help);
  };

  const claimsBody = xml.match(/<(?:[\\w.-]+:)?claims\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?claims\\s*>/i)?.[1] ?? '';
  const rows = [...claimsBody.matchAll(/<(?:[\\w.-]+:)?claim\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?claim\\s*>/gi)]
    .map((match, index) => {
      const source = match[1];
      return {
        index: numeric(source, 'index') ?? index + 1,
        claimID: tag(source, 'claimID') ?? tag(source, 'refID'),
        outcome: tag(source, 'outcome')?.toUpperCase(),
        cost: tag(source, 'cost'),
        initCost: tag(source, 'initCost'),
        diff: tag(source, 'diff'),
        errors: issueList(source, 'errors'),
        warnings: issueList(source, 'warnings'),
      } as ClaimItReportClaim;
    });
  const passedClaims = numeric(xml, 'passedClaims') ?? rows.filter((row) => /^(SAVED|UPDATED|PASS)/i.test(row.outcome ?? '')).length;
  const warnedClaims = numeric(xml, 'warnedClaims') ?? rows.filter((row) => /^WARN/i.test(row.outcome ?? '')).length;
  const failedClaims = numeric(xml, 'failedClaims') ?? rows.filter((row) => /^(ERROR|FAIL)/i.test(row.outcome ?? '')).length;
  const totalCost = numeric(xml, 'totalCost') ?? rows.reduce((sum, row) => sum + (Number(row.cost) || 0), 0);
  const totalVolume = numeric(xml, 'totalVolume') ?? rows.length;
  if (!rows.length && passedClaims + warnedClaims + failedClaims === 0) return null;

  return {
    reportDate: tag(xml, 'reportDate'),
    passedClaims,
    warnedClaims,
    failedClaims,
    savedClaims: numeric(xml, 'savedClaims') ?? rows.filter((row) => /^SAVED/i.test(row.outcome ?? '')).length,
    totalVolume,
    totalCost,
    timeTaken: tag(xml, 'timeTaken'),
    success: failedClaims === 0,
    claims: rows.map((claim) => ({ claim })),
    rawResponse: xml.slice(0, 4000),
  };
};

export interface ClaimItReadiness {
  enabled: boolean;
  configured: boolean;
  baseUrl: string;
  format: 'xml' | 'json';
  message: string;
}

interface ResolvedConfig {
  origin: string;
  baseUrl: string;
  username: string;
  password: string;
  format: 'xml' | 'json';
  timeoutMs: number;
  tokenTtlMs: number;
}

const MOUNTS = ['/json-api', '/xml-api'] as const;

/**
 * Remove the credentials that sit in a token request's query string.
 *
 * Axios puts the request URL into some of its error text, and an error message is what reaches the
 * screen of whoever pressed "Send to CLAIM-it".
 */
export const scrubCredentials = (text: string): string =>
  String(text ?? '')
    .replace(/(username|password)=[^&\s"']*/gi, '$1=[hidden]')
    .replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, '//[hidden]@')
    .replace(/(<(?:[\w.-]+:)?(?:token|password|authorization)\b[^>]*>)[\s\S]*?(<\/(?:[\w.-]+:)?(?:token|password|authorization)\s*>)/gi, '$1[redacted]$2')
    .replace(/("(?:access_?token|token|password|authorization)"\s*:\s*")[^"]*(")/gi, '$1[redacted]$2')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+\/-]+=*/gi, '$1[redacted]');

const decryptStoredPassword = (value: string | null | undefined): string => {
  if (!value) return '';
  try {
    const [version, ivHex, tagHex, encryptedHex] = value.split(':');
    if (version !== 'v1' || !ivHex || !tagHex || !encryptedHex || !process.env.JWT_SECRET) return '';
    const key = crypto.createHash('sha256').update(process.env.JWT_SECRET).digest();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(encryptedHex, 'hex')), decipher.final()]).toString('utf8');
  } catch { return ''; }
};

const encryptStoredPassword = (value: string): string => {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be configured before saving CLAIM-it credentials.');
  const iv = crypto.randomBytes(12);
  const key = crypto.createHash('sha256').update(process.env.JWT_SECRET).digest();
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join(':');
};

const resolveConfig = async (): Promise<ResolvedConfig | null> => {
  const hospital = await prisma.hospital.findFirst({ where: { isActive: true }, select: { claimItBaseUrl: true, claimItUsername: true, claimItPasswordEncrypted: true, claimItFormat: true } }).catch(() => null);
  const configuredOrigin = (hospital?.claimItBaseUrl || process.env.CLAIMIT_BASE_URL || '').replace(/\/+$/, '');
  const username = hospital?.claimItUsername || process.env.CLAIMIT_USERNAME || '';
  const password = decryptStoredPassword(hospital?.claimItPasswordEncrypted) || process.env.CLAIMIT_PASSWORD || '';
  if (!configuredOrigin || !username || !password) return null;
  const format: 'xml' | 'json' = (hospital?.claimItFormat || process.env.CLAIMIT_FORMAT || 'json').toLowerCase() === 'xml' ? 'xml' : 'json';
  const alreadyMounted = MOUNTS.some((mount) => configuredOrigin.toLowerCase().endsWith(mount));
  const origin = alreadyMounted ? configuredOrigin.replace(/\/(json|xml)-api$/i, '') : configuredOrigin;
  const baseUrl = alreadyMounted ? configuredOrigin : `${origin}${format === 'xml' ? '/xml-api' : '/json-api'}`;
  return { origin, baseUrl, username, password, format, timeoutMs: Math.max(1000, parseInt(process.env.CLAIMIT_TIMEOUT_MS || '30000', 10) || 30000), tokenTtlMs: Math.max(60000, parseInt(process.env.CLAIMIT_TOKEN_TTL_MS || '900000', 10) || 900000) };
};
const httpError = (message: string, statusCode: number, extra?: Record<string, unknown>): Error & { statusCode: number } =>
  Object.assign(new Error(scrubCredentials(message)), { statusCode, ...(extra || {}) });

export class ClaimItClient {
  private tokenCache: { token: string; expiresAt: number } | null = null;

  async getSettings() {
    const hospital = await prisma.hospital.findFirst({ where: { isActive: true }, select: { claimItBaseUrl: true, claimItUsername: true, claimItPasswordEncrypted: true, claimItFormat: true, claimItEnabled: true } }).catch(() => null);
    return { baseUrl: hospital?.claimItBaseUrl || process.env.CLAIMIT_BASE_URL || '', username: hospital?.claimItUsername || process.env.CLAIMIT_USERNAME || '', passwordConfigured: Boolean(decryptStoredPassword(hospital?.claimItPasswordEncrypted) || process.env.CLAIMIT_PASSWORD), format: hospital?.claimItFormat || process.env.CLAIMIT_FORMAT || 'json', enabled: hospital && (hospital.claimItBaseUrl || hospital.claimItUsername || hospital.claimItPasswordEncrypted) ? hospital.claimItEnabled : config.claimit.ENABLED };
  }

  async saveSettings(input: { baseUrl: string; username: string; password?: string; format: 'xml' | 'json'; enabled: boolean }) {
    const baseUrl = String(input.baseUrl || '').trim().replace(/\/+$/, '');
    const username = String(input.username || '').trim();
    if (baseUrl) { let parsed: URL; try { parsed = new URL(baseUrl); } catch { throw new Error('Enter a valid CLAIM-it server URL.'); } if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('CLAIM-it URL must use HTTP or HTTPS.'); }
    if (input.format !== 'xml' && input.format !== 'json') throw new Error('CLAIM-it format must be JSON or XML.');
    if (input.enabled && (!baseUrl || !username)) throw new Error('Enter the CLAIM-it URL and username before enabling live submissions.');
    const hospital = await prisma.hospital.findFirst({ where: { isActive: true }, select: { id: true, claimItPasswordEncrypted: true } });
    if (!hospital) throw new Error('Hospital details must be configured before CLAIM-it can be set up.');
    const password = String(input.password || '');
    const encryptedPassword = password ? encryptStoredPassword(password) : hospital.claimItPasswordEncrypted;
    if (input.enabled && !encryptedPassword && !process.env.CLAIMIT_PASSWORD) throw new Error('Enter the CLAIM-it password before enabling live submissions.');
    await prisma.hospital.update({ where: { id: hospital.id }, data: { claimItBaseUrl: baseUrl || null, claimItUsername: username || null, claimItPasswordEncrypted: encryptedPassword, claimItFormat: input.format, claimItEnabled: Boolean(input.enabled) } });
    this.forgetToken();
    return this.getSettings();
  }

  async getReadiness(): Promise<ClaimItReadiness> {
    const cfg = await resolveConfig();
    const settings = await this.getSettings();
    const enabled = settings.enabled;
    if (cfg) {
      return {
        enabled,
        configured: true,
        baseUrl: cfg.baseUrl,
        format: cfg.format,
        message: enabled
          ? `CLAIM-it is configured at ${cfg.baseUrl}.`
          : 'CLAIM-it credentials are configured but live claim submission is switched off.',
      };
    }
    const missing = [
      !(settings.baseUrl) && 'server URL',
      !(settings.username) && 'username',
      !settings.passwordConfigured && 'password',
    ].filter(Boolean);
    return {
      enabled,
      configured: false,
      baseUrl: '',
      format: settings.format === 'xml' ? 'xml' : 'json',
      message: `CLAIM-it is not configured yet. Add the ${missing.join(', ')} in Settings → NHIS.`,
    };
  }

  /**
   * The API token, fetched once and reused until it is assumed stale.
   *
   * `success` is documented as a boolean but the report schema types its indicator as an integer, so
   * both are treated as truthy and an unrecognised answer counts as a failure rather than a pass.
   */
  private async accessToken(cfg: ResolvedConfig): Promise<string> {
    if (this.tokenCache && this.tokenCache.expiresAt > Date.now()) return this.tokenCache.token;

    let response;
    try {
      response = await axios.post(`${cfg.baseUrl}/token`, null, {
        params: { username: cfg.username, password: cfg.password },
        timeout: cfg.timeoutMs,
        // CLAIM-it answers a bad token with 406, which axios would otherwise throw on.
        validateStatus: () => true,
      });
    } catch (err: any) {
      throw httpError(`Could not reach CLAIM-it at ${cfg.baseUrl}: ${err?.message || 'no response from the server'}`, 502);
    }

    const data = response.data as any;
    // The XML API mount returns a document such as
    // <response><token>...</token></response>, while the JSON mount returns
    // { token: "..." }. Axios leaves XML responses as strings, so reading
    // data.token directly incorrectly reports valid XML logins as bad credentials.
    const responseText = typeof data === 'string' ? data : '';
    const xmlTokenMatch = responseText.match(/<(?:[\w.-]+:)?token\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?token\s*>/i);
    const xmlToken = xmlTokenMatch?.[1]
      ?.replace(/^\s*<!\[CDATA\[/i, '')
      .replace(/\]\]>\s*$/i, '')
      .trim();
    const token = typeof data?.token === 'string' ? data.token.trim() : xmlToken;
    const failed = data?.success === false || data?.failed === true ||
      /<(?:[\w.-]+:)?(?:failed|error)\b/i.test(responseText);

    if (response.status !== 200 || failed || !token) {
      // Never echo an authentication token back to the UI or application logs.
      const detail = typeof data === 'string'
        ? data.replace(/<(?:[\w.-]+:)?token\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?token\s*>/ig, '<token>[redacted]</token>').slice(0, 200)
        : data?.user_msg || '';
      throw httpError(
        `CLAIM-it refused the API credentials (HTTP ${response.status}). Check the configured username/password and confirm that ${cfg.baseUrl} is the correct CLAIM-it server.${detail ? ` CLAIM-it said: ${detail}` : ''}`,
        502,
      );
    }

    this.tokenCache = { token, expiresAt: Date.now() + cfg.tokenTtlMs };
    return token;
  }

  private forgetToken() {
    this.tokenCache = null;
  }

  /**
   * Send one request with the token, re-authenticating once.
   *
   * Only 401 and 406 restart the auth: they mean the request was never authorised. Any other status,
   * including a 500 half-way through an import, is returned as-is - re-POSTing a claim that CLAIM-it
   * may already have saved would duplicate it in the claims database.
   */
  private async authorizedRequest(cfg: ResolvedConfig, run: (token: string) => Promise<any>): Promise<any> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const token = await this.accessToken(cfg);
      const response = await run(token).catch((err: any) => {
        if (err?.response) return err.response;
        // `claimitRequestSent` marks the calls that reached the wire. The caller cannot tell a
        // timeout from a half-imported batch, so it must treat the claims as an unknown outcome
        // instead of assuming nothing happened.
        throw Object.assign(
          httpError(`Could not reach CLAIM-it at ${cfg.baseUrl}: ${scrubCredentials(err?.message || 'no response from the server')}`, 502),
          { claimitRequestSent: true },
        );
      });
      if ((response.status === 401 || response.status === 406) && attempt === 0) {
        this.forgetToken();
        continue;
      }
      return response;
    }
    throw httpError('CLAIM-it rejected the API credentials after a fresh token was fetched.', 502);
  }

  /**
   * Push claims to /claims and hand back the import report.
   *
   * A report with failed claims is a normal return, not an exception: CLAIM-it validated them and
   * said why, and the caller decides how to present a batch that was part-imported.
   */
  async submitClaims(claims: ClaimItClaim[], xml: string): Promise<ClaimItReport> {
    const cfg = await resolveConfig();
    if (!cfg) throw httpError((await this.getReadiness()).message, 503);
    // Master switch, so a facility that has credentials loaded but is not ready to submit live
    // cannot send a claim by pressing the wrong button. testConnection is allowed regardless:
    // checking the handshake is how the operator earns the right to turn this on.
    if (!(await this.getSettings()).enabled) {
      throw httpError('CLAIM-it sending is switched off. Enable live claim submission in Settings → NHIS when you are ready; XML download remains available.', 503);
    }

    const useXml = cfg.format === 'xml';
    const response = await this.authorizedRequest(cfg, (token) =>
      axios.post(`${cfg.baseUrl}/claims`, useXml ? xml : { claims }, {
        headers: {
          // The OpenAPI security scheme is an apiKey in a header literally named Authorization,
          // holding the token itself. Prefixing it with "Bearer " would be read as part of the key.
          Authorization: token,
          'Content-Type': useXml ? 'application/xml' : 'application/json',
          Accept: 'application/json',
        },
        timeout: cfg.timeoutMs,
        validateStatus: () => true,
      }),
    );

    const data = response.data;
    if (response.status >= 400) {
      const detail = typeof data === 'string' ? data.slice(0, 300) : (data?.user_msg || data?.message || JSON.stringify(data ?? '').slice(0, 300));
      throw httpError(`CLAIM-it would not import this batch (HTTP ${response.status}). ${detail}`, 502, { claimitRequestSent: true });
    }

    if (!data || typeof data !== 'object') {
      const text = String(data ?? '');
      const htmlReport = parseClaimItHtmlReport(text);
      if (htmlReport) return htmlReport;
      const xmlReport = parseClaimItXmlReport(text);
      if (xmlReport) return { ...xmlReport, rawResponse: scrubCredentials(text).slice(0, 4000) };
      // A 2xx response alone is not proof of acceptance. Preserve the body for inspection and
      // leave the claim unconfirmed until a recognised claim-level outcome is parsed.
      return { rawResponse: scrubCredentials(text).slice(0, 4000) || '(empty response body)' };
    }

    const candidate = data as Record<string, unknown>;
    const looksLikeReport =
      Array.isArray(candidate.claims) ||
      ['passedClaims', 'failedClaims', 'warnedClaims', 'savedClaims', 'success', 'reportDate']
        .some((key) => Object.prototype.hasOwnProperty.call(candidate, key));
    if (looksLikeReport) return data as ClaimItReport;

    let rawResponse: string;
    try { rawResponse = JSON.stringify(candidate); }
    catch { rawResponse = String(candidate); }
    return { rawResponse: scrubCredentials(rawResponse).slice(0, 4000) || '(empty response body)' };
  }

  /** Withdraw one claim from the CLAIM-it database, referenced by the number this app gave it. */
  async deleteClaim(claimID: string): Promise<{ success: boolean; message?: string }> {
    const cfg = await resolveConfig();
    if (!cfg) throw httpError((await this.getReadiness()).message, 503);
    const response = await this.authorizedRequest(cfg, (token) =>
      axios.post(`${cfg.baseUrl}/claims/${encodeURIComponent(claimID)}/delete`, null, {
        headers: { Authorization: token, Accept: 'application/json' },
        timeout: cfg.timeoutMs,
        validateStatus: () => true,
      }),
    );
    const data: any = response.data || {};
    if (response.status >= 400 || data.failed === true) {
      throw httpError(`CLAIM-it would not delete claim ${claimID}: ${data.user_msg || `HTTP ${response.status}`}`, 502);
    }
    return { success: true, message: data.user_msg };
  }

  /** Withdraw a whole period from the CLAIM-it database. Destructive on the payer side. */
  async deleteBatch(year: number | string, month: number | string): Promise<{ success: boolean; message?: string }> {
    const cfg = await resolveConfig();
    if (!cfg) throw httpError((await this.getReadiness()).message, 503);
    const mm = String(month).padStart(2, '0');
    const response = await this.authorizedRequest(cfg, (token) =>
      axios.post(`${cfg.baseUrl}/batch/${encodeURIComponent(String(year))}/${mm}/delete`, null, {
        headers: { Authorization: token, Accept: 'application/json' },
        timeout: cfg.timeoutMs,
        validateStatus: () => true,
      }),
    );
    const data: any = response.data || {};
    if (response.status >= 400 || data.failed === true) {
      throw httpError(`CLAIM-it would not delete the ${year}-${mm} batch: ${data.user_msg || `HTTP ${response.status}`}`, 502);
    }
    return { success: true, message: data.user_msg };
  }

  /**
   * Prove the credentials and the host, without touching claims.
   *
   * Fetching a token is the whole handshake this API has; nothing is written to the claims database.
   */
  async testConnection(): Promise<{ ok: boolean; message: string }> {
    const cfg = await resolveConfig();
    if (!cfg) return { ok: false, message: (await this.getReadiness()).message };
    try {
      await this.accessToken(cfg);
      return { ok: true, message: `Signed in to CLAIM-it at ${cfg.baseUrl}.` };
    } catch (err: any) {
      this.forgetToken();
      return { ok: false, message: err?.message || 'CLAIM-it could not be reached.' };
    }
  }
}
