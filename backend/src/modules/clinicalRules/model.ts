import drug from './data/drugClasses.json';
import { ClaimCase, ClaimInput, ClaimMedicine } from './types';

export const DRUG = drug as unknown as Record<string, [string, string]>;
export const stem = (code: string) => String(code || '').toUpperCase().replace(/\s+/g, '').slice(0, 6);
export const form = (code: string) => String(code || '').toUpperCase().replace(/\s+/g, '').slice(6, 8);
export const dCls = (code: string): string => (DRUG[stem(code)] || [0, 'other'])[1] as string;
export const dName = (code: string): string => (DRUG[stem(code)] || [code])[0] as string;
export const FORMS: Record<string, string> = {
  TA: 'tablet', CA: 'capsule', SU: 'suspension', SY: 'syrup', IN: 'injection/infusion', ED: 'ear drops', ID: 'eye drops',
  EO: 'eye ointment', GE: 'gel', CR: 'cream', OI: 'ointment', LO: 'lotion', SP: 'spray', VP: 'pessary',
};
export const medLabel = (m: ClaimMedicine): string => m.name || `${dName(m.code)} ${FORMS[form(m.code)] || form(m.code)}`.trim();
export const isFluid = (code: string) => dCls(code) === 'ivfluid';
export const isIV = (code: string) => form(code) === 'IN' || isFluid(code);

export const TOPICAL_FORMS = ['GE', 'CR', 'OI', 'LO', 'SP', 'EO', 'ID', 'ED', 'SH', 'PA'];
const GASTRO_RISK_STEMS = ['DICLOF', 'CELECO', 'IBUPRO', 'NAPROX', 'INDOME', 'PIROXI', 'MELOXI', 'KETORO', 'ETORIC', 'MEFACI', 'ASPIRI', 'PREDNI', 'DEXAME', 'HYDROC', 'BETAME'];
export const ERAD_STEMS = ['AMOXIC', 'COAMOX', 'CLARIT', 'METRON'];

export const ageInYears = (dob?: string, on?: string): number | null => {
  if (!dob || !on) return null;
  const a = new Date(dob).getTime(), b = new Date(on).getTime();
  if (isNaN(a) || isNaN(b)) return null;
  return (b - a) / 31557600000;
};

const nm = (c: Record<string, string> | undefined, g: string) => String((c && c[String(g || '').toUpperCase()]) || '');

