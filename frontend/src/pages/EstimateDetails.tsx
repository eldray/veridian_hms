import { formatDate } from '../utils/dateFormat';
import { useSmartBack } from '../utils/useSmartBack';
// src/pages/EstimateDetails.tsx - Proforma invoice (estimate) detail + actions
// DESIGN: the screen mirrors the printed proforma (utils/pdfTemplates/proformaInvoicePDF.ts). One full A4-style page, not a
// compact card: tall page, wide margins, large type, generous row height.
// What you see on screen is exactly what prints — same letterhead, same
// bill-to, same table, same totals, same footer. Actions stay in the toolbar
// above the page, never inside it.
import { useEffect, useState } from 'react';
import { confirmDialog } from '../context/ConfirmDialog';
import { promptDialog } from '../context/PromptDialog';
import { useNavigate, useParams } from 'react-router-dom';
import { useEstimatesStore, type EstimateStatus } from '../store/estimatesStore';
import { useToast } from '../store/toastStore';
import { useHospitalStore } from '../store/hospitalStore';
import { getPatientName, getPatientFolderNumber } from '../utils/patient';
import { generatePDF, openPrintWindow } from '../utils/pdfGenerator';
import {
  Send, CheckCircle, XCircle, FileText, Printer, Receipt, Loader, Briefcase,
  Pencil, Trash2, MapPin, Phone, Mail, Building2, X,
} from 'lucide-react';
import {
  Badge, Button, humanStatus, PageHeader, Segmented, statusTone,
} from '../components/ui';

const estimateBadgeTone = (status: EstimateStatus) =>
  status === 'SENT' ? 'cyan'
    : status === 'CONVERTED' ? 'purple'
      : statusTone(status);

