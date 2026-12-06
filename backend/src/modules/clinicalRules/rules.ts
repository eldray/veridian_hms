// Clinical rules ported from the claims vetting tool (v5.40). Each rule inspects one ClaimCase and
// reports findings. Severities follow the tool: 'low' = documentation prompt, 'med' = review,
// 'high' = must be resolved. Rules never edit data; they only report.
import { ICD_EXPECT, ICD_OK, RX, PEDS_ONLY, ADULT_ONLY } from './patterns';
import { ClaimCase, RuleDef } from './types';
import {
  ERAD_STEMS, TOPICAL_FORMS, dCls, eradRegimen, fmtDx, form, gastroRiskDrug, isIV, maternity, medLabel, stem,
} from './model';

const labels = (c: ClaimCase, ms: ClaimCase['medicines']) => ms.map((m) => medLabel(m)).join(', ');
const idx = (c: ClaimCase, ms: ClaimCase['medicines']) => ms.map((m) => c.medicines.indexOf(m));
const NON_SYSTEMIC = ['ED', 'ID', 'EO'];

export const RULES: RuleDef[] = [
  {
    id: 'abx-dx', category: 'INAPPROPRIATE PRESCRIPTION', title: 'Antibiotic without a bacterial diagnosis',
    run(c, add) {
      let sys = c.medicines.filter((m) => dCls(m.code) === 'abx' && !NON_SYSTEMIC.includes(form(m.code)) && stem(m.code) !== 'COAMOX');
      if (eradRegimen(c)) sys = sys.filter((m) => !ERAD_STEMS.includes(stem(m.code)));
      if (!sys.length || !c.diagnoses.length) return;
      if (c.has(RX.abxOk) || maternity(c)) return;
      const gastro = c.has(/GASTRITIS|GERD|REFLUX|PEPTIC|DYSPEP/);
      const bronchitis = c.has(/BRONCHITIS/);
      const msg = bronchitis
        ? `${labels(c, sys)} prescribed with ${fmtDx(c)}. Acute bronchitis is commonly viral; the recorded diagnoses alone do not establish a bacterial indication. Review the clinical findings, severity, duration and any documented suspicion of bacterial complication.`
        : `${labels(c, sys)} prescribed for: ${fmtDx(c)}. ${gastro ? 'No H. pylori or other bacterial indication is documented.' : 'No bacterial indication is evident from the recorded diagnoses alone.'}`;
      const fix = bronchitis
        ? 'Clinical review required: check the notes and prescriber’s assessment before deciding. Do not add a bacterial diagnosis just to justify the prescription. If a bacterial complication was genuinely diagnosed, ensure it is accurately documented; otherwise review whether the antibiotic is necessary.'
        : 'Review the documented indication and clinical notes. Do not add a diagnosis retrospectively just to justify the medicine. If no valid indication exists, review whether the antibiotic is necessary.';
      add(bronchitis ? 'low' : 'med', msg, fix, { lines: idx(c, sys) });
    },
  },
  {
    id: 'amox-dx', category: 'INAPPROPRIATE PRESCRIPTION', title: 'Amoxicillin / co-amoxiclav without a matching diagnosis',
    run(c, add) {
      const ms = c.medicines.filter((m) => stem(m.code) === 'AMOXIC' && !NON_SYSTEMIC.includes(form(m.code)));
      if (!ms.length || !c.diagnoses.length) return;
      if (!c.has(RX.abxOk)) return;
      if (c.has(RX.amoxOk) || maternity(c) || eradRegimen(c)) return;
      add('low', `${labels(c, ms)} prescribed for: ${fmtDx(c)}. The diagnosis list alone does not establish the indication.`,
        'Clinical review only: check the notes, examination and prescriber’s indication. Do not add a diagnosis retrospectively solely to justify the medicine.', { lines: idx(c, ms) });
    },
  },
  {
    id: 'hp-ppi', category: 'UNCLEAR DIAGNOSIS', title: 'H. pylori treated without a peptic ulcer / gastritis diagnosis',
    run(c, add) {
      if (!c.has(/HELICOBACTER|PYLORI/)) return;
      const ms = c.medicines.filter((m) => ['ppi', 'antacid'].includes(dCls(m.code)));
      if (c.medicines.some((m) => ERAD_STEMS.includes(stem(m.code)) && !TOPICAL_FORMS.includes(form(m.code)))) return;
      if (!ms.length || c.has(/PEPTIC|GASTRITIS|ULCER|DYSPEP|GERD|REFLUX|DUODEN|OESOPHAG|ESOPHAG/)) return;
      add('med', `${labels(c, ms)} given with H. pylori infection, but no peptic ulcer or gastritis is recorded (diagnoses: ${fmtDx(c)}).`,
        'Add the diagnosis the acid suppression treats (e.g. peptic ulcer disease K27.9 or gastritis K29.7), if it is documented.');
    },
  },
  {
    id: 'fluclox-dx', category: 'TREATMENT TO DIAGNOSIS MISMATCH', title: 'Flucloxacillin without a skin / soft-tissue diagnosis',
    run(c, add) {
      const ms = c.medicines.filter((m) => dCls(m.code) === 'fluclox');
      if (!ms.length || !c.diagnoses.length || c.has(RX.fluOk)) return;
      add(c.has(RX.abxOk) ? 'med' : 'high', `Flucloxacillin prescribed for: ${fmtDx(c)}.`,
        'Clinical review only: check the notes for the suspected organism, site and severity (cellulitis, impetigo, infected wounds or other staphylococcal infection). Do not add a diagnosis based on the drug name alone.', { lines: idx(c, ms) });
    },
  },
  {
    id: 'malaria-drug', category: 'TREATMENT TO DIAGNOSIS MISMATCH', title: 'Antimalarial without a malaria diagnosis',
    run(c, add) {
      const ms = c.medicines.filter((m) => dCls(m.code) === 'malaria');
      if (!ms.length || !c.diagnoses.length || c.has(/MALARIA/)) return;
      add('med', `${labels(c, ms)} prescribed for: ${fmtDx(c)}.`,
        'Clinical review only: check the malaria test result, clinical assessment and treatment record. Do not add malaria retrospectively; query the prescriber if the indication is unclear.', { lines: idx(c, ms) });
    },
  },
  {
    id: 'cough-dx', category: 'TREATMENT TO DIAGNOSIS MISMATCH', title: 'Cough linctus without a respiratory diagnosis',
    run(c, add) {
      const ms = c.medicines.filter((m) => dCls(m.code) === 'cough');
      if (!ms.length || !c.diagnoses.length || c.has(RX.cough)) return;
      add('low', `${labels(c, ms)} prescribed for: ${fmtDx(c)}.`,
        'Documentation prompt only: cough mixtures and mucolytics may be used for symptoms not separately coded. Check the notes for cough, sputum or respiratory symptoms.', { lines: idx(c, ms) });
    },
  },
  {
    id: 'antifungal-dx', category: 'TREATMENT TO DIAGNOSIS MISMATCH', title: 'Antifungal / pessary without matching diagnosis',
    run(c, add) {
      if (!c.diagnoses.length) return;
      const bad = c.medicines.filter((m) => dCls(m.code) === 'antifungal' && !(form(m.code) === 'VP' ? c.has(RX.vag) : c.has(RX.fung)));
      if (!bad.length) return;
      add(bad.some((m) => form(m.code) === 'VP') ? 'med' : 'low', `${labels(c, bad)} prescribed for: ${fmtDx(c)}.`,
        'Clinical review only: confirm the site and suspected fungal condition (vaginal candidiasis, oral thrush, dermatophyte infection) from the notes.', { lines: idx(c, bad) });
    },
  },
  {
    id: 'gi-dx', category: 'TREATMENT TO DIAGNOSIS MISMATCH', title: 'Antacid / PPI without a GI diagnosis',
    run(c, add) {
      const ms = c.medicines.filter((m) => ['ppi', 'antacid'].includes(dCls(m.code)));
      if (!ms.length || !c.diagnoses.length || c.has(RX.gi)) return;
      if (gastroRiskDrug(c) && ms.every((m) => dCls(m.code) === 'ppi')) return;
      add('low', `${labels(c, ms)} prescribed for: ${fmtDx(c)}.`,
        'Documentation prompt only: check for dyspepsia, reflux, ulcer symptoms, gastroprotection or a documented treatment plan.', { lines: idx(c, ms) });
    },
  },
  {
    id: 'misc-dx', category: 'TREATMENT TO DIAGNOSIS MISMATCH', title: 'Other drug / diagnosis mismatches',
    run(c, add) {
      if (!c.diagnoses.length) return;
      const out: Array<[ClaimCase['medicines'][number], 'low' | 'med', string, string]> = [];
      c.medicines.forEach((m) => {
        const k = dCls(m.code), f = form(m.code);
        if (k === 'anthelm' && !c.has(RX.helm)) out.push([m, 'low', 'Albendazole', 'helminthiasis']);
        if (k === 'htn' && !c.has(RX.htn)) out.push([m, 'low', medLabel(m), 'hypertension / cardiac']);
        if (k === 'dm' && !c.has(RX.dm)) out.push([m, 'low', medLabel(m), 'diabetes']);
        if (k === 'diuretic' && !c.has(RX.diur) && !c.transfusion) out.push([m, 'low', medLabel(m), 'heart failure, oedema, kidney or liver disease, hypertension, or a blood transfusion']);
        if (k === 'topabx' || (k === 'abx' && NON_SYSTEMIC.includes(f))) {
          const eye = c.dxu.filter((n) => RX.earEye.test(n));
          if (!maternity(c) && (!eye.length || eye.every((n) => /ALLERG/.test(n)))) out.push([m, 'med', `${medLabel(m)} (${f})`, 'eye / ear infection']);
        }
      });
      if (!out.length) return;
      add(out.some((o) => o[1] === 'med') ? 'med' : 'low', `${out.map((o) => `${o[2]} needs ${o[3]}`).join('; ')}. Diagnoses: ${fmtDx(c)}.`,
        'Review the clinical notes and confirm the indication. Add a diagnosis only if it is documented; do not remove the medicine solely because the diagnosis keywords do not match.', { lines: out.map((o) => c.medicines.indexOf(o[0])) });
    },
  },
  {
    id: 'qty-zero', category: 'OVERSUPPLY OF MEDICINES', title: 'Medicine with zero or missing quantity',
    run(c, add) {
      const z = c.medicines.filter((m) => !(Number(m.qty) > 0));
      if (!z.length) return;
      add('high', `${z.map((m) => `${medLabel(m)} has quantity ${m.qty === null || m.qty === undefined || isNaN(Number(m.qty)) ? 'blank' : m.qty}`).join('; ')}.`,
        'Enter the quantity dispensed, or remove the line if nothing was dispensed.', { lines: idx(c, z) });
    },
  },
  {
    id: 'dup-med', category: 'POSSIBLE DUPLICATE MEDICINE LINES', title: 'Same medicine code entered more than once on the same date',
    run(c, add) {
      const seen: Record<string, ClaimCase['medicines']> = {};
      c.medicines.forEach((m) => { const k = `${m.code}|${m.date || ''}`; (seen[k] = seen[k] || []).push(m); });
      Object.values(seen).filter((a) => a.length > 1 && !(c.procOrAdm && isIV(a[0].code))).forEach((a) => {
        const same = a.every((m) => m.qty === a[0].qty && m.prescription === a[0].prescription);
        add('med', `${medLabel(a[0])} (${a[0].code}) appears ${a.length} times${a[0].date ? ` on ${a[0].date}` : ''}${same ? ' with identical prescription and quantity' : ''}. This may be a duplicate, but separate administrations may be legitimate.`,
          'Compare the medicine code, formulation, route, dose, quantity and medication chart. Remove a line only when the record confirms it is a duplicate.', { lines: idx(c, a) });
      });
    },
  },
  {
    id: 'age-drug', category: 'AGE TREATMENT MISMATCH', title: 'Medicine does not suit the patient age',
    run(c, add) {
      if (c.age === null) return;
      const a = c.age;
      const out: Array<[ClaimCase['medicines'][number], string]> = [];
      c.medicines.forEach((m) => {
        const code = String(m.code || '').toUpperCase();
        if (PEDS_ONLY.has(code) && a >= 12) out.push([m, `${medLabel(m)} (${m.code}) is a paediatric form given to a ${Math.floor(a)}-year-old`]);
        else if (ADULT_ONLY.has(stem(code)) && a < 12) out.push([m, `${medLabel(m)} is an adult drug given to a ${a < 2 ? `${Math.round(a * 12)}-month` : `${Math.floor(a)}-year`}-old`]);
      });
      if (!out.length) return;
      add('med', `${out.map((o) => o[1]).join('; ')}.`,
        'Review prompt only: verify the date of birth, weight where relevant, dose, indication and formulation. A paediatric liquid or adult-labelled medicine is not automatically inappropriate solely because of the patient’s age.', { lines: out.map((o) => c.medicines.indexOf(o[0])) });
    },
  },
  {
    id: 'no-dx', category: 'UNCLEAR DIAGNOSIS', title: 'Claim has no diagnosis',
    run(c, add) {
      if (!c.diagnoses.length && !c.procedures.length) add(c.medicines.length ? 'high' : 'med', 'No diagnosis recorded.', 'Enter the diagnosis and ICD-10 before submitting.');
    },
  },
  {
    id: 'vague-dx', category: 'UNCLEAR DIAGNOSIS', title: 'Vague diagnosis',
    run(c, add) {
      const v = c.diagnoses.filter((d) => RX.vague.test(String(d.name || '').trim().toUpperCase()));
      if (v.length) add('med', `Non-specific diagnosis: ${v.map((d) => d.name || '(blank)').join(', ')}.`, 'Replace with the specific condition (e.g. pharyngitis, sinusitis, bronchitis).');
    },
  },
  {
    id: 'icd-format', category: 'UNCLEAR DIAGNOSIS', title: 'ICD-10 code missing or malformed',
    run(c, add) {
      const bad = c.diagnoses.filter((d) => !ICD_OK.test(String(d.icd || '').trim()));
      if (bad.length) add('med', `ICD-10 problem: ${bad.map((d) => `"${d.icd || '(blank)'}" for ${d.name}`).join('; ')}.`, 'Enter a valid ICD-10 code (WHO ICD-10, e.g. B50.9).');
    },
  },
  {
    id: 'icd-mismatch', category: 'UNCLEAR DIAGNOSIS', title: 'ICD-10 does not match diagnosis',
    run(c, add) {
      const out: string[] = [];
      c.diagnoses.forEach((d) => {
        const icd = String(d.icd || '').trim();
        if (!ICD_OK.test(icd)) return;
        const n = String(d.name || '').toUpperCase();
        const hit = (ICD_EXPECT as Array<[RegExp, RegExp]>).find(([r]) => r.test(n));
        if (hit && !hit[1].test(icd)) out.push(`${d.name} coded ${icd}`);
      });
      if (out.length) add('med', `Diagnosis/ICD mismatch: ${out.join('; ')}.`, 'Correct whichever is wrong.');
    },
  },
  {
    id: 'dup-dx', category: 'DATA QUALITY', title: 'Same diagnosis listed twice',
    run(c, add) {
      const s = new Set<string>();
      c.diagnoses.map((d) => String(d.name || '').toUpperCase()).forEach((n) => { if (s.has(n)) add('low', `Diagnosis repeated: ${n}.`, 'Delete the repeated diagnosis.'); s.add(n); });
    },
  },
  {
    id: 'inj-opd', category: 'CLINICAL / TARIFF REVIEW', title: 'IV or injection on OPD: verify service setting',
    run(c, add) {
      if (c.type !== 'OPD' || c.principalGdrg.startsWith('ZOOM') || c.detention || c.procOrAdm) return;
      const ms = c.medicines.filter((m) => isIV(m.code));
      if (!ms.length) return;
      add('low', `${labels(c, ms)} appears on an ordinary OPD attendance${c.principalGdrg ? ` (${c.principalGdrg})` : ''}.`,
        'Verify the actual route, setting and observation record. An IV/injection alone does not justify detention (ZOOM02), and this prompt does not mean the medicine should be removed.', { lines: idx(c, ms) });
    },
  },
  {
    id: 'zoom-iv', category: 'CLINICAL / TARIFF REVIEW', title: 'ZOOM02 detention: verify treatment documentation',
    run(c, add) {
      if (!/^ZOOM02[AC]?$/.test(c.principalGdrg)) return;
      if (!c.medicines.some((m) => isIV(m.code))) add('low', `${c.principalGdrg} has no IV/injection medicine line${c.medicines.length ? ` (${c.medicines.length} other medicine line(s) recorded)` : ''}.`,
        'Check the observation chart, treatment notes and actual duration. NHIA v22 does not make an IV/injection mandatory for every ZOOM02 claim; do not change the tariff solely because none is recorded.');
    },
  },
];
