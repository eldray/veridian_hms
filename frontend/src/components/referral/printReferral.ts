// Opens the printable referral: the two-part form when the referral has structured content,
// the plain letter otherwise. Shared by the referrals list and the referral detail page.
import { generatePDF, openPrintWindow } from '../../utils/pdfGenerator';
import { getPatientName } from '../../utils/patient';
import { partHasContent } from './referralForm';

/** Returns true when the form (rather than the plain letter) was opened. Throws if printing fails. */
export function printReferral(referral: any, hospital: any): boolean {
  if (!referral?.id) throw new Error('Referral ID is missing');
  const structuredForm = referral.structuredForm ?? null;
  const hasStructured = partHasContent(structuredForm?.partI) || partHasContent(structuredForm?.partII);
  const html = generatePDF(hasStructured ? 'referralForm' : 'referral', {
    referral: {
      ...referral,
      referralNotes: referral.referralNotes || '',
      referredToFacility: referral.referredToFacility || '',
      referredToDoctor: referral.referredToDoctor || '',
      referredToDepartment: referral.referredToDepartment || '',
      referredFromFacility: referral.referredFromFacility || '',
      referredFromDoctor: referral.referredFromDoctor || '',
      structuredForm,
    },
    patient: { ...referral.patient, fullName: getPatientName(referral) },
  }, hospital);
  openPrintWindow(html, `Referral_${referral.referralNumber}`);
  return hasStructured;
}
