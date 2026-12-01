// src/utils/pdfTemplates/thermalKit.ts
// Building blocks for slips printed on POS receipt printers (80 mm or 58 mm roll paper).
// Black only (thermal heads dither greys), clean sans-serif, solid and dotted rules, no images.
// Layout rhythm, top to bottom: facility header -> boxed title -> reference block -> labelled
// sections -> totals -> status stamp -> barcode -> footer.
import { esc, fmtDateTime, resolveHospital, type ResolvedHospital } from './printKit';
import { code128Svg } from './code128';

export type ThermalWidth = 80 | 58;

/** 80 mm unless the workstation was set to a 58 mm printer (localStorage 'print.thermalWidth'). */
export const getThermalWidth = (override?: unknown): ThermalWidth => {
  const pick = (v: unknown): ThermalWidth | null => (Number(v) === 58 ? 58 : Number(v) === 80 ? 80 : null);
  const fromArg = pick(override);
  if (fromArg) return fromArg;
  try {
    const stored = pick(typeof localStorage !== 'undefined' ? localStorage.getItem('print.thermalWidth') : null);
    if (stored) return stored;
  } catch { /* storage blocked: use the default */ }
  return 80;
};

/** Saves the workstation's roll width for every later slip. */
export const setThermalWidth = (w: ThermalWidth): void => {
  try { localStorage.setItem('print.thermalWidth', String(w)); } catch { /* ignore */ }
};

/** Printable width in mm: the paper minus the head's unprintable margins. */
export const printableMm = (w: ThermalWidth): number => (w === 58 ? 48 : 72);

// ── Slip parts (all return HTML) ────────────────────────────────────────────────

/** Facility name (balanced so a long name never leaves a one-word last line), address, phone, codes. */
export const slipHeader = (h: ResolvedHospital): string => `
  <div class="brand">${esc(h.name)}</div>
  ${h.address ? `<div class="hdr-sub">${esc(h.address)}</div>` : ''}
  ${h.phone ? `<div class="hdr-sub">Tel: ${esc(h.phone)}</div>` : ''}
  ${h.nhisFacilityCode ? `<div class="hdr-sub">NHIA code: ${esc(h.nhisFacilityCode)}</div>` : ''}`;

/** Document name between two heavy rules. */
export const slipTitle = (t: string): string => `<div class="title-box">${esc(t)}</div>`;
export const rule = (): string => '<div class="rule"></div>';
export const gap = (): string => '<div class="gap"></div>';
export const centre = (html: string, cls = ''): string => `<div class="c ${cls}">${html}</div>`;

/** A small-caps label centred on a line: splits the slip into scannable sections. */
export const section = (label: string): string => `<div class="section"><span>${esc(label)}</span></div>`;

/** Label left, value right (bold) — wraps the value onto its own lines when it is long. */
export const row = (label: string, value: string, o: { bold?: boolean } = {}): string =>
  `<div class="row${o.bold ? ' strong' : ''}"><span class="l">${esc(label)}</span><span class="r">${value}</span></div>`;

/** Label above, value below: names and long text. */
export const field = (label: string, value: string): string =>
  `<div class="field"><span class="sm">${esc(label)}</span><div class="b">${value}</div></div>`;

/** Plain amount line in a totals block. `strong` makes it the line the eye should land on. */
export const totalRow = (label: string, value: string, o: { strong?: boolean } = {}): string =>
  `<div class="tot${o.strong ? ' strong' : ''}"><span>${esc(label)}</span><span class="v">${value}</span></div>`;

/** The headline amount in a heavy box: what was paid on a receipt. */
export const grandBox = (label: string, value: string): string =>
  `<div class="grand"><span class="gl">${label}</span><span class="gv">${value}</span></div>`;

/** Double-ruled status stamp such as FULLY PAID. */
export const stamp = (text: string): string => `<div class="stamp">${esc(text)}</div>`;

