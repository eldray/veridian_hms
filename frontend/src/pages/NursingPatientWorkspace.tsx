import { formatDate, formatDateTime } from '../utils/dateFormat';
import { evaluateVitals } from '../utils/vitalFlags';
import { VitalsStrip } from '../components/medical-entries/VitalsStrip';
// src/pages/NursingPatientWorkspace.tsx
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useSmartBack } from '../utils/useSmartBack';
import { useAttendanceStore } from '../store/attendanceStore';
import { usePatientStore } from '../store/patientStore';
import { useAuthStore } from '../store/authStore';
import { useAdmissionStore } from '../store/admissionStore';
import { useToast } from '../store/toastStore';
import { useHospitalStore } from '../store/hospitalStore';
import { useNursingStore } from '../store/nursingStore';
import { VitalsFormModal } from '../components/vitals/VitalsFormModal';
import { NursingTaskList, type NursingTask as UiNursingTask } from '../components/nursing/NursingTaskList';
import { MarChart } from '../components/nursing/MarChart';
import { MarGrid } from '../components/nursing/MarGrid';
import { openMarPrint } from '../components/nursing/MarPrintModal';
import { NursingNotesPanel } from '../components/nursing/NursingNotesPanel';
import { promptDialog } from '../context/PromptDialog';
import { getPatientName, getPatientFolderNumber } from '../utils/patient';
import { getWardName, getBedNumber } from '../utils/wardDisplay';
import { PatientVisitHeader } from '../components/ui/PatientVisitHeader';
import { Button, PageHeader } from '../components/ui';
import type { MarDose } from '../api/nursing';
import {
  ChevronLeft, Pill, Hospital, Bed,
  Plus, CheckCircle, Activity, User,
  AlertTriangle, ClipboardList, ListTodo, StickyNote,
  Printer, LayoutGrid, List, Info,
  Heart, Syringe, Stethoscope,
  TrendingUp, ChevronRight,
} from 'lucide-react';

// ─────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────

const getEntityId = (entity: { id?: string; _id?: string } | null | undefined): string =>
  entity?.id || entity?._id || '';

// ─────────────────────────────────────────────
// Vitals row
// ─────────────────────────────────────────────

const VitalsRow: React.FC<{
  label: string;
  value: string;
  unit?: string;
  alert?: boolean;
  icon?: React.ReactNode;
}> = ({ label, value, unit, alert, icon }) => (
  <div className={`flex items-center justify-between px-3 py-2 rounded-lg ${
    alert ? 'bg-[var(--icon-red-bg)]/40' : 'bg-[var(--bg-main)]'
  }`}>
    <div className="flex items-center gap-2">
      {icon}
      <span className="text-[11px] font-medium text-[var(--text-secondary)]">{label}</span>
    </div>
    <span className={`text-sm font-bold font-mono ${
      alert ? 'text-[var(--icon-red-text)]' : 'text-[var(--text-primary)]'
    }`}>
      {value}
      {unit && <span className="text-[10px] font-normal text-[var(--text-tertiary)] ml-0.5">{unit}</span>}
    </span>
  </div>
);

// ═════════════════════════════════════════════
// Workspace
// ═════════════════════════════════════════════

type TabKey = 'overview' | 'mar' | 'tasks' | 'notes' | 'vitals';

