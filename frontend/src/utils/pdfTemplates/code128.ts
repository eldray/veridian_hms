// src/utils/pdfTemplates/code128.ts
// Dependency-free Code 128 barcode as inline SVG, for slips printed on thermal roll printers.
// Code Set C is used for even-length digit strings (compact), Code Set B for other printable ASCII.
// Bars are sized in whole printer dots (1 dot = 0.125 mm at 203 dpi) so they print crisp and scan reliably.

// Bar/space patterns for symbol values 0-105 (1 = bar module, 0 = space module); 103-105 are the start codes.
const PATTERNS: string[] = [
  '11011001100', '11001101100', '11001100110', '10010011000',
  '10010001100', '10001001100', '10011001000', '10011000100',
  '10001100100', '11001001000', '11001000100', '11000100100',
  '10110011100', '10011011100', '10011001110', '10111001100',
  '10011101100', '10011100110', '11001110010', '11001011100',
  '11001001110', '11011100100', '11001110100', '11101101110',
  '11101001100', '11100101100', '11100100110', '11101100100',
  '11100110100', '11100110010', '11011011000', '11011000110',
  '11000110110', '10100011000', '10001011000', '10001000110',
  '10110001000', '10001101000', '10001100010', '11010001000',
  '11000101000', '11000100010', '10110111000', '10110001110',
  '10001101110', '10111011000', '10111000110', '10001110110',
  '11101110110', '11010001110', '11000101110', '11011101000',
  '11011100010', '11011101110', '11101011000', '11101000110',
  '11100010110', '11101101000', '11101100010', '11100011010',
  '11101111010', '11001000010', '11110001010', '10100110000',
  '10100001100', '10010110000', '10010000110', '10000101100',
  '10000100110', '10110010000', '10110000100', '10011010000',
  '10011000010', '10000110100', '10000110010', '11000010010',
  '11001010000', '11110111010', '11000010100', '10001111010',
  '10100111100', '10010111100', '10010011110', '10111100100',
  '10011110100', '10011110010', '11110100100', '11110010100',
  '11110010010', '11011011110', '11011110110', '11110110110',
  '10101111000', '10100011110', '10001011110', '10111101000',
  '10111100010', '11110101000', '11110100010', '10111011110',
  '10111101110', '11101011110', '11110101110', '11010000100',
  '11010010000', '11010011100',
];
// Stop pattern plus its terminating bar.
const STOP = '1100011101011';
const START_B = 104;
const START_C = 105;
const QUIET_MODULES = 10;
const DOT_MM = 0.125;

const encode = (raw: string): { clean: string; symbols: number[] } | null => {
  const clean = String(raw ?? '').replace(/[^\x20-\x7e]/g, '').trim();
  if (!clean) return null;
  const symbols: number[] = [];
  if (/^\d{4,}$/.test(clean) && clean.length % 2 === 0) {
    symbols.push(START_C);
    for (let i = 0; i < clean.length; i += 2) symbols.push(Number(clean.slice(i, i + 2)));
  } else {
    symbols.push(START_B);
    for (const ch of clean) symbols.push(ch.charCodeAt(0) - 32);
  }
  const checksum = symbols.reduce((sum, value, index) => sum + (index === 0 ? value : value * index), 0) % 103;
  symbols.push(checksum);
  return { clean, symbols };
};

/** The bar pattern (as 1/0 modules) for a value, or null when there is nothing printable to encode. */
export const code128Modules = (raw: string): string | null => {
  const encoded = encode(raw);
  return encoded ? encoded.symbols.map((s) => PATTERNS[s]).join('') + STOP : null;
};

/**
 * Inline SVG barcode. `maxMm` is the printable width of the slip. Bars are always 0.25 mm modules
 * (2 dots): thinner bars print unreliably on thermal heads and fail to scan. A value too long to fit
 * at that size returns '' so the caller prints the number as plain text instead of a bad barcode.
 */
export const code128Svg = (raw: string, o: { maxMm: number; heightMm?: number }): string => {
  const encoded = encode(raw);
  const bits = code128Modules(raw);
  if (!encoded || !bits) return '';
  const total = bits.length + QUIET_MODULES * 2;
  const fitDots = Math.floor(o.maxMm / DOT_MM / total);
  if (fitDots < 2) return '';
  const moduleMm = 2 * DOT_MM;
  const widthMm = +(total * moduleMm).toFixed(3);
  let d = '';
  for (let i = 0; i < bits.length; ) {
    if (bits[i] !== '1') { i += 1; continue; }
    let j = i;
    while (j < bits.length && bits[j] === '1') j += 1;
    d += `M${QUIET_MODULES + i} 0h${j - i}v1h-${j - i}z`;
    i = j;
  }
  const label = encoded.clean.replace(/[<>&"]/g, '');
  return `<svg class="barcode" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} 1" preserveAspectRatio="none" shape-rendering="crispEdges" style="width:${widthMm}mm;height:${o.heightMm ?? 11}mm;max-width:100%" role="img" aria-label="Barcode ${label}"><path d="${d}" fill="#000"/></svg>`;
};