export default function EstimateDetails() {
  const goBack = useSmartBack('/dashboard/estimates');
  const { id } = useParams();
  const navigate = useNavigate();
  const { success, error: toastError } = useToast();
  const { hospital } = useHospitalStore();
  const {
    currentEstimate: est, isLoading, loadEstimate,
    sendEstimate, acceptEstimate, rejectEstimate, removeEstimate,
  } = useEstimatesStore();
  const [busy, setBusy] = useState(false);
  const [itemFilter, setItemFilter] = useState<'all' | 'client' | 'covered'>('all');

  useEffect(() => {
    if (id) loadEstimate(id).catch((e: any) => toastError('Load failed', e?.response?.data?.message || e.message));
  }, [id]);

  const fmt = (n: any) => Number(n || 0).toFixed(2);
  // NHIS lines the scheme fully covers cost the client nothing. They are listed apart so they are
  // not read as money to pay; co-pay and cash lines stay in the client's table.
  const allItems: any[] = est?.items || [];
  const isFullyCovered = (it: any) => Boolean(it.isInsuranceCovered) && Number(it.insuranceCoverage || 0) > 0 && Number(it.patientResponsibility || 0) <= 0.01;
  const coveredItems = allItems.filter(isFullyCovered);
  const clientItems = allItems.filter((it) => !isFullyCovered(it));
  const coveredTotal = allItems.reduce((sum, it) => sum + Number(it.insuranceCoverage || 0), 0);
  const hasCoverage = coveredItems.length > 0;
  const showClient = !hasCoverage || itemFilter !== 'covered';
  const showCovered = hasCoverage && itemFilter !== 'client';
  const run = async (fn: () => Promise<any>, ok: string) => {
    setBusy(true);
    try { await fn(); success(ok); }
    catch (e: any) { toastError('Action failed', e?.response?.data?.message || e?.message); }
    finally { setBusy(false); }
  };
  const handleReject = async () => {
    const reason = await promptDialog({
      title: 'Reject estimate',
      message: 'Optional, but a reason tells the requester why this estimate was not accepted.',
      label: 'Reason', multiline: true, confirmText: 'Reject estimate', maxLength: 2000,
    });
    if (reason === null) return;
    run(() => rejectEstimate(id!, reason || undefined), 'Estimate rejected');
  };
  const handlePrint = () => { if (est) openPrintWindow(generatePDF('proformaInvoice', { estimate: est }, hospital), `Proforma-${est.referenceNumber}`); };

  if (isLoading && !est) {
    return (
      <div className="p-4 md:p-6 text-[var(--text-primary)]">
        <PageHeader title="Estimate" icon={FileText} accent="cyan" backTo="/dashboard/estimates" />
        <div className="p-6 flex items-center justify-center text-[var(--text-tertiary)]"><Loader className="w-5 h-5 animate-spin mr-2" /> Loading estimate…</div>
      </div>
    );
  }
  if (!est) {
    return (
      <div className="p-6 text-center">
        <p className="text-[var(--text-secondary)]">Estimate not found.</p>
        <Button variant="primary" className="mt-4" onClick={goBack}>Back to Estimates</Button>
      </div>
    );
  }

  const itemCount = est.items?.length ?? 0;
  const totalQty = (est.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0);
  const expired = est.expiresAt ? new Date(est.expiresAt) < new Date() : false;

  return (
    <div className="min-h-screen bg-[var(--bg-main)] text-[var(--text-primary)]">
      {/* Toolbar — page controls, NOT part of the invoice */}
      <div className="px-3 pt-3 sm:px-4 sm:pt-4 lg:px-6 lg:pt-6 pb-0">
        <PageHeader
          title={<>{est.referenceNumber} <Badge tone={estimateBadgeTone(est.status)} dot size="sm">{humanStatus(est.status)}</Badge></>}
          subtitle={`${est.patient ? getPatientName(est.patient) : 'Walk-in client'} • ${itemCount} items · ${totalQty} qty · GHS ${fmt(est.totalAmount)}`}
          meta={est.corporateAccount ? (<span className="inline-flex items-center gap-1 text-[var(--icon-cyan-text)]"><Briefcase className="w-3 h-3" /> {est.corporateAccount.companyName}</span>) : undefined}
          icon={FileText} accent="cyan" backTo="/dashboard/estimates"
          actions={(
            <>
              <Button variant="secondary" icon={X} onClick={goBack}>Close</Button>
              <Button variant="secondary" icon={Printer} onClick={handlePrint}>Print</Button>
              {est.status === 'DRAFT' && (
                <>
                  <Button variant="secondary" icon={Pencil} onClick={() => navigate(`/dashboard/estimates/${est.id}/edit`)}>Edit</Button>
                  <Button variant="dangerSoft" icon={Trash2} loading={busy}
                    onClick={() => run(async () => {
                      if (!(await confirmDialog({ title: 'Delete draft estimate', message: 'Delete this draft estimate?', confirmText: 'Delete' }))) return;
                      await removeEstimate(est.id); navigate('/dashboard/estimates');
                    }, 'Estimate deleted')}>Delete</Button>
                  <Button variant="primary" icon={Send} loading={busy} onClick={() => run(() => sendEstimate(id!), 'Estimate sent')}>Send</Button>
                </>
              )}
              {est.status === 'SENT' && (
                <>
                  <Button variant="soft" accent="green" icon={CheckCircle} loading={busy} onClick={() => run(() => acceptEstimate(id!), 'Estimate accepted')}>Accept</Button>
                  <Button variant="danger" icon={XCircle} loading={busy} onClick={handleReject}>Reject</Button>
                </>
              )}
              {est.status === 'CONVERTED' && est.bill && (
                <Button variant="primary" icon={Receipt} onClick={() => navigate(`/dashboard/billing/${est.bill!.id}/payment`)}>View Bill {est.bill.billNumber}</Button>
              )}
            </>
          )}
        />
      </div>

      {/* ── THE PAGE — full A4 sheet, mirrors utils/pdfTemplates/proformaInvoicePDF.ts ── */}
      <div className="px-3 py-4 sm:px-4 sm:py-5 lg:px-6 lg:py-6 w-full">
        <div className="w-full bg-[var(--bg-card)] rounded-lg border border-[var(--border-color)] shadow-sm px-4 sm:px-6 md:px-10 lg:px-14 py-6 sm:py-8 lg:py-12 min-h-[900px] flex flex-col">
          {/* Letterhead */}
          <div className="flex justify-between items-start gap-6 pb-6 border-b-[3px] border-[var(--icon-cyan-text)]">
            <div className="flex items-start gap-4 min-w-0">
              <div className="w-14 h-14 rounded-2xl flex items-center justify-center shrink-0" style={{ background: 'var(--icon-cyan-bg)', color: 'var(--icon-cyan-text)' }}>
                <Building2 className="w-7 h-7" />
              </div>
              <div className="min-w-0">
                <h1 className="text-[26px] leading-tight font-bold">{hospital?.name || 'Hospital'}</h1>
                {hospital?.address && <p className="text-sm text-[var(--text-secondary)] flex items-center gap-1.5 mt-1.5"><MapPin className="w-3.5 h-3.5 shrink-0" />{hospital.address}</p>}
                <p className="text-[13px] text-[var(--text-secondary)] flex items-center gap-3 mt-0.5">
                  {(hospital as any)?.phone && <span className="inline-flex items-center gap-1"><Phone className="w-3.5 h-3.5" />{(hospital as any).phone}</span>}
                  {(hospital as any)?.email && <span className="inline-flex items-center gap-1"><Mail className="w-3.5 h-3.5" />{(hospital as any).email}</span>}
                </p>
              </div>
            </div>
            <div className="text-right shrink-0">
              <p className="text-[15px] font-bold tracking-[3px] uppercase" style={{ color: 'var(--icon-cyan-text)' }}>Proforma Invoice</p>
              <p className="text-base font-semibold mt-2">{est.referenceNumber}</p>
              <p className="mt-1.5"><Badge tone={estimateBadgeTone(est.status)} dot size="sm">{humanStatus(est.status)}</Badge></p>
            </div>
          </div>

          {/* Bill-to / dates */}
          <div className="flex justify-between gap-6 my-7 text-sm">
            <div>
              <p className="text-[11px] tracking-[2px] text-[var(--text-tertiary)]">BILL TO</p>
              <p className="text-base font-semibold mt-1.5 hms-display-uppercase">{est.patient ? getPatientName(est.patient) : 'Walk-in client'}</p>
              <p className="text-[var(--text-secondary)] mt-0.5">Folder: {getPatientFolderNumber(est) || '—'}</p>
              {est.corporateAccount && <p className="text-[var(--text-secondary)] mt-1.5"><span className="font-medium text-[var(--text-primary)]">Corporate:</span> <span className="hms-display-uppercase">{est.corporateAccount.companyName}</span></p>}
            </div>
            <div className="text-right shrink-0">
              <p className="text-[11px] tracking-[2px] text-[var(--text-tertiary)]">DATE ISSUED</p>
              <p className="mt-1.5">{formatDate(est.createdAt)}</p>
              <p className="text-[11px] tracking-[2px] text-[var(--text-tertiary)] mt-4">VALID UNTIL</p>
              <p className={expired ? 'mt-1.5 text-[var(--danger)] font-medium' : 'mt-1.5'}>{est.expiresAt ? formatDate(est.expiresAt) : `${est.validityDays} days`}{expired ? ' · Expired' : ''}</p>
            </div>
          </div>

          {hasCoverage && (
            <div className="mb-3 flex justify-end print:hidden">
              <Segmented aria-label="Estimate lines" accent="cyan" value={itemFilter} onChange={setItemFilter}
                options={[{ value: 'all', label: 'All' }, { value: 'client', label: 'Client pays' }, { value: 'covered', label: 'Covered by NHIS' }]} />
            </div>
          )}

          {/* Line items — tall rows, generous padding */}
          <div className="overflow-x-auto rounded-lg border border-[var(--border-color)]"><table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="bg-[var(--bg-main)]">
                <th className="text-left font-semibold px-3 py-3 border-b-2 border-[var(--border-color)]">Code</th>
                <th className="text-left font-semibold px-3 py-3 border-b-2 border-[var(--border-color)]">Description</th>
                <th className="text-center font-semibold px-3 py-3 border-b-2 border-[var(--border-color)]">Qty</th>
                <th className="text-right font-semibold px-3 py-3 border-b-2 border-[var(--border-color)]">Unit (GHS)</th>
                <th className="text-right font-semibold px-3 py-3 border-b-2 border-[var(--border-color)]">VAT</th>
                <th className="text-right font-semibold px-3 py-3 border-b-2 border-[var(--border-color)]">Total (GHS)</th>
              </tr>
            </thead>
            <tbody>
              {(showClient ? clientItems : []).map((it) => (
                <tr key={it.id} className="border-b border-[var(--border-color)]">
                  <td className="px-3 py-3.5 font-mono text-[13px]">{it.serviceCatalog?.code || '—'}</td>
                  <td className="px-3 py-3.5 font-medium">{it.description}</td>
                  <td className="px-3 py-3.5 text-center">{it.quantity}</td>
                  <td className="px-3 py-3.5 text-right">GHS {fmt(it.unitPrice)}</td>
                  <td className="px-3 py-3.5 text-right">GHS {fmt(it.vatAmount)}</td>
                  <td className="px-3 py-3.5 text-right font-semibold">GHS {fmt(it.isInsuranceCovered ? it.patientResponsibility : it.totalPrice)}{it.isInsuranceCovered && Number(it.insuranceCoverage || 0) > 0 && (<span className="block text-[11px] font-normal text-[var(--text-tertiary)]">NHIS covers GHS {fmt(it.insuranceCoverage)}</span>)}</td>
                </tr>
              ))}
              {allItems.length === 0 && (
                <tr><td colSpan={6} className="px-3 py-8 text-center text-[var(--text-tertiary)]">No line items</td></tr>
              )}
              {allItems.length > 0 && showClient && clientItems.length === 0 && (
                <tr><td colSpan={6} className="px-3 py-8 text-center text-[var(--text-tertiary)]">Nothing for the client to pay — every service is covered by NHIS</td></tr>
              )}
            </tbody>
          </table></div>

          {showCovered && (
            <div className="mt-6">
              <p className="mb-2 text-sm font-semibold">Covered by NHIS <span className="font-normal text-[var(--text-secondary)]">— no charge to the client</span></p>
              <div className="overflow-x-auto rounded-lg border border-[var(--border-color)]"><table className="w-full min-w-[640px] text-sm">
                <thead><tr className="bg-[var(--bg-main)]">
                  <th className="text-left font-semibold px-3 py-2.5 border-b-2 border-[var(--border-color)]">Code</th>
                  <th className="text-left font-semibold px-3 py-2.5 border-b-2 border-[var(--border-color)]">Description</th>
                  <th className="text-center font-semibold px-3 py-2.5 border-b-2 border-[var(--border-color)]">Qty</th>
                  <th className="text-right font-semibold px-3 py-2.5 border-b-2 border-[var(--border-color)]">NHIS tariff (GHS)</th>
                  <th className="text-right font-semibold px-3 py-2.5 border-b-2 border-[var(--border-color)]">Client pays</th>
                </tr></thead>
                <tbody>
                  {coveredItems.map((it) => (
                    <tr key={it.id} className="border-b border-[var(--border-color)] text-[var(--text-secondary)]">
                      <td className="px-3 py-2.5 font-mono text-[13px]">{it.serviceCatalog?.code || '—'}</td>
                      <td className="px-3 py-2.5">{it.description}</td>
                      <td className="px-3 py-2.5 text-center">{it.quantity}</td>
                      <td className="px-3 py-2.5 text-right">GHS {fmt(it.totalPrice)}</td>
                      <td className="px-3 py-2.5 text-right font-semibold text-[var(--icon-green-text)]">GHS 0.00</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </div>
          )}

          {/* Totals + notes — pushed down the page like a real invoice */}
          <div className="flex flex-col sm:flex-row sm:justify-between gap-5 sm:gap-8 mt-8 flex-1">
            <div className="text-sm max-w-[560px] flex-1 space-y-4">
              {est.notes && (<div><p className="font-semibold">Notes</p><p className="mt-1 leading-relaxed">{est.notes}</p></div>)}
              {est.termsAndConditions && (<div><p className="font-semibold">Terms &amp; conditions</p><p className="mt-1 leading-relaxed text-[var(--text-secondary)]">{est.termsAndConditions}</p></div>)}
              <p className="text-xs text-[var(--text-tertiary)] leading-relaxed">This is an estimate only and not a demand for payment. Prices are subject to change.</p>
            </div>
            <table className="text-sm w-full sm:w-[340px] sm:shrink-0 h-fit">
              <tbody>
                {hasCoverage && (<tr><td className="py-1.5 text-right text-[var(--text-tertiary)]">Covered by NHIS (not charged)</td><td className="py-1.5 text-right pl-4 text-[var(--text-tertiary)]">GHS {fmt(coveredTotal)}</td></tr>)}
                <tr><td className="py-1.5 text-right text-[var(--text-secondary)]">{hasCoverage ? 'Subtotal (client pays)' : 'Subtotal'}</td><td className="py-1.5 text-right pl-4">GHS {fmt(est.subtotal)}</td></tr>
                <tr><td className="py-1.5 text-right text-[var(--text-secondary)]">Discount</td><td className="py-1.5 text-right pl-4">- GHS {fmt(est.discount)}</td></tr>
                <tr><td className="py-1.5 text-right text-[var(--text-secondary)]">VAT &amp; levies</td><td className="py-1.5 text-right pl-4">GHS {fmt(est.taxAmount)}</td></tr>
                <tr><td className="py-2.5 text-right font-bold text-[17px] border-t-2 border-[var(--text-primary)]">Total (estimate)</td><td className="py-2.5 text-right pl-4 font-bold text-[17px] border-t-2 border-[var(--text-primary)]">GHS {fmt(est.totalAmount)}</td></tr>
              </tbody>
            </table>
          </div>

          {/* Signature row — pinned to the bottom of the page */}
          <div className="flex flex-col sm:flex-row gap-8 sm:gap-12 mt-10 sm:mt-16 text-sm">
            <div className="flex-1 border-t border-[var(--border-color)] pt-2"><p className="text-[11px] text-[var(--text-tertiary)]">PREPARED BY</p><p className="font-medium mt-1">{hospital?.name || 'Hospital'}</p></div>
            <div className="flex-1 border-t border-[var(--border-color)] pt-2"><p className="text-[11px] text-[var(--text-tertiary)]">CLIENT SIGNATURE</p></div>
          </div>
        </div>
      </div>
    </div>
  );
}
