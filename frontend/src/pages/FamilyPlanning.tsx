import { formatDate } from '../utils/dateFormat';
// src/pages/FamilyPlanning.tsx — Enhanced UI/UX
import React, { useState, useEffect, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { confirmDialog } from '../context/ConfirmDialog';
import { useLiveRefresh } from '../api/realtime';
import { useFamilyPlanningStore } from '../store/familyPlanningStore';
import { useWorklistStore } from '../store/worklistStore';
import { WorklistViewControls } from '../components/worklist/WorklistViewControls';
import { usePatientStore } from '../store/patientStore';
import { PatientAvatar } from '../components/patients/PatientAvatar';
import { getPatientName, getPatientFolderNumber, getAttendanceNumber } from '../utils/patient';
import { useToast } from '../store/toastStore';
import {
  RefreshCw, X, Plus, Edit, Trash2, Eye, Calendar,
  Users, Shield, TrendingUp, Activity, AlertCircle,
  PieChart, BarChart3, Pill, Clock, CheckCircle, User,
  ShieldCheck, History, FileText, LayoutGrid, List,
  ChevronRight, Info, Heart, Baby, Syringe,
  BadgeCheck, Save, AlertTriangle, UserCheck, Stethoscope,
  Target,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  humanStatus,
  PageHeader,
  Pagination,
  SearchInput,
  Segmented,
  StatCard,
  statusTone,
  Tabs,
  TD,
  TD_MONO,
  TH,
  TH_ROW,
  TR,
  cn,
  type BadgeTone,
} from '../components/ui';

import { CATEGORY_LABELS, FP_METHODS, METHOD_CATEGORY_OF, METHOD_LABELS } from '../utils/familyPlanningMethods';

// ── Shared primitives ──
const CATEGORY_TONES: Record<string, BadgeTone> = {
  modern_short_acting: 'cyan',
  modern_long_acting: 'purple',
  permanent: 'red',
  traditional: 'orange',
  emergency: 'yellow',
};

const StatusBadge: React.FC<{ status: string }> = ({ status }) => (
  <Badge tone={statusTone(status)} dot size="sm">{humanStatus(status)}</Badge>
);

const CategoryBadge: React.FC<{ category: string }> = ({ category }) => (
  <Badge tone={CATEGORY_TONES[category] ?? 'blue'} size="sm">
    {CATEGORY_LABELS[category] || category?.replace(/_/g, ' ') || '—'}
  </Badge>
);

const initials = (name: string) =>
  name.split(' ').filter(Boolean).slice(0, 2).map(p => p[0]?.toUpperCase() ?? '').join('');

type QueueViewMode = 'table' | 'cards';
type FpTab = 'queue' | 'register' | 'statistics' | 'method-mix';

// ─────────────────────────────────────────────────────────────
// Main page
// ─────────────────────────────────────────────────────────────
export default function FamilyPlanning() {
  const navigate = useNavigate();
  const location = useLocation();
  const { success, error: toastError } = useToast();
  const { loadPatients } = usePatientStore();
  const {
    services, statistics, methodMix, isLoading,
    getServices, deleteService, getStatistics, getMethodMix,
  } = useFamilyPlanningStore();
  const { worklistItems, fetchWorklist, view, isLoading: worklistLoading } = useWorklistStore();

  const [activeTab, setActiveTab] = useState<FpTab>(() => (location.state as any)?.activeTab || 'queue');
  const [queueView, setQueueView] = useState<QueueViewMode>(() => {
    const saved = localStorage.getItem('fpQueueView');
    return (saved as QueueViewMode) || 'table';
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [queuePage, setQueuePage] = useState(1);
  const [registerPage, setRegisterPage] = useState(1);
  const [itemsPerPage] = useState(10);
  const [dateRange, setDateRange] = useState({
    start: new Date(new Date().setDate(1)).toISOString().split('T')[0],
    end: new Date().toISOString().split('T')[0],
  });

  useEffect(() => { loadPatients(); }, []);

  useEffect(() => {
    localStorage.setItem('fpQueueView', queueView);
  }, [queueView]);

  useEffect(() => {
    // The register count is shown in the header and on the tab from every section,
    // so services are loaded on arrival rather than only after opening the register.
    getServices({ startDate: dateRange.start, endDate: dateRange.end });
    if (activeTab === 'queue') {
      fetchWorklist('maternal').catch(() => {});
    } else if (activeTab === 'statistics') {
      getStatistics({ startDate: dateRange.start, endDate: dateRange.end });
    } else if (activeTab === 'method-mix') {
      getMethodMix({ startDate: dateRange.start, endDate: dateRange.end });
    }
  }, [activeTab, dateRange]);

  // The waiting list is live: a client must leave it as soon as their service is recorded.
  useLiveRefresh(['encounters', 'nursing'], () => {
    if (activeTab === 'queue') {
      fetchWorklist('maternal', { silent: true }).catch(() => {});
    }
  });

  // The server answers each view separately: open visits, recently closed visits, and closed
  // visits still owing an investigation. Only the search term narrows the list here.
  const filteredQueue = useMemo(() => {
    if (!searchQuery) return worklistItems;
    const q = searchQuery.toLowerCase();
    return worklistItems.filter(i =>
      getPatientName(i).toLowerCase().includes(q) ||
      getPatientFolderNumber(i).toLowerCase().includes(q) ||
      getAttendanceNumber(i).toLowerCase().includes(q)
    );
  }, [worklistItems, searchQuery]);

  const filteredServices = useMemo(() => {
    if (!searchQuery) return services;
    const q = searchQuery.toLowerCase();
    return services.filter(s =>
      getPatientName(s).toLowerCase().includes(q) ||
      getPatientFolderNumber(s).toLowerCase().includes(q) ||
      getAttendanceNumber(s).toLowerCase().includes(q) ||
      METHOD_LABELS[s.method]?.toLowerCase().includes(q)
    );
  }, [services, searchQuery]);

  const queueTotalPages = Math.ceil(filteredQueue.length / itemsPerPage);
  const paginatedQueue = filteredQueue.slice((queuePage - 1) * itemsPerPage, queuePage * itemsPerPage);
  const registerTotalPages = Math.ceil(filteredServices.length / itemsPerPage);
  const paginatedServices = filteredServices.slice((registerPage - 1) * itemsPerPage, registerPage * itemsPerPage);

  useEffect(() => { setQueuePage(1); }, [view, searchQuery]);
  useEffect(() => { setRegisterPage(1); }, [searchQuery, dateRange.start, dateRange.end]);

  const isDone = view === 'completed';
  const isOutstanding = view === 'outstanding';
  const viewLabel = isDone ? 'Completed' : isOutstanding ? 'Awaiting' : 'Waiting';

  const stats = {
    inQueue: worklistItems.length,
    highRisk: worklistItems.filter((i: any) => i.riskLevel === 'high').length,
    urgent: worklistItems.filter((i: any) => i.priority === 'urgent' || i.priority === 'stat').length,
    totalMonth: services.length,
  };

  // All maternal worklist views feed the Family Planning workflow. The linked
  // attendance supplies the visit context, but must never redirect FP users to ANC.
  const handleQueueClick = (item: any) => {
    navigate('/dashboard/family-planning/entry', {
      state: { attendanceId: item.attendanceId, patientId: item.patientId, patient: item.patient },
    });
  };

  const handleEdit = (service: any) => {
    navigate('/dashboard/family-planning/entry', {
      state: { attendanceId: service.attendanceId, patientId: service.patientId, patient: service.patient, existingService: service },
    });
  };

  const handleDelete = async (id: string) => {
    if (!(await confirmDialog({ title: 'Delete FP record', message: 'Delete this FP service record?', confirmText: 'Delete' }))) return;
    try {
      await deleteService(id);
      success('Deleted', 'FP service deleted');
      getServices({ startDate: dateRange.start, endDate: dateRange.end });
    } catch (err: any) { toastError('Delete failed', err.message); }
  };

  if (isLoading && !services.length && !worklistItems.length) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="text-center">
          <div className="w-10 h-10 border-2 border-[var(--icon-purple-text)] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm text-[var(--text-secondary)]">Loading Family Planning…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 p-3 sm:space-y-4 sm:p-4 lg:space-y-6 lg:p-6">
      <PageHeader
        title="Family Planning"
        subtitle="Waiting list, service register and monthly returns in one flow"
        meta={`${stats.inQueue} ${viewLabel.toLowerCase()} • ${services.length} service${services.length === 1 ? '' : 's'} this period`}
        icon={ShieldCheck}
        accent="purple"
        backTo="/dashboard"
        actions={(
          <>
            <Button variant="primary" icon={Plus} onClick={() => navigate('/dashboard/family-planning/entry')}>Record service</Button>
            <Button
              icon={RefreshCw}
              loading={worklistLoading}
              onClick={() => activeTab === 'queue'
                ? fetchWorklist('maternal')
                : getServices({ startDate: dateRange.start, endDate: dateRange.end })}
            >
              Refresh
            </Button>
          </>
        )}
        tabs={(
          <Tabs<FpTab>
            tabs={[
              { key: 'queue', label: 'Waiting List', icon: Users, count: view === 'pending' ? stats.inQueue : undefined },
              { key: 'register', label: 'Service Register', icon: FileText, count: services.length },
              { key: 'statistics', label: 'Statistics', icon: BarChart3 },
              { key: 'method-mix', label: 'Method Mix', icon: PieChart },
            ]}
            active={activeTab}
            onChange={setActiveTab}
            accent="purple"
            aria-label="Family planning sections"
          />
        )}
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          label={isDone ? 'Completed' : isOutstanding ? 'Awaiting Results' : 'Waiting'}
          value={stats.inQueue}
          icon={Users}
          accent="cyan"
          hint={isDone ? 'Visits closed in the last 72 hours' : isOutstanding ? 'Closed visits still owing an investigation' : 'Pending FP service'}
          onClick={() => setActiveTab('queue')}
        />
        <StatCard
          label="High Risk"
          value={stats.highRisk}
          icon={AlertCircle}
          accent="red"
          hint={stats.highRisk > 0 ? 'Needs priority attention' : 'None flagged'}
          onClick={() => setActiveTab('queue')}
        />
        <StatCard
          label="Urgent / STAT"
          value={stats.urgent}
          icon={AlertTriangle}
          accent="orange"
          hint="Priority clients in this list"
          onClick={() => setActiveTab('queue')}
        />
        <StatCard
          label="This Period"
          value={stats.totalMonth}
          icon={TrendingUp}
          accent="green"
          hint="Services recorded"
          onClick={() => setActiveTab('register')}
        />
      </div>

      {/* ── Period filter (register and reports) ── */}
      {activeTab !== 'queue' && (
        <Card>
          <div className="flex flex-wrap items-center gap-3">
            <Calendar className="w-4 h-4 text-[var(--text-tertiary)]" />
            <span className="text-xs font-semibold text-[var(--text-secondary)]">Period:</span>
            <input
              type="date"
              value={dateRange.start}
              onChange={e => setDateRange({ ...dateRange, start: e.target.value })}
              className="px-3 py-1.5 text-xs text-[var(--text-primary)] bg-[var(--bg-main)] border border-[var(--border-color)] rounded-lg focus:ring-2 focus:ring-[var(--icon-purple-text)] transition-all"
            />
            <span className="text-[var(--text-tertiary)] text-xs">to</span>
            <input
              type="date"
              value={dateRange.end}
              onChange={e => setDateRange({ ...dateRange, end: e.target.value })}
              className="px-3 py-1.5 text-xs text-[var(--text-primary)] bg-[var(--bg-main)] border border-[var(--border-color)] rounded-lg focus:ring-2 focus:ring-[var(--icon-purple-text)] transition-all"
            />
            <span className="ml-auto text-xs text-[var(--text-tertiary)]">
              {activeTab === 'register' ? `${filteredServices.length} record${filteredServices.length === 1 ? '' : 's'}` : 'Report period'}
            </span>
          </div>
        </Card>
      )}

      {/* ═══════════ QUEUE TAB ═══════════ */}
      {activeTab === 'queue' && (
        <div className="space-y-3">
          {/* To do, completed, and the requests still owed on visits already closed */}
          <Card>
            <WorklistViewControls department="maternal" />
          </Card>

          <Card>
            <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
              <SearchInput
                className="flex-1"
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="Search by patient name, folder number, or attendance number…"
              />
              <Segmented
                options={[
                  { value: 'table', label: 'Table', icon: List },
                  { value: 'cards', label: 'Cards', icon: LayoutGrid },
                ]}
                value={queueView}
                onChange={setQueueView}
                accent="purple"
                aria-label="Queue layout"
              />
            </div>
          </Card>

          {/* Queue content */}
          {filteredQueue.length === 0 ? (
            <div className="bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] p-6 text-center shadow-sm">
              {isOutstanding ? (
                <>
                  <div className="w-12 h-12 bg-[var(--icon-green-bg)] rounded-full flex items-center justify-center mx-auto mb-3">
                    <CheckCircle className="w-6 h-6 text-[var(--icon-green-text)]" />
                  </div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">No closed visit is owing a result</p>
                  <p className="text-xs text-[var(--text-tertiary)] mt-1">Every investigation requested before discharge has been answered</p>
                </>
              ) : isDone ? (
                <>
                  <div className="w-12 h-12 bg-[var(--bg-main)] rounded-full flex items-center justify-center mx-auto mb-3">
                    <History className="w-6 h-6 text-[var(--text-tertiary)]" />
                  </div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">No visits completed in the last 72 hours</p>
                </>
              ) : (
                <>
                  <div className="w-12 h-12 bg-[var(--icon-green-bg)] rounded-full flex items-center justify-center mx-auto mb-3">
                    <CheckCircle className="w-6 h-6 text-[var(--icon-green-text)]" />
                  </div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">All caught up</p>
                  <p className="text-xs text-[var(--text-tertiary)] mt-1">No patients waiting for FP service</p>
                </>
              )}
            </div>
          ) : queueView === 'table' ? (
            <Card padded={false}>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className={TH_ROW}>
                    <tr>
                      <th className={TH}>Patient</th>
                      <th className={TH}>Folder #</th>
                      <th className={TH}>Attendance #</th>
                      <th className={TH}>Visit date</th>
                      <th className={TH}>Visit type</th>
                      <th className={TH}>Status</th>
                      <th className={TH}>{isDone ? 'Completed' : isOutstanding ? 'Owed' : 'Waiting'}</th>
                      <th className={cn(TH, 'text-center')}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedQueue.map((item: any) => (
                      <tr
                        key={item.id}
                        className={cn(TR, 'cursor-pointer')}
                        onClick={() => handleQueueClick(item)}
                      >
                        <td className={TD}>
                          <div className="flex items-center gap-3">
                            <PatientAvatar
                              patient={{ ...item.patient, id: item.patientId, name: getPatientName(item) }}
                              size="sm"
                              className="rounded-full border border-[var(--border-color)]"
                            />
                            <div className="min-w-0">
                              <p className="hms-display-uppercase font-semibold text-[var(--text-primary)] text-sm truncate"><span className="hms-display-uppercase">{getPatientName(item)}</span></p>
                              <p className="text-xs text-[var(--text-secondary)]">
                                {item.patient?.age} years • {item.patient?.gender}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className={TD_MONO}>{getPatientFolderNumber(item) || '—'}</td>
                        <td className={TD_MONO}>{getAttendanceNumber(item) || '—'}</td>
                        <td className={cn(TD, 'text-xs text-[var(--text-secondary)]')}>
                          {item.attendanceDateTime ? new Date(item.attendanceDateTime).toLocaleString() : '—'}
                        </td>
                        <td className={TD}>
                          {item.visitType ? (
                            <Badge tone="cyan" size="sm">{item.visitType.replace(/_/g, ' ')}</Badge>
                          ) : (
                            <span className="text-[var(--text-tertiary)]">—</span>
                          )}
                        </td>
                        <td className={TD}><StatusBadge status={isOutstanding ? item.attendanceStatus : item.status} /></td>
                        <td className={cn(TD, 'text-xs text-[var(--text-secondary)]')}>
                          {isOutstanding ? (
                            <div className="text-xs">
                              <p className="font-medium text-[var(--text-primary)] max-w-[200px] truncate">
                                {(item.outstanding || []).map((o: any) => o.name).join(', ') || '—'}
                              </p>
                              <p className="text-[10px] text-[var(--text-tertiary)]">
                                {item.outstandingCount || 0} owed · closed {Math.floor((item.waitTime || 0) / 60)}h {(item.waitTime || 0) % 60}m ago
                              </p>
                            </div>
                          ) : isDone ? (
                            item.completedAt ? new Date(item.completedAt).toLocaleTimeString() : '—'
                          ) : (
                            `${Math.floor((item.waitTime || 0) / 60)}h ${(item.waitTime || 0) % 60}m`
                          )}
                        </td>
                        <td className={cn(TD, 'text-center')}>
                          <Button
                            size="sm"
                            variant="soft"
                            accent={isDone ? 'blue' : isOutstanding ? 'orange' : 'purple'}
                            icon={isDone || isOutstanding ? FileText : Eye}
                            className="mx-auto"
                            onClick={e => { e.stopPropagation(); handleQueueClick(item); }}
                          >
                            Open FP Entry
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : (
            /* ── Queue Cards view ── */
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {paginatedQueue.map((item: any) => (
                <button
                  key={item.id}
                  onClick={() => handleQueueClick(item)}
                  className="text-left bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] hover:border-[var(--icon-purple-text)] hover:shadow-lg transition-all overflow-hidden group flex flex-col"
                >
                  {/* Header */}
                  <div className="flex items-start gap-3 p-4 pb-3">
                    <PatientAvatar
                      patient={{ ...item.patient, id: item.patientId, name: getPatientName(item) }}
                      size="lg"
                      className="rounded-xl border border-[var(--border-color)]"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-[var(--text-primary)] truncate">
                        {getPatientName(item)}
                      </p>
                      <div className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)] mt-0.5">
                        <span className="font-mono">#{getPatientFolderNumber(item) || '—'}</span>
                        <span className="font-mono">· {getAttendanceNumber(item) || '—'}</span>
                      </div>
                      <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                        <StatusBadge status={isOutstanding ? item.attendanceStatus : item.status} />
                        {item.visitType && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]">
                            {item.visitType.replace(/_/g, ' ')}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Meta */}
                  <div className="px-4 pb-3 flex items-center gap-3 text-[11px] text-[var(--text-secondary)]">
                    <span>{item.patient?.age} yrs</span>
                    <span className="opacity-40">·</span>
                    <span>{item.patient?.gender}</span>
                    <span className="opacity-40">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {isOutstanding
                        ? `${item.outstandingCount || 0} owed`
                        : isDone
                          ? (item.completedAt ? new Date(item.completedAt).toLocaleTimeString() : 'Completed')
                          : `${Math.floor((item.waitTime || 0) / 60)}h ${(item.waitTime || 0) % 60}m`}
                    </span>
                  </div>

                  {/* CTA */}
                  <div className="mt-auto px-4 py-2.5 bg-[var(--bg-main)] border-t border-[var(--border-color)] flex items-center justify-between text-xs font-semibold text-[var(--icon-purple-text)] group-hover:bg-[var(--icon-purple-bg)] transition-colors">
                    {isDone ? 'View record' : isOutstanding ? 'View visit' : 'Start FP service'}
                    <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                  </div>
                </button>
              ))}
            </div>
          )}

          <Pagination
            page={queuePage}
            totalPages={queueTotalPages}
            itemsPerPage={itemsPerPage}
            totalItems={filteredQueue.length}
            noun="clients"
            onChange={setQueuePage}
          />
        </div>
      )}

      {/* ═══════════ SERVICE REGISTER TAB ═══════════ */}
      {activeTab === 'register' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
              <SearchInput
                className="flex-1"
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="Search by patient name, folder number, or method…"
              />
              <span className="text-xs text-[var(--text-tertiary)] whitespace-nowrap">
                {filteredServices.length} record{filteredServices.length !== 1 ? 's' : ''}
              </span>
            </div>
          </Card>

          <Card title={`Service Register (${filteredServices.length})`} icon={FileText} accent="purple" padded={false}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className={TH_ROW}>
                  <tr>
                    <th className={TH}>Date</th>
                    <th className={TH}>Patient</th>
                    <th className={TH}>Folder #</th>
                    <th className={TH}>Attendance #</th>
                    <th className={TH}>Method</th>
                    <th className={TH}>Category</th>
                    <th className={cn(TH, 'text-center')}>New</th>
                    <th className={TH}>Provider</th>
                    <th className={TH}>Follow-up</th>
                    <th className={cn(TH, 'text-center')}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredServices.length === 0 ? (
                    <tr><td colSpan={10} className="px-3 py-8 text-center">
                      <Shield className="w-10 h-10 mx-auto mb-2 text-[var(--text-tertiary)] opacity-30" />
                      <p className="text-sm text-[var(--text-secondary)] font-medium">No FP services recorded in this period</p>
                      <p className="text-xs text-[var(--text-tertiary)] mt-1">Try adjusting the date range above</p>
                    </td></tr>
                  ) : paginatedServices.map(service => (
                    <tr key={service.id} className={TR}>
                      <td className={cn(TD, 'text-[var(--text-secondary)]')}>
                        {formatDate(service.serviceDate)}
                      </td>
                      <td className={TD}>
                        <div className="flex items-center gap-2.5">
                          <PatientAvatar patient={service.patient} size="sm" className="rounded-full border border-[var(--border-color)]" />
                          <p className="font-medium text-[var(--text-primary)]">
                            {getPatientName(service)}
                          </p>
                        </div>
                      </td>
                      <td className={TD_MONO}>{getPatientFolderNumber(service) || '—'}</td>
                      <td className={TD_MONO}>{getAttendanceNumber(service) || '—'}</td>
                      <td className={TD}>
                        <Badge tone="purple" size="sm">{METHOD_LABELS[service.method] || service.method}</Badge>
                      </td>
                      <td className={TD}><CategoryBadge category={service.methodCategory} /></td>
                      <td className={cn(TD, 'text-center')}>
                        {service.isNewAcceptor ? (
                          <Badge tone="green" size="sm">NEW</Badge>
                        ) : (
                          <span className="text-[var(--text-tertiary)]">—</span>
                        )}
                      </td>
                      <td className={TD}>{service.providedBy?.fullName || '—'}</td>
                      <td className={cn(TD, 'text-[var(--text-secondary)]')}>
                        {service.nextFollowUpDate ? formatDate(service.nextFollowUpDate) : '—'}
                      </td>
                      <td className={cn(TD, 'text-center')}>
                        <div className="flex gap-1 justify-center">
                          <Button
                            variant="ghost"
                            size="sm"
                            iconOnly
                            icon={Edit}
                            aria-label="Edit service"
                            onClick={() => handleEdit(service)}
                          />
                          <Button
                            variant="ghost"
                            size="sm"
                            iconOnly
                            icon={Trash2}
                            aria-label="Delete service"
                            className="hover:text-[var(--icon-red-text)]"
                            onClick={() => handleDelete(service.id)}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Pagination
            page={registerPage}
            totalPages={registerTotalPages}
            itemsPerPage={itemsPerPage}
            totalItems={filteredServices.length}
            noun="records"
            onChange={setRegisterPage}
          />
        </div>
      )}

      {/* ═══════════ STATISTICS TAB ═══════════ */}
      {activeTab === 'statistics' && statistics && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard label="Total Services" value={statistics.totalServices || 0} icon={Users} accent="purple" />
            <StatCard label="New Acceptors" value={statistics.newAcceptors || 0} icon={UserCheck} accent="green" />
            <StatCard label="CYP (Couple-Years)" value={statistics.cyp || 0} icon={TrendingUp} accent="blue" />
            <StatCard label="Current Users" value={statistics.currentUsers || 0} icon={Activity} accent="orange" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card title="Method Mix" icon={Pill} accent="purple">
              {Object.keys(statistics.methodMix || {}).length === 0 ? (
                <p className="text-xs text-[var(--text-tertiary)] text-center py-6">No data for this period</p>
              ) : (
                <div className="space-y-2.5">
                  {Object.entries(statistics.methodMix || {}).map(([method, count]: [string, any]) => (
                    <div key={method} className="flex items-center justify-between gap-3">
                      <span className="text-xs text-[var(--text-secondary)] truncate flex-1">
                        {METHOD_LABELS[method] || method}
                      </span>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <div className="w-16 h-1.5 bg-[var(--bg-main)] rounded-full overflow-hidden">
                          <div className="h-full bg-[var(--icon-purple-text)] rounded-full" style={{ width: `${Math.min(100, count * 10)}%` }} />
                        </div>
                        <span className="text-xs font-bold text-[var(--text-primary)] w-6 text-right">{count}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card title="Category Mix" icon={BarChart3} accent="purple">
              {Object.keys(statistics.categoryMix || {}).length === 0 ? (
                <p className="text-xs text-[var(--text-tertiary)] text-center py-6">No data for this period</p>
              ) : (
                <div className="space-y-2.5">
                  {Object.entries(statistics.categoryMix || {}).map(([cat, count]: [string, any]) => (
                    <div key={cat} className="flex items-center justify-between gap-3">
                      <CategoryBadge category={cat} />
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <div className="w-16 h-1.5 bg-[var(--bg-main)] rounded-full overflow-hidden">
                          <div className="h-full bg-[var(--icon-purple-text)] rounded-full" style={{ width: `${Math.min(100, count * 10)}%` }} />
                        </div>
                        <span className="text-xs font-bold text-[var(--text-primary)] w-6 text-right">{count}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          <Button variant="secondary" icon={FileText} onClick={() => setActiveTab('register')}>
            Open the register for this period
          </Button>
        </div>
      )}

      {/* ═══════════ METHOD MIX TAB ═══════════ */}
      {activeTab === 'method-mix' && (
        <div className="space-y-4">
          <Card
            title={`Method Mix Breakdown (${methodMix.length} method${methodMix.length === 1 ? '' : 's'})`}
            icon={PieChart}
            accent="purple"
            padded={false}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className={TH_ROW}>
                  <tr>
                    <th className={TH}>Method</th>
                    <th className={TH}>Category</th>
                    <th className={cn(TH, 'text-center')}>Count</th>
                    <th className={TH}>Distribution</th>
                  </tr>
                </thead>
                <tbody>
                  {methodMix.length === 0 ? (
                    <tr><td colSpan={4} className="px-4 py-8 text-center">
                      <PieChart className="w-10 h-10 mx-auto mb-2 text-[var(--text-tertiary)] opacity-30" />
                      <p className="text-sm text-[var(--text-secondary)]">No data available</p>
                    </td></tr>
                  ) : methodMix.map((item, idx) => (
                    <tr key={idx} className={TR}>
                      <td className={TD}>{METHOD_LABELS[item.method] || item.method}</td>
                      <td className={TD}><CategoryBadge category={item.category} /></td>
                      <td className={cn(TD, 'text-center font-semibold')}>{item.count}</td>
                      <td className={TD}>
                        <div className="flex items-center gap-3">
                          <div className="w-24 h-2 bg-[var(--bg-main)] rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[var(--icon-purple-text)] rounded-full transition-all"
                              style={{ width: `${item.percentage}%` }}
                            />
                          </div>
                          <span className="text-xs font-semibold text-[var(--text-primary)]">
                            {item.percentage}%
                          </span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Button variant="secondary" icon={BarChart3} onClick={() => setActiveTab('statistics')}>
            Back to statistics
          </Button>
        </div>
      )}

    </div>
  );
}