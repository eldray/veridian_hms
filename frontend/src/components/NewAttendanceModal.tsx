// src/components/NewAttendanceModal.tsx - FIXED VERSION
import { getPatientName } from '../utils/patient';
import { useState, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { useAttendanceStore } from '../store/attendanceStore';
import { usePatientStore } from '../store/patientStore';
import { useInsuranceStore } from '../store/insuranceStore';
import { useCorporateStore } from '../store/corporateStore';
import { useAuthStore } from '../store/authStore';
import { useToast } from '../store/toastStore';
import { describeApiError } from '../utils/apiError';
import { verifyNHISEligibility, manualVerifyNHISMembership, generateCCC, updateEncounterStatus } from '../api';
import { X, Save, User, CheckCircle, CreditCard, Tag, Shield, Building, AlertCircle, Calendar, Clock, FileText, Stethoscope, Syringe, Mars, Venus, FolderOpen, Phone, ClipboardList } from 'lucide-react';
import type { AttendanceStatus, AttendanceType, PaymentMode } from '../types';
import ComplaintInput from './ComplaintInput';

import { moduleLicensed } from '../config/access';
import { useLicenseStore } from '../store/licenseStore';
interface NewAttendanceModalProps {
  patientId?: string;
  initialAttendanceType?: AttendanceType;
  corporateAccountId?: string;
  paymentMode?: PaymentMode;
  onSuccess: (attendance: any) => void;
  onClose: () => void;
  isEditMode?: boolean;
  attendanceData?: any;
  patientData?: any;
  refreshAttendanceOnEdit?: boolean;
}

export default function NewAttendanceModal({
  patientId,
  initialAttendanceType,
  corporateAccountId,
  paymentMode: initialPaymentMode,
  onSuccess,
  onClose,
  isEditMode = false,
  attendanceData = null,
  patientData = null,
  refreshAttendanceOnEdit = true
}: NewAttendanceModalProps) {
  const { createAttendance, updateAttendance, getAttendance, isLoading } = useAttendanceStore();
  const { getPatientById, fetchPatient } = usePatientStore();
  const { providers: insuranceProviders, getInsuranceProviders } = useInsuranceStore();
  const { corporateAccounts, getCorporateAccounts } = useCorporateStore();
  const { success, error } = useToast();
  const { user } = useAuthStore();

  const [attendanceType, setAttendanceType] = useState<AttendanceType>(initialAttendanceType || 'emergency_acute');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>(initialPaymentMode || 'cash');
  const [status, setStatus] = useState<AttendanceStatus>('pending');
  const [nhisCCC, setNhisCCC] = useState('');
  const [nhisOtac, setNhisOtac] = useState('');
  const [nhisExpiryInput, setNhisExpiryInput] = useState('');
  const [isGeneratingCcc, setIsGeneratingCcc] = useState(false);
  const [selectedCorporateAccountId, setResolvedCorporateAccountId] = useState(corporateAccountId || '');
  const [complaints, setComplaints] = useState('');
  const [patient, setPatient] = useState<any>(patientData || null);
  const [showSuccess, setShowSuccess] = useState(false);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  // ✅ HELPER: Resolve insurance provider ID from all possible data shapes
  const resolveInsuranceProviderId = (source: any): string | undefined => {
    if (!source) return undefined;
    return (
      source?.insuranceProviderId ||
      source?.insuranceDetails?.providerId ||
      source?.insuranceDetails?.insuranceProviderId ||
      source?.insuranceDetails?.provider?.id ||
      source?.insurance?.providerId ||
      undefined
    );
  };

  // Resolve demographics from the nested patient relation first, then the attendance
  // snapshot and patient cache. Attendance records commonly expose Patient.patient
  // rather than flattening gender/dateOfBirth onto the attendance object.
  const resolvedPatient = isEditMode
    ? {
        ...(attendanceData?.Patient || attendanceData?.patient || {}),
        ...(attendanceData || {}),
        ...(patientData || {}),
        ...(patient || {}),
      }
    : patient;

  const getPatientFullName = getPatientName;
  useEffect(() => { if (initialAttendanceType) setAttendanceType(initialAttendanceType); }, [initialAttendanceType]);
  // Load only the account data needed for the selected payment mode.
  // The Patients page opens this modal for ordinary cash visits too; fetching every
  // insurance provider and up to 100 corporate accounts on every open caused
  // unnecessary network/database work and made the page feel unresponsive.
  useEffect(() => {
    if (paymentMode === 'private_insurance') {
      getInsuranceProviders().catch((loadError) => {
        console.error('Could not load insurance providers for attendance:', loadError);
      });
    }
  }, [paymentMode, getInsuranceProviders]);

  useEffect(() => {
    if (paymentMode === 'corporate') {
      getCorporateAccounts({ isActive: true, limit: 100 }).catch((loadError) => {
        console.error('Could not load corporate accounts for attendance:', loadError);
      });
    }
  }, [paymentMode, getCorporateAccounts]);

  // Load the latest persisted patient record before validating payment eligibility.
  // getPatientById only reads the in-memory list, which may be stale after an edit
  // in Patient Registration. Always refresh from the API when opening attendance.
  useEffect(() => {
    let active = true;
    if (!isEditMode && patientId) {
      const cachedPatient = getPatientById(patientId);
      if (cachedPatient) setPatient(cachedPatient);

      fetchPatient(patientId)
        .then((latestPatient) => {
          if (!active) return;
          setPatient(latestPatient);
          if (latestPatient.paymentMode) {
            setPaymentMode(latestPatient.paymentMode as PaymentMode);
          }
          setNhisCCC('');
          setNhisExpiryInput(latestPatient.nhisExpiryDate ? String(latestPatient.nhisExpiryDate).slice(0, 10) : '');
          setResolvedCorporateAccountId(
            corporateAccountId ||
            latestPatient.corporateAccountId ||
            latestPatient.employer?.corporateAccountId ||
            latestPatient.insuranceProviderId ||
            ''
          );
        })
        .catch((loadError) => {
          if (!active) return;
          console.error('Could not refresh patient before attendance creation:', loadError);
          if (!cachedPatient) setPatient(null);
        });
    }
    return () => { active = false; };
  }, [patientId, getPatientById, fetchPatient, isEditMode, corporateAccountId]);

  // Keep edit initialization and its detail refresh to one request per modal open.
  // The parent page replaces currentAttendance with a fresh object after getAttendance;
  // depending on the whole object here caused this effect to run again, refetch forever,
  // and eventually trip the API rate limiter.
  const initializedEditAttendanceId = useRef<string | null>(null);
  const refreshedEditPatientId = useRef<string | null>(null);

  // Initialize edit mode from the selected row, then refresh the full persisted
  // attendance. The attendance register can supply a lightweight row without the
  // CCC; the detail endpoint returns the stored visit-level CCC.
  useEffect(() => {
    let active = true;
    if (isEditMode && attendanceData) {
      if (initializedEditAttendanceId.current === String(attendanceData.id || '')) return;
      initializedEditAttendanceId.current = String(attendanceData.id || '');
      setAttendanceType(attendanceData.attendanceType || 'emergency_acute');
      setPaymentMode(attendanceData.paymentMode || 'cash');
      setStatus((attendanceData.status || 'pending') as AttendanceStatus);
      setNhisCCC(String(attendanceData.nhisCCC || '').trim());
      setNhisExpiryInput(attendanceData.Patient?.nhisExpiryDate || attendanceData.patient?.nhisExpiryDate ? String(attendanceData.Patient?.nhisExpiryDate || attendanceData.patient?.nhisExpiryDate).slice(0, 10) : '');
      setResolvedCorporateAccountId(corporateAccountId || attendanceData.corporateAccountId || attendanceData.patient?.corporateAccountId || attendanceData.patient?.employer?.corporateAccountId || '');
      setComplaints(attendanceData.complaints || '');

      const pid = attendanceData.patientId || patientId;
      if (pid) {
        const cachedPatient = getPatientById(pid);
        const embeddedPatient = attendanceData.Patient || attendanceData.patient || {};
        const initialPatient = { ...embeddedPatient, ...(cachedPatient || {}), ...(patientData || {}) };
        setPatient(initialPatient);

        // Attendance payloads can contain only the patient's name/folder summary.
        // Fetch the full patient record once when demographics are missing.
        const hasSex = Boolean(initialPatient.gender || initialPatient.sex);
        const hasAge = initialPatient.age !== null && initialPatient.age !== undefined
          || Boolean(initialPatient.dateOfBirth || initialPatient.dob);
        if ((!hasSex || !hasAge) && refreshedEditPatientId.current !== String(pid)) {
          refreshedEditPatientId.current = String(pid);
          fetchPatient(pid)
            .then((freshPatient) => {
              if (!active) return;
              setPatient((current: any) => ({ ...(current || {}), ...freshPatient }));
            })
            .catch((loadError: any) => {
              console.warn('Could not refresh patient demographics for attendance editing:', loadError);
            });
        }
      }

      if (refreshAttendanceOnEdit && attendanceData.id) {
        getAttendance(attendanceData.id)
          .then((freshAttendance: any) => {
            if (!active) return;
            const persistedCCC = String(freshAttendance?.nhisCCC || '').trim();
            setNhisCCC(persistedCCC);
          })
          .catch((loadError: any) => {
            // Keep the selected-row value visible if the detail refresh fails.
            console.error('Could not refresh attendance CCC for editing:', loadError);
          });
      }
    }
    return () => { active = false; };
  }, [isEditMode, attendanceData, patientId, getPatientById, getAttendance, fetchPatient, patientData, refreshAttendanceOnEdit]);

  // Populate membership/account information when the payment mode changes.
  useEffect(() => {
    const source = resolvedPatient || {};
    if (paymentMode === 'corporate') {
      setResolvedCorporateAccountId(corporateAccountId || source.corporateAccountId || source.employer?.corporateAccountId || source.insuranceProviderId || '');
    }
  }, [paymentMode, resolvedPatient, corporateAccountId, attendanceData]);

  // Watch for patient changes to update payment mode
  useEffect(() => {
    if (!isEditMode && patient) {
      if (patient.paymentMode) {
        setPaymentMode(patient.paymentMode as PaymentMode);
      }
    }
  }, [patient, isEditMode]);

  const handleGenerateNhisCcc = async (attendanceId: string, knownTotalAmount?: number) => {
    const memberNumber = String(resolvedNhisNumber || '').trim();
    if (!attendanceId || !memberNumber) return;
    setIsGeneratingCcc(true);
    try {
      const totalAmount = Number(knownTotalAmount ?? attendanceData?.Bill?.totalAmount ?? attendanceData?.bill?.totalAmount ?? attendanceData?.totalAmount ?? 0);
      const result = await generateCCC({ policyNumber: memberNumber, encounterId: attendanceId, totalAmount });
      const code = String(result?.data?.cccCode || '').trim();
      if (!result?.success || !/^\d{5}$/.test(code)) {
        throw new Error(result?.message || 'NHIA did not return a valid five-digit CCC.');
      }
      setNhisCCC(code);
      await updateAttendance(attendanceId, { nhisCCC: code });
      success('CCC generated', 'The NHIA-issued CCC has been saved to this attendance.');
      return code;
    } catch (err: any) {
      error('CCC generation unavailable', describeApiError(err, 'Generate the CCC again or enter the CCC manually when available.'));
      return null;
    } finally {
      setIsGeneratingCcc(false);
    }
  };

  // NeHFAMS OTAC authentication is not yet integrated. Do not call the legacy
  // attendance-first CCC endpoint for a new, unsaved attendance.
  const handleGenerateNhisCccBeforeAttendance = () => {
    if (!resolvedNhisEligible) {
      error('NHIS details need verification', 'Confirm the patient’s NHIS membership and expiry date before generating a visit CCC.');
      return;
    }
    if (!nhisOtac.trim()) {
      error('OTAC required', 'Enter the patient’s One-Time Attendance Code first.');
      return;
    }
    error('NeHFAMS connection not configured', 'The current system does not yet have NHIA’s NeHFAMS OTAC authentication API. No CCC was generated. Use the NHIA NeHFAMS process and enter the CCC issued for this visit.');
  };

  // ✅ FIXED validateForm — uses resolvedPatient so patient=null doesn't break it
  const validateForm = (patientRecord: any = resolvedPatient, corporateAccountId: string = selectedCorporateAccountId): boolean => {
    const errors: string[] = [];

    if (paymentMode === 'nhis') {
      const memberNumber = String(
        patientRecord?.nhisNumber ||
        patientRecord?.hinNumber ||
        patientRecord?.insuranceDetails?.nhisNumber ||
        (patientRecord?.paymentMode === 'nhis' ? (patientRecord?.insuranceDetails?.memberId || patientRecord?.insuranceDetails?.insuranceNumber) : '') ||
        ''
      ).trim();
      const expiry = nhisExpiryInput || patientRecord?.nhisExpiryDate || patientRecord?.insuranceDetails?.endDate;
      const hasMembershipDetails = Boolean(memberNumber && expiry);

      // Establish membership details and eligibility before requesting the visit-specific CCC.
      if (!hasMembershipDetails) {
        errors.push('Patient NHIS details are missing. Update the patient record with the NHIS membership number and expiry date first.');
      } else {
        const nhisActive = patientRecord?.nhisActive ?? patientRecord?.insuranceDetails?.isActive;
        if (nhisActive !== true) {
          errors.push(nhisActive === false
            ? 'NHIS membership is inactive. Update the patient record before using NHIS.'
            : 'NHIS membership details have not been confirmed. Verify the patient record before using NHIS.');
        }
        const expiryDate = new Date(`${String(expiry).slice(0, 10)}T23:59:59`);
        const isExpired = Number.isNaN(expiryDate.getTime()) || expiryDate.getTime() < Date.now();
        if (isExpired) errors.push('NHIS membership has expired or has an invalid expiry date');
        if (nhisActive === true && !isExpired) {
          if (!nhisCCC.trim()) {
            errors.push('NHIS CCC code is required for an active NHIS membership');
          } else if (!/^\d{5}$/.test(nhisCCC.trim())) {
            errors.push('NHIS CCC code must be exactly 5 digits');
          }
        }
      }
    }

    if (paymentMode === 'private_insurance') {
      // ✅ Use resolvedPatient (falls back to attendanceData if patient state is null)
      const src = patientRecord || (isEditMode ? attendanceData : null);
      const providerId = resolveInsuranceProviderId(src);

      if (!providerId) {
        errors.push('Patient must have an insurance provider selected for private insurance');
      } else if (!insuranceProviders || insuranceProviders.length === 0) {
        errors.push('Insurance provider status has not been verified');
      } else {
        // Verify selected provider against loaded active provider records
        const insuranceProvider = insuranceProviders.find(p => p.id === providerId);
        if (!insuranceProvider) {
          errors.push('Selected insurance provider not found');
        } else if (!insuranceProvider.isActive) {
          errors.push('Selected insurance provider is not active');
        }

      }
      const insuranceDetails = src?.insuranceDetails;
      if (insuranceDetails?.isActive !== true) errors.push(insuranceDetails?.isActive === false ? 'Patient insurance policy is inactive' : 'Insurance policy status is not verified as active');
      if (insuranceDetails?.endDate && new Date(insuranceDetails.endDate).getTime() < Date.now()) errors.push('Patient insurance policy has expired');
      // Require the loaded provider record and the patient's policy to be active
    }

    if (paymentMode === 'corporate') {
      if (!corporateAccountId) errors.push('Corporate account is required for corporate patients');
      const account = corporateAccounts.find((a: any) => a.id === corporateAccountId);
      if (corporateAccountId && account && account.isActive !== true) errors.push('Corporate account is inactive');
      if (corporateAccountId && !account) errors.push('Corporate account could not be verified or is still loading');
    }

    // Routine vaccination check-ins do not require an illness complaint.
    if (attendanceType !== 'immunization' && !complaints.trim()) {
      errors.push('Patient complaints are required');
    }

    if (!attendanceType) {
      errors.push('Attendance type is required');
    }

    setValidationErrors(errors);
    return errors.length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (isEditMode && !attendanceData) {
      error('Edit Failed', 'Attendance data not found for editing');
      return;
    }

    if (!isEditMode && !patientId) {
      error('Patient Not Found', 'A patient must be selected before creating an attendance.');
      return;
    }

    // Resolve the patient at submit time as well as on modal load. The previous
    // readiness guard blocked every payment mode when the background refresh
    // had not completed, even when the selected patient ID was valid.
    let submitPatient = resolvedPatient;
    if (!isEditMode && patientId && !submitPatient) {
      try {
        submitPatient = await fetchPatient(patientId);
        setPatient(submitPatient);
      } catch (patientLoadError) {
        console.error('Patient lookup failed during attendance submission:', patientLoadError);
        error('Patient Not Found', 'The selected patient could not be loaded. Please refresh the patient record and try again.');
        return;
      }
    }

    const submitCorporateAccountId = selectedCorporateAccountId ||
      submitPatient?.corporateAccountId ||
      submitPatient?.employer?.corporateAccountId ||
      (paymentMode === 'corporate' ? submitPatient?.insuranceProviderId : '') ||
      '';
    if (!validateForm(submitPatient, submitCorporateAccountId)) {
      error('Validation Failed', 'Please fix the highlighted form errors');
      return;
    }

    if (!user) {
      error('Authentication Error', 'User not authenticated');
      return;
    }

    // ✅ Resolve insurance provider ID from the best available source
    const src = submitPatient || (isEditMode ? attendanceData : null);
    const insuranceProviderId = resolveInsuranceProviderId(src);

    const attendanceDataPayload: any = {
      ...(isEditMode ? {} : { patientId }),
      dateTime: isEditMode ? attendanceData.dateTime : new Date().toISOString(),
      attendanceType,
      paymentMode,
      ...(paymentMode === 'nhis' && nhisCCC.trim() && { nhisCCC: nhisCCC.trim() }),
      ...(paymentMode === 'private_insurance' && insuranceProviderId && {
        insuranceProviderId
      }),
      ...(paymentMode === 'corporate' && submitCorporateAccountId && { corporateAccountId: submitCorporateAccountId }),
      complaints: complaints.trim() || (attendanceType === 'immunization' ? 'Routine immunization / vaccination' : 'No complaints recorded'),
      createdById: isEditMode ? attendanceData.createdById : user.id,
      ...(isEditMode && { updatedById: user.id }),
      ...(!isEditMode ? { status: 'pending' } : {}),
    };

    // Clean up undefined/null values
    Object.keys(attendanceDataPayload).forEach(key => {
      if (attendanceDataPayload[key] === undefined || attendanceDataPayload[key] === null) {
        delete attendanceDataPayload[key];
      }
    });

    try {
      let result;

      if (isEditMode && attendanceData) {
        result = await updateAttendance(attendanceData.id, attendanceDataPayload);
        // Status is not part of the general update: the server changes it only through its own
        // endpoint, which enforces the completion and reopening rules.
        if (status !== (attendanceData.status || 'pending')) {
          try {
            await updateEncounterStatus(attendanceData.id, { status });
            result = (await getAttendance(attendanceData.id)) ?? result;
          } catch (statusErr: any) {
            error('Details saved, status not changed', describeApiError(statusErr, 'The attendance status could not be changed'));
            return;
          }
        }
        success('Attendance Updated', 'Attendance record has been successfully updated');
      } else {
        result = await createAttendance(attendanceDataPayload);
        success('Attendance Created', `New attendance created for ${getPatientFullName(submitPatient)}`);
      }

      setShowSuccess(true);
      setTimeout(() => {
        onSuccess(result);
      }, 1500);
    } catch (err: any) {
      // An update goes through the attendance store, which re-throws a plain Error, so the field
      // list is not on `err.response` here - the reason is already in the message.
      error('Save Failed', describeApiError(err, 'Failed to save attendance'));
    }
  };

  // Statuses an attendance can be moved to by hand, by where it is now. The server has the final
  // say (it checks the signed record, open orders and admissions); admitted, discharged, referred,
  // absconded and expired change through their own workflows, and cancelled is final.
  const STATUS_LABELS: Record<string, string> = {
    pending: 'Pending', in_progress: 'In progress', completed: 'Completed', cancelled: 'Cancelled',
    admitted: 'Admitted', discharged: 'Discharged', referred: 'Referred', absconded: 'Absconded', expired: 'Expired',
  };
  const currentStatus = String(attendanceData?.status || 'pending');
  const statusChoices: string[] = currentStatus === 'pending' ? ['pending', 'in_progress', 'completed', 'cancelled']
    : currentStatus === 'in_progress' ? ['in_progress', 'completed']
    : currentStatus === 'completed' ? ['completed', 'pending', 'in_progress']
    : [currentStatus];
  const statusLocked = statusChoices.length < 2;
  const statusHint = status === currentStatus
    ? (statusLocked ? 'This status changes through its own workflow (admission, discharge, referral) and cannot be edited here.' : 'Update the attendance status based on current progress.')
    : status === 'completed' ? 'Closing the visit needs a signed clinical record and no outstanding lab, scan, prescription or procedure orders.'
    : status === 'pending' ? 'Reopens the visit as pending. A signed visit from an earlier day with no open orders is closed again automatically at 2:00 AM.'
    : status === 'in_progress' ? 'Reopens the visit so clinical entries and orders can be added. It is not closed automatically.'
    : 'Only possible before any clinical activity, billing or admission.';

  useLicenseStore(s => s.status); // re-render when the licence changes
  const paymentModes = [
    { id: 'cash', name: 'Cash', icon: CreditCard, color: 'blue' },
    { id: 'nhis', name: 'NHIS', icon: Shield, color: 'green' },
    { id: 'private_insurance', name: 'Private Insurance', icon: Building, color: 'purple' },
    { id: 'corporate', name: 'Corporate', icon: Building, color: 'indigo' }
  ].filter(m => m.id === 'cash' || (m.id === 'nhis' ? moduleLicensed('nhis') : moduleLicensed('insurance')));

  const attendanceTypes: { id: AttendanceType; name: string; icon: ReactNode }[] = [
    { id: 'emergency_acute', name: 'Emergency/Acute', icon: <AlertCircle className="w-3.5 h-3.5" /> },
    { id: 'antenatal', name: 'Antenatal', icon: <Calendar className="w-3.5 h-3.5" /> },
    { id: 'postnatal', name: 'Postnatal', icon: <Calendar className="w-3.5 h-3.5" /> },
    { id: 'chronic_followup', name: 'Chronic Follow-up', icon: <Clock className="w-3.5 h-3.5" /> },
    { id: 'specialist_consultation', name: 'Specialist Consultation', icon: <Stethoscope className="w-3.5 h-3.5" /> },
    { id: 'delivery', name: 'Delivery', icon: <User className="w-3.5 h-3.5" /> },
    { id: 'surgery', name: 'Surgery', icon: <FileText className="w-3.5 h-3.5" /> },
    { id: 'immunization', name: 'Immunization / Vaccination', icon: <Syringe className="w-3.5 h-3.5" /> }
  ];

  const getColorClasses = (color: string) => {
    const colors: Record<string, { selected: string; bg: string; text: string; border: string }> = {
      blue: { selected: 'bg-[var(--icon-blue-bg)] border-[var(--icon-blue-text)]', bg: 'bg-[var(--icon-blue-bg)]', text: 'text-[var(--icon-blue-text)]', border: 'border-[var(--icon-blue-text)]/30' },
      green: { selected: 'bg-[var(--icon-green-bg)] border-[var(--icon-green-text)]', bg: 'bg-[var(--icon-green-bg)]', text: 'text-[var(--icon-green-text)]', border: 'border-[var(--icon-green-text)]/30' },
      purple: { selected: 'bg-[var(--icon-purple-bg)] border-[var(--icon-purple-text)]', bg: 'bg-[var(--icon-purple-bg)]', text: 'text-[var(--icon-purple-text)]', border: 'border-[var(--icon-purple-text)]/30' },
      yellow: { selected: 'bg-[var(--icon-yellow-bg)] border-[var(--icon-yellow-text)]', bg: 'bg-[var(--icon-yellow-bg)]', text: 'text-[var(--icon-yellow-text)]', border: 'border-[var(--icon-yellow-text)]/30' },
      red: { selected: 'bg-[var(--icon-red-bg)] border-[var(--icon-red-text)]', bg: 'bg-[var(--icon-red-bg)]', text: 'text-[var(--icon-red-text)]', border: 'border-[var(--icon-red-text)]/30' },
      cyan: { selected: 'bg-[var(--icon-cyan-bg)] border-[var(--icon-cyan-text)]', bg: 'bg-[var(--icon-cyan-bg)]', text: 'text-[var(--icon-cyan-text)]', border: 'border-[var(--icon-cyan-text)]/30' },
      indigo: { selected: 'bg-[var(--icon-purple-bg)] border-[var(--icon-purple-text)]', bg: 'bg-[var(--icon-purple-bg)]', text: 'text-[var(--icon-purple-text)]', border: 'border-[var(--icon-purple-text)]/30' }
    };
    return colors[color] || colors.blue;
  };

  // ✅ FIXED: currentInsuranceProvider uses resolvedPatient + fallback object when list is loading
  const resolvedProviderId = resolveInsuranceProviderId(resolvedPatient);
  const resolvedNhisNumber = resolvedPatient?.nhisNumber || resolvedPatient?.hinNumber || resolvedPatient?.insuranceDetails?.nhisNumber || (resolvedPatient?.paymentMode === 'nhis' ? (resolvedPatient?.insuranceDetails?.memberId || resolvedPatient?.insuranceDetails?.insuranceNumber) : '') || '';
  const resolvedNhisActive = resolvedPatient?.nhisActive ?? (resolvedPatient?.paymentMode === 'nhis' ? resolvedPatient?.insuranceDetails?.isActive : undefined);
  const resolvedNhisExpiry = resolvedPatient?.nhisExpiryDate || (resolvedPatient?.paymentMode === 'nhis' ? resolvedPatient?.insuranceDetails?.endDate : undefined);
  const effectiveNhisExpiry = nhisExpiryInput || resolvedNhisExpiry;
  const resolvedNhisExpiryDate = effectiveNhisExpiry
    ? new Date(`${String(effectiveNhisExpiry).slice(0, 10)}T23:59:59`)
    : null;
  const resolvedNhisDetailsComplete = Boolean(resolvedNhisNumber && effectiveNhisExpiry);
  const resolvedNhisExpired = !resolvedNhisExpiryDate ||
    Number.isNaN(resolvedNhisExpiryDate.getTime()) ||
    resolvedNhisExpiryDate.getTime() < Date.now();
  const resolvedNhisEligible = resolvedNhisDetailsComplete && resolvedNhisActive === true && !resolvedNhisExpired;

  const patientAgeLabel = (() => {
    const statedAge = Number(resolvedPatient?.age);
    if (Number.isFinite(statedAge) && statedAge > 0) return `${statedAge} years`;
    const dob = resolvedPatient?.dateOfBirth || resolvedPatient?.dob;
    if (!dob) return 'Not recorded';
    const birthDate = new Date(dob);
    if (Number.isNaN(birthDate.getTime())) return 'Not recorded';
    const today = new Date();
    let years = today.getFullYear() - birthDate.getFullYear();
    if (today.getMonth() < birthDate.getMonth() ||
      (today.getMonth() === birthDate.getMonth() && today.getDate() < birthDate.getDate())) years--;
    return years >= 0 ? `${years} years` : 'Not recorded';
  })();
  const patientSex = String(resolvedPatient?.gender || resolvedPatient?.sex || '').toLowerCase();
  const patientSexLabel = patientSex === 'male' ? 'Male' : patientSex === 'female' ? 'Female' : patientSex ? patientSex[0].toUpperCase() + patientSex.slice(1) : 'Not recorded';
  const PatientSexIcon = patientSex === 'female' ? Venus : Mars;
  const patientFolder = resolvedPatient?.folderNumber || resolvedPatient?.folderNo || attendanceData?.patient?.folderNumber || attendanceData?.Patient?.folderNumber || 'Not recorded';
  const patientPhone = resolvedPatient?.contact || resolvedPatient?.phone || resolvedPatient?.phoneNumber || 'Not recorded';

  const selectedCorporateAccount = corporateAccounts.find((a: any) => a.id === selectedCorporateAccountId);

  const currentInsuranceProvider = paymentMode === 'private_insurance'
    ? (
        insuranceProviders?.find(p => p.id === resolvedProviderId) ??
        (resolvedProviderId
          ? {
              id: resolvedProviderId,
              name: resolvedPatient?.insuranceDetails?.providerName || 'Insurance Provider',
              isActive: false,
              coveragePercentage: '—'
            }
          : null)
      )
    : null;

  if (showSuccess) {
    return (
      <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-4 z-50 overflow-y-auto overscroll-contain">
        <div className="bg-[var(--bg-card)] rounded-xl p-4 sm:p-6 w-full max-w-md max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain text-center border border-[var(--border-color)] shadow-xl">
          <div className="w-12 h-12 bg-[var(--icon-green-bg)] rounded-full flex items-center justify-center mx-auto mb-3">
            <CheckCircle className="w-6 h-6 text-[var(--icon-green-text)]" />
          </div>
          <h3 className="text-lg font-bold text-[var(--text-primary)] mb-2">
            {isEditMode ? 'Attendance Updated!' : 'Attendance Created!'}
          </h3>
          <p className="text-[var(--text-secondary)] text-sm mb-4">
            {isEditMode
              ? 'Attendance record has been successfully updated.'
              : `New attendance record has been successfully created for ${getPatientFullName(patient)}.`
            }
          </p>
          <button
            onClick={onClose}
            className="w-full px-4 py-2.5 bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] rounded-lg hover:bg-[var(--icon-cyan-text)] hover:text-white transition-all font-medium"
          >
            Close
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-4 z-50 overflow-y-auto overscroll-contain">
      <div className="bg-[var(--bg-card)] rounded-xl w-full max-w-2xl max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain border border-[var(--border-color)] shadow-xl">

        {/* Modal header */}
        <div className="sticky top-0 z-20 border-b border-[var(--border-color)] bg-[var(--bg-card)]/95 backdrop-blur">
          <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 sm:py-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]">
                {isEditMode ? <ClipboardList className="h-5 w-5" /> : <User className="h-5 w-5" />}
              </div>
              <div className="min-w-0">
                <h2 className="truncate text-base font-bold text-[var(--text-primary)]">
                  {isEditMode ? 'Edit Attendance' : 'Create New Attendance'}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {isEditMode ? 'Review and update this visit record' : 'Register a new patient visit'}
                  {isEditMode && attendanceData?.attendanceNumber ? ` · ${attendanceData.attendanceNumber}` : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={isLoading}
              aria-label="Close attendance form"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-color)] text-[var(--text-secondary)] transition hover:bg-[var(--bg-main)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-3 sm:p-4 space-y-4">

          {/* Patient identity and demographics */}
          <section className="overflow-hidden rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] shadow-sm">
            <div className="flex items-center gap-3 border-b border-[var(--border-color)] bg-[var(--bg-main)]/70 px-4 py-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]">
                <User className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-[var(--text-primary)]">
                  {resolvedPatient ? getPatientFullName(resolvedPatient) : 'Loading patient…'}
                </p>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">Patient details</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
              <div className="flex min-w-0 items-start gap-2">
                <div className="mt-0.5 text-[var(--icon-cyan-text)]"><FolderOpen className="h-4 w-4" /></div>
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">Folder number</p>
                  <p className="mt-0.5 truncate text-xs font-semibold text-[var(--text-primary)]">{patientFolder}</p>
                </div>
              </div>
              <div className="flex min-w-0 items-start gap-2">
                <div className="mt-0.5 text-[var(--icon-purple-text)]"><PatientSexIcon className="h-4 w-4" /></div>
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">Sex</p>
                  <p className="mt-0.5 truncate text-xs font-semibold text-[var(--text-primary)]">{patientSexLabel}</p>
                </div>
              </div>
              <div className="flex min-w-0 items-start gap-2">
                <div className="mt-0.5 text-[var(--icon-green-text)]"><Calendar className="h-4 w-4" /></div>
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">Age</p>
                  <p className="mt-0.5 truncate text-xs font-semibold text-[var(--text-primary)]">{patientAgeLabel}</p>
                </div>
              </div>
              <div className="flex min-w-0 items-start gap-2">
                <div className="mt-0.5 text-[var(--icon-blue-text)]"><Phone className="h-4 w-4" /></div>
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">Phone</p>
                  <p className="mt-0.5 truncate text-xs font-semibold text-[var(--text-primary)]">{patientPhone}</p>
                </div>
              </div>
            </div>
            {paymentMode === 'private_insurance' && currentInsuranceProvider && (
              <div className="mx-4 mb-4 rounded-lg border border-[var(--icon-purple-text)]/25 bg-[var(--icon-purple-bg)] px-3 py-2">
                <p className="text-xs font-semibold text-[var(--icon-purple-text)]">Insurance: {currentInsuranceProvider.name}</p>
                <p className="mt-0.5 text-[11px] text-[var(--icon-purple-text)]">
                  {/\bpremier\s+health\b/i.test(String(currentInsuranceProvider.name || '')) ? 'Benefit caps' : 'Provider selected'}
                  {currentInsuranceProvider.isActive ? ' · Active' : ' · Inactive'}
                </p>
              </div>
            )}
          </section>

          {/* Validation Errors */}
          {validationErrors.length > 0 && (
            <div className="bg-[var(--icon-red-bg)] border border-[var(--icon-red-text)] rounded-lg p-3">
              <div className="flex items-center gap-2 mb-2">
                <AlertCircle className="w-4 h-4 text-[var(--icon-red-text)]" />
                <h3 className="text-sm font-bold text-[var(--icon-red-text)]">Please fix the following errors:</h3>
              </div>
              <ul className="text-xs text-[var(--icon-red-text)] space-y-1">
                {validationErrors.map((err, index) => (
                  <li key={index}>• {err}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">

            {/* Attendance status — edit mode only; a new attendance always starts as pending */}
            {isEditMode && (
              <div className="bg-[var(--bg-main)] rounded-lg p-3 border border-[var(--border-color)]">
                <h3 className="text-sm font-bold text-[var(--text-primary)] mb-2">Status</h3>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as AttendanceStatus)}
                  className="w-full px-3 py-2 text-[var(--text-primary)] bg-[var(--bg-card)] border border-[var(--border-color)] rounded-lg focus:ring-2 focus:ring-[var(--icon-cyan-text)] focus:border-[var(--icon-cyan-text)] transition-all text-sm disabled:opacity-60"
                  disabled={isLoading || statusLocked}
                  aria-label="Attendance status"
                >
                  {statusChoices.map((id) => (
                    <option key={id} value={id}>{STATUS_LABELS[id] || id}</option>
                  ))}
                </select>
                <p className="text-xs text-[var(--text-tertiary)] mt-1">{statusHint}</p>
              </div>
            )}

            {/* Payment Mode Selection */}
            <div className="bg-[var(--bg-main)] rounded-lg p-3 border border-[var(--border-color)]">
              <h3 className="text-sm font-bold text-[var(--text-primary)] mb-2">Payment Mode</h3>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                {paymentModes.map((mode) => {
                  const Icon = mode.icon;
                  const isSelected = paymentMode === mode.id;
                  const colors = getColorClasses(mode.color);

                  return (
                    <button
                      type="button"
                      key={mode.id}
                      onClick={() => setPaymentMode(mode.id as PaymentMode)}
                      className={`p-2 rounded-lg border text-left transition-all duration-200 ${
                        isSelected
                          ? `${colors.selected} border`
                          : 'border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--text-tertiary)]'
                      }`}
                      disabled={isLoading}
                    >
                      <div className="flex items-center gap-2">
                        <div className={`w-7 h-7 rounded-lg flex items-center justify-center ${isSelected ? colors.bg : 'bg-[var(--bg-main)]'}`}>
                          <Icon className={`w-3.5 h-3.5 ${isSelected ? colors.text : 'text-[var(--text-secondary)]'}`} />
                        </div>
                        <div>
                          <p className="font-semibold text-[var(--text-primary)] text-xs">{mode.name}</p>
                          <p className="text-xs text-[var(--text-secondary)] capitalize">
                            {mode.id.replace('_', ' ')}
                          </p>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* NHIS visit authentication */}
            {paymentMode === 'nhis' && (
              <section className="overflow-hidden rounded-xl border border-[var(--icon-green-text)]/25 bg-[var(--bg-card)] shadow-sm">
                <div className="flex items-start justify-between gap-3 border-b border-[var(--border-color)] bg-[var(--icon-green-bg)]/50 px-4 py-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]">
                      <Shield className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-[var(--text-primary)]">NHIS visit authentication</h3>
                      <p className="mt-0.5 text-xs leading-5 text-[var(--text-secondary)]">
                        Authenticate this visit with the patient’s OTAC, then enter the CCC issued by NHIA.
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full border border-[var(--icon-yellow-text)]/30 bg-[var(--icon-yellow-bg)] px-2.5 py-1 text-[10px] font-semibold text-[var(--icon-yellow-text)]">
                    {isEditMode ? 'Existing visit' : 'New visit'}
                  </span>
                </div>

                {!isEditMode && (
                  <div className="space-y-2.5 px-4 pt-4">
                    <div className="flex items-center gap-2">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--icon-green-bg)] text-xs font-bold text-[var(--icon-green-text)]">1</span>
                      <label htmlFor="nhis-otac" className="text-xs font-semibold text-[var(--text-primary)]">
                        One-Time Attendance Code <span className="font-normal text-[var(--text-secondary)]">(OTAC)</span>
                      </label>
                    </div>
                    <input
                      id="nhis-otac"
                      type="text"
                      value={nhisOtac}
                      onChange={(e) => setNhisOtac(e.target.value.trimStart())}
                      placeholder="Enter the patient’s OTAC"
                      autoComplete="off"
                      className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] px-3.5 py-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none transition focus:border-[var(--icon-green-text)] focus:ring-2 focus:ring-[var(--icon-green-text)]/15"
                      disabled={isLoading || isGeneratingCcc}
                    />
                    <p className="pl-8 text-[11px] leading-4 text-[var(--text-secondary)]">
                      Enter the one-time code supplied for this patient’s visit.
                    </p>
                  </div>
                )}

                <div className="px-4 pb-4 pt-4">
                  <div className="mb-2 flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--icon-cyan-bg)] text-xs font-bold text-[var(--icon-cyan-text)]">2</span>
                    <label htmlFor="nhis-ccc" className="text-xs font-semibold text-[var(--text-primary)]">
                      Claims Check Code <span className="font-normal text-[var(--text-secondary)]">(CCC)</span>
                    </label>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <div className="min-w-0 flex-1">
                      <input
                        id="nhis-ccc"
                        type="text"
                        value={nhisCCC}
                        onChange={(e) => setNhisCCC(e.target.value.replace(/\D/g, '').slice(0, 5))}
                        placeholder="Enter 5-digit CCC"
                        className={`w-full rounded-lg border bg-[var(--bg-main)] px-3.5 py-3 text-sm font-semibold tracking-[0.2em] text-[var(--text-primary)] placeholder:font-normal placeholder:tracking-normal placeholder:text-[var(--text-tertiary)] outline-none transition focus:ring-2 ${
                          nhisCCC.trim().length === 5
                            ? 'border-[var(--icon-green-text)] focus:ring-[var(--icon-green-text)]/15'
                            : nhisCCC.trim().length > 0
                              ? 'border-[var(--icon-red-text)] focus:ring-[var(--icon-red-text)]/15'
                              : 'border-[var(--border-color)] focus:border-[var(--icon-cyan-text)] focus:ring-[var(--icon-cyan-text)]/15'
                        }`}
                        required
                        disabled={isLoading || isGeneratingCcc}
                        inputMode="numeric"
                        pattern="\d{5}"
                        maxLength={5}
                        title="NHIS CCC code must be exactly 5 digits"
                      />
                    </div>
                    {isEditMode && attendanceData?.id ? (
                      <button
                        type="button"
                        onClick={() => handleGenerateNhisCcc(attendanceData.id, attendanceData?.Bill?.totalAmount ?? attendanceData?.bill?.totalAmount ?? attendanceData?.totalAmount ?? 0)}
                        disabled={isGeneratingCcc || isLoading}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[var(--icon-green-text)]/30 bg-[var(--icon-green-bg)] px-4 py-2.5 text-xs font-semibold text-[var(--icon-green-text)] transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Shield className="h-4 w-4" />
                        {isGeneratingCcc ? 'Generating…' : 'Generate CCC'}
                      </button>
                    ) : !isEditMode ? (
                      <button
                        type="button"
                        onClick={handleGenerateNhisCccBeforeAttendance}
                        disabled={isLoading || isGeneratingCcc || !nhisOtac.trim()}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[var(--icon-green-text)] px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <Shield className="h-4 w-4" />
                        Generate CCC
                      </button>
                    ) : null}
                  </div>
                  <div className="mt-2 flex min-h-5 items-center gap-2" aria-live="polite">
                    {nhisCCC.trim().length === 5 ? (
                      <>
                        <CheckCircle className="h-4 w-4 shrink-0 text-[var(--icon-green-text)]" />
                        <span className="text-xs font-medium text-[var(--icon-green-text)]">CCC format is valid — 5 digits entered</span>
                      </>
                    ) : nhisCCC.trim().length > 0 ? (
                      <>
                        <AlertCircle className="h-4 w-4 shrink-0 text-[var(--icon-red-text)]" />
                        <span className="text-xs font-medium text-[var(--icon-red-text)]">Enter all 5 digits to continue</span>
                      </>
                    ) : (
                      <span className="text-xs text-[var(--text-secondary)]">The CCC is specific to this visit and must be issued by NHIA.</span>
                    )}
                  </div>
                </div>

                {!isEditMode && (
                  <div className="mx-4 mb-4 flex items-start gap-2.5 rounded-lg border border-[var(--icon-yellow-text)]/25 bg-[var(--icon-yellow-bg)]/50 px-3 py-2.5">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--icon-yellow-text)]" />
                    <div>
                      <p className="text-xs font-semibold text-[var(--text-primary)]">NHIA connection not yet configured</p>
                      <p className="mt-0.5 text-[11px] leading-4 text-[var(--text-secondary)]">
                        Automatic OTAC authentication is not available yet. Generate CCC will not create a code until the official NeHFAMS integration is connected. Obtain the visit CCC through NHIA’s approved process and enter it above.
                      </p>
                    </div>
                  </div>
                )}
              </section>
            )}
            {/* Attendance Type */}
            <div className="bg-[var(--bg-main)] rounded-lg p-3 border border-[var(--border-color)]">
              <h3 className="text-sm font-bold text-[var(--text-primary)] mb-2">Attendance Type</h3>
              <select
                value={attendanceType}
                onChange={(e) => setAttendanceType(e.target.value as AttendanceType)}
                className="w-full px-3 py-2 text-[var(--text-primary)] bg-[var(--bg-card)] border border-[var(--border-color)] rounded-lg focus:ring-2 focus:ring-[var(--icon-cyan-text)] focus:border-[var(--icon-cyan-text)] transition-all text-sm"
                disabled={isLoading}
              >
                {attendanceTypes.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Private Insurance Validation Display */}
            {paymentMode === 'private_insurance' && (
              <div className={`rounded-lg p-3 border ${
                currentInsuranceProvider && currentInsuranceProvider.isActive
                  ? 'bg-[var(--icon-green-bg)] border-[var(--icon-green-text)]'
                  : 'bg-[var(--icon-red-bg)] border-[var(--icon-red-text)]'
              }`}>
                <h3 className="text-sm font-bold text-[var(--text-primary)] mb-2 flex items-center gap-1">
                  <Building className="w-3.5 h-3.5 text-[var(--icon-purple-text)]" />
                  Insurance Verification
                </h3>
                <div>
                  {currentInsuranceProvider ? (
                    <>
                      <p className="text-xs font-medium text-[var(--text-primary)]">
                        Provider: {currentInsuranceProvider.name}
                      </p>
                      <p className={`text-xs ${
                        currentInsuranceProvider.isActive
                          ? 'text-[var(--icon-green-text)]'
                          : 'text-[var(--icon-red-text)]'
                      }`}>
                        Status: {currentInsuranceProvider.isActive ? 'Active ✓' : 'Inactive ✗'}
                      </p>
                      {(resolvedPatient?.insuranceDetails?.insuranceNumber || resolvedPatient?.insuranceDetails?.policyNumber) && (
                        <p className="text-xs text-[var(--text-secondary)] mt-1">
                          Policy No: {resolvedPatient.insuranceDetails.insuranceNumber || resolvedPatient.insuranceDetails.policyNumber}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-xs text-[var(--icon-red-text)]">
                      No insurance provider selected for patient
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Corporate account details */}
            {paymentMode === 'corporate' && (
              <div className={`rounded-lg p-3 border ${selectedCorporateAccount?.isActive ? 'bg-[var(--icon-green-bg)] border-[var(--icon-green-text)]' : 'bg-[var(--icon-red-bg)] border-[var(--icon-red-text)]'}`}>
                <h3 className="text-sm font-bold text-[var(--text-primary)] mb-2 flex items-center gap-1"><Building className="w-3.5 h-3.5" /> Corporate Account Verification</h3>
                {selectedCorporateAccount ? <>
                  <p className="text-xs font-medium">{selectedCorporateAccount.companyName}</p>
                  <p className={`text-xs ${selectedCorporateAccount.isActive ? 'text-[var(--icon-green-text)]' : 'text-[var(--icon-red-text)]'}`}>Status: {selectedCorporateAccount.isActive ? 'Active' : 'Inactive'}</p>
                  <p className="text-xs text-[var(--text-secondary)]">Account: {selectedCorporateAccount.id}</p>
                </> : <p className="text-xs text-[var(--icon-red-text)]">{selectedCorporateAccountId ? 'Account could not be verified' : 'No corporate account assigned to patient'}</p>}
              </div>
            )}

            {/* Complaints */}
            <div className="bg-[var(--icon-cyan-bg)] border border-[var(--icon-cyan-text)] rounded-lg p-3">
              <h3 className="text-sm font-bold text-[var(--text-primary)] mb-2 flex items-center gap-2">
                <Tag className="w-4 h-4 text-[var(--icon-cyan-text)]" />
                Patient Complaints
              </h3>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Presenting Complaints *
                </label>
                <ComplaintInput
                  value={complaints}
                  onChange={setComplaints}
                  placeholder="Search for complaints like 'Fever', 'Headache', 'Abdominal pain'..."
                  disabled={isLoading}
                  required
                />
                <p className="text-xs text-[var(--text-tertiary)] mt-2">
                  ✓ Select from suggestions, browse by category, or type custom complaints
                </p>
              </div>
            </div>

            {/* Submit Buttons */}
            <div className="flex items-center gap-2 pt-3 border-t border-[var(--border-color)]">
              <button
                type="submit"
                disabled={isLoading}
                className="flex-1 flex items-center justify-center gap-2 px-3 py-2.5 bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] rounded-lg hover:bg-[var(--icon-cyan-text)] hover:text-white transition-all duration-200 font-medium text-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isLoading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                    <span>{isEditMode ? 'Updating...' : 'Creating...'}</span>
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    <span>{isEditMode ? 'Update Attendance' : 'Create Attendance'}</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={onClose}
                disabled={isLoading}
                className="px-4 py-2.5 border border-[var(--border-color)] text-[var(--text-primary)] rounded-lg hover:bg-[var(--bg-main)] transition-all duration-200 font-medium text-sm disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}