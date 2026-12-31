// src/pages/NewReferral.tsx
// Creating a referral is a full page, not a pop-up: the form has many entries (Part I runs to
// six sections), so it gets room, a live "what's left" checklist and a sticky summary.
//
// Entry points all land here (Medical Entries, Antenatal, Delivery, Postnatal, the Referrals
// list). Context arrives either as router state `{ referralContext }` or as URL search params
// (`?patientId=…&attendanceId=…&reason=…`), and prefills the form.
//
// AUTO-FILL — picking a patient fills the Part I identity fields from the register; picking a
// visit fills the visit fields. Clinical fields the user typed are never overwritten.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle, ArrowDownLeft, ArrowUpRight, BadgeCheck, Building, CheckCircle2, ClipboardList,
  Circle, FileText, Hash, Send, Stethoscope, Target, User,
} from 'lucide-react';
import { useToast } from '../store/toastStore';
import { canCreateAnyReferral, canCreateIncomingReferral, canCreateOutgoingReferral } from '../config/referralPermissions';
import { usePatientStore } from '../store/patientStore';
import { useAttendanceStore } from '../store/attendanceStore';
import { useAuthStore } from '../store/authStore';
import { useHospitalStore } from '../store/hospitalStore';
import { PatientAttendanceSelector } from '../components/vitals/PatientAttendanceSelector';
import { ReferralPartFields } from '../components/referral/ReferralStructuredParts';
import {
  PART_I_SECTIONS, PART_II_SECTIONS, emptyPartI, emptyPartII, missingRequired,
} from '../components/referral/referralForm';
import type { ReferralPartI, ReferralPartII } from '../components/referral/referralForm';
import {
  ageFromDob, ageLabel, fmtDate, onlyKnownKeys, roleLabel, titleCaseSex,
} from '../components/referral/referralPrefill';
import { createIncomingReferral, createOutgoingReferral } from '../api';
import { getAttendanceNumber, getPatientFolderNumber, getPatientName } from '../utils/patient';
import { formatDate } from '../utils/dateFormat';
import { Button, INPUT, PageHeader, Segmented } from '../components/ui';

type Urgency = 'routine' | 'urgent' | 'stat';
type ReferralType = 'outgoing' | 'incoming';

const URGENCY_OPTIONS: { value: Urgency; label: string; description: string; tone: string }[] = [
  { value: 'routine', label: 'Routine', description: 'Standard timeframe', tone: 'bg-[var(--bg-main)] text-[var(--text-secondary)] border-[var(--text-tertiary)]/50' },
  { value: 'urgent', label: 'Urgent', description: 'Within 24 hours', tone: 'bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)] border-[var(--icon-yellow-text)]/50' },
  { value: 'stat', label: 'STAT', description: 'Immediate attention', tone: 'bg-[var(--icon-red-bg)] text-[var(--icon-red-text)] border-[var(--icon-red-text)]/50' },
];

const EMPTY_DETAILS = {
  referralNotes: '',
  referredToFacility: '', referredToDoctor: '', referredToDepartment: '',
  referredFromFacility: '', referredFromDoctor: '',
  urgency: 'routine' as Urgency,
};

/** One titled block of the page. */
function Card({ icon: Icon, title, hint, aside, children }: {
  icon: React.ComponentType<{ className?: string }>; title: string; hint?: string;
  aside?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)]">
      <header className="flex items-start justify-between gap-3 border-b border-[var(--border-color)] px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]">
            <Icon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-[var(--text-primary)]">{title}</h2>
            {hint && <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{hint}</p>}
          </div>
        </div>
        {aside}
      </header>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

function LabeledInput({ label, required, icon: Icon, value, onChange, placeholder }: {
  label: string; required?: boolean; icon: React.ComponentType<{ className?: string }>;
  value: string; onChange: (value: string) => void; placeholder?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-semibold text-[var(--text-primary)]">
        {label} {required && <span className="text-[var(--icon-red-text)]">*</span>}
      </span>
      <span className="relative block">
        <Icon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-tertiary)]" />
        <input type="text" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} className={`${INPUT} pl-10`} />
      </span>
    </label>
  );
}

