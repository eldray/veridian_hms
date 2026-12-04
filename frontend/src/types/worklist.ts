// types/worklist.ts - UPDATED

export interface PatientBasic {
  id: string;
  firstName: string;
  lastName: string;
  dateOfBirth: Date;
  gender: string;
  age?: number;
  phone?: string;
}

// Base interface for common worklist item fields
export interface BaseWorklistItem {
  id: string;
  patientId: string;
  attendanceId: string;
  // The visit number is what the desk reads alongside the folder: two attendances for the same
  // patient are different pieces of work, and the folder alone cannot tell them apart.
  attendanceNumber?: string;
  attendanceDateTime?: string | null;
  attendanceStatus?: string;
  queueRank?: number;
  patient: {
    name: string;
    age: number;
    gender: string;
    folderNumber: string;
    imageUrl?: string | null;
  };
  location?: {
    ward?: string;
    bed?: string;
  };
  waitTime: number;
  priority: 'routine' | 'urgent' | 'stat';
  status: string;
  encounterCategory: string;
}

// Vitals Worklist Item
export interface VitalsWorklistItem extends BaseWorklistItem {
  hasVitalsToday: boolean;
  vitalsRecordedAt?: string;
  /** When a nurse started taking vitals (the in-progress queue); null until then. */
  vitalsStartedAt?: string | null;
  lastVitals?: {
    bloodPressure?: string;
    temperature?: number;
    pulse?: number;
    respiration?: number;
    spo2?: number;
    recordedAt?: string;
  } | null;
  isAntenatal?: boolean;
  hasAbnormal?: boolean;
}

// Medical Worklist Item
export interface MedicalWorklistItem extends BaseWorklistItem {
  hasMedicalNotesToday: boolean;
  hasDiagnosis?: boolean;
  vitals?: any;
  reviewedAt?: string;
  reviewedBy?: string;
  complaints?: string;
}

// Item timestamps are exposed so queue rows can show and preserve the newest request ordering.
// Lab Worklist Item (Grouped by Patient)
export interface LabWorklistItem extends BaseWorklistItem {
  testCount: number;
  requestedCount: number;
  inProgressCount: number;
  completedCount: number;
  hasPendingTests: boolean;
  hasResults: boolean;
  oldestRequestedAt: Date;
  latestRequestedAt?: Date;
  testTypes?: string;
  nextTest?: {
    id: string;
    name: string;
    requestedAt: Date;
  } | null;
  completedTests?: Array<{
    id: string;
    name: string;
    completedAt: Date;
  }>;
}

// Pharmacy Worklist Item (Grouped by Patient)
export interface PharmacyWorklistItem extends BaseWorklistItem {
  prescriptionCount: number;
  prescribedCount: number;
  dispensedCount: number;
  hasPendingPrescriptions: boolean;
  hasBeenDispensed: boolean;
  oldestPrescribedAt: Date;
  newestPrescribedAt?: Date;
  nextMedication?: {
    id: string;
    name: string;
    dosage: string;
    frequency: string;
    duration: string;
  } | null;
  medications?: Array<{
    id: string;
    name: string;
    dosage: string;
    frequency: string;
    duration: string;
    status: string;
    prescribedAt: Date;
    dispensedAt?: Date;
  }>;
}

// Scans Worklist Item (Grouped by Patient)
export interface ScansWorklistItem extends BaseWorklistItem {
  scanCount: number;
  requestedCount: number;
  inProgressCount: number;
  completedCount: number;
  hasPendingScans: boolean;
  hasResults: boolean;
  oldestRequestedAt: Date;
  latestRequestedAt?: Date;
  scanTypes: string;
  nextScan?: {
    id: string;
    name: string;
    bodyPart?: string;
    requestedAt: Date;
  } | null;
}

// Theatre Worklist Item (Grouped by Patient)
export interface TheatreWorklistItem extends BaseWorklistItem {
  procedureCount: number;
  scheduledCount: number;
  inProgressCount: number;
  completedCount: number;
  hasPendingProcedures: boolean;
  hasBeenPerformed: boolean;
  earliestScheduledDate: Date | null;
  latestCreatedAt?: Date;
  procedureNames: string;
  nextProcedure?: {
    id: string;
    name: string;
    scheduledDate?: Date;
    status: string;
  } | null;
}

// Maternal Worklist Item
export interface MaternalWorklistItem extends BaseWorklistItem {
  visitType: 'antenatal' | 'delivery' | 'postnatal';
  hasBeenAttended: boolean;
  completedAt?: string;
  completedBy?: string;
  riskLevel?: 'low' | 'medium' | 'high';
  // Antenatal specific
  gestationalAge?: number;
  edd?: string;
  // Delivery specific
  deliveryDate?: string;
  deliveryType?: string;
  // Postnatal specific
  postnatalDay?: number;
  complaints?: string;
  latestVitals?: {
    bloodPressure?: string;
    temperature?: number;
    pulse?: number;
  };
}

