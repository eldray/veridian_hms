import { formatDate } from '../utils/dateFormat';
import { useSmartBack } from '../utils/useSmartBack';
// src/pages/Referrals.tsx — the referrals register (list, filters, print / send / accept).
// Shared PageHeader + SearchInput + FilterSelect + Segmented + Pagination from components/ui,
// var(--*) tokens only. Creating a referral is its own page: pages/NewReferral.tsx.
import { useState, useEffect, useMemo } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useToast } from '../store/toastStore';
import { useAuthStore } from '../store/authStore';
import { canChangeReferralStatus, canCreateAnyReferral } from '../config/referralPermissions';
import { useHospitalStore } from '../store/hospitalStore';
import { generatePDF, openPrintWindow } from '../utils/pdfGenerator';
import { getPatientName, getPatientFolderNumber, getAttendanceNumber } from '../utils/patient';
import SendDocumentModal from '../components/SendDocumentModal';
import ReferralReportBackModal from '../components/referral/ReferralReportBackModal';
import {
  emptyPartII,
  partHasContent } from '../components/referral/referralForm';
import {
  getReferrals,
  updateReferralStatus,
  getReferralStats } from '../api';
import {
  ArrowLeft, Send, Printer, UserPlus, Clock, CheckCircle, XCircle, Activity,
  RefreshCw, Building, Stethoscope, MessageSquare, ArrowUpRight, ArrowDownLeft, LayoutGrid, List,
  X, Calendar, Check, Hash, Eye } from 'lucide-react';
import {
  Badge, Button, FilterSelect, PageHeader,
  Pagination, SearchInput, Segmented, TABLE_SHELL, TD, TH, TH_ROW, TR } from '../components/ui';

interface Referral {
  id: string;
  referralNumber: string;
  referralType: 'outgoing' | 'incoming';
  status: 'pending' | 'accepted' | 'completed' | 'cancelled';
  urgency: 'routine' | 'urgent' | 'stat';
  referralReason: string;
  referralNotes?: string;
  referredToFacility?: string;
  referredToDoctor?: string;
  referredToDepartment?: string;
  referredFromFacility?: string;
  referredFromDoctor?: string;
  referralDate: string;
  patient: {
    id: string; surname: string; otherNames: string; folderNumber: string;
    dateOfBirth: string; gender: string; contact: string;
  };
  attendance?: {
    id: string; attendanceNumber: string; dateTime?: string;
    attendanceType?: string; encounterCategory?: string;
  } | null;
  createdBy?: { fullName: string; role: string };
  outcomeNotes?: string;
  structuredForm?: { partI?: Record<string, unknown>; partII?: Record<string, unknown> } | null;
}
type ViewMode = 'table' | 'cards';

