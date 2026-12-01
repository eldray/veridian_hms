// A complete, printable patient vitals history using the shared hospital print system.
import {
  esc, orDash, fmtDateTime, resolveHospital, docTitle, patientBanner, section, table, pageShell,
} from './printKit';

const recordedBy = (record: any): string => {
  const relation = record?.User || record?.user ||
    (typeof record?.recordedBy === 'object' ? record.recordedBy : undefined);
  if (relation?.fullName?.trim()) return relation.fullName;
  if (relation?.username?.trim()) return relation.username;
  if (typeof record?.recordedBy === 'string' && record.recordedBy.trim() &&
      record.recordedBy !== record.recordedById) return record.recordedBy;
  return 'Staff record unavailable';
};

const bmiOf = (record: any): string => {
  const stored = Number(record?.bmi);
  if (Number.isFinite(stored) && stored > 0) return stored.toFixed(1);
  const weight = Number(record?.weight);
  const height = Number(record?.height);
  return Number.isFinite(weight) && weight > 0 && Number.isFinite(height) && height > 0
    ? (weight / Math.pow(height / 100, 2)).toFixed(1)
    : '';
};

const valueWithUnit = (value: unknown, unit: string): string =>
  value === null || value === undefined || value === '' ? '—' : `${esc(value)}${unit}`;

export const generateVitalsHistoryHTML = (
  vitals: any[],
  patient: any,
  attendance: any,
  hospital: any,
): string => {
  const rows = (Array.isArray(vitals) ? vitals : [])
    .slice()
    .sort((a, b) => new Date(a?.recordedAt || 0).getTime() - new Date(b?.recordedAt || 0).getTime())
    .map((v) => [
      esc(fmtDateTime(v?.recordedAt)),
      orDash(v?.bloodPressure),
      valueWithUnit(v?.temperature, ' °C'),
      valueWithUnit(v?.pulse, ' bpm'),
      valueWithUnit(v?.respiration, ' /min'),
      valueWithUnit(v?.spo2, ' %'),
      valueWithUnit(v?.weight, ' kg'),
      valueWithUnit(v?.height, ' cm'),
      valueWithUnit(v?.muac, ' cm'),
      orDash(bmiOf(v)),
      esc(recordedBy(v)),
    ]);

  const notes = (Array.isArray(vitals) ? vitals : [])
    .filter((v) => String(v?.notes || '').trim())
    .map((v) => `<div class="note"><b>${esc(fmtDateTime(v.recordedAt))} — ${esc(recordedBy(v))}:</b><br>${esc(v.notes).replace(/\\r?\\n/g, '<br>')}</div>`)
    .join('');

  const visitNo = attendance?.attendanceNumber || attendance?.visitNumber || '';
  const body = `
    ${docTitle('Vital signs history', { ref: visitNo, refLabel: 'Visit no.', date: new Date(), dateLabel: 'Printed' })}
    ${patientBanner(patient, [
      ['Visit date', orDash(fmtDateTime(attendance?.dateTime || attendance?.createdAt))],
      ['Department', orDash(attendance?.Department?.name || attendance?.department)],
      ['Attendance type', orDash(String(attendance?.attendanceType || '').replace(/_/g, ' '))],
      ['Recorded entries', String(rows.length)],
    ])}
    ${section('Recorded observations', table({
      head: ['Recorded at', 'BP (mmHg)', 'Temperature', 'Pulse', 'Respiration', 'SpO₂', 'Weight', 'Height', 'MUAC', 'BMI', 'Recorded by'],
      widths: ['15%', '8%', '8%', '7%', '8%', '6%', '7%', '7%', '7%', '6%', '21%'],
      rows,
      empty: 'No vital signs have been recorded for this visit.',
    }))}
    ${notes ? section('Clinical notes', notes) : ''}
  `;

  return pageShell({
    title: `Vitals history ${visitNo || patient?.folderNumber || ''}`,
    hospital: resolveHospital(hospital),
    body,
    footerRef: visitNo ? `Visit ${visitNo}` : undefined,
    pageSize: 'A4 landscape',
    printLabel: 'Print / Save as PDF',
  });
};