export default function NursingPatientWorkspace() {
  const goBack = useSmartBack('/dashboard/nursing');
  const { attendanceId } = useParams<{ attendanceId: string }>();
  const navigate = useNavigate();
  const { success, error: toastError } = useToast();
  const { user } = useAuthStore();
  const { hospital } = useHospitalStore();

  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [marView, setMarView] = useState<'list' | 'grid'>('list');
  const [showVitalsModal, setShowVitalsModal] = useState(false);
  const [vitalsList, setVitalsList] = useState<any[]>([]);
  const [latestVitals, setLatestVitals] = useState<any>(null);
  const [administeringId, setAdministeringId] = useState<string | null>(null);
  const [busyDoseId, setBusyDoseId] = useState<string | null>(null);
  const [activeAdmission, setActiveAdmission] = useState<any | null>(null);

  const { currentAttendance, getAttendance, getVitalsByAttendance, addVitals } = useAttendanceStore();
  const { currentPatient, fetchPatient } = usePatientStore();
  const { getAdmissionsByPatientId } = useAdmissionStore();

  const {
    doses, dosesLoading,
    tasks,
    fetchDoses, fetchTasks, createTask, editTask,
    administerDose, administerPrnMedication, recordVariance,
  } = useNursingStore();

  // ── Bootstrap ─────────────────────────────────
  // This is a single-visit screen: the route already names the attendance, so it asks
  // for that visit (which arrives with its patient, allergies and medication) and for
  // that patient's admissions. It used to download every attendance, admission,
  // patient and stock item in the hospital on mount.
  useEffect(() => {
    if (!attendanceId) { setIsLoading(false); return; }
    (async () => {
      try {
        const attendance = await getAttendance(attendanceId);
        const patientId = getEntityId(attendance?.patient) ||
          (typeof attendance?.patientId === 'string' ? attendance.patientId : getEntityId(attendance?.patientId));
        if (!patientId) return;
        const admissions = await getAdmissionsByPatientId(patientId, { limit: 50 });
        setActiveAdmission(
          (admissions || []).find((a: any) => a.attendanceId === attendanceId && !a.dischargeDate) || null
        );
      } catch (err: any) {
        toastError('Load failed', err?.message || 'Could not load patient data');
      } finally {
        setIsLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attendanceId]);

  // ── Resolve patient ───────────────────────────
  const findPatient = useCallback((attendance: any) => {
    if (!attendance) return null;
    if (attendance.patient && typeof attendance.patient === 'object') return attendance.patient;
    if (attendance.patientId && typeof attendance.patientId === 'object') return attendance.patientId;
    if (attendance.Patient && typeof attendance.Patient === 'object') return attendance.Patient;
    return null;
  }, []);

  const selectedAtt = useMemo(
    () => (currentAttendance && getEntityId(currentAttendance) === attendanceId ? currentAttendance : null),
    [currentAttendance, attendanceId],
  );
  const selectedPatient = useMemo(() => {
    const embedded = selectedAtt ? findPatient(selectedAtt) : null;
    if (embedded) return embedded;
    const patientId = selectedAtt && typeof selectedAtt.patientId === 'string' ? selectedAtt.patientId : '';
    return patientId && currentPatient?.id === patientId ? currentPatient : null;
  }, [selectedAtt, findPatient, currentPatient]);
  const isAntenatal = selectedAtt?.attendanceType === 'antenatal';

  // The visit payload normally carries the patient; when it does not, fetch that one
  // record instead of the whole register.
  useEffect(() => {
    const id = selectedAtt && typeof selectedAtt.patientId === 'string' ? selectedAtt.patientId : '';
    if (!id || selectedPatient || currentPatient?.id === id) return;
    void fetchPatient(id).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAtt, selectedPatient?.id]);

  const meds = useMemo(() => selectedAtt?.Medication ?? [], [selectedAtt]);
  const administrableMeds = meds.filter((m: any) => m.status === 'dispensed' || m.status === 'administered');

  // ── Load MAR + Tasks + Vitals when attendance changes ──
  useEffect(() => {
    if (!attendanceId) return;

    void fetchDoses({ attendanceId }).catch(() => {});
    void fetchTasks({ attendanceId }).catch(() => {});

    getVitalsByAttendance(attendanceId)
      .then((v: any[]) => {
        const sorted = [...(v || [])].sort(
          (a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime(),
        );
        setVitalsList(sorted);
        setLatestVitals(sorted.length ? sorted[sorted.length - 1] : null);
      })
      .catch(() => {
        setVitalsList([]);
        setLatestVitals(null);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attendanceId]);

  // ── MAR actions ───────────────────────────────
  const handleMarAdminister = async (dose: MarDose) => {
    setBusyDoseId(dose.id);
    try {
      await administerDose(dose.id, {
        administeredAt: new Date().toISOString(),
        notes: 'Administered at bedside',
      });
      success('Dose given', `${dose.medication.name} dose ${dose.doseNumber}`);
    } catch (err: any) {
      toastError('Failed', err?.response?.data?.message || err.message);
    } finally {
      setBusyDoseId(null);
    }
  };

  const handleMarVariance = async (dose: MarDose, status: 'late' | 'missed' | 'refused' | 'held') => {
    const defaultReason =
      status === 'refused' ? 'Patient declined'
      : status === 'held' ? 'Awaiting doctor review'
      : status === 'missed' ? 'Not administered this shift'
      : 'Administered outside scheduled window';
    const reason = await promptDialog({
      title: `Dose ${dose.doseNumber} — ${status}`,
      message: 'The reason is written to the medication administration record.',
      label: 'Reason',
      defaultValue: defaultReason,
      required: true,
      confirmText: 'Record',
      maxLength: 500,
    });
    if (reason === null) return;

    setBusyDoseId(dose.id);
    try {
      await recordVariance(dose.id, { status, reason });
      success('Recorded', `Dose ${dose.doseNumber} marked as ${status}`);
    } catch (err: any) {
      toastError('Failed', err?.response?.data?.message || err.message);
    } finally {
      setBusyDoseId(null);
    }
  };

  // ── Quick-give from Overview ──────────────────
  const handleQuickGive = async (dose: MarDose) => {
    await handleMarAdminister(dose);
  };

  const handlePrnAdminister = async (medication: any) => {
    const doseText = await promptDialog({
      title: `Administer ${medication.name}`,
      message: `Prescribed as needed: ${medication.prnIndication || 'Clinical indication not recorded'}`,
      label: `Dose amount (${medication.doseUnit || 'enter unit'})`,
      defaultValue: medication.doseAmount ? String(medication.doseAmount) : '',
      required: true,
      confirmText: 'Continue',
      maxLength: 32,
    });
    if (doseText === null) return;
    const doseAmount = Number(doseText);
    if (!Number.isFinite(doseAmount) || doseAmount <= 0) {
      toastError('Invalid dose', 'Enter a positive numeric dose amount.');
      return;
    }
    const doseUnit = await promptDialog({
      title: 'Dose unit',
      message: 'Enter the unit actually administered, such as mg, mL or tablet.',
      label: 'Dose unit',
      defaultValue: medication.doseUnit || 'mg',
      required: true,
      confirmText: 'Continue',
      maxLength: 24,
    });
    if (doseUnit === null) return;
    const reason = await promptDialog({
      title: 'PRN administration reason',
      message: 'Record why this as-needed medicine was given.',
      label: 'Reason',
      defaultValue: medication.prnIndication || '',
      required: true,
      confirmText: 'Administer',
      maxLength: 240,
    });
    if (reason === null) return;
    setAdministeringId(medication.id);
    try {
      await administerPrnMedication(medication.id, { doseAmount, doseUnit, reason });
      success('PRN dose recorded', `${medication.name} administration has been added to the MAR.`);
      await fetchDoses({ attendanceId });
    } catch (err: any) {
      toastError('Administration failed', err?.response?.data?.message || err.message);
    } finally {
      setAdministeringId(null);
    }
  };

  // ── Tasks ─────────────────────────────────────
  const handleAddTask = async (task: Omit<UiNursingTask, 'id'>) => {
    if (!attendanceId || !selectedPatient) return;
    try {
      await createTask({
        patientId: getEntityId(selectedPatient),
        attendanceId,
        admissionId: activeAdmission?.id ?? null,
        title: task.title,
        description: task.description,
        taskType: (task.taskType as any) ?? 'general',
        priority: (task.priority as any) ?? 'medium',
        scheduledAt: task.scheduledTime || null,
        notes: task.notes ?? null,
      });
      success('Task added', task.title);
    } catch (err: any) {
      toastError('Failed', err?.response?.data?.message || err.message);
    }
  };

  const handleCompleteTask = async (taskId: string) => {
    try {
      await editTask(taskId, { status: 'completed' });
      success('Task done', 'Marked as completed');
    } catch (err: any) {
      toastError('Failed', err?.response?.data?.message || err.message);
    }
  };

  // ── Vitals ────────────────────────────────────
  const handleSubmitVitals = async (data: any) => {
    if (!attendanceId) return;
    try {
      await addVitals(attendanceId, { ...data, recordedAt: new Date().toISOString(), recordedById: user?.id });
      success('Vitals saved', 'Recorded successfully');
      const updated = await getVitalsByAttendance(attendanceId);
      const sorted = [...(updated || [])].sort(
        (a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime(),
      );
      setVitalsList(sorted);
      setLatestVitals(sorted.length ? sorted[sorted.length - 1] : null);
      setShowVitalsModal(false);
    } catch (err: any) {
      toastError('Save failed', err.message);
    }
  };

  // ── Derived: alerts and per-reading severity (null-safe, shared with the vitals tiles) ──
  const { flags: vitalFlags, alerts } = useMemo(() => evaluateVitals(latestVitals), [latestVitals]);

  const dosesDueNow = useMemo(
    () => doses.filter((d) => d.status === 'due' || d.status === 'scheduled'),
    [doses],
  );

  const todayTasks = useMemo(
    () => tasks.filter((t) => t.status !== 'completed'),
    [tasks],
  );

  // ── Loading / not-found ───────────────────────
  if (isLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-[var(--icon-cyan-text)] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm font-semibold text-[var(--text-primary)]">Loading patient workspace…</p>
        </div>
      </div>
    );
  }

  if (!selectedAtt || !selectedPatient) {
    return (
      <div className="p-6">
        <div className="bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] p-6 text-center max-w-lg mx-auto">
          <AlertTriangle className="w-10 h-10 text-[var(--icon-red-text)] mx-auto mb-3" />
          <h3 className="text-base font-semibold text-[var(--text-primary)] mb-1.5">Patient not found</h3>
          <p className="text-sm text-[var(--text-secondary)] mb-3">
            The attendance record could not be found.
          </p>
          <button
            onClick={goBack}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] rounded-lg hover:opacity-85 transition-colors text-sm font-medium"
          >
            <ChevronLeft className="w-4 h-4" /> Back to Nursing Station
          </button>
        </div>
      </div>
    );
  }

  const patientName = getPatientName(selectedPatient);
  const admittedAt = activeAdmission?.admissionDate;
  const daysOnWard = admittedAt
    ? Math.max(1, Math.floor((Date.now() - new Date(admittedAt).getTime()) / 86400000))
    : null;
  const wardName = getWardName(selectedAtt, activeAdmission);
  const bedNumber = getBedNumber(selectedAtt, activeAdmission);
  const hasCritical = alerts.some((a) => a.level === 'critical');

  return (
    <div className="space-y-4 p-3 sm:space-y-5 sm:p-4 lg:space-y-6 lg:p-6">
      <PageHeader
        title="Nursing Station"
        subtitle="Patient care workspace"
        meta={`${patientName}${wardName ? ` · ${wardName}` : ''}${bedNumber ? ` · Bed ${bedNumber}` : ''}`}
        icon={Stethoscope}
        accent="cyan"
        onBack={goBack}
        actions={(
          <>
            <Button
              variant="secondary"
              icon={Printer}
              aria-label="Print MAR"
              disabled={doses.length === 0}
              onClick={() => openMarPrint(
                doses,
                patientName,
                getPatientFolderNumber(selectedPatient) || '—',
                new Date(doses[0]?.scheduledAt || Date.now()).toLocaleDateString(),
                new Date(doses[doses.length - 1]?.scheduledAt || Date.now()).toLocaleDateString(),
                hospital,
              )}
            >
              <span className="hidden sm:inline">Print MAR</span>
            </Button>
            <Button variant="primary" icon={Activity} aria-label="Record vitals" onClick={() => setShowVitalsModal(true)}>
              <span className="hidden sm:inline">Record Vitals</span>
            </Button>
          </>
        )}
      />
      <PatientVisitHeader
        patient={selectedPatient}
        attendance={selectedAtt}
        icon={Hospital}
        accent="cyan"
        fields={[
          ...(activeAdmission ? [
            { label: 'Admission No.', value: activeAdmission.admissionNumber || '—', mono: true },
            { label: 'Admitted', value: admittedAt ? formatDate(admittedAt) : '—' },
            { label: 'Ward Stay', value: daysOnWard ? `${daysOnWard} day${daysOnWard === 1 ? '' : 's'}` : '—' },
          ] : []),
          { label: 'Ward', value: wardName || '—' },
          { label: 'Bed', value: bedNumber || '—', mono: true },
          ...(selectedAtt.paymentMode ? [{ label: 'Payment', value: selectedAtt.paymentMode.replace(/_/g, ' ').toUpperCase() }] : []),
        ]}
      />
      <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] overflow-hidden">
        <div className="bg-[var(--bg-main)] px-2 sm:px-4 flex gap-1 overflow-x-auto">
          {([
            { key: 'overview', label: 'Overview', icon: Info },
            { key: 'mar', label: 'MAR', icon: ClipboardList },
            { key: 'tasks', label: 'Tasks', icon: ListTodo },
            { key: 'notes', label: 'Notes', icon: StickyNote },
            { key: 'vitals', label: 'Vitals', icon: Activity },
          ] as const).map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              onClick={() => setActiveTab(key as TabKey)}
              className={`flex items-center gap-1.5 py-3 px-3 text-xs font-semibold border-b-2 transition-all whitespace-nowrap ${
                activeTab === key
                  ? 'border-[var(--icon-cyan-text)] text-[var(--icon-cyan-text)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>
      {/* ── Tab content — min-h keeps the page full, no hang ── */}
        <div className="p-5 min-h-[calc(100vh-320px)]">
          {/* ────────── OVERVIEW ────────── */}
          {activeTab === 'overview' && (
            <div className="space-y-4">

              {/* Vitals and alerts together: the alerts are derived from the latest vitals */}
              <section className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] overflow-hidden">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 border-b border-[var(--border-color)] bg-[var(--bg-main)]">
                  <Heart className="w-4 h-4 text-[var(--icon-purple-text)]" />
                  <h3 className="text-xs font-semibold text-[var(--text-primary)]">Current vitals</h3>
                  {latestVitals?.recordedAt && (
                    <span className="text-[11px] text-[var(--text-tertiary)]">
                      {formatDateTime(latestVitals.recordedAt)} · {latestVitals.User?.fullName || latestVitals.recordedBy?.fullName || '—'}
                    </span>
                  )}
                  <div className="ml-auto flex flex-wrap items-center gap-2">
                    {latestVitals && (alerts.length > 0 ? (
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        hasCritical ? 'bg-[var(--icon-red-bg)] text-[var(--icon-red-text)]' : 'bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)]'
                      }`}>
                        <AlertTriangle className="w-3 h-3" />
                        {alerts.length} alert{alerts.length !== 1 ? 's' : ''}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)]">
                        <CheckCircle className="w-3.5 h-3.5 text-[var(--icon-green-text)]" /> No alerts
                      </span>
                    ))}
                    {latestVitals && (
                      <button
                        onClick={() => setActiveTab('vitals')}
                        className="flex items-center gap-0.5 text-[11px] font-semibold text-[var(--icon-cyan-text)] hover:underline"
                      >
                        History <ChevronRight className="w-3 h-3" />
                      </button>
                    )}
                    <Button variant="soft" accent="cyan" size="sm" icon={Plus} onClick={() => setShowVitalsModal(true)}>Record</Button>
                  </div>
                </div>

                <div className="space-y-3 p-3 sm:p-4">
                  {latestVitals ? (
                    <VitalsStrip embedded vitals={latestVitals} flags={vitalFlags} />
                  ) : (
                    <div className="flex items-center justify-center gap-2 py-3 text-xs text-[var(--text-secondary)]">
                      <Activity className="w-4 h-4 text-[var(--text-tertiary)]" />
                      No vitals recorded yet.
                      <button onClick={() => setShowVitalsModal(true)} className="font-semibold text-[var(--icon-cyan-text)] hover:underline">
                        Record the first vitals
                      </button>
                    </div>
                  )}
                  {alerts.length > 0 && (
                    <ul className="flex flex-wrap gap-1.5" aria-label="Clinical alerts">
                      {alerts.map((a, i) => (
                        <li
                          key={i}
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                            a.level === 'critical'
                              ? 'bg-[var(--icon-red-bg)] text-[var(--icon-red-text)]'
                              : 'bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)]'
                          }`}
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-current" />
                          {a.message}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>

              {/* Medications due | Today's tasks: side by side, each only as tall as its own list */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">

                <section className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] overflow-hidden">
                  <div className="flex items-center gap-2 px-4 py-2.5 border-b border-[var(--border-color)] bg-[var(--bg-main)]">
                    <Pill className="w-4 h-4 text-[var(--icon-cyan-text)]" />
                    <h3 className="text-xs font-semibold text-[var(--text-primary)]">Medications due</h3>
                    {dosesDueNow.length > 0 && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)]">
                        {dosesDueNow.length}
                      </span>
                    )}
                    <button onClick={() => setActiveTab('mar')} className="ml-auto flex items-center gap-0.5 text-[11px] font-semibold text-[var(--icon-cyan-text)] hover:underline">
                      MAR <ChevronRight className="w-3 h-3" />
                    </button>
                  </div>

                  {dosesDueNow.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 px-4 py-6 text-xs text-[var(--text-secondary)]">
                      <CheckCircle className="w-4 h-4 text-[var(--icon-green-text)]" /> All medications up to date
                    </div>
                  ) : (
                    <div className="max-h-[26rem] overflow-y-auto divide-y divide-[var(--border-color)]">
                      {dosesDueNow.slice(0, 8).map((dose) => (
                        <div
                          key={dose.id}
                          className={`flex items-center gap-3 px-4 py-2.5 ${dose.status === 'due' ? 'bg-[var(--icon-yellow-bg)]/30' : ''}`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <p className="truncate text-xs font-semibold text-[var(--text-primary)]">{dose.medication.name}</p>
                              <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold ${
                                dose.status === 'due'
                                  ? 'bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)]'
                                  : 'bg-[var(--bg-main)] text-[var(--text-secondary)]'
                              }`}>
                                {dose.status === 'due' ? 'DUE' : 'SCHED'}
                              </span>
                            </div>
                            <p className="truncate text-[10px] text-[var(--text-tertiary)]">
                              <span className="font-mono text-[var(--text-secondary)]">
                                {new Date(dose.scheduledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </span>
                              {' · '}Dose {dose.doseNumber}
                              {dose.dose && ` · ${dose.dose}`}
                              {dose.route && ` · ${dose.route}`}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              onClick={() => handleQuickGive(dose)}
                              disabled={busyDoseId === dose.id}
                              className="flex items-center gap-1 rounded-lg bg-[var(--icon-green-bg)] px-2.5 py-1.5 text-[10px] font-semibold text-[var(--icon-green-text)] hover:opacity-80 disabled:opacity-50"
                            >
                              {busyDoseId === dose.id ? (
                                <span className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" />
                              ) : (
                                <Syringe className="w-3 h-3" />
                              )}
                              Give
                            </button>
                            <button
                              onClick={() => handleMarVariance(dose, 'refused')}
                              disabled={busyDoseId === dose.id}
                              className="rounded-lg bg-[var(--icon-red-bg)] px-2.5 py-1.5 text-[10px] font-semibold text-[var(--icon-red-text)] hover:opacity-80 disabled:opacity-50"
                              title="Patient refused"
                            >
                              Refuse
                            </button>
                          </div>
                        </div>
                      ))}

                      {dosesDueNow.length > 8 && (
                        <button
                          onClick={() => setActiveTab('mar')}
                          className="w-full px-4 py-2 text-[10px] font-semibold text-[var(--icon-cyan-text)] hover:bg-[var(--bg-main)] transition-colors"
                        >
                          +{dosesDueNow.length - 8} more doses →
                        </button>
                      )}
                    </div>
                  )}
                </section>

                <section className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] overflow-hidden">
                  <div className="flex items-center gap-2 px-4 py-2.5 border-b border-[var(--border-color)] bg-[var(--bg-main)]">
                    <ListTodo className="w-4 h-4 text-[var(--icon-cyan-text)]" />
                    <h3 className="text-xs font-semibold text-[var(--text-primary)]">Today's tasks</h3>
                    {todayTasks.length > 0 && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]">
                        {todayTasks.length}
                      </span>
                    )}
                    <button onClick={() => setActiveTab('tasks')} className="ml-auto flex items-center gap-0.5 text-[11px] font-semibold text-[var(--icon-cyan-text)] hover:underline">
                      {todayTasks.length === 0 ? 'Add a task' : 'All tasks'} <ChevronRight className="w-3 h-3" />
                    </button>
                  </div>

                  {todayTasks.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 px-4 py-6 text-xs text-[var(--text-secondary)]">
                      <CheckCircle className="w-4 h-4 text-[var(--icon-green-text)]" /> No pending tasks
                    </div>
                  ) : (
                    <div className="max-h-[26rem] overflow-y-auto divide-y divide-[var(--border-color)]">
                      {todayTasks.slice(0, 8).map((t) => (
                        <div key={t.id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-[var(--bg-main)] transition-colors">
                          <input
                            type="checkbox"
                            checked={false}
                            onChange={() => handleCompleteTask(t.id)}
                            aria-label={`Complete task: ${t.title}`}
                            className="w-4 h-4 shrink-0 rounded border-[var(--border-color)] text-[var(--icon-cyan-text)] focus:ring-[var(--icon-cyan-text)] cursor-pointer"
                          />
                          <div className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                            t.priority === 'high' ? 'bg-[var(--icon-red-text)]' :
                            t.priority === 'medium' ? 'bg-[var(--icon-yellow-text)]' : 'bg-[var(--icon-blue-text)]'
                          }`} />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-medium text-[var(--text-primary)]">{t.title}</p>
                            {t.description && <p className="truncate text-[10px] text-[var(--text-tertiary)]">{t.description}</p>}
                          </div>
                          {t.scheduledAt && (
                            <span className="shrink-0 font-mono text-[10px] text-[var(--text-tertiary)]">
                              {new Date(t.scheduledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          )}
                        </div>
                      ))}

                      {todayTasks.length > 8 && (
                        <button
                          onClick={() => setActiveTab('tasks')}
                          className="w-full px-4 py-2 text-[10px] font-semibold text-[var(--icon-cyan-text)] hover:bg-[var(--bg-main)] transition-colors"
                        >
                          +{todayTasks.length - 8} more tasks →
                        </button>
                      )}
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* ══════════ MAR ══════════ */}
          {activeTab === 'mar' && (
            <div className="space-y-4">
              {administrableMeds.filter((med: any) => med.frequencyCode === 'PRN').length > 0 && (
                <section className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-3 space-y-2">
                  <div>
                    <h4 className="text-xs font-semibold text-[var(--text-primary)]">As-needed medicines (PRN)</h4>
                    <p className="text-[11px] text-[var(--text-secondary)]">These medicines do not create automatic scheduled doses. Record each administration here.</p>
                  </div>
                  {administrableMeds.filter((med: any) => med.frequencyCode === 'PRN').map((med: any) => (
                    <div key={med.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-color)] p-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[var(--text-primary)]">{med.name}</p>
                        <p className="text-xs text-[var(--text-secondary)]">{med.dosage} · {med.route || 'Route not specified'}</p>
                        <p className="text-[11px] text-[var(--text-tertiary)]">Indication: {med.prnIndication || 'Not recorded'}{med.prnMaxDosesPerDay ? ` · Max ${med.prnMaxDosesPerDay}/day` : ''}{med.prnMinimumIntervalHours ? ` · At least ${med.prnMinimumIntervalHours}h apart` : ''}</p>
                      </div>
                      <button
                        type="button"
                        disabled={administeringId === med.id}
                        onClick={() => void handlePrnAdminister(med)}
                        className="rounded-lg bg-[var(--icon-cyan-bg)] px-3 py-2 text-xs font-semibold text-[var(--icon-cyan-text)] disabled:opacity-50"
                      >
                        {administeringId === med.id ? 'Recording…' : 'Record dose'}
                      </button>
                    </div>
                  ))}
                </section>
              )}
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">Medication Administration Record</h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {doses.length} scheduled dose{doses.length !== 1 ? 's' : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex gap-0.5 p-0.5 rounded-lg bg-[var(--bg-main)] border border-[var(--border-color)]">
                    <button
                      onClick={() => setMarView('list')}
                      className={`p-1.5 rounded-md transition-all ${
                        marView === 'list' ? 'bg-[var(--bg-card)] text-[var(--icon-cyan-text)] shadow-sm' : 'text-[var(--text-tertiary)]'
                      }`}
                      title="List view"
                    >
                      <List className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setMarView('grid')}
                      className={`p-1.5 rounded-md transition-all ${
                        marView === 'grid' ? 'bg-[var(--bg-card)] text-[var(--icon-cyan-text)] shadow-sm' : 'text-[var(--text-tertiary)]'
                      }`}
                      title="Grid view"
                    >
                      <LayoutGrid className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <button
                    onClick={() => openMarPrint(
                      doses,
                      patientName,
                      getPatientFolderNumber(selectedPatient) || '—',
                      new Date(doses[0]?.scheduledAt || Date.now()).toLocaleDateString(),
                      new Date(doses[doses.length - 1]?.scheduledAt || Date.now()).toLocaleDateString(),
                      hospital,
                    )}
                    disabled={doses.length === 0}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] hover:bg-[var(--icon-cyan-text)] hover:text-white transition-colors disabled:opacity-50"
                  >
                    <Printer className="w-3.5 h-3.5" /> Print
                  </button>
                </div>
              </div>

              {dosesLoading ? (
                <div className="text-center py-10">
                  <div className="w-6 h-6 border-2 border-[var(--icon-cyan-text)] border-t-transparent rounded-full animate-spin mx-auto" />
                </div>
              ) : marView === 'list' ? (
                <MarChart
                  doses={doses}
                  onAdminister={handleMarAdminister}
                  onVariance={handleMarVariance}
                  busyId={busyDoseId}
                />
              ) : (
                <MarGrid doses={doses} />
              )}
            </div>
          )}

          {/* ══════════ TASKS ══════════ */}
          {activeTab === 'tasks' && (
            <NursingTaskList
              tasks={tasks as any}
              patientId={getEntityId(selectedPatient)}
              attendanceId={attendanceId || ''}
              admissionId={activeAdmission?.id}
              onTaskComplete={handleCompleteTask}
              onAddTask={handleAddTask}
            />
          )}

          {/* ══════════ NOTES ══════════ */}
          {activeTab === 'notes' && (
            <NursingNotesPanel
              patientId={getEntityId(selectedPatient)}
              attendanceId={attendanceId}
              admissionId={activeAdmission?.id ?? null}
              currentUserId={user?.id}
              currentRole={user?.role}
            />
          )}

          {/* ══════════ VITALS ══════════ */}
          {activeTab === 'vitals' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">Vitals History</h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {vitalsList.length} recording{vitalsList.length !== 1 ? 's' : ''}
                  </p>
                </div>
                <Button variant="primary" size="sm" icon={Plus} onClick={() => setShowVitalsModal(true)}>Record Vitals</Button>
              </div>

              {vitalsList.length === 0 ? (
                <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border-color)] bg-[var(--bg-main)] py-6 text-xs text-[var(--text-secondary)]">
                  <Activity className="w-4 h-4 text-[var(--text-tertiary)]" /> No vitals recorded
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-[var(--border-color)]">
                  <table className="w-full text-xs">
                    <thead className="bg-[var(--bg-main)]">
                      <tr className="border-b border-[var(--border-color)]">
                        {['Date', 'BP', 'Temp', 'Pulse', 'RR', 'SpO₂', 'Weight', 'By'].map((h) => (
                          <th key={h} className="px-3 py-2 text-left text-[10px] font-semibold text-[var(--text-secondary)] uppercase whitespace-nowrap">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-color)]">
                      {[...vitalsList].reverse().map((v, i) => {
                        const { flags } = evaluateVitals(v);
                        const cell = (level?: 'warning' | 'critical') =>
                          `px-3 py-2 font-mono ${
                            level === 'critical' ? 'bg-[var(--icon-red-bg)] font-bold text-[var(--icon-red-text)]'
                              : level === 'warning' ? 'bg-[var(--icon-yellow-bg)] font-bold text-[var(--icon-yellow-text)]'
                              : 'text-[var(--text-primary)]'
                          }`;
                        return (
                          <tr key={v.id || i} className="hover:bg-[var(--bg-main)]">
                            <td className="px-3 py-2 text-[var(--text-secondary)] whitespace-nowrap">{formatDateTime(v.recordedAt)}</td>
                            <td className={cell(flags.bp)}>{v.bloodPressure || '—'}</td>
                            <td className={cell(flags.temp)}>{v.temperature != null ? `${v.temperature}°C` : '—'}</td>
                            <td className={cell(flags.pulse)}>{v.pulse != null ? v.pulse : '—'}</td>
                            <td className={cell()}>{v.respiration || '—'}</td>
                            <td className={cell(flags.spo2)}>{v.spo2 != null ? `${v.spo2}%` : '—'}</td>
                            <td className={cell()}>{v.weight != null ? `${v.weight}kg` : '—'}</td>
                            <td className="px-3 py-2 text-[var(--text-tertiary)]">{v.User?.fullName || v.recordedBy?.fullName || '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Modals ── */}
      <VitalsFormModal
        isOpen={showVitalsModal}
        onClose={() => setShowVitalsModal(false)}
        onSubmit={handleSubmitVitals}
        isLoading={false}
        isAntenatal={isAntenatal}
        attendanceId={attendanceId || null}
        attendanceType={selectedAtt?.attendanceType}
      />

    </div>
  );
}