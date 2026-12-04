/**
 * An attendance does not carry its admission type itself: the server stores it on the admission
 * (attendance.Admission.admissionType, e.g. 'detention_observation'). Read it from there; the
 * attendance-level value is only a fallback for records that were flattened elsewhere.
 */
export const attendanceAdmissionType = (attendance: any): string | undefined =>
  attendance?.Admission?.admissionType ?? attendance?.admissionType ?? undefined;
