// src/pages/FamilyPlanningEntry.tsx
// Family-planning service entry. Laid out like Antenatal and Medical Entries: page header, patient
// visit banner, allergy / history panel, vitals strip, then the form beside a client-history column.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, Baby, BadgeCheck, Calendar, CheckCircle, ClipboardList, Heart, History, Info,
  Pill, Save, ShieldCheck, Stethoscope, UserX,
} from 'lucide-react';
import { formatDate } from '../utils/dateFormat';
import { confirmDialog } from '../context/ConfirmDialog';
import { useToast } from '../store/toastStore';
import { useFamilyPlanningStore } from '../store/familyPlanningStore';
import { useAttendanceStore } from '../store/attendanceStore';
import { usePatientStore } from '../store/patientStore';
import { useSmartBack } from '../utils/useSmartBack';
import { getLatestVitalsRecord } from '../utils/latestVitals';
import { getPatientName, getPatientFolderNumber } from '../utils/patient';
import { PatientVisitHeader } from '../components/ui/PatientVisitHeader';
import { PatientAttendanceSelector } from '../components/vitals/PatientAttendanceSelector';
import { AllergyBanner } from '../components/patients/AllergyBanner';
import { VitalsStrip } from '../components/medical-entries/VitalsStrip';
import { Badge, Button, Card, Field, INPUT, PageHeader, SELECT, Tabs, cn, type BadgeTone } from '../components/ui';
import {
  CATEGORY_LABELS, CATEGORY_ORDER, COMMON_SIDE_EFFECTS, FOLLOW_UP_CHIPS, FP_METHODS, MEC_OPTIONS,
  METHOD_CATEGORY_OF, METHOD_GUIDE, METHOD_LABELS, addToDate, buildGuidance, followUpStatus,
  toDateInput, validateServiceForm, type Hint,
} from '../utils/familyPlanningMethods';

// ── Form state ───────────────────────────────────────────────────────────

interface FormState {
  serviceDate: string;
  method: string;
  methodCategory: string;
  counsellingGiven: boolean;
  informedConsent: boolean;
  medicalEligibilityCategory: string;
  sideEffects: string;
  contraindications: string;
  nextFollowUpDate: string;
  isPostpartum: boolean;
  isPostAbortion: boolean;
  postpartumWeeks: string;
  postpartumDeliveryRecordId: string;
  postnatalRecordId: string;
  postAbortionRecordId: string;
  notes: string;
}

const emptyForm = (): FormState => ({
  serviceDate: toDateInput(new Date()),
  method: '',
  methodCategory: '',
  counsellingGiven: true,
  informedConsent: false,
  medicalEligibilityCategory: '',
  sideEffects: '',
  contraindications: '',
  nextFollowUpDate: '',
  isPostpartum: false,
  isPostAbortion: false,
  postpartumWeeks: '',
  postpartumDeliveryRecordId: '',
  postnatalRecordId: '',
  postAbortionRecordId: '',
  notes: '',
});

const fromService = (s: any): FormState => ({
  serviceDate: s.serviceDate?.split('T')[0] || toDateInput(new Date()),
  method: s.method || '',
  methodCategory: s.methodCategory || '',
  counsellingGiven: s.counsellingGiven ?? true,
  informedConsent: s.informedConsent ?? false,
  medicalEligibilityCategory: s.medicalEligibilityCategory != null ? String(s.medicalEligibilityCategory) : '',
  sideEffects: s.sideEffects || '',
  contraindications: s.contraindications || '',
  nextFollowUpDate: s.nextFollowUpDate?.split('T')[0] || '',
  isPostpartum: !!s.isPostpartum,
  isPostAbortion: !!s.isPostAbortion,
  postpartumWeeks: s.postpartumWeeks != null ? String(s.postpartumWeeks) : '',
  postpartumDeliveryRecordId: s.postpartumDeliveryRecordId || '',
  postnatalRecordId: s.postnatalRecordId || '',
  postAbortionRecordId: s.postAbortionRecordId || '',
  notes: s.notes || '',
});

const CATEGORY_TONES: Record<string, BadgeTone> = {
  modern_short_acting: 'cyan',
  modern_long_acting: 'purple',
  permanent: 'red',
  traditional: 'orange',
  emergency: 'yellow',
};

const PAYMENT_LABELS: Record<string, string> = {
  nhis: 'NHIS', private_insurance: 'PRIVATE INS.', corporate: 'CORPORATE', cash: 'CASH',
};

const HINT_STYLES: Record<Hint['tone'], { box: string; icon: React.ReactNode }> = {
  info: {
    box: 'bg-[var(--icon-cyan-bg)] text-[var(--text-primary)] border-[var(--border-color)]',
    icon: <Info className="h-3.5 w-3.5 shrink-0 text-[var(--icon-cyan-text)]" />,
  },
  warning: {
    box: 'bg-[var(--icon-orange-bg)] text-[var(--text-primary)] border-[var(--border-color)]',
    icon: <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--icon-orange-text)]" />,
  },
  danger: {
    box: 'bg-[var(--icon-red-bg)] text-[var(--text-primary)] border-[var(--border-color)]',
    icon: <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--icon-red-text)]" />,
  },
};

