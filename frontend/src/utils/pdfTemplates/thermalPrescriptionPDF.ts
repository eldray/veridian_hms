// src/utils/pdfTemplates/thermalPrescriptionPDF.ts
// Prescription slip for a POS receipt printer.
//
// Reading order: facility -> PRESCRIPTION -> reference (Rx no., date, visit, prescriber) -> patient ->
// allergy alert -> diagnosis -> Rx: numbered medicines (name + quantity, then directions) -> signatures -> barcode.
import { esc, orDash, multiline, fmtDateTime, ageText, sexText, patientName, allergyLine, diagnosesOf, clinicianOf } from './printKit';
import {
  resolveHospital, slipHeader, slipTitle, section, gap, centre, row, field, alertBox, signLine, slipFooter, slipShell,
  getThermalWidth,
} from './thermalKit';

/** Accepts one medication or many; both the single and the combined prescription print on this slip. */
export const generateThermalPrescriptionHTML = (
  medications: any | any[],
  patient: any,
  attendance: any,
  hospital: any,
  prescriberName?: string,
  paperWidth?: number,
): string => {
  const h = resolveHospital(hospital);
  const width = getThermalWidth(paperWidth);
  const meds: any[] = Array.isArray(medications) ? medications : medications ? [medications] : [];

  const first = meds[0] || {};
  const prescriber = clinicianOf(first, 'prescribedBy', 'User_Medication_prescribedByIdToUser', 'prescriber');
  const prescriberLabel = prescriber.name || prescriberName || '';
  const visitNo = attendance?.attendanceNumber || '';
  const issued = meds.map((m) => m?.prescribedAt || m?.createdAt).filter(Boolean).sort()[0] || attendance?.dateTime || new Date().toISOString();
  const rxNo = meds.length === 1 && first?.id ? `RX-${visitNo || 'NA'}-${String(first.id).slice(-6).toUpperCase()}` : `RX-${visitNo || 'NA'}`;

  const allergies = allergyLine(patient);
  const dx = diagnosesOf(attendance);
  const weight = patient?.weight || attendance?.weight || '';

  // Each medicine: "1. NAME STRENGTH  [Qty 21]", then dose / frequency / duration / route, then any note.
  const medsHtml = meds.length
    ? meds.map((m, index) => {
        const name = m?.name || m?.medicationName || m?.description || 'Medicine';
        const strength = m?.strength || m?.concentration || '';
        const dose = m?.dosage || m?.dose || '';
        const frequency = m?.frequency || '';
        const duration = m?.duration ? `for ${m.duration}` : '';
        const route = m?.route || '';
        const instructions = m?.instructions || '';
        const quantity = m?.quantity != null && m.quantity !== '' ? `Qty ${m.quantity}` : '';
        const directions = [dose, frequency, duration, route].filter(Boolean).join(' · ');
        return `<div class="rx">
          <div class="rx-head"><span class="rx-n">${index + 1}.</span><span class="rx-name">${esc(name)}${strength ? ` ${esc(strength)}` : ''}</span>${quantity ? `<span class="rx-qty">${esc(quantity)}</span>` : ''}</div>
          <div class="rx-dir">${esc(directions || 'As directed')}</div>
          ${instructions ? `<div class="rx-note">${multiline(instructions)}</div>` : ''}
        </div>`;
      }).join('')
    : centre('No medicines', 'sm');

  // The visit number is what a pharmacy scans to open the record; fall back to the Rx number.
  const barcodeCode = visitNo || rxNo;

  const body = `
    ${slipHeader(h)}
    ${slipTitle('Prescription')}
    ${row('Rx no.', esc(rxNo))}
    ${row('Date', esc(fmtDateTime(issued)))}
    ${visitNo ? row('Visit no.', esc(visitNo)) : ''}
    ${prescriberLabel ? row('Prescriber', esc(prescriberLabel)) : ''}
    ${section('Patient')}
    ${field('Name', esc(patientName(patient)))}
    ${row('Folder no.', orDash(patient?.folderNumber))}
    ${row('Age / Sex', `${esc(ageText(patient, issued))} / ${sexText(patient)}`)}
    ${weight ? row('Weight', `${esc(weight)} kg`) : ''}
    ${patient?.nhisNumber ? row('NHIS no.', esc(patient.nhisNumber)) : ''}
    ${allergies ? alertBox(esc(allergies), 'Allergy alert') : `${gap()}${centre('Allergies: none recorded', 'sm')}`}
    ${dx.length ? `${section('Diagnosis')}${dx.map((d) => `<div>• ${esc(d.name)}</div>`).join('')}` : ''}
    <div class="rxhead"><span class="mark">Rx</span><span class="line"></span></div>
    ${medsHtml}
    ${meds.length ? `<div class="rule solid"></div>${row('Items prescribed', String(meds.length))}` : ''}
    ${signLine("Prescriber's signature")}
    ${prescriber.regNo ? centre(`Reg. no. ${esc(prescriber.regNo)}`, 'sm') : ''}
    ${signLine('Dispensed by / date')}
    ${slipFooter(['Take as directed. Finish the course.', 'Valid 30 days from issue date.'], new Date(), { barcode: { code: String(barcodeCode), caption: visitNo ? `Visit ${visitNo}` : undefined }, width })}
  `;
  return slipShell({ title: `Prescription ${rxNo}`, body, width, printLabel: 'Print prescription' });
};