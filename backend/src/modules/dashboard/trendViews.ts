export type TrendView = 'visits' | 'collections' | 'lab' | 'scans' | 'dispensing';

/** Which trend charts each role may receive. Anything not listed gets no data at all, not just a hidden card. */
const VIEWS_BY_ROLE: Record<string, TrendView[]> = {
  admin: ['visits', 'collections', 'lab', 'scans', 'dispensing'],
  super_admin: ['visits', 'collections', 'lab', 'scans', 'dispensing'],
  accounts: ['visits', 'collections'],
  records: ['visits'],
  doctor: ['visits', 'lab', 'scans'],
  nurse: ['visits', 'lab'],
  midwife: ['visits', 'lab'],
  lab_tech: ['lab'],
  sonographer: ['scans'],
  pharmacist: ['dispensing'],
};

export const trendViewsForRole = (role: string | undefined | null): TrendView[] => VIEWS_BY_ROLE[String(role ?? '').toLowerCase()] ?? [];