/** Builds the derived context the rules read. Mirrors the vetting tool's claim parser. */
export function buildCase(input: ClaimInput): ClaimCase {
  const diagnoses = input.diagnoses || [];
  const medicines = input.medicines || [];
  const procedures = input.procedures || [];
  const investigations = input.investigations || [];
  const sex = input.sex || '';
  const att = (input.attendanceType || '').toUpperCase();
  const pg = String(input.principalGdrg || '').toUpperCase();
  const dxu0 = diagnoses.map((d) => String(d.name || '').toUpperCase());

  const pregnancyContext = att === 'ANC' || (sex === 'F' && (
    diagnoses.some((d) => /^(O0[0-9]|O[1-9][0-9])(?:\.|$)/i.test(String(d.icd || '').trim())) ||
    dxu0.some((n) => /PREGNAN|CYESIS|ANTENATAL|\bANC\b|GRAVID|GESTATION|PREGNANCY TEST|LABOU?R|PUERPER|POST-?NATAL|POST-?PARTUM|ABORTION|MISCARRIAGE|ECTOPIC|HYPEREMESIS|ECLAMP|PRE-?ECLAMP|FETAL|\bEDD\b|WEEKS OF GESTATION/.test(n))
  ));

  const codes = [pg, ...diagnoses.map((d) => d.gdrg || ''), ...procedures.map((p) => p.code)].filter(Boolean).map((g) => String(g).toUpperCase());
  const names = codes.map((g) => nm(input.gdrgNames, g).toUpperCase());
  const deliv = codes.some((g) => /^OBGY(08|29|30|31|32|34|38|40)/.test(g)) || names.some((n) => /DELIVERY|CAESAREAN|CESAREAN|PUERPER/.test(n));
  const surg = deliv || names.some((n) => /ECTOMY|OTOMY|OSTOMY|PLASTY|REPAIR|EXCISION|LAPAROSCOPY|SECTION|REMOVAL|INCISION|SURGER|AMPUTATION|FIXATION|REDUCTION|CURETTAGE|EVACUATION|LAPAROTOMY|SUTURE|DRAINAGE|BIOPSY|OPERATI/.test(n));
  const preg = pregnancyContext || (sex === 'F' && (deliv || dxu0.some((n) => /FERTIL|OBSTETRIC/.test(n))));
  const surgeryTxt = 'POST-OP SURGERY ACUTE PAIN WOUND';
  let ctx = (deliv ? 'DELIVERY CAESAREAN SECTION PREGNANCY PUERPERIUM POST-OP SURGERY ACUTE PAIN NEWBORN EYE PROPHYLAXIS' : (surg || procedures.length) ? surgeryTxt : '')
    + (preg && !deliv ? ' PREGNANCY FERTILITY ANTENATAL' : '') + (preg && deliv ? ' FERTILITY ANTENATAL' : '');
  if (sex === 'F' && dxu0.some((n) => /FETAL DEATH|\bIUFD\b|STILLBIRTH|CERVICAL TEAR|PERINEAL TEAR|VAGINAL TEAR|EPISIOTOMY|POSTPARTUM|POST-PARTUM|\bPPH\b|RETAINED PLACENTA|RETAINED PRODUCTS|PROLONGED LABOUR|OBSTRUCTED LABOUR|PREMATURE RUPTURE|\bPROM\b|CHORIOAMNION|ABORTION|MISCARRIAGE/.test(n))) {
    ctx += ' DELIVERY PUERPERIUM POST-OP SURGERY ACUTE PAIN WOUND';
  }
  if (dxu0.some((n) => /ROAD TRAFFIC|\bRTA\b|FRACTURE|LACERAT|CRUSH|GUNSHOT|ASSAULT|ANIMAL BITE|SNAKE ?BITE|OPEN WOUND|BURN/.test(n))) ctx += ' WOUND ACUTE PAIN';
  ctx = ctx.trim();
  const dxu = ctx ? [...dxu0, ctx] : dxu0.slice();

  const TRX = /TRANSFUS|PACKED (RED )?CELL|WHOLE BLOOD|\bPRBC\b|BLOOD (UNIT|PRODUCT)|CROSS-?MATCH/i;
  const transfusion = diagnoses.some((d) => TRX.test(d.name || '') || TRX.test(nm(input.gdrgNames, d.gdrg || '')))
    || procedures.some((p) => TRX.test(p.name || '') || TRX.test(nm(input.gdrgNames, p.code)));
  if (transfusion) dxu.push('BLOOD TRANSFUSION');

  const detention = codes.some((g) => g.startsWith('ZOOM'));
  const procOrAdm = input.type === 'IPD' || detention || procedures.length > 0 || (!!pg && !/^OPDC/i.test(pg));

  return {
    id: input.id || '', type: input.type, attendanceType: att, sex,
    age: input.ageYears ?? null, serviceDate: input.serviceDate || '', principalGdrg: pg,
    diagnoses, medicines, procedures, investigations,
    dxu, ctx, detention, procOrAdm, transfusion, pregnancyContext,
    has: (re: RegExp) => dxu.some((n) => re.test(n)),
  };
}

export const fmtDx = (c: ClaimCase) => c.diagnoses.map((d) => d.name).join(', ') || 'none';
export const maternity = (c: ClaimCase) => c.has(/LABOU?R|DELIVER|CAESAREAN|CESAREAN|PUERPER|POST-?PARTUM|PARTURI/);
export const gastroRiskDrug = (c: ClaimCase) =>
  c.medicines.some((m) => GASTRO_RISK_STEMS.includes(stem(m.code)) && !TOPICAL_FORMS.includes(form(m.code)));
export const eradRegimen = (c: ClaimCase): boolean => {
  if (!c.medicines.some((m) => dCls(m.code) === 'ppi')) return false;
  const kinds = new Set(c.medicines
    .filter((m) => ERAD_STEMS.includes(stem(m.code)) && !TOPICAL_FORMS.includes(form(m.code)))
    .map((m) => { const t = stem(m.code); return t === 'COAMOX' ? 'AMOXIC' : t; }));
  return kinds.size >= 2 && c.has(/PEPTIC|GASTRITIS|ULCER|DYSPEP|HELICOBACTER|PYLORI|DUODEN/);
};