// Union type for all worklist items
export type WorklistItem = 
  | VitalsWorklistItem 
  | MedicalWorklistItem 
  | LabWorklistItem 
  | PharmacyWorklistItem 
  | ScansWorklistItem 
  | TheatreWorklistItem 
  | MaternalWorklistItem
  | OutstandingWorklistItem;

// Department types - ADD 'maternal'
export type DepartmentType = 
  | 'vitals' 
  | 'medical' 
  | 'lab' 
  | 'pharmacy' 
  | 'scans' 
  | 'theatre'
  | 'maternal';

export interface WorklistResponse {
  success: boolean;
  data: WorklistItem[];
  count: number;
  timestamp: string;
}

// Response structures for each worklist type
export interface VitalsWorklistResponse {
  view?: WorklistView;
  buckets?: WorklistBuckets;
  total: number;
  pending: number;
  recent: number;
  data: VitalsWorklistItem[];
}

export interface MedicalWorklistResponse {
  view?: WorklistView;
  buckets?: WorklistBuckets;
  total: number;
  pending: number;
  reviewed: number;
  data: MedicalWorklistItem[];
}

export interface LabWorklistResponse {
  total: number;
  pending: number;
  completed: number;
  inProgress: number;
  data: LabWorklistItem[];
}

export interface PharmacyWorklistResponse {
  total: number;
  pending: number;
  dispensed: number;
  data: PharmacyWorklistItem[];
}

export interface ScansWorklistResponse {
  total: number;
  pending: number;
  completed: number;
  inProgress: number;
  data: ScansWorklistItem[];
}

export interface TheatreWorklistResponse {
  total: number;
  scheduled: number;
  inProgress: number;
  completed: number;
  data: TheatreWorklistItem[];
}

export interface MaternalWorklistResponse {
  view?: WorklistView;
  buckets?: WorklistBuckets;
  total: number;
  pending: number;
  recent: number;
  data: MaternalWorklistItem[];
}

export interface WorklistState {
  currentDepartment: DepartmentType | null;
  worklistItems: WorklistItem[];
  selectedItem: WorklistItem | null;
  isLoading: boolean;
  error: string | null;
  stats: {
    total: number;
    urgent: number;
    critical: number;
  };
  // Which queue an attendance-based department is showing, and the day range narrowing it.
  view: WorklistView;
  dateFrom: string;
  dateTo: string;
  buckets: WorklistBuckets;
  setDepartment: (department: DepartmentType) => void;
  fetchWorklist: (department: DepartmentType, options?: WorklistFetchOptions) => Promise<void>;
  setView: (view: WorklistView) => void;
  setDateRange: (range: { dateFrom?: string; dateTo?: string }) => void;
  selectItem: (item: WorklistItem | null) => void;
  clearSelection: () => void;
  refreshWorklist: () => void;
  reset: () => void;
}

/**
 * Shared service-work status views. Each department filters its own work items, not the parent attendance.
 */
export type WorklistView = 'pending' | 'in_progress' | 'completed';

/** Query parameters a queue accepts; an empty range means "the queue's own default window". */
export interface WorklistParams {
  view?: WorklistView;
  dateFrom?: string;
  dateTo?: string;
  /** Comma-separated attendance types, for a queue that only owns some of the visits. */
  attendanceType?: string;
}

/**
 * Per-request overrides for a page that keeps its own queue rules instead of the shared tab state.
 * Family Planning splits pending/recent from one visit list, so it pins the queue to open visits
 * and drops any date another page left on the store.
 */
export interface WorklistFetchOptions extends WorklistParams {
  silent?: boolean;
}

/** How a returned queue splits, matching the tab counts the panel shows. */
export interface WorklistBuckets {
  today: number;
  inpatients: number;
  overdue: number;
  closed: number;
}

export interface OutstandingInvestigation {
  kind: 'lab' | 'scan' | 'procedure';
  id: string;
  name: string;
  requestedAt: string | null;
  status: string;
}

export interface OutstandingWorklistItem extends BaseWorklistItem {
  closedAt?: string;
  outstanding: OutstandingInvestigation[];
  outstandingCount: number;
  labCount: number;
  scanCount: number;
  procedureCount: number;
}

export interface OutstandingWorklistResponse {
  view: WorklistView;
  total: number;
  pending: number;
  recent: number;
  buckets: WorklistBuckets;
  data: OutstandingWorklistItem[];
}