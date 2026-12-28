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
  'services',
  'notes',
  'prescriptions',
] as const;

export type CutoverPhase = (typeof CUTOVER_PHASE_ORDER)[number];

/** Phases that are safe to preview before earlier operational phases are applied. */
export const CUTOVER_INDEPENDENT_PREVIEW_PHASES = ['users', 'patients', 'wards'] as const;
