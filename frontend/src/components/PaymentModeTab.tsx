import { formatDate } from '../utils/dateFormat';
// src/components/PaymentModeTab.tsx
import {
  CreditCard,
  Shield,
  DollarSign,
  Info,
  Loader,
  AlertCircle,
  Plus,
  RefreshCw,
  CheckCircle,
  ChevronRight,
  Briefcase,
  User,
  Phone,
  Mail,
} from 'lucide-react';
import { useToast } from '../store/toastStore';
import { useAuthStore } from '../store/authStore';
import { verifyNHISEligibility, manualVerifyNHISMembership } from '../api';
import { describeApiError } from '../utils/apiError';
import type { PaymentMode, InsuranceDetails, InsuranceProvider } from '../types';
import { useCorporateStore, type CorporateAccount } from '../store/corporateStore';
import { useState, useEffect, useMemo, useRef } from 'react';
import { isNhisNumberValid, nhisNumberError, sanitizeNhisInput } from '../utils/nhisNumber';
import NewAttendanceModal from './NewAttendanceModal';

import { moduleLicensed } from '../config/access';
import { useLicenseStore } from '../store/licenseStore';
interface PaymentModeTabProps {
  paymentMode?: PaymentMode;
  insuranceDetails?: InsuranceDetails;
  corporateDetails?: {
    accountId: string;
    employeeId?: string;
    companyName?: string;
    employeeCode?: string;
  };
  onPaymentModeChange: (mode?: PaymentMode) => void;
  onInsuranceDetailsChange: (details: InsuranceDetails) => void;
  onCorporateDetailsChange?: (details: any) => void;
  insuranceProviders: InsuranceProvider[];
  corporateAccounts?: CorporateAccount[];
  isLoadingProviders?: boolean;
  isLoadingCorporate?: boolean;
  isOptional?: boolean;
  patientId?: string;
  patientName?: string;
  patientContact?: string;
  patientEmail?: string;
  onRetryProviders?: () => void;
  onRetryCorporate?: () => void;
  onAddCorporateEmployee?: (accountId: string, employeeData: any) => Promise<void>;
}

type ModeKey = 'cash' | 'nhis' | 'private_insurance' | 'corporate';

const getCoverageDuration = (startDate: string, endDate: string) => {
  if (!startDate || !endDate) return null;

  // Parse date-only values in local time to avoid UTC date shifts.
  const parseDate = (value: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return new Date(Number.NaN);
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  };
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  start.setHours(0, 0, 0, 0);
  end.setHours(0, 0, 0, 0);

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return { label: 'Enter a valid end date', active: false, years: 0, months: 0, days: 0 };
  }
  if (start > today) {
    return { label: `Coverage starts ${formatDate(start)}`, active: false, years: 0, months: 0, days: 0 };
  }
  if (end < today) {
    return { label: 'Coverage expired', active: false, years: 0, months: 0, days: 0 };
  }

  // Count complete calendar months first, then the exact remaining calendar days.
  // Clamp month addition (e.g. 31 Jan + 1 month = last day of February).
  let totalMonths = (end.getFullYear() - today.getFullYear()) * 12 + end.getMonth() - today.getMonth();
  const addCalendarMonths = (date: Date, count: number) => {
    const targetMonth = date.getMonth() + count;
    const targetYear = date.getFullYear() + Math.floor(targetMonth / 12);
    const normalizedMonth = ((targetMonth % 12) + 12) % 12;
    const lastDay = new Date(targetYear, normalizedMonth + 1, 0).getDate();
    return new Date(targetYear, normalizedMonth, Math.min(date.getDate(), lastDay));
  };
  let monthAnchor = addCalendarMonths(today, totalMonths);
  if (monthAnchor > end) {
    totalMonths -= 1;
    monthAnchor = addCalendarMonths(today, totalMonths);
  }
  const days = Math.round((end.getTime() - monthAnchor.getTime()) / 86_400_000);
  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;
  const parts = [
    years ? `${years} year${years === 1 ? '' : 's'}` : '',
    months ? `${months} month${months === 1 ? '' : 's'}` : '',
    days ? `${days} day${days === 1 ? '' : 's'}` : '',
  ].filter(Boolean);
  return { label: `${parts.join(' ')} left`, active: true, years, months, days };
};

const MODES: {
  key: ModeKey;
  label: string;
  shortLabel: string;
  subtitle: string;
  description: string;
  iconBg: string;
  iconText: string;
  activeBg: string;
  activeBorder: string;
  ctaBg: string;
  ctaHover: string;
  badgeBg: string;
  badgeText: string;
}[] = [
  {
    key: 'cash',
    label: 'Cash',
    shortLabel: 'Cash',
    subtitle: 'Direct payment',
    description:
      'Patient pays directly at the point of service. No insurance details are required — attendances can be created immediately.',
    iconBg: 'var(--icon-green-bg)',
    iconText: 'var(--icon-green-text)',
    activeBg: 'var(--icon-green-bg)',
    activeBorder: 'var(--icon-green-text)',
    ctaBg: 'var(--icon-green-text)',
    ctaHover: 'var(--icon-green-text)',
    badgeBg: 'var(--icon-green-bg)',
    badgeText: 'var(--icon-green-text)',
  },
  {
    key: 'nhis',
    label: 'NHIS',
    shortLabel: 'NHIS',
    subtitle: 'National scheme',
    description:
      'National Health Insurance Scheme. Requires a valid insurance number and active coverage dates before an attendance can be created.',
    iconBg: 'var(--icon-cyan-bg)',
    iconText: 'var(--icon-cyan-text)',
    activeBg: 'var(--icon-cyan-bg)',
    activeBorder: 'var(--icon-cyan-text)',
    ctaBg: 'var(--icon-cyan-text)',
    ctaHover: 'var(--icon-cyan-text)',
    badgeBg: 'var(--icon-cyan-bg)',
    badgeText: 'var(--icon-cyan-text)',
  },
  {
    key: 'private_insurance',
    label: 'Private Insurance',
    shortLabel: 'Private',
    subtitle: 'Insurance coverage',
    description:
      'Private insurance coverage. Select your provider from the list and enter the member\'s insurance number and coverage dates.',
    iconBg: 'var(--icon-purple-bg)',
    iconText: 'var(--icon-purple-text)',
    activeBg: 'var(--icon-purple-bg)',
    activeBorder: 'var(--icon-purple-text)',
    ctaBg: 'var(--icon-purple-text)',
    ctaHover: 'var(--icon-purple-text)',
    badgeBg: 'var(--icon-purple-bg)',
    badgeText: 'var(--icon-purple-text)',
  },
  {
    key: 'corporate',
    label: 'Corporate',
    shortLabel: 'Corporate',
    subtitle: 'Company account',
    description:
      'Corporate account billing. Patient is covered under their employer\'s corporate health plan. Requires employee verification.',
    iconBg: 'var(--icon-indigo-bg)',
    iconText: 'var(--icon-indigo-text)',
    activeBg: 'var(--icon-indigo-bg)',
    activeBorder: 'var(--icon-indigo-text)',
    ctaBg: 'var(--icon-indigo-text)',
    ctaHover: 'var(--icon-indigo-text)',
    badgeBg: 'var(--icon-indigo-bg)',
    badgeText: 'var(--icon-indigo-text)',
  },
];