// ── Small building blocks ────────────────────────────────────────────────

const ToggleCard: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  icon: React.ElementType;
  label: string;
  description?: string;
  required?: boolean;
  invalid?: boolean;
  className?: string;
}> = ({ checked, onChange, icon: Icon, label, description, required, invalid, className }) => (
  <label
    className={cn(
      'flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-3 transition-all',
      checked
        ? 'border-[var(--icon-purple-text)] bg-[var(--icon-purple-bg)]'
        : invalid
          ? 'border-[var(--icon-red-text)] bg-[var(--bg-card)]'
          : 'border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--icon-purple-text)]',
      className,
    )}
  >
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="mt-0.5 h-4 w-4 rounded border-[var(--border-color)] text-[var(--icon-purple-text)] focus:ring-[var(--icon-purple-text)]"
    />
    <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', checked ? 'text-[var(--icon-purple-text)]' : 'text-[var(--text-tertiary)]')} />
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-semibold text-[var(--text-primary)]">
        {label}
        {required && <span className="text-[var(--icon-red-text)]"> *</span>}
      </span>
      {description && <span className="mt-0.5 block text-[11px] leading-snug text-[var(--text-tertiary)]">{description}</span>}
    </span>
  </label>
);

const SnapshotRow: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex items-start justify-between gap-3 py-2 text-xs">
    <span className="shrink-0 text-[var(--text-tertiary)]">{label}</span>
    <span className="min-w-0 text-right font-semibold text-[var(--text-primary)]">{children}</span>
  </div>
);

// ── Page ─────────────────────────────────────────────────────────────────

