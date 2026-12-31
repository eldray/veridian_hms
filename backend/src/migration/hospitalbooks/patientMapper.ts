import { LegacyRow, buildLookup, dateOf, field, isImplausibleDate, num, text, withoutBinary } from './legacyRow';
import { resolveLegacyActorId } from './legacyActor';

export const NHIS_PAYMENT_MODE_ID = '2'; // confirmed from the legacy views: Payment_Mode_ID = 2 is the NHIS card

export type LegacyLookups = {
  maritalStatus: Map<string, string>;
  occupation: Map<string, string>;
  education: Map<string, string>;
  bloodGroup: Map<string, string>;
  title: Map<string, string>;
  patientStatus: Map<string, string>;
  paymentMode: Map<string, string>;
  relation: Map<string, string>;
};

export function buildLookups(tables: Record<string, LegacyRow[]>): LegacyLookups {
  const t = (name: string) => tables[name] ?? [];
  return {
    maritalStatus: buildLookup(t('Marital_Status'), ['Marital_Status_ID'], ['Description', 'Name']),
    occupation: buildLookup(t('Occupation'), ['Occupation_ID'], ['Description', 'Name']),
    education: buildLookup(t('Education_Level'), ['Education_Level_ID'], ['Description', 'Name']),
    bloodGroup: buildLookup(t('Blood_Groups'), ['Blood_Group_ID'], ['Description', 'Name']),
    title: buildLookup(t('Titles'), ['Title_ID'], ['Description', 'Name']),
    patientStatus: buildLookup(t('Patient_Status'), ['Status_ID'], ['Description', 'Name']),
    paymentMode: buildLookup(t('Payment_Modes'), ['Payment_Mode_ID'], ['Description', 'Shortname']),
    relation: buildLookup(t('Relations'), ['Relation_ID'], ['Description', 'Name']),
  };
}

export type MappedPatient = {
  folderNumber: string;
  surname: string;
  otherNames: string;
  gender: 'male' | 'female' | 'other';
  dateOfBirth: Date;
  contact: string;
  address: string;
  phoneNumber: string | null;
  maritalStatus: string | null;
  paymentMode: 'cash' | 'nhis';
  nhisNumber: string | null;
  nhisExpiryDate: Date | null;
  nhisActive: boolean;
  insuranceDetails: Record<string, unknown> | null;
  registeredAt: Date;
  registeredBy: string;
  additionalInfo: Record<string, unknown>;
};

export type PatientMapResult = {
  data: MappedPatient | null;
  /** Aggregate-friendly issue codes (no personal data) */
  issues: string[];
};

const PLACEHOLDER_MOBILE = '0240000000'; // forced by the legacy insert trigger when no 10 digit number was given
const FALLBACK_DOB = new Date('1900-01-01T00:00:00.000Z');

function isAutoCashCard(card: LegacyRow): boolean {
  const cardNo = text(field(card, 'Card_No')) ?? '';
  const modeId = text(field(card, 'Payment_Mode_ID'));
  const end = dateOf(field(card, 'End_Dt'));
  return modeId === '1' && /CASH/i.test(cardNo) && end !== null && end.getUTCFullYear() > new Date().getUTCFullYear() + 50;
}

