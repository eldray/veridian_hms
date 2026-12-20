/** Modules a facility can buy. `opd` is the base product and is always part of a licence. */
export const LICENSE_MODULES = ['opd', 'ipd', 'nhis', 'insurance', 'claimsVetting'] as const;
export type LicenseModule = (typeof LICENSE_MODULES)[number];

export const MODULE_LABELS: Record<LicenseModule, string> = {
  opd: 'OPD (cash)',
  ipd: 'IPD (wards, nursing, theatre)',
  nhis: 'NHIS (tariffs, G-DRG, NHIS claims)',
  insurance: 'Private and corporate insurance',
  claimsVetting: 'Claims vetting',
};

/** What the vendor signs. Kept small and stable; unknown fields are ignored. */
export interface LicensePayload {
  v: 1;
  /** Facility the licence was sold to, shown in the app. */
  facilityName: string;
  /** Optional NHIS facility code; when set it must match the hospital record if one exists. */
  nhisFacilityCode?: string;
  modules: LicenseModule[];
  /** Computers included in the price. New computers beyond this are refused until one is released or goes idle for 30 days. */
  maxWorkstations?: number;
  /** Highest major version of the app this licence covers (1 = 1.x). Later majors are a paid upgrade. */
  maxMajorVersion: number;
  issuedAt: string;
  /** End of the included support and update window (informational; the software keeps working after it). */
  supportUntil?: string;
  /** Unique licence number for the vendor's records. */
  licenseId: string;
}

export type LicenseState =
  | 'licensed'
  | 'development' // not production and no key: every module is on for testing
  | 'unlicensed' // production with no key installed
  | 'invalid' // key is damaged or not signed by the vendor
  | 'not_configured' // production build without a vendor public key
  | 'version_not_covered'
  | 'facility_mismatch';

export interface LicenseStatus {
  state: LicenseState;
  /** True when the app may be used. */
  active: boolean;
  mode: 'production' | 'development';
  modules: LicenseModule[];
  facilityName: string | null;
  nhisFacilityCode: string | null;
  maxWorkstations: number | null;
  supportUntil: string | null;
  /** Support window: null without a date, otherwise active, expiring (30 days or less) or expired. Never blocks use. */
  supportState: 'active' | 'expiring' | 'expired' | null;
  supportDaysLeft: number | null;
  licenseId: string | null;
  issuedAt: string | null;
  appMajorVersion: number;
  message: string;
  /** Development only: true when the modules come from the test override. */
  devOverride: boolean;
}