export default function FamilyPlanningEntryPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const goBack = useSmartBack('/dashboard/family-planning');
  const { success, error: toastError } = useToast();
  const { createService, updateService, getServiceById, getClientDetails } = useFamilyPlanningStore();
  const { getAttendance, getAttendances, getVitalsByAttendance, attendances: allAttendances } = useAttendanceStore();
  const { patients, loadPatients } = usePatientStore();

  // The queue and register hand over the visit in router state; the ids are also kept in the URL so a
  // refresh (or a shared link) lands back on the same client instead of an empty page.
  const state = (location.state || {}) as any;
  const serviceIdParam: string = searchParams.get('serviceId') || state.existingService?.id || '';
  const [existingService, setExistingService] = useState<any>(state.existingService || null);
  const [resolving, setResolving] = useState(false);
  // Client and visit are chosen with the shared selector (as on Antenatal, Vitals, Lab...). They start from the
  // URL, then the queue's router state, so a refresh keeps the latest choice.
  const [selectedPatientId, setSelectedPatientId] = useState<string>(searchParams.get('patientId') || state.patientId || '');
  const [selectedAttendanceId, setSelectedAttendanceId] = useState<string>(searchParams.get('attendanceId') || state.attendanceId || '');
  const [pickedPatient, setPickedPatient] = useState<any>(null);
  const patientId = selectedPatientId;
  const attendanceId = selectedAttendanceId;

  const [attendance, setAttendance] = useState<any>(null);
  const [vitals, setVitals] = useState<any>(null);
  const [details, setDetails] = useState<any>(null);
  const [loadingContext, setLoadingContext] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [activeCategory, setActiveCategory] = useState<string>(CATEGORY_ORDER[0]);
  const initialForm = useRef<string>(JSON.stringify(emptyForm()));

  // Keep the ids in the address bar.
  useEffect(() => {
    const next = new URLSearchParams();
    if (attendanceId) next.set('attendanceId', attendanceId);
    if (patientId) next.set('patientId', patientId);
    if (serviceIdParam) next.set('serviceId', serviceIdParam);
    if (next.toString() !== searchParams.toString()) {
      setSearchParams(next, { replace: true, state: location.state });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attendanceId, patientId, serviceIdParam]);

  // The register for the selector, and the chosen client's visits for its visit list.
  useEffect(() => { loadPatients(); }, []);
  useEffect(() => {
    if (selectedPatientId) getAttendances({ patientId: selectedPatientId }).catch(() => { /* the selector shows "No visits found" */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPatientId]);

  // A record opened by link brings its own client and visit.
  useEffect(() => {
    if (!existingService) return;
    setSelectedPatientId(existingService.patientId || '');
    setSelectedAttendanceId(existingService.attendanceId || '');
  }, [existingService?.id]);

  // Reopened by link: fetch the record being edited.
  useEffect(() => {
    if (existingService || !serviceIdParam) return;
    let live = true;
    setResolving(true);
    getServiceById(serviceIdParam)
      .then((record) => { if (live && record) setExistingService(record); })
      .catch(() => { /* the empty state below explains what to do */ })
      .finally(() => { if (live) setResolving(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviceIdParam]);

  // Visit and vitals (same sources Antenatal reads).
  useEffect(() => {
    if (!attendanceId) { setAttendance(null); setVitals(null); return; }
    let live = true;
    getAttendance(attendanceId).then((a) => { if (live) setAttendance(a); }).catch(() => { if (live) setAttendance(null); });
    getVitalsByAttendance(attendanceId)
      .then((list) => {
        if (!live) return;
        const rows = Array.isArray(list) ? list : [];
        setVitals(getLatestVitalsRecord(rows));
      })
      .catch(() => { if (live) setVitals(null); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attendanceId]);

  // The client's family-planning history and the maternal events a service can be linked to.
  useEffect(() => {
    if (!patientId) { setDetails(null); return; }
    let live = true;
    setLoadingContext(true);
    getClientDetails(patientId)
      .then((d) => { if (live) setDetails(d || null); })
      .catch(() => { if (live) setDetails(null); })
      .finally(() => { if (live) setLoadingContext(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);

  // Load the form from the record being edited, or start a blank one.
  useEffect(() => {
    const next = existingService ? fromService(existingService) : emptyForm();
    setForm(next);
    initialForm.current = JSON.stringify(next);
    if (next.methodCategory) setActiveCategory(next.methodCategory);
  }, [existingService?.id]);

  const dirty = JSON.stringify(form) !== initialForm.current;
  const isEditing = !!existingService;

  const listedPatient = useMemo(
    () => patients.find((p: any) => (p._id || p.id) === patientId) || null,
    [patients, patientId],
  );
  const patient = useMemo(() => ({
    ...(details?.patient || {}),
    ...(listedPatient || {}),
    ...(pickedPatient && (pickedPatient._id || pickedPatient.id) === patientId ? pickedPatient : {}),
    ...(state.patientId === patientId ? (state.patient || {}) : {}),
    ...(existingService?.patient || {}),
    ...(attendance?.Patient || attendance?.patient || {}),
  }), [details?.patient, listedPatient, pickedPatient, patientId, state.patient, state.patientId, existingService?.patient, attendance]);
  // Visits the client can be seen under (the server refuses a cancelled one).
  const patientAttendances = useMemo(
    () => (allAttendances || []).filter((a: any) => a.patientId === patientId && a.status !== 'cancelled'),
    [allAttendances, patientId],
  );
  const patientName = getPatientName(patient);

  const maternalEvents = details?.maternalEvents || { deliveries: [], postnatalRecords: [], abortions: [] };
  const history: any[] = details?.fpHistory || [];
  // What came before this record: when editing, only the services up to and excluding the one being edited.
  const priorServices = useMemo(() => {
    if (!existingService) return history;
    const cutoff = new Date(existingService.serviceDate).getTime();
    return history.filter((h) => h.id !== existingService.id && new Date(h.serviceDate).getTime() <= cutoff);
  }, [history, existingService]);
  const lastService = priorServices[0] || null;
  const isNewAcceptor = existingService ? !!existingService.isNewAcceptor : priorServices.length === 0;

  const guide = form.method ? METHOD_GUIDE[form.method] : undefined;
  const suggestedFollowUp = guide?.followUp && form.serviceDate
    ? toDateInput(addToDate(new Date(`${form.serviceDate}T00:00:00`), guide.followUp))
    : '';
  const hints = useMemo(() => buildGuidance({
    method: form.method,
    serviceDate: form.serviceDate,
    isPostpartum: form.isPostpartum,
    postpartumWeeks: form.postpartumWeeks,
    bloodPressure: vitals?.bloodPressure,
    lastService,
    nextFollowUp: isEditing ? null : details?.nextFollowUp,
  }), [form.method, form.serviceDate, form.isPostpartum, form.postpartumWeeks, vitals?.bloodPressure, lastService, details?.nextFollowUp, isEditing]);

  const problems = validateServiceForm({
    method: form.method,
    serviceDate: form.serviceDate,
    informedConsent: form.informedConsent,
    isEditing,
    hasVisit: !!attendanceId,
    isPostpartum: form.isPostpartum,
    postpartumWeeks: form.postpartumWeeks,
    nextFollowUpDate: form.nextFollowUpDate,
  });
  const consentMissing = !form.informedConsent && !isEditing;
  const canSave = problems.length === 0 && !saving;

  // ── Handlers ──

  const setField = <K extends keyof FormState>(field: K, value: FormState[K]) => {
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      if (field === 'isPostpartum') {
        if (value) { next.isPostAbortion = false; next.postAbortionRecordId = ''; }
        else { next.postpartumDeliveryRecordId = ''; next.postnatalRecordId = ''; next.postpartumWeeks = ''; }
      }
      if (field === 'isPostAbortion') {
        if (value) { next.isPostpartum = false; next.postpartumDeliveryRecordId = ''; next.postnatalRecordId = ''; next.postpartumWeeks = ''; }
        else next.postAbortionRecordId = '';
      }
      return next;
    });
  };

  const pickMethod = (value: string) => {
    setForm((prev) => ({ ...prev, method: value, methodCategory: METHOD_CATEGORY_OF[value] || '' }));
  };

  const addSideEffect = (label: string) => {
    setForm((prev) => {
      const parts = prev.sideEffects.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.some((p) => p.toLowerCase() === label.toLowerCase())) return prev;
      return { ...prev, sideEffects: [...parts, label].join(', ') };
    });
  };

  const setFollowUp = (offset: Parameters<typeof addToDate>[1]) => {
    const base = form.serviceDate ? new Date(`${form.serviceDate}T00:00:00`) : new Date();
    setField('nextFollowUpDate', toDateInput(addToDate(base, offset)));
  };

  const resetForm = () => {
    const blank = emptyForm();
    setForm(blank);
    initialForm.current = JSON.stringify(blank);
    setActiveCategory(CATEGORY_ORDER[0]);
  };
  // Consent, method and notes belong to one client: never carry them across to the next.
  const handlePatientSelect = (id: string) => {
    if (id !== selectedPatientId) {
      setSelectedAttendanceId('');
      setDetails(null);
      setAttendance(null);
      setVitals(null);
      setPickedPatient(null);
      resetForm();
    }
    setSelectedPatientId(id);
  };
  const handleClearSelection = () => {
    setSelectedPatientId('');
    setSelectedAttendanceId('');
    setPickedPatient(null);
    resetForm();
  };

  const leave = async () => {
    if (dirty && !(await confirmDialog({
      title: 'Discard changes?',
      message: 'This family planning record has changes that have not been saved.',
      confirmText: 'Discard',
    }))) return;
    goBack();
  };

  const submit = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      // On an edit, blank fields are sent as null so they can be cleared; a new record just omits them.
      const blank = isEditing ? null : undefined;
      const weeks = form.isPostpartum && form.postpartumWeeks !== '' ? parseInt(form.postpartumWeeks, 10) : blank;
      const data: any = {
        serviceDate: new Date(form.serviceDate).toISOString(),
        method: form.method,
        methodCategory: form.methodCategory,
        counsellingGiven: form.counsellingGiven,
        informedConsent: form.informedConsent,
        medicalEligibilityCategory: form.medicalEligibilityCategory ? Number(form.medicalEligibilityCategory) : blank,
        sideEffects: form.sideEffects.trim() || blank,
        contraindications: form.contraindications.trim() || blank,
        nextFollowUpDate: form.nextFollowUpDate ? new Date(form.nextFollowUpDate).toISOString() : blank,
        isPostpartum: form.isPostpartum,
        isPostAbortion: form.isPostAbortion,
        postpartumWeeks: weeks,
        postpartumDeliveryRecordId: form.isPostpartum ? (form.postpartumDeliveryRecordId || null) : null,
        postnatalRecordId: form.isPostpartum ? (form.postnatalRecordId || null) : null,
        postAbortionRecordId: form.isPostAbortion ? (form.postAbortionRecordId || null) : null,
        notes: form.notes.trim() || blank,
      };
      if (isEditing) {
        await updateService(existingService.id, data);
        success('Updated', 'Family planning record updated');
      } else {
        await createService({ patientId, ...(attendanceId ? { attendanceId } : {}), ...data });
        success('Recorded', 'Family planning service recorded');
      }
      initialForm.current = JSON.stringify(form); // so leaving after a save is not treated as discarding
      navigate('/dashboard/family-planning', { state: { activeTab: 'register' }, replace: true });
    } catch (err: any) {
      toastError('Could not save', err?.message || 'The family planning record was not saved');
    } finally {
      setSaving(false);
    }
  };

  // ── No client chosen / still resolving ──

  if (resolving && !existingService) {
    return (
      <div className="space-y-3 p-3 sm:space-y-4 sm:p-4 lg:space-y-6 lg:p-6">
        <PageHeader title="Family Planning" subtitle="Loading the record" icon={ShieldCheck} accent="purple" backTo="/dashboard/family-planning" />
        <Card>
          <div className="flex items-center justify-center gap-3 py-10 text-sm text-[var(--text-secondary)]">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--icon-purple-text)] border-t-transparent" />
            Loading the record…
          </div>
        </Card>
      </div>
    );
  }

  // ── Derived display values ──

  const current = history[0] || null; // what the client is on now, edit or not
  const currentFollowUp = followUpStatus(details?.nextFollowUp);
  const historyList = history.slice(0, 5);
  const medicalHistories = patient?.medicalHistories || [];
  const surgicalHistories = patient?.surgicalHistories || [];
  const showHistoryPanel = medicalHistories.length > 0 || surgicalHistories.length > 0 || patient?.additionalInfo?.bloodType;
  const paymentLabel = PAYMENT_LABELS[attendance?.paymentMode] || (attendance?.paymentMode ? String(attendance.paymentMode).toUpperCase() : null);
  const headerFields = [
    ...(paymentLabel ? [{ label: 'Payment', value: paymentLabel }] : []),
    ...(typeof attendance?.outstandingBalance === 'number'
      ? [{ label: 'Balance', value: `GHS ${attendance.outstandingBalance.toFixed(2)}` }]
      : []),
  ];

  const sectionCard = 'bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)]';

  // The form needs a client and a visit (an existing record already has both).
  const showForm = !!patientId && (isEditing || !!attendanceId);
  // A visit that already has a service recorded: offer to open it instead of adding a second one.
  const serviceForThisVisit = !isEditing && attendanceId ? history.find((h: any) => h.attendanceId === attendanceId) : null;

  return (
    <div className="space-y-3 p-3 sm:space-y-4 sm:p-4 lg:space-y-6 lg:p-6">
      <PageHeader
        title="Family Planning"
        subtitle={isEditing ? 'Edit service record' : 'Record a family planning service'}
        meta={showForm ? `${patientName} · ${getPatientFolderNumber(patient) || '—'}` : undefined}
        icon={ShieldCheck}
        accent="purple"
        onBack={leave}
        actions={showForm ? (
          <>
            <Button variant="secondary" onClick={leave}>Cancel</Button>
            <Button variant="primary" icon={Save} disabled={!canSave} onClick={submit}>
              {saving ? 'Saving…' : isEditing ? 'Update record' : 'Save record'}
            </Button>
          </>
        ) : undefined}
      />

      {/* Client and visit are chosen with the shared selector, as on Antenatal, Vitals, Lab and the other entry pages */}
      {!isEditing && (
        <PatientAttendanceSelector
          patients={patients}
          attendances={patientAttendances}
          selectedPatientId={selectedPatientId}
          selectedAttendanceId={selectedAttendanceId}
          onPatientSelect={handlePatientSelect}
          onPatientRecordSelect={setPickedPatient}
          onAttendanceSelect={setSelectedAttendanceId}
          onClearSelection={handleClearSelection}
        />
      )}

      {!patientId && !isEditing && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--border-color)] bg-[var(--icon-purple-bg)] px-4 py-3">
          <UserX className="h-5 w-5 shrink-0 text-[var(--icon-purple-text)]" />
          <p className="min-w-0 flex-1 text-sm text-[var(--text-secondary)]">
            <span className="font-semibold text-[var(--text-primary)]">Select a client</span> with the search above to record a family planning service.
          </p>
          <Button variant="secondary" onClick={() => navigate('/dashboard/family-planning')}>Waiting list</Button>
        </div>
      )}

      {!!patientId && !attendanceId && !isEditing && (
        <div className="flex items-center gap-3 rounded-xl border border-[var(--border-color)] bg-[var(--icon-yellow-bg)] px-4 py-3">
          <Calendar className="h-5 w-5 shrink-0 text-[var(--icon-yellow-text)]" />
          <p className="text-sm text-[var(--text-secondary)]">
            <span className="font-semibold text-[var(--text-primary)]">Select a visit</span> for {patientName} to record a service.
            {patientAttendances.length === 0 && (
              <span className="ml-1 font-medium text-[var(--icon-red-text)]">No open visits found. Register an attendance first.</span>
            )}
          </p>
        </div>
      )}

      {showForm && (
      <>
      {/* Patient banner — the same shared card Antenatal and Medical Entries use */}
      <PatientVisitHeader
        patient={patient}
        attendance={attendance || (existingService ? { dateTime: existingService.serviceDate } : null)}
        icon={ShieldCheck}
        accent="purple"
        fields={headerFields}
      />

      {/* Allergies and history, directly under the banner */}
      <div
        className="flex flex-wrap items-stretch gap-2 bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] px-5 py-4"
        style={{ boxShadow: 'var(--shadow-sm)' }}
      >
        <AllergyBanner
          patientId={patientId}
          allergies={patient?.allergies ?? attendance?.Patient?.allergies ?? undefined}
          allergyReviewStatus={attendance?.allergyReviewStatus}
          className="min-w-0 flex-1 basis-[320px]"
        />
        {showHistoryPanel && (
          <div className="min-w-0 flex-1 basis-[320px] rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] px-4 py-3">
            <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <AlertTriangle className="h-3.5 w-3.5 text-[var(--icon-yellow-text)]" />
              Medical history
            </h3>
            <div className="flex flex-wrap gap-2">
              {patient?.additionalInfo?.bloodType && (
                <span className="rounded-md bg-[var(--bg-card)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
                  Blood type: <strong className="text-[var(--text-primary)]">{patient.additionalInfo.bloodType}</strong>
                </span>
              )}
              {medicalHistories.map((h: any) => (
                <span key={h.id || h.condition} className="rounded-md bg-[var(--bg-card)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
                  Condition: <strong className="text-[var(--text-primary)]">{h.condition}</strong>
                </span>
              ))}
              {surgicalHistories.map((h: any) => (
                <span key={h.id || h.procedure} className="rounded-md bg-[var(--bg-card)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
                  Surgery: <strong className="text-[var(--text-primary)]">{h.procedure}</strong>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Vitals: blood pressure in particular informs which methods are suitable */}
      {attendanceId && <VitalsStrip vitals={vitals} />}

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        {/* ── Client history column (first on small screens, so it is read before choosing) ── */}
        <aside className="order-first w-full space-y-4 lg:order-last lg:sticky lg:top-20 lg:w-72 lg:shrink-0 xl:w-80">
          <Card title="Client family planning" icon={History} accent="purple" description={loadingContext ? 'Loading…' : undefined}>
            {current ? (
              <div className="divide-y divide-[var(--border-color)] -my-2">
                <SnapshotRow label={isEditing ? 'Latest method' : 'Current method'}>
                  <span className="block">{METHOD_LABELS[current.method] || current.method}</span>
                  <Badge tone={CATEGORY_TONES[current.methodCategory] ?? 'blue'} size="sm">
                    {CATEGORY_LABELS[current.methodCategory] || '—'}
                  </Badge>
                </SnapshotRow>
                <SnapshotRow label="Last visit">{formatDate(current.serviceDate)}</SnapshotRow>
                <SnapshotRow label="Visits on record">{details?.totalVisits ?? history.length}</SnapshotRow>
                <SnapshotRow label="Next follow-up">
                  {details?.nextFollowUp ? (
                    <>
                      <span className="block">{formatDate(details.nextFollowUp)}</span>
                      {currentFollowUp && <Badge tone={currentFollowUp.tone} size="sm" dot>{currentFollowUp.label}</Badge>}
                    </>
                  ) : '—'}
                </SnapshotRow>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2 py-4 text-center">
                <BadgeCheck className="h-6 w-6 text-[var(--icon-purple-text)] opacity-60" />
                <p className="text-xs font-semibold text-[var(--text-primary)]">First family planning visit</p>
                <p className="text-[11px] text-[var(--text-tertiary)]">
                  {loadingContext ? 'Checking the client’s history…' : 'No earlier services on record. She will be counted as a new acceptor.'}
                </p>
              </div>
            )}

            {historyList.length > 1 && (
              <div className="mt-4 border-t border-[var(--border-color)] pt-3">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)]">Earlier services</p>
                <ol className="space-y-2">
                  {historyList.slice(1).map((h) => (
                    <li key={h.id} className="flex items-start justify-between gap-2 text-[11px]">
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-[var(--text-primary)]">{METHOD_LABELS[h.method] || h.method}</span>
                        {h.sideEffects && <span className="block truncate text-[var(--text-tertiary)]">Side effects: {h.sideEffects}</span>}
                      </span>
                      <span className="shrink-0 text-[var(--text-tertiary)]">{formatDate(h.serviceDate)}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </Card>

          {hints.length > 0 && (
            <Card title="Guidance" icon={Info} accent="orange" description="Advisory only. Use clinical judgement and local protocol.">
              <ul className="space-y-2">
                {hints.map((hint, i) => (
                  <li key={i} className={cn('flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed', HINT_STYLES[hint.tone].box)}>
                    <span className="mt-0.5">{HINT_STYLES[hint.tone].icon}</span>
                    <span>{hint.text}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </aside>

        {/* ── Form ── */}
        <div className="min-w-0 flex-1 space-y-4">
          {serviceForThisVisit && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--border-color)] bg-[var(--icon-orange-bg)] px-4 py-3">
              <AlertTriangle className="h-5 w-5 shrink-0 text-[var(--icon-orange-text)]" />
              <p className="min-w-0 flex-1 text-sm text-[var(--text-secondary)]">
                <span className="font-semibold text-[var(--text-primary)]">A service is already recorded for this visit</span>
                {' '}({METHOD_LABELS[serviceForThisVisit.method] || serviceForThisVisit.method}, {formatDate(serviceForThisVisit.serviceDate)}).
                Open it to make a correction, or continue to add another.
              </p>
              <Button variant="secondary" onClick={() => navigate(`/dashboard/family-planning/entry?serviceId=${serviceForThisVisit.id}`)}>
                Open record
              </Button>
            </div>
          )}
          <Card
            title="Method"
            icon={Pill}
            accent="purple"
            actions={form.method ? (
              <Badge tone={CATEGORY_TONES[form.methodCategory] ?? 'blue'} size="sm">
                {METHOD_LABELS[form.method]}
              </Badge>
            ) : undefined}
          >
            <Tabs
              tabs={CATEGORY_ORDER.map((key) => ({ key, label: CATEGORY_LABELS[key] }))}
              active={activeCategory as (typeof CATEGORY_ORDER)[number]}
              onChange={(key) => setActiveCategory(key)}
              accent="purple"
              size="sm"
              aria-label="Method categories"
            />
            <div role="radiogroup" aria-label="Family planning method" className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {(FP_METHODS[activeCategory] || []).map((m) => {
                const selected = form.method === m.value;
                const Icon = m.icon || Pill;
                return (
                  <button
                    key={m.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => pickMethod(m.value)}
                    className={cn(
                      'flex items-start gap-3 rounded-xl border p-3 text-left transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--icon-purple-text)]',
                      selected
                        ? 'border-[var(--icon-purple-text)] bg-[var(--icon-purple-bg)]'
                        : 'border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--icon-purple-text)]',
                    )}
                  >
                    <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                      selected ? 'bg-[var(--bg-card)] text-[var(--icon-purple-text)]' : 'bg-[var(--bg-main)] text-[var(--text-tertiary)]')}>
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold leading-snug text-[var(--text-primary)]">{m.label}</span>
                      <span className="mt-0.5 block text-[11px] text-[var(--text-tertiary)]">{METHOD_GUIDE[m.value]?.schedule}</span>
                    </span>
                    {selected && <CheckCircle className="h-4 w-4 shrink-0 text-[var(--icon-purple-text)]" />}
                  </button>
                );
              })}
            </div>
            {form.method && METHOD_CATEGORY_OF[form.method] !== activeCategory && (
              <p className="mt-3 text-[11px] text-[var(--text-tertiary)]">
                Selected: {METHOD_LABELS[form.method]} ({CATEGORY_LABELS[METHOD_CATEGORY_OF[form.method]]}).
              </p>
            )}
          </Card>

          <Card title="Visit details" icon={Calendar} accent="purple">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Service date" required hint="Cannot be in the future.">
                <input
                  type="date"
                  value={form.serviceDate}
                  max={toDateInput(new Date())}
                  onChange={(e) => setField('serviceDate', e.target.value)}
                  className={cn(INPUT, 'w-full')}
                />
              </Field>
              <Field label="Acceptor status" hint="Worked out from the client’s dated history, so monthly returns stay consistent.">
                <div className="flex h-[38px] items-center">
                  <Badge tone={isNewAcceptor ? 'green' : 'blue'} dot>
                    {isNewAcceptor ? 'New acceptor' : 'Continuing client'}
                  </Badge>
                </div>
              </Field>
              <Field label="WHO medical eligibility" hint="Optional. Category 3 or 4 needs a note below.">
                <select
                  value={form.medicalEligibilityCategory}
                  onChange={(e) => setField('medicalEligibilityCategory', e.target.value)}
                  className={cn(SELECT, 'w-full')}
                >
                  <option value="">Not assessed</option>
                  {MEC_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </Field>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <ToggleCard
                checked={form.counsellingGiven}
                onChange={(v) => setField('counsellingGiven', v)}
                icon={Info}
                label="Counselling given"
                description="Method options, benefits, side effects and what to do if there is a problem."
              />
              <ToggleCard
                checked={form.informedConsent}
                onChange={(v) => setField('informedConsent', v)}
                icon={ShieldCheck}
                label="Informed consent"
                required={!isEditing}
                invalid={consentMissing}
                description={consentMissing
                  ? 'Required before a new record can be saved.'
                  : 'The client agreed to this method after counselling.'}
              />
            </div>
          </Card>

          <Card title="Postpartum and post-abortion" icon={Baby} accent="purple" description="Only if this service follows a delivery or an abortion.">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <ToggleCard checked={form.isPostpartum} onChange={(v) => setField('isPostpartum', v)} icon={Baby} label="Postpartum" />
              <ToggleCard checked={form.isPostAbortion} onChange={(v) => setField('isPostAbortion', v)} icon={Heart} label="Post-abortion" />
            </div>

            {form.isPostpartum && (
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Linked delivery" hint="Choose a delivery recorded here, if any." className="sm:col-span-2">
                  <select
                    value={form.postpartumDeliveryRecordId}
                    onChange={(e) => setField('postpartumDeliveryRecordId', e.target.value)}
                    className={cn(SELECT, 'w-full')}
                  >
                    <option value="">Not linked / delivery at another facility</option>
                    {maternalEvents.deliveries.map((ev: any) => (
                      <option key={ev.id} value={ev.id}>
                        {formatDate(ev.deliveryDate)} — {String(ev.deliveryType || 'Delivery').replace(/_/g, ' ')} ({String(ev.deliveryOutcome || 'outcome not recorded').replace(/_/g, ' ')})
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Linked postnatal visit" hint="Optional.">
                  <select
                    value={form.postnatalRecordId}
                    onChange={(e) => setField('postnatalRecordId', e.target.value)}
                    className={cn(SELECT, 'w-full')}
                  >
                    <option value="">Not linked</option>
                    {maternalEvents.postnatalRecords.map((ev: any) => (
                      <option key={ev.id} value={ev.id}>
                        {formatDate(ev.examinationDate)} — Postnatal visit{ev.familyPlanningMethodAccepted ? `; FP: ${ev.familyPlanningMethodAccepted}` : ''}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Weeks since delivery" hint="Whole weeks, 0 to 52.">
                  <input
                    type="number"
                    min={0}
                    max={52}
                    value={form.postpartumWeeks}
                    onChange={(e) => setField('postpartumWeeks', e.target.value)}
                    placeholder="e.g. 6"
                    className={cn(INPUT, 'w-full')}
                  />
                </Field>
              </div>
            )}

            {form.isPostAbortion && (
              <div className="mt-4">
                <Field label="Linked abortion record" hint="Choose an abortion recorded here, if any.">
                  <select
                    value={form.postAbortionRecordId}
                    onChange={(e) => setField('postAbortionRecordId', e.target.value)}
                    className={cn(SELECT, 'w-full')}
                  >
                    <option value="">Not linked / event at another facility</option>
                    {maternalEvents.abortions.map((ev: any) => (
                      <option key={ev.id} value={ev.id}>
                        {formatDate(ev.abortionDate)} — {String(ev.abortionType || 'Abortion').replace(/_/g, ' ')}
                        {ev.postAbortionFPAccepted ? `; accepted ${ev.fpMethodAccepted || 'method'}` : ''}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            )}
          </Card>

          <Card title="Clinical details" icon={Stethoscope} accent="purple">
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Side effects reported">
                  <textarea
                    rows={3}
                    value={form.sideEffects}
                    onChange={(e) => setField('sideEffects', e.target.value)}
                    placeholder="e.g. spotting, headache…"
                    className={cn(INPUT, 'w-full resize-none')}
                  />
                  <div className="flex flex-wrap gap-1.5 pt-1" aria-label="Common side effects">
                    {COMMON_SIDE_EFFECTS.map((label) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => addSideEffect(label)}
                        className="rounded-full border border-[var(--border-color)] bg-[var(--bg-main)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] hover:border-[var(--icon-purple-text)] hover:text-[var(--icon-purple-text)]"
                      >
                        + {label}
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label="Contraindications">
                  <textarea
                    rows={3}
                    value={form.contraindications}
                    onChange={(e) => setField('contraindications', e.target.value)}
                    placeholder="Any contraindications noted…"
                    className={cn(INPUT, 'w-full resize-none')}
                  />
                </Field>
              </div>

              <Field
                label="Next follow-up"
                hint={guide?.followUp && !form.nextFollowUpDate ? `Suggested: ${guide.followUp.note}.` : undefined}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    value={form.nextFollowUpDate}
                    min={form.serviceDate}
                    onChange={(e) => setField('nextFollowUpDate', e.target.value)}
                    className={cn(INPUT, 'w-full sm:w-auto')}
                  />
                  {suggestedFollowUp && suggestedFollowUp !== form.nextFollowUpDate && (
                    <button
                      type="button"
                      onClick={() => setField('nextFollowUpDate', suggestedFollowUp)}
                      className="rounded-lg border border-[var(--icon-purple-text)] bg-[var(--icon-purple-bg)] px-3 py-2 text-xs font-semibold text-[var(--icon-purple-text)] hover:opacity-90"
                    >
                      Use suggested ({formatDate(suggestedFollowUp)})
                    </button>
                  )}
                  {FOLLOW_UP_CHIPS.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => setFollowUp(chip.offset)}
                      className="rounded-full border border-[var(--border-color)] bg-[var(--bg-main)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--icon-purple-text)] hover:text-[var(--icon-purple-text)]"
                    >
                      +{chip.label}
                    </button>
                  ))}
                  {form.nextFollowUpDate && (
                    <button
                      type="button"
                      onClick={() => setField('nextFollowUpDate', '')}
                      className="text-[11px] text-[var(--text-tertiary)] underline hover:text-[var(--text-primary)]"
                    >
                      Clear
                    </button>
                  )}
                </div>
                {METHOD_CATEGORY_OF[form.method] === 'modern_long_acting' && !form.nextFollowUpDate && (
                  <p className="flex items-center gap-1 pt-1 text-[11px] text-[var(--icon-orange-text)]">
                    <AlertTriangle className="h-3 w-3" /> Long-acting methods usually need a follow-up check.
                  </p>
                )}
              </Field>

              <Field label="Notes">
                <textarea
                  rows={3}
                  value={form.notes}
                  onChange={(e) => setField('notes', e.target.value)}
                  placeholder="Additional observations, instructions, reason for switching…"
                  className={cn(INPUT, 'w-full resize-none')}
                />
              </Field>
            </div>
          </Card>

          {/* Save bar: stays in view while the long form scrolls */}
          <div className={cn(sectionCard, 'sticky bottom-3 z-10 flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between')} style={{ boxShadow: 'var(--shadow-md, 0 4px 12px rgba(16,24,40,0.12))' }}>
            <div className="min-w-0 text-xs">
              {problems.length > 0 ? (
                <p className="flex items-start gap-2 text-[var(--icon-orange-text)]">
                  <ClipboardList className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span><strong>To save:</strong> {problems.join(' · ')}</span>
                </p>
              ) : (
                <p className="flex items-center gap-2 text-[var(--text-secondary)]">
                  <CheckCircle className="h-3.5 w-3.5 shrink-0 text-[var(--icon-green-text)]" />
                  <span className="truncate">
                    {METHOD_LABELS[form.method]} · {formatDate(form.serviceDate)}
                    {form.nextFollowUpDate ? ` · follow-up ${formatDate(form.nextFollowUpDate)}` : ''}
                  </span>
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button variant="secondary" onClick={leave}>Cancel</Button>
              <Button variant="primary" icon={Save} disabled={!canSave} onClick={submit}>
                {saving ? 'Saving…' : isEditing ? 'Update record' : 'Save record'}
              </Button>
            </div>
          </div>
        </div>
      </div>
      </>
      )}
    </div>
  );
}