export default function NewReferral() {
  const navigate = useNavigate();
  const location = useLocation();
  const [urlSearchParams] = useSearchParams();
  const { success, error: toastError } = useToast();
  const { hospital } = useHospitalStore();
  const { user } = useAuthStore();
  const { patients, loadPatients } = usePatientStore();
  const { attendances, getAttendances, getAttendance } = useAttendanceStore();

  // Context from the page that sent the user here: router state wins over the URL.
  const searchParams = useMemo(() => {
    const context = (location.state as { referralContext?: Record<string, string> } | null)?.referralContext;
    if (!context) return urlSearchParams;
    const params = new URLSearchParams();
    Object.entries(context).forEach(([key, value]) => { if (typeof value === 'string') params.set(key, value); });
    return params;
  }, [location.state, urlSearchParams]);
  const linkedAttendanceId = searchParams.get('attendanceId') || '';

  const [referralType, setReferralType] = useState<ReferralType>(canCreateOutgoingReferral(useAuthStore.getState().user?.role) ? 'outgoing' : 'incoming');
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [selectedPatientRecord, setSelectedPatientRecord] = useState<any>(null);
  const [selectedAttendanceId, setSelectedAttendanceId] = useState('');
  const [prefilledAttendance, setPrefilledAttendance] = useState<any>(null);
  const [details, setDetails] = useState({ ...EMPTY_DETAILS });
  const [partI, setPartI] = useState<ReferralPartI>(() => emptyPartI());
  const [partII, setPartII] = useState<ReferralPartII>(() => emptyPartII());
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [dirty, setDirty] = useState(false);

  const errorsRef = useRef<HTMLDivElement>(null);
  const lastAutoPatientId = useRef('');
  const lastAutoAttendanceId = useRef('');
  const prefillKeyApplied = useRef('');

  const mayCreateOutgoing = canCreateOutgoingReferral(user?.role);
  const mayCreateIncoming = canCreateIncomingReferral(user?.role);
  const signer = user?.fullName || '';
  const signerTitle = roleLabel(user?.role);

  useEffect(() => {
    Promise.all([loadPatients(), getAttendances({ live: true, limit: 500 })])
      .catch((err: any) => toastError('Load failed', err?.message || 'Could not load patients'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Prefill from the page that opened this one ─────────────────────────────
  useEffect(() => {
    const patientId = searchParams.get('patientId') || '';
    if (!patientId) return;
    const prefillKey = searchParams.toString();
    if (prefillKeyApplied.current === prefillKey) return;
    prefillKeyApplied.current = prefillKey;
    lastAutoPatientId.current = '';
    setSelectedPatientRecord(null);
    setSelectedPatientId(patientId);
    setSelectedAttendanceId(searchParams.get('attendanceId') || '');
    setReferralType(mayCreateOutgoing ? 'outgoing' : 'incoming');
    const urgency = searchParams.get('urgency') || '';
    setDetails({
      ...EMPTY_DETAILS,
      referralNotes: searchParams.get('notes') || '',
      referredToFacility: searchParams.get('facility') || '',
      urgency: (['routine', 'urgent', 'stat'].includes(urgency) ? urgency : 'routine') as Urgency,
    });
    setPartI(emptyPartI({
      clientName: searchParams.get('patientName') || '',
      clinicName: searchParams.get('source') || 'Clinical assessment',
      patientComplaints: searchParams.get('complaints') || searchParams.get('reason') || '',
      diagnosis: searchParams.get('diagnosis') || '',
      actionsTaken: searchParams.get('treatment') || '',
      reasonForReferral: searchParams.get('reason') || '',
      contactBackName: signer,
      referrerName: signer,
      referrerTitle: signerTitle,
    }));
    setPartII(emptyPartII({ institutionName: hospital?.name || '', receiverName: signer, receiverTitle: signerTitle }));
    setFormErrors([]);
    setDirty(false);
  }, [searchParams, signer, signerTitle, hospital, mayCreateOutgoing]);

  // A visit passed from another page must belong to the same patient.
  useEffect(() => {
    const requestedPatientId = searchParams.get('patientId');
    setPrefilledAttendance(null);
    if (!linkedAttendanceId || !requestedPatientId) return;
    let cancelled = false;
    getAttendance(linkedAttendanceId).then((visit: any) => {
      if (cancelled) return;
      const linked = visit?.patientId || visit?.patient?.id || visit?.patient?._id;
      const linkedPatientId = typeof linked === 'object' ? linked.id || linked._id : linked;
      if (String(linkedPatientId || '') !== requestedPatientId) {
        setSelectedAttendanceId('');
        toastError('Visit mismatch', 'The linked visit belongs to a different patient. Select the correct visit before submitting.');
        return;
      }
      setPrefilledAttendance(visit);
    }).catch(() => {
      if (cancelled) return;
      setSelectedAttendanceId('');
      toastError('Visit unavailable', 'The linked visit could not be loaded. Select the correct visit before submitting.');
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, linkedAttendanceId, getAttendance]);

  // ── Auto-fill: patient → Part I identity fields ────────────────────────────
  const selectedPatient: any = useMemo(
    () => patients.find((item: any) => String(item.id || item._id || '') === String(selectedPatientId))
      ?? (String(selectedPatientRecord?.id || selectedPatientRecord?._id || '') === String(selectedPatientId) ? selectedPatientRecord : null),
    [patients, selectedPatientId, selectedPatientRecord],
  );
  useEffect(() => {
    if (!selectedPatientId || !selectedPatient) { lastAutoPatientId.current = ''; return; }
    if (lastAutoPatientId.current === String(selectedPatientId)) return;
    lastAutoPatientId.current = String(selectedPatientId);
    const p = selectedPatient;
    const dob = p.dateOfBirth || p.dob || p.birthDate || '';
    const age = ageLabel(p.ageDisplay || p.age || ageFromDob(dob));
    const contact = p.contact || p.phone || p.phoneNumber || p.telephone || p.mobile || '';
    const address = p.address || p.residentialAddress || p.homeAddress || '';
    const nok = p.nextOfKin || p.nextOfKinName || p.emergencyContactName || '';
    const nokContact = p.nextOfKinContact || p.nextOfKinPhone || p.emergencyContact || '';
    const sex = titleCaseSex(p.gender || p.sex);
    setPartI(prev => ({
      ...prev,
      ...onlyKnownKeys(prev as unknown as Record<string, unknown>, {
        clientName: getPatientName(p), patientName: getPatientName(p), fullName: getPatientName(p),
        folderNumber: p.folderNumber || p.folderNo || '', folderNo: p.folderNumber || '',
        age, sex, gender: sex,
        dateOfBirth: fmtDate(dob), dob: fmtDate(dob),
        contact, phone: contact, phoneNumber: contact, telephone: contact,
        address, residentialAddress: address, homeAddress: address,
        occupation: p.occupation || '', maritalStatus: p.maritalStatus || '',
        nextOfKin: nok, nextOfKinName: nok, nextOfKinContact: nokContact,
        contactBackName: signer, referrerName: signer, referrerTitle: signerTitle,
      }),
    }));
  }, [selectedPatientId, selectedPatient, signer, signerTitle]);

  // ── Auto-fill: visit → Part I visit fields ─────────────────────────────────
  const selectedAttendance: any = useMemo(
    () => [...attendances, ...(prefilledAttendance ? [prefilledAttendance] : [])]
      .find((a: any) => String(a.id || a._id) === selectedAttendanceId),
    [attendances, prefilledAttendance, selectedAttendanceId],
  );
  useEffect(() => {
    if (!selectedAttendanceId || !selectedAttendance) { lastAutoAttendanceId.current = ''; return; }
    if (lastAutoAttendanceId.current === String(selectedAttendanceId)) return;
    lastAutoAttendanceId.current = String(selectedAttendanceId);
    const v = selectedAttendance;
    setPartI(prev => ({
      ...prev,
      ...onlyKnownKeys(prev as unknown as Record<string, unknown>, {
        attendanceNumber: v.attendanceNumber || '', visitNumber: v.attendanceNumber || '',
        visitDate: fmtDate(v.dateTime || v.date), dateOfVisit: fmtDate(v.dateTime || v.date),
        attendanceType: v.attendanceType || '', encounterCategory: v.encounterCategory || '',
        clinicName: v.clinicName || v.clinic || '',
      }),
    }));
  }, [selectedAttendanceId, selectedAttendance]);

  // ── Derived: reference preview, required-field checklist ───────────────────
  const previewRefNo = useMemo(() => {
    const d = new Date();
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    return `${referralType === 'outgoing' ? 'REF-OUT' : 'REF-IN'}-${ymd}-XXXX`;
  }, [referralType]);

  const facility = (referralType === 'outgoing' ? details.referredToFacility : details.referredFromFacility).trim();
  const sections = referralType === 'outgoing' ? PART_I_SECTIONS : PART_II_SECTIONS;
  const partValues = (referralType === 'outgoing' ? partI : partII) as unknown as Record<string, string>;
  const missingFields = useMemo(() => missingRequired(sections, partValues), [sections, partValues]);
  const checklist = [
    { label: 'Patient selected', done: !!selectedPatientId },
    ...(referralType === 'outgoing' && linkedAttendanceId ? [{ label: 'Visit selected', done: !!selectedAttendanceId }] : []),
    { label: referralType === 'outgoing' ? 'Facility referred to' : 'Facility referred from', done: !!facility },
    ...missingFields.map(label => ({ label, done: false })),
  ];
  const remaining = checklist.filter(item => !item.done).length;

  const setDetail = <K extends keyof typeof EMPTY_DETAILS>(key: K, value: (typeof EMPTY_DETAILS)[K]) => {
    setDirty(true);
    setDetails(prev => ({ ...prev, [key]: value }));
  };

  const switchType = (next: ReferralType) => {
    if (next === referralType) return;
    setReferralType(next);
    setFormErrors([]);
  };

  const leave = () => {
    if (dirty && !window.confirm('Discard this referral? What you have entered will be lost.')) return;
    navigate('/dashboard/referrals');
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (submitting) return;
    const fail = (title: string, message: string, list?: string[]) => {
      toastError(title, message);
      setFormErrors(list ?? []);
      if (list?.length) window.setTimeout(() => errorsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
    };
    if (!selectedPatientId) return fail('Patient required', 'Select a patient before submitting.');
    if (referralType === 'outgoing' && linkedAttendanceId && !selectedAttendanceId) {
      return fail('Visit required', 'Select and verify the visit for this clinical referral before submitting.');
    }
    if (!facility) {
      return fail('Facility required', referralType === 'outgoing' ? 'Enter the facility to refer to.' : 'Enter the facility that referred the patient.');
    }
    if (missingFields.length) {
      return fail('Incomplete form', `Complete ${missingFields.length} required field${missingFields.length > 1 ? 's' : ''}`, missingFields);
    }
    setFormErrors([]);
    setSubmitting(true);
    try {
      let created: any;
      if (referralType === 'outgoing') {
        created = await createOutgoingReferral({
          patientId: selectedPatientId,
          attendanceId: selectedAttendanceId || undefined,
          referralReason: partI.reasonForReferral,
          referralNotes: details.referralNotes,
          urgency: details.urgency,
          referredToFacility: details.referredToFacility.trim(),
          referredToDoctor: details.referredToDoctor,
          referredToDepartment: details.referredToDepartment,
          structuredForm: { partI },
        });
        success('Referral created', 'The outgoing referral has been recorded.');
      } else {
        created = await createIncomingReferral({
          patientId: selectedPatientId,
          attendanceId: selectedAttendanceId || undefined,
          referralReason: partII.findings,
          referralNotes: details.referralNotes,
          urgency: details.urgency,
          referredFromFacility: details.referredFromFacility.trim(),
          referredFromDoctor: details.referredFromDoctor,
          structuredForm: { partII },
        });
        success('Referral recorded', 'The incoming referral has been recorded.');
      }
      setDirty(false);
      const id = created?.data?.id || created?.id;
      // Straight to the new referral, where it can be printed or sent.
      navigate(id ? `/dashboard/referrals/${id}` : '/dashboard/referrals', { replace: true });
    } catch (err: any) {
      toastError('Could not create referral', err?.response?.data?.message || err?.message || 'Failed to create referral');
    } finally {
      setSubmitting(false);
    }
  };

  const submitButton = (
    <Button
      variant="soft" accent={referralType === 'outgoing' ? 'cyan' : 'green'} icon={Send}
      loading={submitting} disabled={submitting} onClick={() => handleSubmit()}
    >
      {submitting ? 'Creating…' : `Create ${referralType === 'outgoing' ? 'outgoing' : 'incoming'} referral`}
    </Button>
  );

  const urgencyMeta = URGENCY_OPTIONS.find(o => o.value === details.urgency) ?? URGENCY_OPTIONS[0];
  const patientName = selectedPatient ? getPatientName(selectedPatient) : '';

  if (!canCreateAnyReferral(user?.role)) {
    return (
      <div className="space-y-4 sm:space-y-5 p-3 sm:p-4 lg:p-6">
        <PageHeader title="New Referral" subtitle="Record a referral to, or from, another facility" icon={Send} accent="cyan" onBack={() => navigate('/dashboard/referrals')} />
        <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-8 text-center">
          <p className="text-sm font-semibold text-[var(--text-primary)]">Your role can read referrals but not create them</p>
          <p className="mx-auto mt-1 max-w-md text-xs text-[var(--text-secondary)]">Ask a doctor or the records office to raise this referral, or contact an administrator if you should have access.</p>
          <div className="mt-4"><Button variant="secondary" onClick={() => navigate('/dashboard/referrals')}>Back to referrals</Button></div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-5 p-3 sm:p-4 lg:space-y-6 lg:p-6">
      <PageHeader
        title="New Referral"
        subtitle="Record a referral to, or from, another facility"
        icon={Send}
        accent="cyan"
        onBack={leave}
        meta={<>Reference {previewRefNo}</>}
      />

      <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        {/* ── Main column ─────────────────────────────────────────────── */}
        <div className="min-w-0 space-y-4 sm:space-y-5">
          <Card icon={ArrowUpRight} title="Direction" hint="Outgoing sends a patient away with Part I. Incoming records a patient received, with the Part II report.">
            <Segmented
              aria-label="Referral direction" accent="cyan" value={referralType}
              onChange={v => switchType(v as ReferralType)}
              options={[
                ...(mayCreateOutgoing ? [{ value: 'outgoing', label: 'Outgoing', icon: ArrowUpRight }] : []),
                ...(mayCreateIncoming ? [{ value: 'incoming', label: 'Incoming', icon: ArrowDownLeft }] : []),
              ]}
            />
          </Card>

          <Card
            icon={User} title="Patient and visit" hint="Pick once — the register details fill the form below."
            aside={selectedPatient && (
              <span className="rounded-full bg-[var(--icon-green-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--icon-green-text)]">Auto-filled from register</span>
            )}
          >
            <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] p-4">
              <PatientAttendanceSelector
                patients={patients}
                attendances={prefilledAttendance && !attendances.some((item: any) => String(item.id || item._id) === String(prefilledAttendance.id || prefilledAttendance._id))
                  ? [...attendances, prefilledAttendance] : attendances}
                selectedPatientId={selectedPatientId}
                selectedAttendanceId={selectedAttendanceId}
                onPatientSelect={(id: string) => { setDirty(true); setSelectedPatientId(id); }}
                onPatientRecordSelect={setSelectedPatientRecord}
                onAttendanceSelect={(id: string) => { setDirty(true); setSelectedAttendanceId(id); }}
                onClearSelection={() => { setSelectedPatientId(''); setSelectedPatientRecord(null); setSelectedAttendanceId(''); }}
                autoSelectMostRecent={!linkedAttendanceId}
              />
            </div>
            {selectedPatient && (
              <div className="mt-3 grid grid-cols-2 gap-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] px-4 py-3 text-[11px] sm:grid-cols-4">
                <div><span className="block text-[var(--text-tertiary)]">Patient</span><b className="text-[var(--text-primary)]">{patientName}</b></div>
                <div><span className="block text-[var(--text-tertiary)]">Folder #</span><b className="text-[var(--text-primary)]">{getPatientFolderNumber(selectedPatient) || '—'}</b></div>
                <div><span className="block text-[var(--text-tertiary)]">Age / Sex</span><b className="text-[var(--text-primary)]">{ageLabel(selectedPatient.ageDisplay || selectedPatient.age || ageFromDob(selectedPatient.dateOfBirth || selectedPatient.dob)) || '—'} · {selectedPatient.gender || selectedPatient.sex || '—'}</b></div>
                <div><span className="block text-[var(--text-tertiary)]">Contact</span><b className="text-[var(--text-primary)]">{selectedPatient.contact || selectedPatient.phone || selectedPatient.phoneNumber || '—'}</b></div>
              </div>
            )}
            {selectedPatientId && selectedAttendance && (
              <div className="mt-3 rounded-xl border border-[var(--border-color)] bg-[var(--icon-cyan-bg)]/50 px-4 py-3">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--icon-cyan-text)]"><Stethoscope className="h-3.5 w-3.5" /> Visit being referred from</p>
                <div className="grid grid-cols-2 gap-3 text-[11px] sm:grid-cols-4">
                  <div><span className="block text-[var(--text-tertiary)]">Visit #</span><b className="text-[var(--text-primary)]">{getAttendanceNumber(selectedAttendance) || '—'}</b></div>
                  <div><span className="block text-[var(--text-tertiary)]">Date</span><b className="text-[var(--text-primary)]">{formatDate(selectedAttendance.dateTime)}</b></div>
                  <div><span className="block text-[var(--text-tertiary)]">Type</span><b className="capitalize text-[var(--text-primary)]">{selectedAttendance.attendanceType || '—'}</b></div>
                  <div><span className="block text-[var(--text-tertiary)]">Status</span><b className="capitalize text-[var(--text-primary)]">{selectedAttendance.status || '—'}</b></div>
                </div>
              </div>
            )}
          </Card>

          <Card icon={Building} title={referralType === 'outgoing' ? 'Referred to' : 'Referred from'} hint="Where the patient is going, and how soon they need to be seen.">
            <div className="space-y-4">
              {referralType === 'outgoing' ? (
                <>
                  <LabeledInput label="Facility" required icon={Building} value={details.referredToFacility}
                    onChange={v => setDetail('referredToFacility', v)} placeholder="e.g. Tamale Teaching Hospital" />
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <LabeledInput label="Doctor" icon={Stethoscope} value={details.referredToDoctor}
                      onChange={v => setDetail('referredToDoctor', v)} placeholder="Doctor's name" />
                    <LabeledInput label="Department" icon={Target} value={details.referredToDepartment}
                      onChange={v => setDetail('referredToDepartment', v)} placeholder="e.g. Cardiology" />
                  </div>
                </>
              ) : (
                <>
                  <LabeledInput label="Facility" required icon={Building} value={details.referredFromFacility}
                    onChange={v => setDetail('referredFromFacility', v)} placeholder="e.g. Savelugu Municipal Hospital" />
                  <LabeledInput label="Referring doctor" icon={Stethoscope} value={details.referredFromDoctor}
                    onChange={v => setDetail('referredFromDoctor', v)} placeholder="Doctor's name" />
                </>
              )}
              <div>
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]"><AlertCircle className="h-3.5 w-3.5 text-[var(--icon-cyan-text)]" /> Urgency</p>
                <div role="radiogroup" aria-label="Urgency" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {URGENCY_OPTIONS.map(opt => {
                    const active = details.urgency === opt.value;
                    return (
                      <button
                        key={opt.value} type="button" role="radio" aria-checked={active}
                        onClick={() => setDetail('urgency', opt.value)}
                        className={`rounded-lg border-2 p-3 text-left transition-all ${active ? `${opt.tone} shadow-sm` : 'border-[var(--border-color)] bg-[var(--bg-main)] hover:border-[var(--icon-cyan-text)]/40'}`}
                      >
                        <span className="flex items-center justify-between">
                          <span className={`text-sm font-bold ${active ? '' : 'text-[var(--text-primary)]'}`}>{opt.label}</span>
                          {active && <BadgeCheck className="h-4 w-4" />}
                        </span>
                        <span className="text-[11px] text-[var(--text-secondary)]">{opt.description}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </Card>

          <Card
            icon={ClipboardList}
            title={referralType === 'outgoing' ? 'Part I — Referral by the health worker' : 'Part II — Report back by the receiving facility'}
            hint={referralType === 'outgoing' ? 'Travels with the patient.' : 'Filed against the referral.'}
          >
            {referralType === 'outgoing' ? (
              <ReferralPartFields sections={PART_I_SECTIONS} values={partI as unknown as Record<string, string>}
                onChange={(key, value) => { setDirty(true); setPartI(prev => ({ ...prev, [key]: value })); }} tone="cyan" />
            ) : (
              <ReferralPartFields sections={PART_II_SECTIONS} values={partII as unknown as Record<string, string>}
                onChange={(key, value) => { setDirty(true); setPartII(prev => ({ ...prev, [key]: value })); }} tone="green" />
            )}
            {formErrors.length > 0 && (
              <div ref={errorsRef} role="alert" className="mt-4 rounded-lg border border-[var(--icon-red-text)]/30 bg-[var(--icon-red-bg)] px-3 py-2.5">
                <p className="text-xs font-semibold text-[var(--icon-red-text)]">Complete these before submitting</p>
                <ul className="mt-1 list-inside list-disc space-y-0.5 text-xs text-[var(--icon-red-text)]">
                  {formErrors.map(label => <li key={label}>{label}</li>)}
                </ul>
              </div>
            )}
          </Card>

          <Card icon={FileText} title="Additional notes" hint="Optional — anything the receiving facility should know that does not fit the form.">
            <textarea
              rows={3} value={details.referralNotes} aria-label="Additional notes"
              onChange={e => setDetail('referralNotes', e.target.value)}
              placeholder="Anything the receiving facility should know…"
              className={`${INPUT} w-full resize-none`}
            />
          </Card>

          {/* Phones and tablets: the sidebar sits below, so the actions repeat here. */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] px-4 py-3 lg:hidden">
            <Button variant="secondary" onClick={leave}>Cancel</Button>
            {submitButton}
          </div>
        </div>

        {/* ── Summary sidebar ─────────────────────────────────────────── */}
        <aside className="min-w-0">
          <div className="space-y-4 lg:sticky lg:top-4">
            <section className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-4 sm:p-5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--text-tertiary)]">Summary</h2>
              <dl className="mt-3 space-y-2.5 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <dt className="text-[var(--text-secondary)]">Direction</dt>
                  <dd className="font-semibold capitalize text-[var(--text-primary)]">{referralType}</dd>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <dt className="flex items-center gap-1 text-[var(--text-secondary)]"><Hash className="h-3 w-3" /> Reference</dt>
                  <dd className="break-all text-right font-mono text-xs font-semibold text-[var(--text-primary)]">{previewRefNo}</dd>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <dt className="text-[var(--text-secondary)]">Patient</dt>
                  <dd className="text-right font-semibold text-[var(--text-primary)]">{patientName || <span className="font-normal text-[var(--text-tertiary)]">Not selected</span>}</dd>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <dt className="text-[var(--text-secondary)]">{referralType === 'outgoing' ? 'To' : 'From'}</dt>
                  <dd className="text-right font-semibold text-[var(--text-primary)]">{facility || <span className="font-normal text-[var(--text-tertiary)]">Not entered</span>}</dd>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <dt className="text-[var(--text-secondary)]">Urgency</dt>
                  <dd className="font-semibold text-[var(--text-primary)]">{urgencyMeta.label}</dd>
                </div>
              </dl>
            </section>

            <section className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-4 sm:p-5" aria-live="polite">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--text-tertiary)]">Before you submit</h2>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${remaining === 0 ? 'bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]' : 'bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)]'}`}>
                  {remaining === 0 ? 'Ready' : `${remaining} left`}
                </span>
              </div>
              <ul className="mt-3 space-y-1.5">
                {checklist.map(item => (
                  <li key={item.label} className={`flex items-start gap-2 text-xs ${item.done ? 'text-[var(--text-tertiary)]' : 'text-[var(--text-primary)]'}`}>
                    {item.done
                      ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-[var(--icon-green-text)]" />
                      : <Circle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-[var(--text-tertiary)]" />}
                    <span className={item.done ? 'line-through' : ''}>{item.label}</span>
                  </li>
                ))}
              </ul>
              {remaining === 0 && <p className="mt-2 text-xs text-[var(--text-secondary)]">Everything required is filled in.</p>}
            </section>

            <div className="hidden items-center justify-between gap-3 lg:flex">
              <Button variant="secondary" onClick={leave}>Cancel</Button>
              {submitButton}
            </div>
          </div>
        </aside>
      </form>
    </div>
  );
}
