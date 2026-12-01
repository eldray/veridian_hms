// src/utils/pdfTemplates/thermalReceiptPDF.ts
// Payment receipt for a POS receipt printer (80 mm or 58 mm roll).
//
// Reading order: facility -> RECEIPT -> reference (no., date, bill, cashier) -> customer ->
// items (qty x price = amount) -> bill totals -> AMOUNT PAID box -> status stamp -> barcode.
import { esc, orDash, payerText, money, amountInWords, fmtDateTime, patientName } from './printKit';
import {
  resolveHospital, slipHeader, slipTitle, section, gap, centre, row, field, totalRow, grandBox, stamp, slipFooter, slipShell,
  getThermalWidth,
} from './thermalKit';

const num = (v: unknown): string => money(v).replace('GHS ', '');
const hasValue = (v: unknown): boolean => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

export const generateThermalReceiptHTML = (bill: any, patient: any, payment: any, hospital: any, paperWidth?: number): string => {
  const h = resolveHospital(hospital);
  const width = getThermalWidth(paperWidth);
  const narrow = width === 58;
  const allocations: any[] = Array.isArray(payment?.allocations) ? payment.allocations : [];
  const items: any[] = allocations.length
    ? allocations.map((allocation) => ({ ...(allocation.billLineItem || {}), receiptAmount: allocation.amount }))
    : [{ description: 'Previous payment — item allocation not recorded', receiptAmount: payment?.amount || 0, historical: true }];

  const paid = Number(payment?.amount) || 0;
  const paidAt = payment?.paymentDate || payment?.transactionDate || payment?.createdAt || new Date().toISOString();
  const receiptNo = payment?.receiptNumber || payment?.reference || (payment?.id ? `RCP-${String(payment.id).slice(-8).toUpperCase()}` : bill?.billNumber ? `RCP-${bill.billNumber}` : 'RCP');
  const method = String(payment?.paymentMethod || payment?.paymentMode || 'cash').replace(/_/g, ' ');
  const receivedBy = String(payment?.receivedBy?.fullName || payment?.receivedBy || payment?.User?.fullName || '').trim();

  const counter = bill?.CounterClient || bill?.counterClient;
  const who = patient ? patientName(patient) : counter?.name || 'Counter customer';

  const total = Number(bill?.totalAmount) || 0;
  const discount = (Number(bill?.discount) || 0) + (Number(bill?.waiverAmount) || 0);
  const insurance = Number(bill?.insuranceCovered) || 0;
  const billPaid = Number(bill?.paidAmount) || 0;
  const balance = Math.max(0, bill?.balance ?? total - billPaid);
  const previous = Math.max(0, billPaid - paid);
  const settled = balance < 0.005;

  // One row per paid line: name, qty, unit price, amount paid on that line. A line paid in part says so.
  const itemRows = items.map((i) => {
    const amount = i?.receiptAmount ?? i?.lineTotal ?? i?.total ?? 0;
    const qty = Number(i?.quantity);
    const showQty = !i.historical && Number.isFinite(qty) && qty > 0;
    const unit = hasValue(i?.unitPrice) ? Number(i.unitPrice) : null;
    const lineTotal = hasValue(i?.lineTotal) ? Number(i.lineTotal) : null;
    const partPaid = lineTotal !== null && Math.abs(Number(amount) - lineTotal) > 0.005;
    const name = esc(i?.description || i?.itemDescription || 'Item');
    const note = partPaid ? `<div class="sub">Part payment of ${esc(num(lineTotal))}</div>` : '';
    if (narrow) {
      const calc = showQty && unit !== null ? `<div class="sub">${esc(String(qty))} × ${esc(num(unit))}</div>` : '';
      return `<tr><td class="nm">${name}${calc}${note}</td><td class="num amt">${esc(num(amount))}</td></tr>`;
    }
    return `<tr><td class="nm">${name}${note}</td><td class="num">${showQty ? esc(String(qty)) : ''}</td><td class="num">${unit !== null && showQty ? esc(num(unit)) : ''}</td><td class="num amt">${esc(num(amount))}</td></tr>`;
  }).join('');

  const itemsHtml = items.length
    ? `<table class="items">
        <colgroup>${narrow ? '<col style="width:68%"><col style="width:32%">' : '<col style="width:49%"><col style="width:8%"><col style="width:21%"><col style="width:22%">'}</colgroup>
        <thead><tr>${narrow ? '<th>Item</th><th class="num">Amount</th>' : '<th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th>'}</tr></thead>
        <tbody>${itemRows}</tbody></table>`
    : centre('No itemised services', 'sm');

  const hasTotals = total > 0 || discount > 0 || insurance > 0 || previous > 0;

  const body = `
    ${slipHeader(h)}
    ${slipTitle('Payment receipt')}
    ${row('Receipt no.', esc(receiptNo))}
    ${row('Date', esc(fmtDateTime(paidAt)))}
    ${row('Bill no.', orDash(bill?.billNumber))}
    ${receivedBy ? row('Cashier', esc(receivedBy)) : ''}
    ${section('Customer')}
    ${field('Received from', esc(who))}
    ${patient?.folderNumber ? row('Folder no.', esc(patient.folderNumber)) : ''}
    ${patient?.nhisNumber ? row('NHIS no.', esc(patient.nhisNumber)) : ''}
    ${row('Payer', payerText(bill?.paymentMode))}
    ${section('Items')}
    ${itemsHtml}
    ${allocations.length === 0 ? centre('Item-level details were not recorded for this historical payment.', 'sm') : ''}
    ${hasTotals ? `${gap()}
    ${total > 0 ? totalRow('Bill total', esc(num(total))) : ''}
    ${discount > 0 ? totalRow('Discount / waiver', `-${esc(num(discount))}`) : ''}
    ${insurance > 0 ? totalRow('Insurance covered', `-${esc(num(insurance))}`) : ''}
    ${previous > 0 ? totalRow('Paid earlier', esc(num(previous))) : ''}` : ''}
    ${grandBox(`Amount paid<br>${esc(method)}`, `GHS ${esc(num(paid))}`)}
    ${payment?.reference && payment.reference !== receiptNo ? row('Ref', esc(payment.reference)) : ''}
    ${totalRow('Balance due', `GHS ${esc(num(balance))}`, { strong: !settled })}
    ${stamp(settled ? 'Fully paid' : 'Part payment')}
    ${centre(esc(amountInWords(paid)), 'sm')}
    ${bill?.graDeclarationCode ? `${gap()}${centre(`GRA E-VAT: ${esc(bill.graDeclarationCode)}`, 'sm')}` : ''}
    ${slipFooter(['Thank you. Keep this receipt as', 'proof of payment.'], new Date(), { barcode: { code: String(receiptNo) }, width })}
  `;
  return slipShell({ title: `Receipt ${receiptNo}`, body, width, printLabel: 'Print receipt' });
};