/** A boxed warning such as an allergy alert; the heading line is optional. */
export const alertBox = (html: string, heading?: string): string =>
  `<div class="alert">${heading ? `<div class="alert-h">${esc(heading)}</div>` : ''}${html}</div>`;

/** Dotted write-in line for a signature or stamp. */
export const signLine = (label: string, name?: string): string => `
  <div class="sign"><div class="sign-line"></div><div class="sm">${esc(label)}${name ? ` — ${esc(name)}` : ''}</div></div>`;

/**
 * Code 128 barcode with its number underneath. A value too long to print as a reliable barcode on
 * this roll is shown as the number alone, never as a cramped barcode that will not scan.
 */
export const barcodeBlock = (code: string, width: ThermalWidth, caption?: string): string => {
  const value = String(code ?? '').trim();
  if (!value) return '';
  const svg = code128Svg(value, { maxMm: printableMm(width), heightMm: width === 58 ? 9 : 11 });
  return `<div class="bc">${svg}<div class="bc-num">${esc(caption || value)}</div></div>`;
};

export const slipFooter = (
  lines: string[],
  printedAt: Date = new Date(),
  o: { barcode?: { code: string; caption?: string }; width?: ThermalWidth } = {},
): string => `
  ${o.barcode ? `<div class="rule solid"></div>${barcodeBlock(o.barcode.code, getThermalWidth(o.width), o.barcode.caption)}<div class="gap"></div>` : rule()}
  ${lines.map((l) => `<div class="c sm">${l}</div>`).join('')}
  <div class="c xs foot-printed">Printed ${esc(fmtDateTime(printedAt))}</div>
  <div class="tear">&nbsp;</div>`;

// ── Document shell ──────────────────────────────────────────────────────────────

