// Who may do what with referrals. Mirrors backend/src/modules/referral/ReferralRoutes.ts, which is
// the authority: these helpers only keep the screens from offering actions the server will refuse
// (admin and super_admin always pass the server's role check). Nurses and midwives can read referrals.
const ADMINS = ['admin', 'super_admin'];
const OUTGOING_ROLES = [...ADMINS, 'doctor', 'records'];
const INCOMING_ROLES = [...ADMINS, 'records'];
const STATUS_ROLES = [...ADMINS, 'doctor', 'records'];

const has = (roles: string[], role: unknown) => roles.includes(String(role || '').toLowerCase());

export const canCreateOutgoingReferral = (role: unknown) => has(OUTGOING_ROLES, role);
export const canCreateIncomingReferral = (role: unknown) => has(INCOMING_ROLES, role);
export const canCreateAnyReferral = (role: unknown) => canCreateOutgoingReferral(role) || canCreateIncomingReferral(role);
export const canChangeReferralStatus = (role: unknown) => has(STATUS_ROLES, role);
