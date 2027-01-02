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

/**
 * Read-only catalogue diagnostics are registered separately from import phases.
 * They never participate in apply/rollback ordering.
 */
export const CUTOVER_READ_ONLY_DIAGNOSTICS = [
  'legacy:diagnosis-catalogue-reconcile',
  'legacy:admission-ward-bed-audit',
  'legacy:vitals-grouping-audit',
  'legacy:cutover-integrity-audit',
  'legacy:clinical-relationship-audit',
  'legacy:lab-stock-relationship-audit',
] as const;