const ModeIcon = ({ modeKey, size = 20 }: { modeKey: ModeKey; size?: number }) => {
  const s = size;
  if (modeKey === 'cash')
    return <DollarSign style={{ width: s, height: s }} />;
  if (modeKey === 'nhis')
    return <Shield style={{ width: s, height: s }} />;
  if (modeKey === 'corporate')
    return <Briefcase style={{ width: s, height: s }} />;
  return <CreditCard style={{ width: s, height: s }} />;
};

export default function PaymentModeTab({
  paymentMode,
  insuranceDetails,
  corporateDetails,
  onPaymentModeChange,
  onInsuranceDetailsChange,
  onCorporateDetailsChange,
  insuranceProviders = [],
  corporateAccounts = [],
  isLoadingProviders = false,
  isLoadingCorporate = false,
  isOptional = false,
  patientId,
  patientName,
  patientContact,
  patientEmail,
  onRetryProviders,
  onRetryCorporate,
  onAddCorporateEmployee,
}: PaymentModeTabProps) {
  useLicenseStore(s => s.status); // re-render when the licence changes
  const [showAttendanceModal, setShowAttendanceModal] = useState(false);
  const [selectedPaymentMode, setSelectedPaymentMode] = useState<PaymentMode>('cash');
  const [showNewEmployeeForm, setShowNewEmployeeForm] = useState(false);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [newEmployeeData, setNewEmployeeData] = useState({
    employeeId: '',
    firstName: '',
    lastName: '',
    department: '',
    position: '',
    phone: '',
    email: ''
  });
  const [selectedCorporateAccount, setSelectedCorporateAccount] = useState<string>('');
  const { error: toastError, success } = useToast();
  const { currentEmployees, getCorporateEmployees } = useCorporateStore();

  // ─────────────────────────────────────────────────────────────────────────
  // FIX: Stabilize the store function with a ref so it doesn't retrigger effects
  // ─────────────────────────────────────────────────────────────────────────
  const getCorporateEmployeesRef = useRef(getCorporateEmployees);
  useEffect(() => {
    getCorporateEmployeesRef.current = getCorporateEmployees;
  }, [getCorporateEmployees]);

  // ─────────────────────────────────────────────────────────────────────────
  // FIX: Memoize derived safe objects so parent state changes don't recreate
  // new object references on every render (which was feeding the loop).
  // ─────────────────────────────────────────────────────────────────────────
  const safeInsurance: InsuranceDetails = useMemo(
    () =>
      insuranceDetails || {
        insuranceNumber: '',
        providerId: '',
        providerName: '',
        startDate: '',
        endDate: '',
        isActive: false,
      },
    [insuranceDetails]
  );

  const safeCorporate: any = useMemo(
    () =>
      corporateDetails || {
        accountId: '',
        employeeId: '',
        companyName: '',
        employeeCode: '',
      },
    [corporateDetails]
  );

  // ─────────────────────────────────────────────────────────────────────────
  // FIX: Memoize filtered lists so they don't create new array references
  // on every render (which caused children to rerender unnecessarily).
  // ─────────────────────────────────────────────────────────────────────────
  const privateProviders = useMemo(
    () => insuranceProviders.filter((p) => p.type === 'private' && p.isActive),
    [insuranceProviders]
  );

  const activeCorporateAccounts = useMemo(
    () => corporateAccounts.filter((c) => c.isActive !== false),
    [corporateAccounts]
  );

  const filteredCorporateEmployees = useMemo(() => {
    const list = currentEmployees || [];
    const query = employeeSearch.trim().toLowerCase();
    if (!query) return list;
    return list.filter((employee: any) => {
      const fullName = `${employee.firstName || ''} ${employee.lastName || ''}`.trim();
      const searchableText = [
        fullName,
        employee.employeeId || '',
        employee.department || '',
        employee.position || '',
        employee.email || '',
      ]
        .join(' ')
        .toLowerCase();
      return searchableText.includes(query);
    });
  }, [currentEmployees, employeeSearch]);

  // ─────────────────────────────────────────────────────────────────────────
  // FIX: Single, guarded sync effect for accountId.
  // Previously there were TWO effects that bounced state back and forth,
  // causing an infinite render loop when corporate fields were updated.
  // ─────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    const accountId = corporateDetails?.accountId || '';
    if (accountId && accountId !== selectedCorporateAccount) {
      setSelectedCorporateAccount(accountId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [corporateDetails?.accountId]);

  // ─────────────────────────────────────────────────────────────────────────
  // FIX: Fetch employees only when the account actually changes.
  // Use the ref to avoid re-running when the store function identity changes.
  // ─────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (selectedCorporateAccount) {
      void getCorporateEmployeesRef.current(selectedCorporateAccount);
    }
  }, [selectedCorporateAccount]);

  const updateInsuranceField = (field: string, value: any) => {
    onInsuranceDetailsChange({ ...safeInsurance, [field]: value });
  };

  const updateCorporateField = (field: string, value: any) => {
    if (onCorporateDetailsChange) {
      onCorporateDetailsChange({ ...safeCorporate, [field]: value });
    }
  };

  const isInsuranceValid = () => {
    const memberNumber = paymentMode === 'nhis' ? (safeInsurance.nhisNumber || safeInsurance.hinNumber) : safeInsurance.insuranceNumber;
    if (!memberNumber || !safeInsurance.startDate || !safeInsurance.endDate)
      return false;
    if (!getCoverageDuration(safeInsurance.startDate, safeInsurance.endDate)?.active)
      return false;
    if (paymentMode === 'private_insurance' && !safeInsurance.providerId)
      return false;
    // An NHIS number of the wrong length cannot be claimed with, so do not let the form
    // present itself as complete.
    if (paymentMode === 'nhis' && (safeInsurance.nhisNumber
      ? !isNhisNumberValid(safeInsurance.nhisNumber)
      : !/^\d{10}$/.test(String(safeInsurance.hinNumber || '').trim())))
      return false;
    return true;
  };

  const isCorporateValid = () => {
    if (!safeCorporate.accountId) return false;
    if (!safeCorporate.employeeId) return false;
    return true;
  };

  const handleAddAttendance = (mode: PaymentMode) => {
    if (mode === 'nhis' || mode === 'private_insurance') {
      if (!isInsuranceValid()) {
        toastError('Insurance Required', 'Please complete all required insurance details before creating attendance');
        return;
      }
    }
    if (mode === 'corporate') {
      if (!isCorporateValid()) {
        toastError('Corporate Details Required', 'Please select a corporate account and enter employee details before creating attendance');
        return;
      }
    }
    onPaymentModeChange(mode);
    setSelectedPaymentMode(mode);
    setShowAttendanceModal(true);
  };

  const handleAttendanceSuccess = () => {
    setShowAttendanceModal(false);
    success('Attendance Created', 'New visit has been created successfully');
  };

  const handleRetryProviders = () => {
    if (onRetryProviders) {
      onRetryProviders();
      success('Refreshing', 'Reloading insurance providers...');
    }
  };

  const handleRetryCorporate = () => {
    if (onRetryCorporate) {
      onRetryCorporate();
      success('Refreshing', 'Reloading corporate accounts...');
    }
  };

  const handleAddEmployee = async () => {
    if (!selectedCorporateAccount) {
      toastError('Selection Required', 'Please select a corporate account first');
      return;
    }
    if (!newEmployeeData.employeeId || !newEmployeeData.firstName || !newEmployeeData.lastName) {
      toastError('Missing Fields', 'Please fill in employee ID, first name, and last name');
      return;
    }
    if (onAddCorporateEmployee) {
      try {
        await onAddCorporateEmployee(selectedCorporateAccount, {
          employeeId: newEmployeeData.employeeId,
          firstName: newEmployeeData.firstName,
          lastName: newEmployeeData.lastName,
          department: newEmployeeData.department,
          position: newEmployeeData.position,
          phone: newEmployeeData.phone || patientContact,
          email: newEmployeeData.email || patientEmail,
        });
        success('Employee Added', 'Employee has been added to the corporate account');
        setShowNewEmployeeForm(false);
        setNewEmployeeData({
          employeeId: '',
          firstName: '',
          lastName: '',
          department: '',
          position: '',
          phone: '',
          email: ''
        });
        // Refresh the corporate accounts list
        if (onRetryCorporate) onRetryCorporate();
      } catch (err: any) {
        toastError('Failed', err.message || 'Could not add employee');
      }
    }
  };

  const activeMode = MODES.find((m) => m.key === paymentMode) ?? null;
  const canCreateAttendance =
    paymentMode === 'cash' ||
    (paymentMode === 'nhis' && isInsuranceValid()) ||
    (paymentMode === 'private_insurance' && isInsuranceValid()) ||
    (paymentMode === 'corporate' && isCorporateValid());

  if (!onPaymentModeChange || !onInsuranceDetailsChange) {
    return (
      <div className="p-4 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
        Missing required props for PaymentModeTab
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>

      {/* Attendance Modal */}
      {showAttendanceModal && patientId && (
        <NewAttendanceModal
          patientId={patientId}
          paymentMode={selectedPaymentMode}
          corporateAccountId={selectedPaymentMode === 'corporate' ? safeCorporate.accountId : undefined}
          onSuccess={handleAttendanceSuccess}
          onClose={() => setShowAttendanceModal(false)}
          isEditMode={false}
        />
      )}

      {/* Optional banner */}
      {isOptional && (
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '10px',
            padding: '12px 14px',
            background: 'var(--icon-cyan-bg)',
            border: '0.5px solid var(--border-color)',
            borderRadius: '10px',
          }}
        >
          <Info style={{ width: 15, height: 15, color: 'var(--icon-cyan-text)', flexShrink: 0, marginTop: 2 }} />
          <div>
            <p style={{ fontSize: 12, fontWeight: 500, color: 'var(--icon-cyan-text)', marginBottom: 2 }}>
              Payment mode is optional
            </p>
            <p style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              You can set this now or add it later. Cash patients can create attendances immediately.
              Insurance and Corporate patients must complete their details first.
            </p>
          </div>
        </div>
      )}

      {/* Section title */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <p style={{ fontSize: 13, fontWeight: 500, color: 'var(--text-primary)' }}>
            Select payment mode
            {!isOptional && (
              <span style={{ color: 'var(--icon-red-text)', marginLeft: 4, fontSize: 12 }}>*</span>
            )}
          </p>
          <p style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
            Choose how this patient will pay for services
          </p>
        </div>
        {isOptional && paymentMode && (
          <button
            type="button"
            onClick={() => onPaymentModeChange(undefined)}
            style={{
              fontSize: 11,
              color: 'var(--text-tertiary)',
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              textDecoration: 'underline',
              padding: 0,
            }}
          >
            Clear selection
          </button>
        )}
      </div>

      {/* ── Two-column layout ─────────────────────────────────────────────── */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '180px 1fr',
          gap: '12px',
          alignItems: 'start',
        }}
      >
        {/* LEFT: mode sidebar */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            background: 'var(--bg-main)',
            border: '0.5px solid var(--border-color)',
            borderRadius: '12px',
            padding: '8px',
          }}
        >
          {MODES.filter((m) => m.key === 'cash' || (m.key === 'nhis' ? moduleLicensed('nhis') : moduleLicensed('insurance'))).map((mode) => {
            const isActive = paymentMode === mode.key;
            return (
              <button
                key={mode.key}
                type="button"
                onClick={() => onPaymentModeChange(mode.key)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '10px 10px',
                  borderRadius: '8px',
                  border: isActive
                    ? `1.5px solid ${mode.activeBorder}`
                    : '1.5px solid transparent',
                  background: isActive ? mode.activeBg : 'transparent',
                  cursor: 'pointer',
                  textAlign: 'left',
                  transition: 'all 0.15s ease',
                  width: '100%',
                }}
                onMouseEnter={(e) => {
                  if (!isActive)
                    (e.currentTarget as HTMLButtonElement).style.background =
                      'var(--bg-card)';
                }}
                onMouseLeave={(e) => {
                  if (!isActive)
                    (e.currentTarget as HTMLButtonElement).style.background = 'transparent';
                }}
              >
                {/* icon pip */}
                <div
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: '8px',
                    background: isActive ? mode.iconBg : 'var(--bg-card)',
                    border: '0.5px solid var(--border-color)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    color: isActive ? mode.iconText : 'var(--text-secondary)',
                    transition: 'all 0.15s',
                  }}
                >
                  <ModeIcon modeKey={mode.key} size={14} />
                </div>

                {/* labels */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p
                    style={{
                      fontSize: 12,
                      fontWeight: 500,
                      color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                      lineHeight: 1.3,
                      margin: 0,
                    }}
                  >
                    {mode.shortLabel}
                  </p>
                  <p
                    style={{
                      fontSize: 10,
                      color: isActive ? 'var(--text-secondary)' : 'var(--text-tertiary)',
                      lineHeight: 1.3,
                      margin: 0,
                      marginTop: 1,
                    }}
                  >
                    {mode.subtitle}
                  </p>
                </div>

                {/* active chevron */}
                {isActive && (
                  <ChevronRight
                    style={{
                      width: 12,
                      height: 12,
                      color: mode.iconText,
                      flexShrink: 0,
                    }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* RIGHT: detail panel */}
        <div
          style={{
            background: 'var(--bg-card)',
            border: '0.5px solid var(--border-color)',
            borderRadius: '12px',
            overflow: 'hidden',
          }}
        >
          {/* No mode selected */}
          {!paymentMode && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '2.5rem 1.5rem',
                textAlign: 'center',
                minHeight: 220,
              }}
            >
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: '12px',
                  background: 'var(--bg-main)',
                  border: '0.5px solid var(--border-color)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: 12,
                }}
              >
                <CreditCard style={{ width: 20, height: 20, color: 'var(--text-tertiary)' }} />
              </div>
              <p style={{ fontSize: 13, fontWeight: 500, color: 'var(--text-primary)', marginBottom: 4 }}>
                No payment mode selected
              </p>
              <p style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                Select a mode from the left to see details and create an attendance.
              </p>
            </div>
          )}

          {/* Panel content for selected mode */}
          {activeMode && (
            <>
              {/* Panel header */}
              <div
                style={{
                  padding: '14px 16px',
                  borderBottom: '0.5px solid var(--border-color)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: activeMode.activeBg,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: '8px',
                      background: 'var(--bg-card)',
                      border: `1px solid ${activeMode.activeBorder}`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: activeMode.iconText,
                    }}
                  >
                    <ModeIcon modeKey={activeMode.key} size={15} />
                  </div>
                  <div>
                    <p style={{ fontSize: 13, fontWeight: 500, color: 'var(--text-primary)', margin: 0 }}>
                      {activeMode.label}
                    </p>
                    <p style={{ fontSize: 10, color: 'var(--text-secondary)', margin: 0, marginTop: 1 }}>
                      {activeMode.subtitle}
                    </p>
                  </div>
                </div>

                {/* status badge */}
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 500,
                    padding: '3px 9px',
                    borderRadius: '999px',
                    background: canCreateAttendance
                      ? activeMode.badgeBg
                      : 'var(--icon-yellow-bg)',
                    color: canCreateAttendance
                      ? activeMode.badgeText
                      : 'var(--icon-yellow-text)',
                    border: '0.5px solid var(--border-color)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  {canCreateAttendance ? (
                    <CheckCircle style={{ width: 10, height: 10 }} />
                  ) : (
                    <AlertCircle style={{ width: 10, height: 10 }} />
                  )}
                  {canCreateAttendance ? 'Ready' : 'Incomplete'}
                </span>
              </div>

              <div style={{ padding: '16px' }}>

                {/* Description */}
                <p style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.65, marginBottom: 16 }}>
                  {activeMode.description}
                </p>

                {/* ── CASH: just the CTA ── */}
                {activeMode.key === 'cash' && (
                  <div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '10px 12px',
                        background: 'var(--icon-green-bg)',
                        border: '0.5px solid var(--border-color)',
                        borderRadius: '8px',
                        marginBottom: 12,
                      }}
                    >
                      <CheckCircle style={{ width: 13, height: 13, color: 'var(--icon-green-text)', flexShrink: 0 }} />
                      <p style={{ fontSize: 11, color: 'var(--icon-green-text)', margin: 0 }}>
                        No insurance details required. Ready to create an attendance immediately.
                      </p>
                    </div>

                    {patientId && (
                      <button
                        type="button"
                        onClick={() => handleAddAttendance('cash')}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 6,
                          width: '100%',
                          padding: '9px 0',
                          background: 'var(--icon-green-text)',
                          color: '#fff',
                          border: 'none',
                          borderRadius: '8px',
                          fontSize: 12,
                          fontWeight: 500,
                          cursor: 'pointer',
                        }}
                      >
                        <Plus style={{ width: 13, height: 13 }} />
                        Create cash attendance
                      </button>
                    )}
                  </div>
                )}

                {/* ── NHIS insurance form ── */}
                {activeMode.key === 'nhis' && (
                  <NHISForm
                    safeInsurance={safeInsurance}
                    updateInsuranceField={updateInsuranceField}
                    isInsuranceValid={isInsuranceValid}
                    patientId={patientId}
                    handleAddAttendance={handleAddAttendance}
                    activeMode={activeMode}
                  />
                )}

                {/* ── Private insurance form ── */}
                {activeMode.key === 'private_insurance' && (
                  <PrivateForm
                    safeInsurance={safeInsurance}
                    updateInsuranceField={updateInsuranceField}
                    isInsuranceValid={isInsuranceValid}
                    patientId={patientId}
                    handleAddAttendance={handleAddAttendance}
                    activeMode={activeMode}
                    isLoadingProviders={isLoadingProviders}
                    privateProviders={privateProviders}
                    onRetryProviders={onRetryProviders}
                    handleRetryProviders={handleRetryProviders}
                  />
                )}

                {/* ── CORPORATE form ── */}
                {activeMode.key === 'corporate' && (
                  <CorporateForm
                    safeCorporate={safeCorporate}
                    updateCorporateField={updateCorporateField}
                    isCorporateValid={isCorporateValid}
                    patientId={patientId}
                    patientName={patientName}
                    patientContact={patientContact}
                    patientEmail={patientEmail}
                    handleAddAttendance={handleAddAttendance}
                    activeMode={activeMode}
                    isLoadingCorporate={isLoadingCorporate}
                    corporateAccounts={activeCorporateAccounts}
                    onRetryCorporate={onRetryCorporate}
                    handleRetryCorporate={handleRetryCorporate}
                    showNewEmployeeForm={showNewEmployeeForm}
                    setShowNewEmployeeForm={setShowNewEmployeeForm}
                    newEmployeeData={newEmployeeData}
                    setNewEmployeeData={setNewEmployeeData}
                    selectedCorporateAccount={selectedCorporateAccount}
                    setSelectedCorporateAccount={setSelectedCorporateAccount}
                    onAddEmployee={handleAddEmployee}
                    filteredCorporateEmployees={filteredCorporateEmployees}
                    employeeSearch={employeeSearch}
                    setEmployeeSearch={setEmployeeSearch}
                  />
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ── NHIS sub-form ─────────────────────────────────────────────────────────────
function NHISForm({
  safeInsurance,
  updateInsuranceField,
  isInsuranceValid,
  patientId,
  handleAddAttendance,
  activeMode,
}: any) {
  const error = safeInsurance.nhisNumber ? nhisNumberError(safeInsurance.nhisNumber) : '';
  const { user } = useAuthStore();
  const { error: toastError, success: toastSuccess } = useToast();
  const [verification, setVerification] = useState<{ memberNumber: string; status: 'verified' | 'manual' | 'ineligible' | 'failed'; message: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [manualEvidenceConfirmed, setManualEvidenceConfirmed] = useState(false);
  const allowed = ['admin', 'administrator', 'super_admin', 'super administrator', 'accounts', 'records', 'nurse', 'midwife'].includes(String(user?.role || '').toLowerCase().replace(/[ -]+/g, '_'));
  const currentVerification = verification?.memberNumber === String(safeInsurance.nhisNumber || safeInsurance.hinNumber || '').trim() ? verification : null;
  const checkNHIS = async () => {
    const memberNumber = String(safeInsurance.nhisNumber || safeInsurance.hinNumber || '').trim();
    if (!memberNumber) { toastError('NHIS number required', 'Enter the membership number first.'); return; }
    setChecking(true); setVerification(null); setManualEvidenceConfirmed(false);
    try {
      const result = await verifyNHISEligibility(memberNumber);
      const eligible = result?.success === true && result?.data?.isActive === true && result?.data?.isEligible === true;
      const message = result?.message || (eligible ? 'NHIA confirmed active eligibility.' : 'NHIA did not confirm active eligibility.');
      const unavailable = /not configured|api error|access token|credentials|connection|timeout|network|temporarily unavailable|server error/i.test(message);
      setVerification({ memberNumber, status: eligible ? 'verified' : unavailable ? 'failed' : 'ineligible', message });
      if (eligible) {
        if (result.data.expiryDate) updateInsuranceField('endDate', String(result.data.expiryDate).slice(0, 10));
        updateInsuranceField('isActive', true);
        toastSuccess('NHIS membership verified', 'NHIA confirmed the membership is active and eligible.');
      } else toastError(unavailable ? 'NHIA connection unavailable' : 'NHIS eligibility not confirmed', message);
    } catch (err: any) {
      const message = describeApiError(err, 'Could not verify this membership with NHIA.');
      const unavailable = /not configured|api error|access token|credentials|connection|timeout|network|temporarily unavailable|server error/i.test(message);
      setVerification({ memberNumber, status: unavailable ? 'failed' : 'ineligible', message });
      toastError(unavailable ? 'NHIA connection unavailable' : 'NHIS eligibility not confirmed', message);
    } finally { setChecking(false); }
  };
  const recordManualCheck = async () => {
    const memberNumber = String(safeInsurance.nhisNumber || safeInsurance.hinNumber || '').trim();
    const expiryDate = String(safeInsurance.endDate || '').slice(0, 10);
    if (currentVerification?.status !== 'failed') { toastError('NHIA check required', 'Manual fallback is only available after NHIA connection failure.'); return; }
    if (!allowed) { toastError('Permission required', 'Your role cannot record a manual NHIS check.'); return; }
    if (!patientId || !memberNumber || !expiryDate || !manualEvidenceConfirmed) { toastError('Details required', 'Patient, membership number, expiry date and evidence confirmation are required.'); return; }
    setChecking(true);
    try {
      const result = await manualVerifyNHISMembership({ patientId, policyNumber: memberNumber, expiryDate, evidenceConfirmed: true });
      if (!result?.success) throw new Error(result?.message || 'Manual verification failed.');
      setVerification({ memberNumber, status: 'manual', message: 'Manual check recorded; this is not an NHIA portal verification.' });
      updateInsuranceField('isActive', true);
      toastSuccess('Manual membership check recorded', 'The staff member and manual-check method were recorded.');
    } catch (err: any) { toastError('Manual check failed', describeApiError(err, 'Could not record manual check.')); }
    finally { setChecking(false); }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <FormRow>
        <FormField label="NHIS number (if available)">
          <input
            type="text"
            inputMode="numeric"
            value={safeInsurance.nhisNumber || ''}
            onChange={(e) => updateInsuranceField('nhisNumber', sanitizeNhisInput(e.target.value))}
            placeholder="8 digits, or 00 + 8 digits"
            style={{ ...inputStyle, borderColor: error ? '#dc2626' : undefined }}
          />
          {error && (
            <p style={{ marginTop: 4, fontSize: 11, color: '#dc2626' }}>{error}</p>
          )}
        </FormField>
        <FormField label="Provider name">
          <input
            type="text"
            value={safeInsurance.providerName || 'NHIS'}
            onChange={(e) => updateInsuranceField('providerName', e.target.value)}
            placeholder="NHIS"
            style={inputStyle}
          />
        </FormField>
      </FormRow>

      <FormRow>
        <FormField label="Ghana Card number">
          <input type="text" value={safeInsurance.ghanaCardNumber || ''} onChange={(e) => updateInsuranceField('ghanaCardNumber', e.target.value.toUpperCase())} placeholder="GHA-XXXXXXXXX-X" autoComplete="off" style={inputStyle} />
        </FormField>
        <FormField label="HIN (from NHIA)">
          <input type="text" inputMode="numeric" value={safeInsurance.hinNumber || ''} onChange={(e) => updateInsuranceField('hinNumber', e.target.value.replace(/\D/g, '').slice(0, 10))} placeholder="10-digit HIN" autoComplete="off" style={inputStyle} />
          <p className="mt-1 text-[10px] text-[var(--text-secondary)]">Enter the HIN returned by NHIA. Leading zeroes are retained.</p>
        </FormField>
      </FormRow>

      <FormRow>
        <FormField label="Start date *">
          <input
            type="date"
            required
            value={safeInsurance.startDate}
            onChange={(e) => updateInsuranceField('startDate', e.target.value)}
            style={inputStyle}
          />
        </FormField>
        <FormField label="End date *">
          <input
            type="date"
            required
            value={safeInsurance.endDate}
            onChange={(e) => updateInsuranceField('endDate', e.target.value)}
            style={inputStyle}
          />
        </FormField>
      </FormRow>

      <CoverageDuration startDate={safeInsurance.startDate} endDate={safeInsurance.endDate} />
      <InsuranceNote />

      <div className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-[var(--text-primary)]">NHIS Membership Verification</p>
          {currentVerification && <span className={`text-xs font-medium ${['verified','manual'].includes(currentVerification.status) ? 'text-[var(--icon-green-text)]' : currentVerification.status === 'failed' ? 'text-[var(--icon-yellow-text)]' : 'text-[var(--icon-red-text)]'}`}>{currentVerification.status === 'verified' ? 'NHIA verified' : currentVerification.status === 'manual' ? 'Manual check' : currentVerification.status === 'failed' ? 'Connection unavailable' : 'Not eligible'}</span>}
        </div>
        {allowed ? <button type="button" onClick={checkNHIS} disabled={checking || !(safeInsurance.nhisNumber || safeInsurance.hinNumber)} className="inline-flex items-center rounded-lg px-3 py-2 text-xs font-semibold bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] disabled:opacity-50">{checking ? 'Checking NHIA…' : 'Check NHIS Card Status'}</button> : <p className="text-xs text-[var(--text-secondary)]">Membership verification is available to administrators, accounts, records, nurses and midwives.</p>}
        {currentVerification && <p className="text-xs text-[var(--text-secondary)]">{currentVerification.message}</p>}
        {currentVerification?.status === 'failed' && allowed && <div className="space-y-2 border-t border-[var(--border-color)] pt-2">
          <p className="text-xs text-[var(--text-secondary)]">Only use manual verification when NHIA is unavailable. Confirm the patient's physical or digital evidence; this is recorded as a manual check, not NHIA verification.</p>
          <label className="flex items-start gap-2 text-xs text-[var(--text-primary)]"><input type="checkbox" checked={manualEvidenceConfirmed} onChange={(e) => setManualEvidenceConfirmed(e.target.checked)} disabled={checking} className="mt-0.5" />I have checked the membership evidence and confirm it is valid.</label>
          <button type="button" onClick={recordManualCheck} disabled={!manualEvidenceConfirmed || checking || !patientId || !safeInsurance.endDate} className="inline-flex rounded-lg px-3 py-2 text-xs font-semibold bg-[var(--icon-yellow-text)] text-white disabled:opacity-50">Record Manual Membership Check</button>
        </div>}
      </div>

      {patientId && (
        <CtaButton
          valid={isInsuranceValid()}
          label="Create NHIS attendance"
          bg={activeMode.ctaBg}
          onClick={() => handleAddAttendance('nhis')}
        />
      )}
    </div>
  );
}

// ── Private insurance sub-form ────────────────────────────────────────────────
function PrivateForm({
  safeInsurance,
  updateInsuranceField,
  isInsuranceValid,
  patientId,
  handleAddAttendance,
  activeMode,
  isLoadingProviders,
  privateProviders,
  onRetryProviders,
  handleRetryProviders,
}: any) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <FormRow>
        <FormField label="Private insurance policy number *">
          <input
            type="text"
            required
            value={safeInsurance.insuranceNumber}
            onChange={(e) => updateInsuranceField('insuranceNumber', e.target.value)}
            placeholder="Enter private insurer policy/member number"
            style={inputStyle}
          />
        </FormField>

        <FormField label="Insurance provider *">
          {isLoadingProviders ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <Loader style={{ width: 14, height: 14, color: 'var(--text-tertiary)' }} className="animate-spin" />
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Loading providers…</span>
            </div>
          ) : privateProviders.length === 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '7px 10px',
                  background: 'var(--icon-yellow-bg)',
                  border: '0.5px solid var(--border-color)',
                  borderRadius: 8,
                  fontSize: 11,
                  color: 'var(--icon-yellow-text)',
                }}
              >
                <AlertCircle style={{ width: 12, height: 12, flexShrink: 0 }} />
                No private providers found.
              </div>
              {onRetryProviders && (
                <button
                  type="button"
                  onClick={handleRetryProviders}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '5px 10px',
                    background: 'var(--bg-main)',
                    border: '0.5px solid var(--border-color)',
                    borderRadius: 6,
                    fontSize: 11,
                    color: 'var(--text-secondary)',
                    cursor: 'pointer',
                    width: 'fit-content',
                  }}
                >
                  <RefreshCw style={{ width: 11, height: 11 }} />
                  Retry
                </button>
              )}
            </div>
          ) : (
            <select
              required
              value={safeInsurance.providerId}
              onChange={(e) => updateInsuranceField('providerId', e.target.value)}
              style={inputStyle}
            >
              <option value="">Select provider</option>
              {privateProviders.map((p: any) => (
                <option key={p._id || p.id} value={p._id || p.id}>
                  {p.name}
                  {/\bpremier\s+health\b/i.test(String(p.name || '')) ? ' — Benefit caps' : ''}
                </option>
              ))}
            </select>
          )}
        </FormField>
      </FormRow>

      <FormRow>
        <FormField label="Start date *">
          <input
            type="date"
            required
            value={safeInsurance.startDate}
            onChange={(e) => updateInsuranceField('startDate', e.target.value)}
            style={inputStyle}
          />
        </FormField>
        <FormField label="End date *">
          <input
            type="date"
            required
            value={safeInsurance.endDate}
            onChange={(e) => updateInsuranceField('endDate', e.target.value)}
            style={inputStyle}
          />
        </FormField>
      </FormRow>

      <CoverageDuration startDate={safeInsurance.startDate} endDate={safeInsurance.endDate} />
      <InsuranceNote />

      {patientId && (
        <CtaButton
          valid={isInsuranceValid()}
          label="Create insurance attendance"
          bg={activeMode.ctaBg}
          onClick={() => handleAddAttendance('private_insurance')}
        />
      )}
    </div>
  );
}

