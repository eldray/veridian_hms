/**
 * Canonical HospitalBooks cutover phase order.
 *
 * Keep import handlers and rollback handlers in sync with this list. The
 * cutover scripts and the phase-registry test fail when a handler is missing
 * or an unregistered handler is added.
 */
export const CUTOVER_PHASE_ORDER = [
  'users',
  'patients',
  'wards',
  'attendances',
  'admissions',
  'diagnoses',
  'vitals',
  'glucose-labs',
  'notes',
  'prescriptions',
] as const;

export type CutoverPhase = (typeof CUTOVER_PHASE_ORDER)[number];