export function mapPatient(
  row: LegacyRow,
  context: { cards: LegacyRow[]; otherInfo: LegacyRow | null; lookups: LegacyLookups; now: Date; folderNumber?: string; legacyUsers?: Map<string, string>; systemUserId?: string },
): PatientMapResult {
  const issues: string[] = [];
  const { cards, otherInfo, lookups, now } = context;

  const folderNumber = context.folderNumber ?? text(field(row, 'Folder_No'));
  if (!folderNumber) return { data: null, issues: ['missing_folder_number'] };

  const first = text(field(row, 'First_Name'));
  const middle = text(field(row, 'Middle_Name'));
  const last = text(field(row, 'Last_Name'));
  if (!last) issues.push('missing_surname');
  if (!first) issues.push('missing_first_name');

  const genderCode = (text(field(row, 'Gender_ID')) ?? '').toUpperCase();
  const gender = genderCode === 'M' ? 'male' : genderCode === 'F' ? 'female' : 'other';
  if (gender === 'other') issues.push('unusual_gender');

  let dateOfBirth = dateOf(field(row, 'Birth_Dt'));
  const legacyBirthDt = text(field(row, 'Birth_Dt'));
  if (!dateOfBirth) {
    issues.push('missing_birth_date');
    dateOfBirth = FALLBACK_DOB;
  } else if (isImplausibleDate(dateOfBirth, now)) {
    issues.push('implausible_birth_date');
    dateOfBirth = FALLBACK_DOB;
  }

  const mobile = text(field(row, 'Mobile_No'));
  const placeholderMobile = mobile === PLACEHOLDER_MOBILE;
  if (placeholderMobile) issues.push('placeholder_mobile');
  if (!mobile) issues.push('missing_mobile');
  const phoneNumber = mobile && !placeholderMobile ? mobile : null;

  const addressLine = text(field(row, 'address'));
  const location = text(field(row, 'location'));
  if (!addressLine && !location) issues.push('missing_address');
  const address = [addressLine, location].filter(Boolean).join(', ');

  // Cards: the legacy insert trigger creates a CASH card for every patient; only NHIS cards carry an insurance identity.
  const sortedCards = [...cards].sort((a, b) => (num(field(b, 'Card_ID')) ?? 0) - (num(field(a, 'Card_ID')) ?? 0));
  const nhisCards = sortedCards.filter(card => text(field(card, 'Payment_Mode_ID')) === NHIS_PAYMENT_MODE_ID);
  const latestNhis = nhisCards[0] ?? null;
  const nhisNumber = latestNhis ? text(field(latestNhis, 'Card_No')) : null;
  const nhisExpiry = latestNhis ? dateOf(field(latestNhis, 'End_Dt')) : null;
  const nhisActive = Boolean(nhisNumber && nhisExpiry && nhisExpiry.getTime() >= now.getTime());
  if (latestNhis && !nhisActive) issues.push('nhis_card_expired');
  const otherInsurance = sortedCards.filter(card => {
    const mode = text(field(card, 'Payment_Mode_ID'));
    return mode !== NHIS_PAYMENT_MODE_ID && !isAutoCashCard(card);
  });
  if (otherInsurance.length) issues.push('other_card_types');

  const registeredAt = dateOf(field(row, 'Create_Dt')) ?? dateOf(field(row, 'Enroll_Dt')) ?? now;
  const registeredBy = context.legacyUsers?.size
    ? resolveLegacyActorId(row, context.legacyUsers, context.systemUserId ?? 'legacy-import')
    : text(field(row, 'Create_by', 'Create_By')) ?? 'legacy-import';

  const cardSummary = sortedCards.map(card => ({
    cardId: text(field(card, 'Card_ID')),
    paymentModeId: text(field(card, 'Payment_Mode_ID')),
    paymentMode: lookups.paymentMode.get(text(field(card, 'Payment_Mode_ID')) ?? '') ?? null,
    cardNo: text(field(card, 'Card_No')),
    startDt: text(field(card, 'Start_Dt')),
    endDt: text(field(card, 'End_Dt')),
    statusId: text(field(card, 'Status_ID')),
    autoCreatedCashCard: isAutoCashCard(card),
  }));

  const info = otherInfo ?? {};
  const maritalId = text(field(info, 'Marital_Status_ID'));
  const maritalStatus = maritalId ? lookups.maritalStatus.get(maritalId) ?? null : null;
  const titleId = text(field(row, 'Title_ID'));
  const statusId = text(field(row, 'Status_ID'));

  const legacy = {
    source: 'hospitalbooks',
    patientId: text(field(row, 'Patient_ID')),
    guid: text(field(row, 'Guid')),
    branchId: text(field(row, 'Branch_ID')),
    title: titleId ? lookups.title.get(titleId) ?? null : null,
    status: statusId ? lookups.patientStatus.get(statusId) ?? null : null,
    enrolDt: text(field(row, 'Enroll_Dt')),
    createDt: text(field(row, 'Create_Dt')),
    createBy: text(field(row, 'Create_by', 'Create_By')),
    birthDt: legacyBirthDt,
    ageAtImport: num(field(row, 'Age')),
    mobileNo: mobile,
    remarks: text(field(row, 'Remarks')),
    address: addressLine,
    location,
    storedBalance: text(field(row, 'Balance')), // balances are imported in the billing phase from PatientAccountTable
    photo: 'kept in archive only',
    otherInfo: otherInfo
      ? {
          occupation: lookups.occupation.get(text(field(info, 'Occupation_ID')) ?? '') ?? null,
          education: lookups.education.get(text(field(info, 'Education_Level_ID')) ?? '') ?? null,
          bloodGroup: lookups.bloodGroup.get(text(field(info, 'Blood_Group_ID')) ?? '') ?? null,
          email: text(field(info, 'Email')),
          homePhone: text(field(info, 'Home_Phone')),
          officePhone: text(field(info, 'Office_Phone')),
          nextOfKin: text(field(info, 'Next_Of_Kin')),
          nextOfKinPhone: text(field(info, 'Next_Of_Kin_Phone')),
          address: text(field(info, 'Address')),
          street: text(field(info, 'Street')),
          province: text(field(info, 'Province')),
          state: text(field(info, 'State')),
        }
      : null,
    cards: cardSummary,
    sourceRow: withoutBinary(row),
  };

  return {
    data: {
      folderNumber,
      surname: last ?? '',
      otherNames: [first, middle].filter(Boolean).join(' '),
      gender,
      dateOfBirth,
      contact: phoneNumber ?? '',
      address,
      phoneNumber,
      maritalStatus,
      paymentMode: nhisNumber ? 'nhis' : 'cash',
      nhisNumber,
      nhisExpiryDate: nhisExpiry,
      nhisActive,
      insuranceDetails: nhisNumber
        ? { scheme: 'NHIS', memberNumber: nhisNumber, expiry: nhisExpiry?.toISOString() ?? null, active: nhisActive, source: 'legacy NHIS card' }
        : null,
      registeredAt,
      registeredBy,
      additionalInfo: { legacy },
    },
    issues,
  };
}
