import api from './api';

export type LicenseModule = 'opd' | 'ipd' | 'nhis' | 'insurance' | 'claimsVetting';

export interface LicenseStatus {
  state: 'licensed' | 'development' | 'unlicensed' | 'invalid' | 'not_configured' | 'version_not_covered' | 'facility_mismatch';
  active: boolean;
  mode: 'production' | 'development';
  modules: LicenseModule[];
  facilityName: string | null;
  nhisFacilityCode: string | null;
  maxWorkstations: number | null;
  supportUntil: string | null;
  supportState: 'active' | 'expiring' | 'expired' | null;
  supportDaysLeft: number | null;
  licenseId: string | null;
  issuedAt: string | null;
  appMajorVersion: number;
  message: string;
  devOverride: boolean;
  catalogue: { id: LicenseModule; label: string }[];
}

export const getLicenseStatus = (): Promise<LicenseStatus> =>
  api.get('/license/status').then(r => r.data?.data ?? r.data);

export const activateLicense = (key: string): Promise<LicenseStatus> =>
  api.post('/license/activate', { key }).then(r => r.data?.data ?? r.data);

/** Development only. Pass null to switch every module back on. */
export const setDevLicenseModules = (modules: LicenseModule[] | null): Promise<LicenseStatus> =>
  api.put('/license/dev-modules', { modules }).then(r => r.data?.data ?? r.data);

export interface Workstation { id: string; name: string; firstSeen: string; lastSeen: string }
export const listWorkstations = (): Promise<Workstation[]> =>
  api.get('/license/workstations').then(r => r.data?.data ?? []);
export const releaseWorkstation = (id: string): Promise<void> =>
  api.delete(`/license/workstations/${encodeURIComponent(id)}`).then(() => undefined);