const css = (w: ThermalWidth): string => {
  const paper = w === 58 ? 58 : 80;
  const printable = printableMm(w);
  const base = w === 58 ? 8 : 9.5;
  return `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { background: #fff; color: #000; }
  body { font: ${base}pt/1.32 Arial, "Helvetica Neue", Helvetica, "Liberation Sans", sans-serif; font-variant-numeric: tabular-nums;
         -webkit-font-smoothing: none; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .slip { width: ${printable}mm; margin: 0 auto; padding: 3mm 0 0; }
  .c { text-align: center; }
  .b { font-weight: 700; }
  .sm { font-size: ${base - 1.5}pt; }
  .xs { font-size: ${base - 2.5}pt; }

  /* Header */
  .brand { text-align: center; font-weight: 700; font-size: ${base + 3.5}pt; line-height: 1.15; letter-spacing: .3px;
           text-transform: uppercase; text-wrap: balance; margin-bottom: .8mm; }
  .hdr-sub { text-align: center; font-size: ${base - 1.5}pt; line-height: 1.3; }
  .title-box { margin: 2.2mm 0 1.8mm; border-top: 2px solid #000; border-bottom: 2px solid #000; padding: 1.1mm 0;
               text-align: center; font-weight: 700; font-size: ${base + 1.5}pt; letter-spacing: 2px; text-transform: uppercase; }
  .big { font-size: ${base + 3}pt; line-height: 1.2; }
  .title { font-size: ${base + 1.5}pt; letter-spacing: .5px; padding: 1mm 0; text-transform: uppercase; }

  /* Rules and sections */
  .rule { border-top: 1px dashed #000; margin: 1.6mm 0; }
  .rule.solid { border-top: 1.5px solid #000; }
  .rule.dbl { border-top: 3px double #000; margin: 1.2mm 0; }
  .gap { height: 2mm; }
  .section { display: flex; align-items: center; gap: 2mm; margin: 2mm 0 1mm; font-size: ${base - 2}pt; font-weight: 700;
             letter-spacing: 1.6px; text-transform: uppercase; }
  .section::before, .section::after { content: ""; flex: 1; border-top: 1.2px solid #000; }

  /* Label / value */
  .row { display: flex; justify-content: space-between; align-items: baseline; gap: 2mm; padding: .2mm 0; }
  .row .l { flex: 0 0 auto; white-space: nowrap; font-size: ${base - .5}pt; }
  .row .r { flex: 1 1 auto; text-align: right; word-break: break-word; font-weight: 700; }
  .row.strong { font-size: ${base + 1}pt; }
  .field { margin: .6mm 0; word-break: break-word; }
  .field > .sm { display: block; text-transform: uppercase; letter-spacing: .8px; font-size: ${base - 2.5}pt; }
  .field > .b { font-size: ${base + 1}pt; line-height: 1.25; }

  /* Totals */
  .tot { display: flex; justify-content: space-between; align-items: baseline; gap: 2mm; padding: .4mm 0; }
  .tot .v { font-weight: 700; white-space: nowrap; }
  .tot.strong { font-size: ${base + 1}pt; padding: .8mm 0; }
  .grand { display: flex; justify-content: space-between; align-items: center; gap: 2mm; border: 2px solid #000; padding: 1.4mm 2mm; margin: 1.8mm 0; }
  ${w === 58 ? '.grand { flex-direction: column; align-items: stretch; gap: .6mm; } .grand .gv { text-align: right; }' : ''}
  .grand .gl { font-size: ${base - 1.5}pt; font-weight: 700; text-transform: uppercase; letter-spacing: .6px; line-height: 1.2; }
  .grand .gv { font-size: ${base + 5}pt; font-weight: 700; white-space: nowrap; line-height: 1.1; }
  .stamp { margin: 2.2mm 8%; border: 2px solid #000; outline: 1px solid #000; outline-offset: 1.2px; padding: 1.1mm 0;
           text-align: center; font-weight: 700; font-size: ${base + 1}pt; letter-spacing: 2.5px; text-transform: uppercase; }

  /* Item tables (receipts) */
  .items { width: 100%; border-collapse: collapse; table-layout: fixed; margin: .6mm 0; }
  .items th { font-size: ${base - 2}pt; font-weight: 700; text-transform: uppercase; letter-spacing: .5px; text-align: left;
              border-top: 1.5px solid #000; border-bottom: 1.5px solid #000; padding: .8mm 0; }
  .items td { vertical-align: top; padding: .9mm 0; overflow-wrap: break-word; line-height: 1.25; }
  .items tbody tr { break-inside: avoid; }
  .items tbody tr:last-child td { border-bottom: 1.5px solid #000; padding-bottom: 1.2mm; }
  .items .num { text-align: right; white-space: nowrap; }
  .items td.nm { padding-right: 1.5mm; }
  .items td.amt { font-weight: 700; }
  .items .sub { font-size: ${base - 2}pt; font-weight: 400; }

  /* Prescription lines */
  .rxhead { display: flex; align-items: center; gap: 2mm; margin: 2.4mm 0 .8mm; }
  .rxhead .mark { font: italic 700 ${base + 10}pt/1 Georgia, "Times New Roman", serif; }
  .rxhead .line { flex: 1; border-top: 1.5px solid #000; }
  .rx { padding: 1.3mm 0; break-inside: avoid; }
  .rx + .rx { border-top: 1px dotted #000; }
  .rx-head { display: flex; align-items: baseline; gap: 1.5mm; }
  .rx-n { flex: 0 0 auto; min-width: 4.5mm; font-weight: 700; }
  .rx-name { flex: 1 1 auto; font-weight: 700; font-size: ${base + .5}pt; line-height: 1.25; overflow-wrap: anywhere; }
  .rx-qty { flex: 0 0 auto; border: 1.5px solid #000; padding: 0 1.4mm; font-weight: 700; font-size: ${base - 1}pt; white-space: nowrap; }
  .rx-dir { padding-left: 6mm; margin-top: .5mm; overflow-wrap: anywhere; }
  .rx-note { padding-left: 6mm; margin-top: .4mm; font-size: ${base - 1.5}pt; font-style: italic; overflow-wrap: anywhere; }

  /* Generic tables and items (lab slip and others) */
  .item { margin: 1mm 0; break-inside: avoid; }
  .item .name { font-weight: 700; word-break: break-word; }
  .item .detail { padding-left: 3mm; }
  .table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 1.2mm 0; }
  .table th { font-weight: 700; text-align: left; border-bottom: 1.5px solid #000; padding: .7mm 0; font-size: ${base - 1.5}pt; text-transform: uppercase; letter-spacing: .4px; }
  .table td { vertical-align: top; padding: .8mm 0; overflow-wrap: anywhere; }
  .table tbody tr { break-inside: avoid; }
  .table .num { text-align: right; white-space: nowrap; }
  .table .center { text-align: center; }
  .table .secondary { font-size: ${base - 1.5}pt; }
  .table.compact th, .table.compact td { padding: .45mm 0; }
  .table .med-name { font-weight: 700; }
  .table .med-directions { font-size: ${base - 1.5}pt; }

  /* Alerts, signatures, barcode, footer */
  .alert { border: 2.5px solid #000; padding: 1.2mm 1.8mm; margin: 1.8mm 0; font-weight: 700; text-align: center; overflow-wrap: anywhere; }
  .alert-h { font-size: ${base - 2}pt; letter-spacing: 2px; text-transform: uppercase; border-bottom: 1px solid #000; padding-bottom: .6mm; margin-bottom: .9mm; }
  .sign { margin-top: 8mm; }
  .sign-line { border-bottom: 1px solid #000; height: 4mm; }
  .bc { text-align: center; margin-top: 1.2mm; }
  .bc svg { display: block; margin: 0 auto; }
  .bc-num { margin-top: .7mm; font-size: ${base - 1.5}pt; font-weight: 700; letter-spacing: 1.5px; overflow-wrap: anywhere; }
  .foot-printed { margin-top: .6mm; }
  .tear { height: 10mm; }

  .toolbar { position: fixed; top: 8px; right: 12px; display: flex; gap: 6px; font-family: Arial, sans-serif; }
  .toolbar button { font: 600 10pt Arial, sans-serif; padding: 6px 12px; border-radius: 6px; border: 1px solid #111; background: #111; color: #fff; cursor: pointer; }
  .toolbar button.alt { background: #fff; color: #111; }
  @page { size: ${paper}mm 297mm; margin: 0; }
  @media screen {
    body { background: #e5e7eb; }
    /* Decoration only (outline/shadow) so the preview wraps text exactly as the printed slip will. */
    .slip { background: #fff; margin: 14px auto; box-shadow: 0 1px 6px rgba(0,0,0,.2); outline: 3mm solid #fff; }
  }
  @media print { .toolbar { display: none !important; } }`;
};

