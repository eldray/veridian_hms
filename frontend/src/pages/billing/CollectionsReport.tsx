// src/pages/billing/CollectionsReport.tsx
//
// The cashbook for a period: a summary that adds up (collected less refunds is the net taken),
// then one full-width section at a time — who took the money (Cashiers), what it was for
// (Financial breakdown), and the individual receipts behind both (Receipts).
//
// The three sections are not three separate queries. Every figure comes from the same
// /billing/collections payload, so a subtotal here can never disagree with the receipt list
// behind it — which is exactly how the report gets trusted or thrown away.
import { Fragment, useMemo, useState } from 'react';
import {
  AlertTriangle, Banknote, ChevronDown, ChevronRight, Download, Layers, Receipt, RefreshCw, Users, X,
} from 'lucide-react';
import {
  Badge, Button, Card, cn, FilterSelect, INPUT, Pagination, SearchInput, TABLE_SHELL, Tabs, TD, TH, TH_ROW, TR,
} from '../../components/ui';
import type { BillingCollectionPayment, BillingCollectionsReport } from '../../types/billing';

const money = (value: number) => {
  const amount = Number(value) || 0;
  const text = Math.abs(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${amount < 0 && text !== '0.00' ? '-' : ''}₵${text}`;
};

const toCents = (value: number) => Math.round((Number(value) || 0) * 100);

const dateOnly = (value: string) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

const timeOnly = (value: string) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
};

const humanMethod = (method: string) => String(method || '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

const collectorName = (payment: BillingCollectionPayment) =>
  payment.collector?.fullName || payment.collector?.username || 'Unknown user';

// Matches the id the server files unattributed money under.
const collectorId = (payment: BillingCollectionPayment) => payment.collector?.id || 'unknown';

const isClaim = (payment: BillingCollectionPayment) => payment.sourceType === 'premier_claim_patient_payment';

/** What a receipt was for, in one line — the legacy report's "Narration" column. */
const narrationOf = (payment: BillingCollectionPayment) => {
  const items = payment.items.map((item) => item.description).filter(Boolean);
  const head = items.slice(0, 2).join(', ');
  const rest = items.length > 2 ? ` +${items.length - 2} more` : '';
  const reference = isClaim(payment)
    ? `Claim ${payment.claimNumber || payment.bill.billNumber}${payment.attendanceNumber ? ` · Attendance ${payment.attendanceNumber}` : ''}${payment.providerName ? ` · ${payment.providerName}` : ''}`
    : payment.bill.billNumber;
  return [`${reference}${head ? ` · ${head}${rest}` : ''}`, payment.notes].filter(Boolean).join(' — ');
};

type Kind = 'collection' | 'claim_collection' | 'refund' | 'voided';
type DetailRow = { key: string; payment: BillingCollectionPayment; kind: Kind; text: string };
type Section = 'cashiers' | 'breakdown' | 'receipts';
type Period = 'today' | 'yesterday' | 'week' | 'month' | 'custom';

const KIND_BADGE: Record<Kind, { label: string; tone: 'green' | 'yellow' | 'red' | 'cyan' }> = {
  collection: { label: 'Paid', tone: 'green' },
  claim_collection: { label: 'Claim receipt', tone: 'cyan' },
  refund: { label: 'Refund', tone: 'yellow' },
  voided: { label: 'Voided', tone: 'red' },
};

const CSV_KIND: Record<Kind, string> = {
  collection: 'Collection',
  claim_collection: 'Premier claim collection',
  refund: 'Refund',
  voided: 'Voided (not counted)',
};

/** What a row adds to the net taken, in cents: money in, money back, or nothing. */
const countedCents = (row: DetailRow) =>
  row.kind === 'voided' ? 0 : (row.kind === 'refund' ? -1 : 1) * toCents(row.payment.amount);

/** Quotes a CSV cell. Typed text that a spreadsheet would run as a formula is defused. */
const csvText = (value: unknown) => {
  const text = String(value ?? '');
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
};
const csvNumber = (value: number) => `"${value.toFixed(2)}"`;

const NUM = 'text-right tabular-nums';
const SCROLL = cn(TABLE_SHELL, 'overflow-x-auto rounded-none border-0');
const TOTAL_ROW = 'bg-[var(--bg-main)] border-t-2 border-[var(--border-color)] font-semibold';
const RED = 'text-[var(--icon-red-text)]';
const MUTED = 'text-[var(--text-tertiary)]';

const refundCell = (value: number) => (value > 0 ? RED : MUTED);

export interface CollectionsReportProps {
  report: BillingCollectionsReport;
  loading: boolean;
  /** Why the period could not be loaded; the figures are not shown while this is set. */
  error?: string;
  /** yyyy-mm-dd, so the pickers and the request share one source of truth. */
  dateFrom: string;
  dateTo: string;
  onRangeChange: (from: string, to: string) => void;
  periodLabel: string;
  period: Period;
  onPeriodChange: (period: Period) => void;
  onRefresh: () => void;
  onClose: () => void;
  onExported: (count: number) => void;
  onExportFailed: (message: string) => void;
}

export default function CollectionsReport({
  report, loading, error, dateFrom, dateTo, onRangeChange, periodLabel, period, onPeriodChange, onRefresh, onClose, onExported, onExportFailed,
}: CollectionsReportProps) {
  const [section, setSection] = useState<Section>('cashiers');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [methodFilter, setMethodFilter] = useState('all');
  const [cashierFilter, setCashierFilter] = useState('all');
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(20);

  const allRows = useMemo<DetailRow[]>(() => {
    const build = (payment: BillingCollectionPayment, kind: Kind): DetailRow => ({
      key: `${kind}-${payment.id}`,
      payment,
      kind,
      text: [
        payment.reference, payment.bill.billNumber, payment.claimNumber, payment.attendanceNumber, payment.providerName, payment.bill.customer.name, payment.bill.customer.reference,
        // Walk-in payers have no folder, so "walk-in" has to be searchable or the only way to
        // find them is to read the folder numbers row by row.
        payment.bill.customer.kind === 'walk_in' ? 'walk-in walk in' : 'patient folder',
        payment.collector?.fullName, payment.collector?.username, narrationOf(payment), payment.notes, payment.voidReason,
        payment.paymentMethod, humanMethod(payment.paymentMethod), ...payment.items.map((item) => item.description),
      ].filter(Boolean).join(' ').toLowerCase(),
    });
    return [
      ...report.payments.map((payment) => build(payment, isClaim(payment) ? 'claim_collection' : 'collection')),
      // An older server lists voided receipts among the reversals.
      ...report.reversals.map((payment) => build(payment, payment.isRefund ? 'refund' : 'voided')),
      ...(report.voids ?? []).map((payment) => build(payment, 'voided')),
    ].sort((a, b) => new Date(b.payment.transactionDate).getTime() - new Date(a.payment.transactionDate).getTime());
  }, [report.payments, report.reversals, report.voids]);

  /** Money in and out by payment method, which is what each till or account is checked against. */
  const methods = useMemo(() => {
    const totals = new Map<string, number>();
    for (const row of allRows) {
      if (row.kind === 'voided') continue;
      totals.set(row.payment.paymentMethod, (totals.get(row.payment.paymentMethod) || 0) + countedCents(row));
    }
    return [...totals.entries()].sort((a, b) => b[1] - a[1]);
  }, [allRows]);

  const cashierOptions = useMemo(
    () => [...new Map(allRows.map((row) => [collectorId(row.payment), collectorName(row.payment)])).entries()]
      .sort((a, b) => a[1].localeCompare(b[1])),
    [allRows],
  );

  // A filter left over from another period must not silently empty the list.
  const activeMethod = methods.some(([method]) => method === methodFilter) ? methodFilter : 'all';
  const activeCashier = cashierOptions.some(([id]) => id === cashierFilter) ? cashierFilter : 'all';

  const query = search.trim().toLowerCase();
  const details = allRows.filter((row) => (
    (typeFilter === 'all'
      || (typeFilter === 'receipts' ? row.kind === 'collection' || row.kind === 'claim_collection' : row.kind === typeFilter))
    && (activeMethod === 'all' || row.payment.paymentMethod === activeMethod)
    && (activeCashier === 'all' || collectorId(row.payment) === activeCashier)
    && (!query || row.text.includes(query))
  ));
  const filtered = Boolean(query) || typeFilter !== 'all' || activeMethod !== 'all' || activeCashier !== 'all';
  const shownCents = details.reduce((sum, row) => sum + countedCents(row), 0);

  const totalDetailPages = Math.max(1, Math.ceil(details.length / rowsPerPage));
  const safePage = Math.min(page, totalDetailPages);
  const pagedDetails = details.slice((safePage - 1) * rowsPerPage, safePage * rowsPerPage);

  const showReceipts = (filters: { method?: string; cashier?: string }) => {
    setSearch('');
    setTypeFilter('all');
    setMethodFilter(filters.method ?? 'all');
    setCashierFilter(filters.cashier ?? 'all');
    setPage(1);
    setSection('receipts');
  };

  const clearFilters = () => {
    setSearch('');
    setTypeFilter('all');
    setMethodFilter('all');
    setCashierFilter('all');
    setPage(1);
  };

  // Receipts saved with item amounts that don't add up to the payment would make the
  // breakdown disagree with the total, so say so instead of showing a total over it.
  const breakdownGapCents = toCents(report.totalAmount)
    - report.groups.reduce((sum, group) => sum + toCents(group.subtotal.collections), 0);

  /** The whole period, whatever is filtered on screen. The Amount column adds up to the net taken. */
  const exportCsv = () => {
    try {
      const header = ['Receipt #', 'Date', 'Time', 'Type', 'Folder #', 'Paid by', 'Bill / Claim #', 'Method', 'Collected by', 'Breakdown group', 'Breakdown line', 'Line', 'Qty', 'Amount', 'Voided amount'];
      const lines: string[] = [];
      for (const { payment, kind } of allRows) {
        for (const item of payment.items) {
          const group = report.groups.find((g) => g.lines.some((l) => l.key === item.breakdownRow));
          lines.push([
            ...[
              payment.reference || payment.id,
              dateOnly(payment.transactionDate),
              timeOnly(payment.transactionDate),
              CSV_KIND[kind],
              payment.bill.customer.reference || 'walk-in',
              payment.bill.customer.name,
              isClaim(payment) ? `Claim ${payment.claimNumber || payment.bill.billNumber}` : payment.bill.billNumber,
              humanMethod(payment.paymentMethod),
              payment.collector?.fullName || payment.collector?.username || '',
              group?.label || '',
              item.breakdownLabel,
              item.description,
              item.quantity,
            ].map(csvText),
            csvNumber(kind === 'voided' ? 0 : kind === 'refund' ? -item.amount : item.amount),
            csvNumber(kind === 'voided' ? item.amount : 0),
          ].join(','));
        }
      }
      // The byte-order mark lets spreadsheets read ₵ and accented names correctly.
      const csv = `﻿${[header.map(csvText).join(','), ...lines].join('\n')}`;
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `collections-${dateFrom || 'from'}-${dateTo || 'to'}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      onExported(lines.length);
    } catch (err: any) {
      onExportFailed(err?.message || 'The collections rows could not be written out.');
    }
  };

  const needsDates = !dateFrom || !dateTo;
  const voidCount = report.voidCount ?? 0;
  const ready = !loading && !error && !needsDates;

  return (
    <section className="space-y-3">
      <Card
        title="Collections report"
        description={periodLabel}
        icon={Banknote}
        accent="green"
        actions={(
          <>
            <Button size="sm" variant="secondary" icon={RefreshCw} loading={loading} onClick={onRefresh}>Refresh</Button>
            <Button size="sm" variant="secondary" icon={Download} onClick={exportCsv} disabled={!ready || allRows.length === 0} title="Every line in this period as CSV. Filters on screen are not applied.">Export</Button>
            <Button size="sm" variant="ghost" icon={X} onClick={onClose}>Close</Button>
          </>
        )}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div role="group" aria-label="Period" className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] p-1">
            {([
              ['today', 'Today'],
              ['yesterday', 'Yesterday'],
              ['week', 'This Week'],
              ['month', 'This Month'],
              ['custom', 'Custom'],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={period === value}
                onClick={() => { setPage(1); onPeriodChange(value); }}
                className={cn(
                  'whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                  period === value
                    ? 'bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)]',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="date"
              aria-label="Collections starting date"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(e) => { setPage(1); onRangeChange(e.target.value, dateTo); }}
              className={cn(INPUT, 'w-auto')}
            />
            <span className="text-xs text-[var(--text-secondary)]">to</span>
            <input
              type="date"
              aria-label="Collections ending date"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(e) => { setPage(1); onRangeChange(dateFrom, e.target.value); }}
              className={cn(INPUT, 'w-auto')}
            />
          </div>
        </div>
      </Card>

      {needsDates ? (
        <Notice>Choose a starting date and an ending date.</Notice>
      ) : error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--icon-red-text)] bg-[var(--icon-red-bg)] px-4 py-3">
          <AlertTriangle className="h-4 w-4 text-[var(--icon-red-text)]" />
          <p className="flex-1 text-sm text-[var(--text-primary)]">{error} No figures are shown.</p>
          <Button size="sm" variant="secondary" icon={RefreshCw} onClick={onRefresh}>Try again</Button>
        </div>
      ) : loading ? (
        <div role="status" aria-label="Loading collections" className="space-y-2">
          {[80, 44, 44, 44, 44].map((height, index) => (
            <div key={index} style={{ height }} className="animate-pulse rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)]" />
          ))}
        </div>
      ) : (
        <>
          <section aria-label="Summary" className="overflow-hidden rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)]">
            <div className="grid grid-cols-2 gap-px bg-[var(--border-color)] lg:grid-cols-4">
              <Figure label="Collected" value={money(report.totalAmount)} tone="text-[var(--icon-green-text)]"
                hint={`${report.paymentCount} receipt${report.paymentCount === 1 ? '' : 's'}`} />
              <Figure label="Less refunds" value={money(report.totalReversals)} tone={refundCell(report.totalReversals)}
                hint={`${report.reversalCount} refund${report.reversalCount === 1 ? '' : 's'}`} />
              <Figure label="Net taken" value={money(report.netCollected)} tone="text-[var(--icon-cyan-text)]"
                hint="Collected less refunds" />
              <Figure label="Cash at hand" value={money(report.cashAtHand)} tone="text-[var(--text-primary)]"
                hint="Cash received less cash refunded" />
            </div>
            {(methods.length > 0 || voidCount > 0) && (
              <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-color)] bg-[var(--bg-main)] px-4 py-2">
                {methods.length > 0 && <span className="text-xs font-semibold text-[var(--text-secondary)]">Net by method</span>}
                {methods.map(([method, cents]) => (
                  <button key={method} type="button" onClick={() => showReceipts({ method })}
                    title={`Show ${humanMethod(method).toLowerCase()} receipts`}
                    className="rounded-md border border-[var(--border-color)] bg-[var(--bg-card)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--icon-cyan-text)]">
                    {humanMethod(method)} <span className="ml-1 font-semibold tabular-nums text-[var(--text-primary)]">{money(cents / 100)}</span>
                  </button>
                ))}
                {voidCount > 0 && (
                  <button type="button" onClick={() => { showReceipts({}); setTypeFilter('voided'); }}
                    className="ml-auto text-xs font-medium text-[var(--icon-red-text)] hover:underline">
                    {voidCount} voided receipt{voidCount === 1 ? '' : 's'} ({money(report.totalVoided ?? 0)}) not counted
                  </button>
                )}
              </div>
            )}
          </section>

          <div className="overflow-hidden rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)]">
            <Tabs
              aria-label="Report sections"
              active={section}
              onChange={setSection}
              tabs={[
                { key: 'cashiers', label: 'Cashiers', icon: Users, count: report.cashiers.length },
                { key: 'breakdown', label: 'Financial breakdown', icon: Layers },
                { key: 'receipts', label: 'Receipts', icon: Receipt, count: allRows.length },
              ]}
              className="px-2"
            />

            {section === 'cashiers' && (report.cashiers.length === 0 ? (
              <Empty>No money was received or refunded in this period.</Empty>
            ) : (
              <div className={SCROLL}>
                <table className="w-full text-sm">
                  <thead className={TH_ROW}>
                    <tr>
                      <th className={TH}>Cashier</th>
                      <th className={cn(TH, NUM)}>Receipts</th>
                      <th className={cn(TH, NUM)}>Collections</th>
                      <th className={cn(TH, NUM)}>Refunds</th>
                      <th className={cn(TH, NUM)}>Balance</th>
                      <th className={cn(TH, NUM)}>Cash at hand</th>
                      <th className={TH}><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.cashiers.map((cashier) => (
                      <tr key={cashier.id} className={TR}>
                        <td className={TD}>
                          <p className="font-medium text-[var(--text-primary)]">{cashier.name}</p>
                          {cashier.username ? <p className="text-xs text-[var(--text-secondary)]">{cashier.username}</p> : null}
                        </td>
                        <td className={cn(TD, NUM)}>{cashier.receipts}</td>
                        <td className={cn(TD, NUM)}>{money(cashier.collections)}</td>
                        <td className={cn(TD, NUM, refundCell(cashier.reversals))}>{money(cashier.reversals)}</td>
                        <td className={cn(TD, NUM, 'font-semibold')}>{money(cashier.balance)}</td>
                        <td className={cn(TD, NUM)}>{money(cashier.cashAtHand)}</td>
                        <td className={cn(TD, 'text-right')}>
                          <Button size="sm" variant="ghost" onClick={() => showReceipts({ cashier: cashier.id })}
                            aria-label={`View receipts for ${cashier.name}`}>View receipts</Button>
                        </td>
                      </tr>
                    ))}
                    <tr className={TOTAL_ROW}>
                      <td className={TD}>Total</td>
                      <td className={cn(TD, NUM)}>{report.cashiers.reduce((sum, cashier) => sum + cashier.receipts, 0)}</td>
                      <td className={cn(TD, NUM)}>{money(report.totalAmount)}</td>
                      <td className={cn(TD, NUM, refundCell(report.totalReversals))}>{money(report.totalReversals)}</td>
                      <td className={cn(TD, NUM)}>{money(report.netCollected)}</td>
                      <td className={cn(TD, NUM)}>{money(report.cashAtHand)}</td>
                      <td className={TD} />
                    </tr>
                  </tbody>
                </table>
              </div>
            ))}

            {section === 'breakdown' && (
              <>
                {breakdownGapCents !== 0 && (
                  <p role="alert" className="flex items-center gap-2 border-b border-[var(--border-color)] bg-[var(--icon-yellow-bg)] px-4 py-2 text-xs text-[var(--text-primary)]">
                    <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0 text-[var(--icon-yellow-text)]" />
                    The lines below differ from the total collected by {money(Math.abs(breakdownGapCents) / 100)}. Some receipts have item amounts that don’t add up to the amount paid.
                  </p>
                )}
                <div className={SCROLL}>
                  <table className="w-full text-sm">
                    <thead className={TH_ROW}>
                      <tr>
                        <th className={TH}>Description</th>
                        <th className={cn(TH, NUM, 'w-40')}>Collections</th>
                        <th className={cn(TH, NUM, 'w-40')}>Refunds</th>
                        <th className={cn(TH, NUM, 'w-40')}>Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.groups.map((group) => <GroupRows key={group.key} group={group} />)}
                      <tr className={TOTAL_ROW}>
                        <td className={TD}>Total</td>
                        <td className={cn(TD, NUM)}>{money(report.totalAmount)}</td>
                        <td className={cn(TD, NUM, refundCell(report.totalReversals))}>{money(report.totalReversals)}</td>
                        <td className={cn(TD, NUM)}>{money(report.netCollected)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p className="border-t border-[var(--border-color)] px-4 py-2 text-xs text-[var(--text-tertiary)]">
                  Money is placed on the bill items it paid for. Receipts without saved item allocations are shown as unallocated rather than guessed.
                </p>
              </>
            )}

            {section === 'receipts' && (
              <>
                <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-color)] p-3">
                  <SearchInput
                    className="min-w-[220px] flex-1"
                    value={search}
                    onChange={(value) => { setSearch(value); setPage(1); }}
                    placeholder="Search receipt, patient, folder, bill, claim, item or collector..."
                  />
                  <FilterSelect aria-label="Entry type" className="w-auto" value={typeFilter}
                    onChange={(value) => { setTypeFilter(value); setPage(1); }}
                    options={[
                      { value: 'all', label: 'All entries' },
                      { value: 'receipts', label: 'Receipts' },
                      { value: 'refund', label: 'Refunds' },
                      { value: 'voided', label: 'Voided' },
                    ]} />
                  <FilterSelect aria-label="Payment method" className="w-auto" value={activeMethod}
                    onChange={(value) => { setMethodFilter(value); setPage(1); }}
                    options={[{ value: 'all', label: 'All methods' }, ...methods.map(([method]) => ({ value: method, label: humanMethod(method) }))]} />
                  <FilterSelect aria-label="Cashier" className="w-auto" value={activeCashier}
                    onChange={(value) => { setCashierFilter(value); setPage(1); }}
                    options={[{ value: 'all', label: 'All cashiers' }, ...cashierOptions.map(([id, name]) => ({ value: id, label: name }))]} />
                  {filtered && <Button size="sm" variant="ghost" icon={X} onClick={clearFilters}>Clear filters</Button>}
                </div>

                {details.length === 0 ? (
                  <Empty>{filtered ? 'Nothing matches these filters in this period.' : 'No payments were recorded between these dates.'}</Empty>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-color)] bg-[var(--bg-main)] px-4 py-2 text-xs text-[var(--text-secondary)]">
                      <span>{details.length} {details.length === 1 ? 'entry' : 'entries'}{filtered ? ' match the filters' : ''}</span>
                      <span>Net of these <strong className="ml-1 text-sm tabular-nums text-[var(--text-primary)]">{money(shownCents / 100)}</strong></span>
                    </div>
                    <div className={SCROLL}>
                      <table className="w-full text-sm">
                        <thead className={TH_ROW}>
                          <tr>
                            <th className={cn(TH, 'w-10')}><span className="sr-only">Items</span></th>
                            <th className={TH}>Receipt #</th>
                            <th className={TH}>Date</th>
                            <th className={TH}>Paid by</th>
                            <th className={TH}>Narration</th>
                            <th className={TH}>Collected by</th>
                            <th className={cn(TH, NUM)}>Amount</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pagedDetails.map((row) => {
                            const { payment, kind } = row;
                            const open = openRow === row.key;
                            const Chevron = open ? ChevronDown : ChevronRight;
                            return (
                              <Fragment key={row.key}>
                                <tr className={TR}>
                                  <td className={cn(TD, 'pr-0')}>
                                    <button type="button" onClick={() => setOpenRow(open ? null : row.key)} aria-expanded={open}
                                      aria-label={`Items on ${payment.reference || 'this entry'}`}
                                      className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)]">
                                      <Chevron className="h-4 w-4" />
                                    </button>
                                  </td>
                                  <td className={cn(TD, 'font-mono')}>
                                    <p className="font-medium text-[var(--text-primary)]">{payment.reference || '—'}</p>
                                    <p className="font-sans text-xs text-[var(--text-secondary)]">{humanMethod(payment.paymentMethod)}</p>
                                  </td>
                                  <td className={TD}>
                                    <p>{dateOnly(payment.transactionDate)}</p>
                                    <p className="text-xs text-[var(--text-secondary)]">{timeOnly(payment.transactionDate)}</p>
                                  </td>
                                  <td className={cn(TD, 'min-w-[170px] whitespace-normal')}>
                                    <p className="font-medium text-[var(--text-primary)]">{payment.bill.customer.name}</p>
                                    <p className="text-xs text-[var(--text-secondary)]">{payment.bill.customer.reference || 'Walk-in'}</p>
                                  </td>
                                  <td className={cn(TD, 'min-w-[260px] whitespace-normal')}>
                                    <div className="flex items-start gap-2">
                                      <Badge tone={KIND_BADGE[kind].tone} size="sm">{KIND_BADGE[kind].label}</Badge>
                                      <span className="line-clamp-2 break-words text-xs text-[var(--text-secondary)]" title={narrationOf(payment)}>{narrationOf(payment)}</span>
                                    </div>
                                  </td>
                                  <td className={cn(TD, 'text-[var(--text-secondary)]')}>{collectorName(payment)}</td>
                                  <td className={cn(TD, NUM, 'font-semibold',
                                    kind === 'refund' ? RED : kind === 'voided' ? cn(MUTED, 'line-through') : 'text-[var(--icon-green-text)]')}>
                                    {money(kind === 'refund' ? -payment.amount : payment.amount)}
                                  </td>
                                </tr>
                                {open && (
                                  <tr className="border-b border-[var(--border-color)] bg-[var(--bg-main)]">
                                    <td />
                                    <td colSpan={6} className="px-4 py-3">
                                      <ul className="divide-y divide-[var(--border-color)] overflow-hidden rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)]">
                                        {payment.items.map((item, index) => (
                                          <li key={`${item.id}-${index}`} className="flex items-center gap-3 px-3 py-1.5 text-xs">
                                            <span className="min-w-0 flex-1 break-words text-[var(--text-primary)]">{item.description}</span>
                                            <span className="text-[var(--text-secondary)]">{item.breakdownLabel}</span>
                                            <span className="w-14 text-right text-[var(--text-secondary)]">Qty {item.quantity}</span>
                                            <span className="w-24 text-right font-semibold tabular-nums text-[var(--text-primary)]">{money(item.amount)}</span>
                                          </li>
                                        ))}
                                      </ul>
                                      <p className="mt-2 break-words text-xs text-[var(--text-secondary)]">
                                        {isClaim(payment) ? 'Claim' : 'Bill'} {isClaim(payment) ? payment.claimNumber || payment.bill.billNumber : payment.bill.billNumber}
                                        {payment.notes ? ` · ${payment.notes}` : ''}
                                        {kind === 'voided' && payment.voidReason ? ` · Void reason: ${payment.voidReason}` : ''}
                                      </p>
                                    </td>
                                  </tr>
                                )}
                              </Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[var(--border-color)] p-3">
                      <Pagination
                        page={safePage}
                        totalPages={totalDetailPages}
                        itemsPerPage={rowsPerPage}
                        totalItems={details.length}
                        noun="entries"
                        onChange={setPage}
                        className="flex-1 border-0 p-0"
                      />
                      <select
                        aria-label="Entries per page"
                        value={rowsPerPage}
                        onChange={(e) => { setRowsPerPage(Number(e.target.value)); setPage(1); }}
                        className={cn(INPUT, 'w-auto text-xs')}
                      >
                        {[10, 20, 50, 100].map((n) => <option key={n} value={n}>{n} per page</option>)}
                      </select>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function Figure({ label, value, hint, tone }: { label: string; value: string; hint: string; tone: string }) {
  return (
    <div className="bg-[var(--bg-card)] px-4 py-3">
      <p className="text-xs font-medium text-[var(--text-secondary)]">{label}</p>
      <p className={cn('mt-0.5 text-xl font-bold tabular-nums leading-tight', tone)}>{value}</p>
      <p className="mt-0.5 text-[11px] text-[var(--text-tertiary)]">{hint}</p>
    </div>
  );
}

function Notice({ children }: { children: string }) {
  return (
    <p className="rounded-xl border border-dashed border-[var(--border-color)] bg-[var(--bg-card)] px-4 py-6 text-center text-sm text-[var(--text-secondary)]">{children}</p>
  );
}

function Empty({ children }: { children: string }) {
  return <p className="px-4 py-8 text-center text-sm text-[var(--text-tertiary)]">{children}</p>;
}

/** One breakdown group: a heading carrying its sub-total, then the lines that make it up. */
function GroupRows({ group }: { group: BillingCollectionsReport['groups'][number] }) {
  const empty = group.lines.length === 0;
  return (
    <>
      <tr className="border-t border-[var(--border-color)] bg-[var(--bg-main)]">
        <th scope="rowgroup" className={cn('px-4 py-2 text-left text-sm font-semibold', empty ? MUTED : 'text-[var(--text-primary)]')}>{group.label}</th>
        <td className={cn('px-4 py-2 font-semibold', NUM, empty && MUTED)}>{money(group.subtotal.collections)}</td>
        <td className={cn('px-4 py-2 font-semibold', NUM, refundCell(group.subtotal.reversals))}>{money(group.subtotal.reversals)}</td>
        <td className={cn('px-4 py-2 font-semibold', NUM, empty && MUTED)}>{money(group.subtotal.balance)}</td>
      </tr>
      {group.lines.map((line) => (
        <tr key={line.key} className={TR}>
          <td className="py-1.5 pl-8 pr-4 text-sm text-[var(--text-secondary)]">{line.label}</td>
          <td className={cn('px-4 py-1.5', NUM)}>{money(line.collections)}</td>
          <td className={cn('px-4 py-1.5', NUM, refundCell(line.reversals))}>{money(line.reversals)}</td>
          <td className={cn('px-4 py-1.5', NUM)}>{money(line.balance)}</td>
        </tr>
      ))}
    </>
  );
}
