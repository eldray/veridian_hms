export type Severity = 'high' | 'med' | 'low';

export interface ClaimMedicine { code: string; name?: string; qty: number | null; date?: string; prescription?: string }
export interface ClaimDiagnosis { name: string; icd: string; gdrg?: string }
export interface ClaimProcedure { code: string; name?: string; date?: string }
export interface ClaimInvestigation { code: string; name?: string; date?: string }

/** Neutral shape of one attendance / claim. Veridian builds it from an attendance; tests build it by hand. */
export interface ClaimInput {
  id?: string;
  type: 'OPD' | 'IPD';
  /** e.g. EAE, ANC */
  attendanceType?: string;
  sex?: 'M' | 'F' | '';
  /** Age in years at the service date (preferred) or compute with ageInYears(). */
  ageYears?: number | null;
  serviceDate?: string;
  principalGdrg?: string;
  diagnoses: ClaimDiagnosis[];
  medicines: ClaimMedicine[];
  procedures?: ClaimProcedure[];
  investigations?: ClaimInvestigation[];
  /** Optional GDRG / tariff code → name, used to recognise delivery and surgical claims. */
  gdrgNames?: Record<string, string>;
}

/** ClaimInput plus the context derived from it (see buildCase). */
export interface ClaimCase extends Required<Pick<ClaimInput, 'type' | 'diagnoses' | 'medicines'>> {
  id: string;
  attendanceType: string;
  sex: 'M' | 'F' | '';
  age: number | null;
  serviceDate: string;
  principalGdrg: string;
  procedures: ClaimProcedure[];
  investigations: ClaimInvestigation[];
  /** upper-cased diagnosis names plus context terms (surgery, delivery, trauma…) */
  dxu: string[];
  ctx: string;
  detention: boolean;
  procOrAdm: boolean;
  transfusion: boolean;
  pregnancyContext: boolean;
  has(re: RegExp): boolean;
}

export interface Finding {
  ruleId: string;
  category: string;
  severity: Severity;
  message: string;
  advice: string;
  /** indexes into medicines that the finding is about */
  lines?: number[];
}

export type AddFinding = (severity: Severity, message: string, advice: string, extra?: { lines?: number[] }) => void;

export interface RuleDef {
  id: string;
  category: string;
  title: string;
  run(c: ClaimCase, add: AddFinding): void;
}