/**
 * Wraps slip HTML in a document. On load it measures the content and sets the page height to
 * match, so a roll printer feeds only the paper the slip needs instead of a full A4 length.
 */
export const slipShell = (o: { title: string; body: string; width?: ThermalWidth; printLabel?: string }): string => {
  const w = getThermalWidth(o.width);
  const paper = w === 58 ? 58 : 80;
  return `<!DOCTYPE html>
<html lang="en-GH">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(o.title)}</title>
  <style id="slip-css">${css(w)}</style>
  <style id="slip-page"></style>
</head>
<body>
  <div class="toolbar">
    <button onclick="window.print()">${esc(o.printLabel || 'Print')}</button>
    <button class="alt" onclick="window.close()">Close</button>
  </div>
  <main class="slip" id="slip">${o.body}</main>
  <script>
    (function () {
      function fit() {
        var el = document.getElementById('slip');
        if (!el) return;
        var mm = Math.ceil(el.getBoundingClientRect().height * 25.4 / 96) + 4;
        document.getElementById('slip-page').textContent = '@page { size: ${paper}mm ' + Math.max(mm, 40) + 'mm; margin: 0; }';
      }
      window.addEventListener('load', fit);
      window.addEventListener('beforeprint', fit);
      fit();
    })();
  </script>
</body>
</html>`;
};

export { resolveHospital };