// ── CORPORATE sub-form ────────────────────────────────────────────────────────
function CorporateForm({
  safeCorporate,
  updateCorporateField,
  isCorporateValid,
  patientId,
  patientName,
  patientContact,
  patientEmail,
  handleAddAttendance,
  activeMode,
  isLoadingCorporate,
  corporateAccounts,
  onRetryCorporate,
  handleRetryCorporate,
  showNewEmployeeForm,
  setShowNewEmployeeForm,
  newEmployeeData,
  setNewEmployeeData,
  selectedCorporateAccount,
  setSelectedCorporateAccount,
  onAddEmployee,
  filteredCorporateEmployees,
  employeeSearch,
  setEmployeeSearch,
}: any) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>

      {/* Corporate Account Selection */}
      <FormField label="Corporate Account *">
        {isLoadingCorporate ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Loader style={{ width: 14, height: 14, color: 'var(--text-tertiary)' }} className="animate-spin" />
            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Loading corporate accounts…</span>
          </div>
        ) : corporateAccounts.length === 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '7px 10px',
                background: 'var(--icon-yellow-bg)',
                border: '0.5px solid var(--border-color)',
                borderRadius: 8,
                fontSize: 11,
                color: 'var(--icon-yellow-text)',
              }}
            >
              <AlertCircle style={{ width: 12, height: 12, flexShrink: 0 }} />
              No corporate accounts found.
            </div>
            {onRetryCorporate && (
              <button
                type="button"
                onClick={handleRetryCorporate}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '5px 10px',
                  background: 'var(--bg-main)',
                  border: '0.5px solid var(--border-color)',
                  borderRadius: 6,
                  fontSize: 11,
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                  width: 'fit-content',
                }}
              >
                <RefreshCw style={{ width: 11, height: 11 }} />
                Retry
              </button>
            )}
          </div>
        ) : (
          <select
            required
            value={selectedCorporateAccount || safeCorporate.accountId}
            onChange={(e) => {
              const accountId = e.target.value;
              setEmployeeSearch('');
              setSelectedCorporateAccount(accountId);
              updateCorporateField('accountId', accountId);
              const selectedAccount = corporateAccounts.find((c: any) => c.id === accountId);
              if (selectedAccount) {
                updateCorporateField('companyName', selectedAccount.companyName);
                updateCorporateField('employeeId', '');
                setNewEmployeeData((prev: any) => ({ ...prev, employeeId: '' }));
              }
            }}
            style={inputStyle}
          >
            <option value="">Select corporate account</option>
            {corporateAccounts.map((account: any) => (
              <option key={account.id} value={account.id}>
                {account.companyName} {account.registrationNumber ? `(${account.registrationNumber})` : ''}
              </option>
            ))}
          </select>
        )}
      </FormField>

      {/* Employee selection */}
      <FormField label="Select employee *">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <input
            type="text"
            value={employeeSearch}
            onChange={(e) => setEmployeeSearch(e.target.value)}
            placeholder="Search by name, ID, department, email"
            style={inputStyle}
            disabled={!selectedCorporateAccount}
          />
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              maxHeight: 160,
              overflowY: 'auto',
              padding: 6,
              background: 'var(--bg-main)',
              border: '0.5px solid var(--border-color)',
              borderRadius: 8,
            }}
          >
            {!selectedCorporateAccount ? (
              <div style={{ fontSize: 10, color: 'var(--text-tertiary)', padding: '8px 6px' }}>
                Select a corporate account to load employees.
              </div>
            ) : filteredCorporateEmployees.length === 0 ? (
              <div style={{ fontSize: 10, color: 'var(--text-tertiary)', padding: '8px 6px' }}>
                No employees match this search.
              </div>
            ) : (
              filteredCorporateEmployees.map((employee: any) => {
                const isSelected = (safeCorporate.employeeId || '').toString() === (employee.employeeId || '').toString();
                return (
                  <button
                    key={employee.id}
                    type="button"
                    onClick={() => {
                      const employeeId = employee.employeeId || employee.id;
                      updateCorporateField('employeeId', employeeId);
                      setNewEmployeeData((prev: any) => ({ ...prev, employeeId }));
                      setEmployeeSearch(`${employee.firstName || ''} ${employee.lastName || ''}`.trim());
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      width: '100%',
                      padding: '8px 10px',
                      borderRadius: 6,
                      border: isSelected ? '1px solid var(--icon-indigo-text)' : '0.5px solid var(--border-color)',
                      background: isSelected ? 'var(--icon-indigo-bg)' : 'var(--bg-card)',
                      color: 'var(--text-primary)',
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span style={{ fontSize: 11, fontWeight: 500 }}>
                        {employee.firstName} {employee.lastName}
                      </span>
                      <span style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                        {employee.employeeId || 'No employee ID'}
                        {employee.department ? ` • ${employee.department}` : ''}
                      </span>
                    </div>
                    {isSelected && <CheckCircle style={{ width: 12, height: 12, color: 'var(--icon-indigo-text)' }} />}
                  </button>
                );
              })
            )}
          </div>
        </div>
        <p style={{ fontSize: 10, color: 'var(--text-tertiary)', marginTop: 4 }}>
          Search the company employees and select the linked person.
        </p>
      </FormField>

      {/* Employee Information Section */}
      <div style={{ marginTop: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <label style={{ fontSize: 11, fontWeight: 500, color: 'var(--text-secondary)' }}>
            Employee Information
          </label>
          <button
            type="button"
            onClick={() => setShowNewEmployeeForm(!showNewEmployeeForm)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '4px 8px',
              background: 'var(--bg-main)',
              border: '0.5px solid var(--border-color)',
              borderRadius: 6,
              fontSize: 10,
              color: 'var(--text-secondary)',
              cursor: 'pointer',
            }}
          >
            <Plus style={{ width: 10, height: 10 }} />
            {showNewEmployeeForm ? 'Cancel' : 'Add New Employee'}
          </button>
        </div>

        {showNewEmployeeForm ? (
          <div style={{
            background: 'var(--bg-main)',
            borderRadius: 8,
            padding: 12,
            border: '0.5px solid var(--border-color)'
          }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
              <input
                type="text"
                placeholder="First Name *"
                value={newEmployeeData.firstName}
                onChange={(e) => setNewEmployeeData({ ...newEmployeeData, firstName: e.target.value })}
                style={inputStyle}
              />
              <input
                type="text"
                placeholder="Last Name *"
                value={newEmployeeData.lastName}
                onChange={(e) => setNewEmployeeData({ ...newEmployeeData, lastName: e.target.value })}
                style={inputStyle}
              />
            </div>
            <input
              type="text"
              placeholder="Department"
              value={newEmployeeData.department}
              onChange={(e) => setNewEmployeeData({ ...newEmployeeData, department: e.target.value })}
              style={{ ...inputStyle, marginBottom: 8 }}
            />
            <input
              type="text"
              placeholder="Position"
              value={newEmployeeData.position}
              onChange={(e) => setNewEmployeeData({ ...newEmployeeData, position: e.target.value })}
              style={{ ...inputStyle, marginBottom: 8 }}
            />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input
                type="tel"
                placeholder="Phone"
                value={newEmployeeData.phone}
                onChange={(e) => setNewEmployeeData({ ...newEmployeeData, phone: e.target.value })}
                style={inputStyle}
              />
              <input
                type="email"
                placeholder="Email"
                value={newEmployeeData.email}
                onChange={(e) => setNewEmployeeData({ ...newEmployeeData, email: e.target.value })}
                style={inputStyle}
              />
            </div>
            <button
              type="button"
              onClick={onAddEmployee}
              style={{
                marginTop: 12,
                width: '100%',
                padding: '8px',
                background: 'var(--icon-indigo-text)',
                color: '#fff',
                border: 'none',
                borderRadius: 6,
                fontSize: 11,
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              Save Employee
            </button>
          </div>
        ) : (
          <>
            {/* Display patient info that will be used */}
            {patientName && (
              <div style={{
                padding: '8px 10px',
                background: 'var(--bg-main)',
                borderRadius: 6,
                marginBottom: 8,
                fontSize: 11,
                color: 'var(--text-secondary)'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                  <User style={{ width: 12, height: 12 }} />
                  <span>Patient: <strong>{patientName}</strong></span>
                </div>
                {patientContact && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Phone style={{ width: 12, height: 12 }} />
                    <span>{patientContact}</span>
                  </div>
                )}
                {patientEmail && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Mail style={{ width: 12, height: 12 }} />
                    <span>{patientEmail}</span>
                  </div>
                )}
              </div>
            )}
            <div style={{ fontSize: 10, color: 'var(--text-tertiary)', textAlign: 'center' }}>
              Select a corporate account and enter employee ID to continue
            </div>
          </>
        )}
      </div>

      {patientId && (
        <CtaButton
          valid={isCorporateValid()}
          label="Create corporate attendance"
          bg={activeMode.ctaBg}
          onClick={() => handleAddAttendance('corporate')}
        />
      )}
    </div>
  );
}

// ── Shared small components ───────────────────────────────────────────────────
function FormRow({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
      {children}
    </div>
  );
}

function FormField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label
        style={{
          display: 'block',
          fontSize: 11,
          fontWeight: 500,
          color: 'var(--text-secondary)',
          marginBottom: 4,
        }}
      >
        {label}
      </label>
      {children}
    </div>
  );
}

function InsuranceNote() {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 7,
        padding: '9px 11px',
        background: 'var(--icon-yellow-bg)',
        border: '0.5px solid var(--border-color)',
        borderRadius: 8,
      }}
    >
      <Info style={{ width: 12, height: 12, color: 'var(--icon-yellow-text)', flexShrink: 0, marginTop: 1 }} />
      <p style={{ fontSize: 11, color: 'var(--icon-yellow-text)', margin: 0, lineHeight: 1.6 }}>
        Insurance must be active and unexpired. Patients with expired coverage cannot create new attendances.
      </p>
    </div>
  );
}