// ── Badges — var(--*) tokens only, no hard-coded colours ─────────────────────
const StatusBadge: React.FC<{ status: string; size?: 'sm' | 'md' }> = ({ status, size = 'sm' }) => {
  const map: Record<string, { cls: string; Icon: React.ElementType; label: string }> = {
    pending:   { cls: 'bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)]', Icon: Clock,       label: 'Pending' },
    accepted:  { cls: 'bg-[var(--icon-blue-bg)] text-[var(--icon-blue-text)]',     Icon: Check,       label: 'Accepted' },
    completed: { cls: 'bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]',   Icon: CheckCircle, label: 'Completed' },
    cancelled: { cls: 'bg-[var(--icon-red-bg)] text-[var(--icon-red-text)]',       Icon: XCircle,     label: 'Cancelled' } };
  const cfg = map[status] || map.pending;
  const Icon = cfg.Icon;
  return (
    <span className={`inline-flex items-center rounded-full font-semibold ${cfg.cls} ${size === 'sm' ? 'px-2 py-0.5 text-[10px] gap-1' : 'px-2.5 py-1 text-xs gap-1.5'}`}>
      <Icon className={size === 'sm' ? 'w-2.5 h-2.5' : 'w-3 h-3'} />{cfg.label}
    </span>
  );
};
const UrgencyBadge: React.FC<{ urgency: string; size?: 'sm' | 'md' }> = ({ urgency, size = 'sm' }) => {
  const map: Record<string, { cls: string; label: string; dot: string }> = {
    routine: { cls: 'bg-[var(--bg-main)] text-[var(--text-secondary)] border border-[var(--border-color)]', label: 'Routine', dot: 'bg-[var(--text-tertiary)]' },
    urgent:  { cls: 'bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)] border border-[var(--icon-yellow-text)]/30', label: 'Urgent', dot: 'bg-[var(--icon-yellow-text)]' },
    stat:    { cls: 'bg-[var(--icon-red-bg)] text-[var(--icon-red-text)] border border-[var(--icon-red-text)]/30', label: 'STAT', dot: 'bg-[var(--icon-red-text)]' } };
  const cfg = map[urgency] || map.routine;
  return (
    <span className={`inline-flex items-center rounded-full font-bold ${cfg.cls} ${size === 'sm' ? 'px-2 py-0.5 text-[10px] gap-1' : 'px-2.5 py-1 text-xs gap-1.5'}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot} ${urgency === 'stat' ? 'animate-pulse' : ''}`} />{cfg.label}
    </span>
  );
};
const TypeBadge: React.FC<{ type: 'outgoing' | 'incoming'; size?: 'sm' | 'md' }> = ({ type, size = 'sm' }) => {
  const cls = size === 'sm' ? 'px-2 py-0.5 text-[10px] gap-1' : 'px-2.5 py-1 text-xs gap-1.5';
  const iconCls = size === 'sm' ? 'w-2.5 h-2.5' : 'w-3 h-3';
  if (type === 'outgoing') return (
    <span className={`inline-flex items-center rounded-full font-semibold bg-[var(--icon-blue-bg)] text-[var(--icon-blue-text)] ${cls}`}>
      <ArrowUpRight className={iconCls} /> Outgoing
    </span>
  );
  return (
    <span className={`inline-flex items-center rounded-full font-semibold bg-[var(--icon-green-bg)] text-[var(--icon-green-text)] ${cls}`}>
      <ArrowDownLeft className={iconCls} /> Incoming
    </span>
  );
};
const initials = (name: string) =>
  name.split(' ').filter(Boolean).slice(0, 2).map(p => p[0]?.toUpperCase() ?? '').join('');

// ── Auto-fill helpers ─────────────────────────────────────────────────────────
// Only write a value when the form actually has that key, and never clobber
// a clinical field the user already typed.
const onlyKnownKeys = <T extends Record<string, unknown>>(prev: T, values: Record<string, unknown>): Partial<T> => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    if (k in prev && v !== undefined && v !== null && v !== '') out[k] = v;
  }
  return out as Partial<T>;
};
const ageFromDob = (dob: any): string => {
  if (!dob) return '';
  const d = new Date(dob);
  if (!Number.isFinite(d.getTime())) return '';
  const now = new Date();
  let years = now.getFullYear() - d.getFullYear();
  if (now.getMonth() < d.getMonth() || (now.getMonth() === d.getMonth() && now.getDate() < d.getDate())) years -= 1;
  return years >= 0 && years <= 125 ? `${years} years` : '';
};
const fmtDate = (v: any) => {
  if (!v) return '';
  const d = new Date(v);
  return Number.isFinite(d.getTime()) ? formatDate(d) : String(v);
};