function CoverageDuration({ startDate, endDate }: { startDate: string; endDate: string }) {
  const duration = getCoverageDuration(startDate, endDate);
  if (!duration) return null;

  const expiryDate = /^(\d{4})-(\d{2})-(\d{2})$/.test(endDate)
    ? formatDate(new Date(Number(endDate.slice(0, 4)), Number(endDate.slice(5, 7)) - 1, Number(endDate.slice(8, 10))))
    : endDate;
  const urgent = duration.active && duration.years === 0 && duration.months === 0 && duration.days <= 30;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 8,
        marginTop: 2,
        padding: '8px 10px',
        borderRadius: 10,
        border: '1px solid var(--border-color)',
        background: duration.active ? (urgent ? 'var(--icon-yellow-bg)' : 'var(--icon-green-bg)') : 'var(--bg-main)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
        <div style={{
          width: 27, height: 27, borderRadius: 7, flexShrink: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: 'var(--bg-card)', color: duration.active ? (urgent ? 'var(--icon-yellow-text)' : 'var(--icon-green-text)') : 'var(--text-secondary)',
        }}>
          <Shield style={{ width: 14, height: 14 }} />
        </div>
        <div style={{ minWidth: 0 }}>
          <p style={{ margin: 0, fontSize: 10, fontWeight: 700, color: 'var(--text-primary)' }}>
            {duration.active ? 'Coverage remaining' : duration.label}
          </p>
          <p style={{ margin: '2px 0 0', fontSize: 9, color: 'var(--text-secondary)' }}>
            {duration.active ? `Expires ${expiryDate}` : 'Check the coverage dates'}
          </p>
        </div>
      </div>
      {duration.active ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {[
            { value: duration.years, unit: 'YR' },
            { value: duration.months, unit: 'MO' },
            { value: duration.days, unit: 'DAY' },
          ].map((part) => (
            <div key={part.unit} style={{
              minWidth: 40, padding: '5px 6px', borderRadius: 6, textAlign: 'center',
              background: 'var(--bg-card)', border: '1px solid var(--border-color)',
            }}>
              <div style={{ fontSize: 14, lineHeight: 1.1, fontWeight: 750, fontVariantNumeric: 'tabular-nums', color: urgent ? 'var(--icon-yellow-text)' : 'var(--text-primary)' }}>{part.value}</div>
              <div style={{ marginTop: 2, fontSize: 8, fontWeight: 700, letterSpacing: '0.06em', color: 'var(--text-secondary)' }}>{part.unit}</div>
            </div>
          ))}
          <span style={{ fontSize: 9, fontWeight: 600, color: urgent ? 'var(--icon-yellow-text)' : 'var(--icon-green-text)' }}>left</span>
        </div>
      ) : null}
    </div>
  );
}

function CtaButton({
  valid,
  label,
  bg,
  onClick,
}: {
  valid: boolean;
  label: string;
  bg: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!valid}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        width: '100%',
        padding: '9px 0',
        background: valid ? bg : 'var(--bg-main)',
        color: valid ? '#fff' : 'var(--text-tertiary)',
        border: valid ? 'none' : '0.5px solid var(--border-color)',
        borderRadius: 8,
        fontSize: 12,
        fontWeight: 500,
        cursor: valid ? 'pointer' : 'not-allowed',
        transition: 'opacity 0.15s',
        opacity: valid ? 1 : 0.6,
        marginTop: 2,
      }}
    >
      <Plus style={{ width: 13, height: 13 }} />
      {label}
    </button>
  );
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '7px 10px',
  border: '0.5px solid var(--border-color)',
  borderRadius: 8,
  fontSize: 12,
  color: 'var(--text-primary)',
  background: 'var(--bg-main)',
  outline: 'none',
};