export default function Referrals() {
  const goBack = useSmartBack('/dashboard');
  const navigate = useNavigate();
  const location = useLocation();
  const [urlSearchParams] = useSearchParams();
  const { success, error: toastError } = useToast();
  const { hospital } = useHospitalStore();
  const { user } = useAuthStore();

  // Creating a referral now lives on its own page. Older links that still point here with a
  // patient (router state or ?patientId=…) are forwarded there with the same context.
  useEffect(() => {
    const context = (location.state as { referralContext?: Record<string, string> } | null)?.referralContext
      ?? (urlSearchParams.get('patientId') ? Object.fromEntries(urlSearchParams.entries()) : null);
    if (context) navigate('/dashboard/referrals/new', { replace: true, state: { referralContext: context } });
  }, [location.state, urlSearchParams, navigate]);

  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [showStats, setShowStats] = useState(true);
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterType, setFilterType] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get('filter');
    return requested === 'incoming' || requested === 'outgoing' ? requested : 'all';
  });
  const [filterUrgency, setFilterUrgency] = useState('all');
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [showSendModal, setShowSendModal] = useState(false);
  const [sendReferral, setSendReferral] = useState<Referral | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const saved = localStorage.getItem('referralsViewMode');
    return (saved as ViewMode) || 'table';
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => {
    const saved = localStorage.getItem('referralsPageSize');
    return saved ? parseInt(saved, 10) : 20;
  });
  const [acceptTarget, setAcceptTarget] = useState<Referral | null>(null);
  const [acceptPartII, setAcceptPartII] = useState<Record<string, string>>(() => emptyPartII());
  const [accepting, setAccepting] = useState(false);

  useEffect(() => { localStorage.setItem('referralsViewMode', viewMode); }, [viewMode]);
  useEffect(() => { localStorage.setItem('referralsPageSize', String(pageSize)); }, [pageSize]);

  const fetchReferrals = async () => {
    try {
      const params: any = {};
      if (filterStatus !== 'all') params.status = filterStatus;
      if (filterType !== 'all') params.referralType = filterType;
      const response = await getReferrals(params);
      let data: Referral[] = [];
      if (Array.isArray(response)) data = response;
      else if (Array.isArray(response?.data)) data = response.data;
      setReferrals(data.map(r => ({ ...r, id: r.id || (r as any)._id })));
    } catch (err: any) { toastError('Error', err.response?.data?.message || 'Failed to fetch referrals'); }
  };
  const fetchStats = async () => {
    try { const res = await getReferralStats(); setStats(res?.data || res); } catch { /* optional */ }
  };

  useEffect(() => { fetchReferrals(); fetchStats(); }, [filterStatus, filterType]);
  useEffect(() => { setCurrentPage(1); }, [filterStatus, filterType, filterUrgency, searchQuery, pageSize]);

  const openAcceptDialog = (referral: Referral) => {
    setAcceptTarget(referral);
    setAcceptPartII({
      ...emptyPartII({
        institutionName: hospital?.name || '',
        receiverName: user?.fullName || '',
        receiverTitle: user?.role ? String(user.role).replace(/_/g, ' ') : '',
      }),
      ...(referral.structuredForm?.partII as Record<string, string> | undefined),
    });
  };
  const handleAcceptWithReportBack = async (partIIValues: Record<string, string>) => {
    if (!acceptTarget) return;
    setAccepting(true);
    try {
      await updateReferralStatus(acceptTarget.id, 'accepted', undefined, partIIValues);
      success('Referral accepted', 'Part II report back recorded');
      setAcceptTarget(null);
      fetchReferrals(); fetchStats();
    } catch (err: any) { toastError('Error', err.response?.data?.message || 'Failed to accept referral'); }
    finally { setAccepting(false); }
  };
  const handleStatusUpdate = async (id: string, status: string) => {
    try {
      await updateReferralStatus(id, status);
      success('Updated', `Referral marked as ${status}`);
      fetchReferrals(); fetchStats();
    } catch (err: any) { toastError('Error', err.response?.data?.message || 'Failed to update status'); }
  };
  const handlePrintLetter = async (referral: Referral) => {
    if (!referral?.id) { toastError('Error', 'Referral ID is missing'); return; }
    setPrintingId(referral.id);
    try {
      const patientName = getPatientName(referral);
      const structuredForm = referral.structuredForm ?? null;
      const hasStructured = partHasContent(structuredForm?.partI) || partHasContent(structuredForm?.partII);
      const html = generatePDF(hasStructured ? 'referralForm' : 'referral', {
        referral: {
          ...referral,
          referralNumber: referral.referralNumber,
          referralDate: referral.referralDate,
          referralType: referral.referralType,
          urgency: referral.urgency,
          referralReason: referral.referralReason,
          referralNotes: referral.referralNotes || '',
          referredToFacility: referral.referredToFacility || '',
          referredToDoctor: referral.referredToDoctor || '',
          referredToDepartment: referral.referredToDepartment || '',
          referredFromFacility: referral.referredFromFacility || '',
          referredFromDoctor: referral.referredFromDoctor || '',
          structuredForm,
        },
        patient: { ...referral.patient, fullName: patientName },
      }, hospital);
      openPrintWindow(html, `Referral_${referral.referralNumber}`);
      success('Print ready', hasStructured ? 'Referral form opened' : 'Referral letter opened');
    } catch (err) {
      console.error('Print error:', err);
      toastError('Print failed', 'Could not generate referral letter');
    } finally { setPrintingId(null); }
  };

  const displayedReferrals = useMemo(() => {
    let list = referrals;
    if (filterUrgency !== 'all') list = list.filter(r => r.urgency === filterUrgency);
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(r =>
        r.referralNumber?.toLowerCase().includes(q) ||
        getPatientName(r).toLowerCase().includes(q) ||
        getPatientName(r).toLowerCase().includes(q) ||
        getPatientFolderNumber(r).toLowerCase().includes(q) ||
        getAttendanceNumber(r).toLowerCase().includes(q) ||
        r.referredToFacility?.toLowerCase().includes(q) ||
        r.referredFromFacility?.toLowerCase().includes(q),
      );
    }
    return list;
  }, [referrals, filterUrgency, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(displayedReferrals.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const startIndex = (safePage - 1) * pageSize;
  const paginatedReferrals = useMemo(
    () => displayedReferrals.slice(startIndex, startIndex + pageSize),
    [displayedReferrals, startIndex, pageSize],
  );
  useEffect(() => { if (currentPage > totalPages) setCurrentPage(totalPages); }, [currentPage, totalPages]);

  const activeFilterCount =
    (filterStatus !== 'all' ? 1 : 0) + (filterType !== 'all' ? 1 : 0) +
    (filterUrgency !== 'all' ? 1 : 0) + (searchQuery ? 1 : 0);

  const canChangeStatus = canChangeReferralStatus(user?.role);
  const canCreate = canCreateAnyReferral(user?.role);

  const rowActions = (ref: Referral) => (
    <div className="flex items-center gap-0.5">
      <Button variant="soft" accent="cyan" size="sm" iconOnly icon={Eye} aria-label="Open referral form" onClick={() => navigate(`/dashboard/referrals/${ref.id}`)} />
      <Button variant="soft" accent="cyan" size="sm" iconOnly icon={Printer} aria-label="Print referral form" disabled={printingId === ref.id} onClick={() => handlePrintLetter(ref)} />
      <Button variant="soft" accent="green" size="sm" iconOnly icon={MessageSquare} aria-label="Send referral" onClick={() => { setSendReferral(ref); setShowSendModal(true); }} />
      {canChangeStatus && ref.status === 'pending' && (
        <>
          <Button variant="soft" accent="green" size="sm" iconOnly icon={CheckCircle} aria-label="Accept and record the Part II report back" onClick={() => openAcceptDialog(ref)} />
          <Button variant="dangerSoft" size="sm" iconOnly icon={XCircle} aria-label="Cancel" onClick={() => handleStatusUpdate(ref.id, 'cancelled')} />
        </>
      )}
      {canChangeStatus && ref.status === 'accepted' && (
        <Button variant="soft" accent="cyan" size="sm" iconOnly icon={CheckCircle} aria-label="Complete" onClick={() => handleStatusUpdate(ref.id, 'completed')} />
      )}
    </div>
  );

  return (
    <div className="space-y-4 sm:space-y-6 p-4 sm:p-6">
      <PageHeader title="Patient Referrals" subtitle="Manage outgoing and incoming referrals"
        icon={Send} accent="cyan"
        meta={<>{referrals.length} referrals loaded</>}
        actions={<>
          <Button icon={ArrowLeft} variant="secondary" onClick={goBack}>Back</Button>
          <Button icon={RefreshCw} loading={refreshing} onClick={async () => { setRefreshing(true); await Promise.all([fetchReferrals(), fetchStats()]); setRefreshing(false); }}>Refresh</Button>
          <Button variant="secondary" icon={Activity} onClick={() => setShowStats(s => !s)}>{showStats ? 'Hide stats' : 'Stats'}</Button>
          {canCreate && <Button variant="soft" accent="cyan" icon={UserPlus} onClick={() => navigate('/dashboard/referrals/new')}>New Referral</Button>}
        </>} />

      {sendReferral && (
        <SendDocumentModal
          open={showSendModal}
          onClose={() => { setShowSendModal(false); setSendReferral(null); }}
          patient={sendReferral.patient}
          documentType="referral"
          entityId={sendReferral.id}
        />
      )}
      <ReferralReportBackModal
        open={!!acceptTarget} referral={acceptTarget} submitting={accepting}
        values={acceptPartII} onValuesChange={setAcceptPartII}
        onClose={() => { if (!accepting) setAcceptTarget(null); }}
        onSubmit={handleAcceptWithReportBack}
      />

      {/* Stats — same shape as Patients */}
      {showStats && stats && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: 'Total Referrals', value: stats.totalReferrals || 0, Icon: Send, bg: 'bg-[var(--icon-cyan-bg)]', color: 'text-[var(--icon-cyan-text)]' },
            { label: 'Outgoing', value: stats.byType?.find((t: any) => t.referralType === 'outgoing')?._count || 0, Icon: ArrowUpRight, bg: 'bg-[var(--icon-blue-bg)]', color: 'text-[var(--icon-blue-text)]' },
            { label: 'Incoming', value: stats.byType?.find((t: any) => t.referralType === 'incoming')?._count || 0, Icon: ArrowDownLeft, bg: 'bg-[var(--icon-green-bg)]', color: 'text-[var(--icon-green-text)]' },
            { label: 'Pending', value: stats.byStatus?.find((s: any) => s.status === 'pending')?._count || 0, Icon: Clock, bg: 'bg-[var(--icon-yellow-bg)]', color: 'text-[var(--icon-yellow-text)]' },
          ].map(s => (
            <div key={s.label} className="bg-[var(--bg-card)] rounded-xl p-4 border border-[var(--border-color)] flex items-center justify-between">
              <div><p className="text-xs text-[var(--text-secondary)]">{s.label}</p><p className="text-2xl font-bold text-[var(--text-primary)] mt-1">{s.value}</p></div>
              <div className={`w-10 h-10 rounded-xl ${s.bg} flex items-center justify-center`}><s.Icon className={`w-5 h-5 ${s.color}`} /></div>
            </div>
          ))}
        </div>
      )}

      {/* Filter bar — Patients pattern */}
      <div className="bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] p-3 sm:p-4">
        <div className="flex flex-col lg:flex-row gap-3 lg:items-center lg:justify-between">
          <SearchInput className="w-full lg:max-w-sm" value={searchQuery} onChange={setSearchQuery} placeholder="Search by referral #, patient name, folder, or facility…" />
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <FilterSelect aria-label="Status" value={filterStatus} onChange={setFilterStatus}
              options={[{ value: 'all', label: 'All Statuses' }, { value: 'pending', label: 'Pending' }, { value: 'accepted', label: 'Accepted' }, { value: 'completed', label: 'Completed' }, { value: 'cancelled', label: 'Cancelled' }]} />
            <FilterSelect aria-label="Type" value={filterType} onChange={setFilterType}
              options={[{ value: 'all', label: 'All Types' }, { value: 'outgoing', label: 'Outgoing' }, { value: 'incoming', label: 'Incoming' }]} />
            <FilterSelect aria-label="Urgency" value={filterUrgency} onChange={setFilterUrgency}
              options={[{ value: 'all', label: 'All Urgencies' }, { value: 'routine', label: 'Routine' }, { value: 'urgent', label: 'Urgent' }, { value: 'stat', label: 'STAT' }]} />
            <Segmented aria-label="Referral layout" accent="cyan" value={viewMode} onChange={(v) => setViewMode(v as ViewMode)}
              options={[{ value: 'table', label: 'Table', icon: List }, { value: 'cards', label: 'Cards', icon: LayoutGrid }]} />
          </div>
        </div>
        {activeFilterCount > 0 && (
          <div className="flex items-center gap-2 mt-3 pt-3 border-t border-[var(--border-color)] flex-wrap">
            <span className="text-xs text-[var(--text-tertiary)] font-medium">Active:</span>
            {searchQuery && <Badge tone="cyan">Search: "{searchQuery}"<button onClick={() => setSearchQuery('')} aria-label="Clear search"><X className="w-3 h-3" /></button></Badge>}
            {filterStatus !== 'all' && <Badge tone="cyan" className="capitalize">Status: {filterStatus}<button onClick={() => setFilterStatus('all')} aria-label="Clear status filter"><X className="w-3 h-3" /></button></Badge>}
            {filterType !== 'all' && <Badge tone="cyan" className="capitalize">Type: {filterType}<button onClick={() => setFilterType('all')} aria-label="Clear type filter"><X className="w-3 h-3" /></button></Badge>}
            {filterUrgency !== 'all' && <Badge tone="cyan" className="uppercase">Urgency: {filterUrgency}<button onClick={() => setFilterUrgency('all')} aria-label="Clear urgency filter"><X className="w-3 h-3" /></button></Badge>}
            <Button variant="secondary" size="sm" onClick={() => { setSearchQuery(''); setFilterStatus('all'); setFilterType('all'); setFilterUrgency('all'); }}>Clear all</Button>
            <span className="ml-auto text-xs text-[var(--text-tertiary)]">{displayedReferrals.length} of {referrals.length}</span>
          </div>
        )}
      </div>

      {/* List */}
      {displayedReferrals.length === 0 ? (
        <div className="bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] p-8 text-center">
          <div className="w-16 h-16 bg-[var(--bg-main)] rounded-full flex items-center justify-center mx-auto mb-4">
            <Send className="w-8 h-8 text-[var(--text-tertiary)] opacity-40" />
          </div>
          <p className="text-sm font-semibold text-[var(--text-primary)]">No referrals found</p>
          <p className="text-xs text-[var(--text-tertiary)] mt-1 max-w-xs mx-auto">
            {activeFilterCount > 0 ? 'Try adjusting your filters or search query' : (canCreate ? 'Create your first referral to get started' : 'No referrals have been recorded yet')}
          </p>
          {activeFilterCount === 0 && canCreate && (
            <div className="mt-4"><Button variant="soft" accent="cyan" icon={UserPlus} onClick={() => navigate('/dashboard/referrals/new')}>New referral</Button></div>
          )}
        </div>
      ) : viewMode === 'table' ? (
        <>
          <div className={TABLE_SHELL}>
            <table className="w-full text-sm">
              <thead><tr className={TH_ROW}>
                <th className={TH}>Ref No.</th><th className={TH}>Patient</th>
                <th className={TH}>Folder #</th><th className={TH}>Attendance #</th>
                <th className={TH}>Type</th><th className={TH}>To / From</th>
                <th className={TH}>Urgency</th><th className={TH}>Status</th>
                <th className={`${TH} whitespace-nowrap`}>Date</th><th className={TH}>Actions</th>
              </tr></thead>
              <tbody>
                {paginatedReferrals.map(ref => (
                  <tr key={ref.id} className={TR}>
                    <td className={TD}><span className="font-mono text-xs font-semibold text-[var(--text-primary)] bg-[var(--bg-main)] px-2 py-1 rounded">{ref.referralNumber}</span></td>
                    <td className={`${TD} sticky left-0 z-10 bg-[var(--bg-card)]`}>
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-full bg-[var(--icon-cyan-bg)] flex items-center justify-center flex-shrink-0">
                          <span className="text-[10px] font-bold text-[var(--icon-cyan-text)]">{initials(getPatientName(ref))}</span>
                        </div>
                        <p className="font-medium text-sm text-[var(--text-primary)] truncate">{getPatientName(ref)}</p>
                      </div>
                    </td>
                    <td className={`${TD} font-mono text-xs`}>{getPatientFolderNumber(ref) || '—'}</td>
                    <td className={`${TD} font-mono text-xs`}>{getAttendanceNumber(ref) || '—'}</td>
                    <td className={TD}><TypeBadge type={ref.referralType} /></td>
                    <td className={TD}>
                      <p className="text-xs font-medium text-[var(--text-primary)] truncate max-w-[200px]">{ref.referralType === 'outgoing' ? ref.referredToFacility : ref.referredFromFacility}</p>
                      {(ref.referredToDoctor || ref.referredFromDoctor) && (
                        <p className="text-[10px] text-[var(--text-tertiary)] truncate flex items-center gap-1"><Stethoscope className="w-2.5 h-2.5" />Dr. {ref.referralType === 'outgoing' ? ref.referredToDoctor : ref.referredFromDoctor}</p>
                      )}
                    </td>
                    <td className={TD}><UrgencyBadge urgency={ref.urgency} /></td>
                    <td className={TD}><StatusBadge status={ref.status} /></td>
                    <td className={`${TD} whitespace-nowrap text-xs text-[var(--text-secondary)]`}>{formatDate(ref.referralDate)}</td>
                    <td className={TD}>{rowActions(ref)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={safePage} totalPages={totalPages} itemsPerPage={pageSize} totalItems={displayedReferrals.length} noun="referrals" onChange={setCurrentPage} />
        </>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {paginatedReferrals.map(ref => (
              <div key={ref.id} className="bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] hover:border-[var(--icon-cyan-text)]/40 hover:shadow-lg transition-all overflow-hidden flex flex-col">
                <div className="p-4 pb-3 border-b border-[var(--border-color)] bg-[var(--bg-main)]">
                  <div className="flex items-start justify-between gap-3 mb-3"><TypeBadge type={ref.referralType} size="md" /><UrgencyBadge urgency={ref.urgency} size="md" /></div>
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[var(--icon-cyan-bg)] flex items-center justify-center flex-shrink-0">
                      <span className="text-xs font-bold text-[var(--icon-cyan-text)]">{initials(getPatientName(ref))}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-[var(--text-primary)] truncate">{getPatientName(ref)}</p>
                      <p className="text-[10px] text-[var(--text-tertiary)] font-mono">{getPatientFolderNumber(ref) || '—'}</p>
                    </div>
                  </div>
                </div>
                <div className="p-4 space-y-3 flex-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--text-tertiary)] flex items-center gap-1"><Hash className="w-3 h-3" /> Ref No.</span>
                    <span className="font-mono text-[11px] font-semibold text-[var(--text-primary)]">{ref.referralNumber}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--text-tertiary)] flex items-center gap-1"><Hash className="w-3 h-3" /> Attendance #</span>
                    <span className="font-mono text-[11px] font-semibold text-[var(--text-primary)]">{getAttendanceNumber(ref) || '—'}</span>
                  </div>
                  <div>
                    <p className="text-[10px] text-[var(--text-tertiary)] uppercase tracking-wider font-semibold mb-1">{ref.referralType === 'outgoing' ? 'Referred To' : 'Referred From'}</p>
                    <p className="text-sm font-semibold text-[var(--text-primary)] truncate flex items-center gap-1.5"><Building className="w-3.5 h-3.5 text-[var(--text-tertiary)] flex-shrink-0" />{ref.referralType === 'outgoing' ? ref.referredToFacility : ref.referredFromFacility}</p>
                    {(ref.referredToDoctor || ref.referredFromDoctor) && (
                      <p className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5 flex items-center gap-1.5"><Stethoscope className="w-3 h-3 text-[var(--text-tertiary)]" />Dr. {ref.referralType === 'outgoing' ? ref.referredToDoctor : ref.referredFromDoctor}</p>
                    )}
                  </div>
                  <div>
                    <p className="text-[10px] text-[var(--text-tertiary)] uppercase tracking-wider font-semibold mb-1">Reason</p>
                    <p className="text-xs text-[var(--text-secondary)] line-clamp-2">{ref.referralReason}</p>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-[var(--text-tertiary)] pt-2"><Calendar className="w-3 h-3" />{formatDate(ref.referralDate)}</div>
                </div>
                <div className="px-4 py-3 bg-[var(--bg-main)] border-t border-[var(--border-color)] flex items-center justify-between gap-2">
                  <StatusBadge status={ref.status} />
                  {rowActions(ref)}
                </div>
              </div>
            ))}
          </div>
          <Pagination page={safePage} totalPages={totalPages} itemsPerPage={pageSize} totalItems={displayedReferrals.length} noun="referrals" onChange={setCurrentPage} />
        </>
      )}
    </div>
  );
}
