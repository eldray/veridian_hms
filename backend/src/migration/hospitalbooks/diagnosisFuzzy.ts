/**
 * Spelling-tolerant matching of legacy diagnosis NAMES to Veridian diagnosis names.
 *
 * ICD-10 codes are never used here (legacy codes are not trusted). The result is only a SUGGESTION list for
 * human approval; nothing is matched automatically from it.
 */

const GENERIC_TOKENS = new Set(['unspecified', 'nos', 'nec', 'and', 'of', 'the', 'a', 'an', 'to', 'due', 'in', 'on', 'by', 'for', 'review']);

/** Words that change the clinical meaning when they appear on one side only. */
const QUALIFIER_WORDS = new Set([
  'acute', 'chronic', 'subacute', 'severe', 'mild', 'moderate', 'left', 'right', 'bilateral', 'unilateral',
  'type', 'primary', 'secondary', 'upper', 'lower', 'benign', 'malignant', 'with', 'without', 'complicated',
  'uncomplicated', 'neonatal', 'congenital', 'acquired', 'viral', 'bacterial', 'fungal', 'non', 'no', 'not',
  'pre', 'post', 'recurrent', 'initial', 'suspected', 'history', 'cerebral', 'pregnancy', 'gestational',
]);

export type DiagnosisNameTokens = string[];

/** British -> American spellings so "anaemia"/"anemia" and "haemorrhoid"/"hemorrhoid" compare equal. */
const americanSpelling = (token: string) => token.replace(/ae/g, 'e').replace(/oe/g, 'e');

export function diagnosisTokens(name: string): DiagnosisNameTokens {
  return name
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    // "R/O malaria" and "?malaria" mean SUSPECTED, which changes the meaning, so keep it as a word.
    .replace(/\br\s*\/\s*o\b/g, ' suspected ')
    .replace(/\?+/g, ' suspected ')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(token => token && !GENERIC_TOKENS.has(token))
    .map(americanSpelling);
}

/** Prefixes and suffixes that turn one condition into a different one (hyper/hypo, -itis/-osis); never a typo. */
const MEANING_PREFIXES = ['hyper', 'hypo', 'pre', 'post', 'peri', 'intra', 'extra', 'supra', 'infra', 'hemi', 'brady', 'tachy', 'poly', 'oligo', 'micro', 'macro'];
const MEANING_SUFFIXES = ['itis', 'osis', 'oma', 'emia', 'pathy', 'algia', 'ectomy', 'uria', 'penia', 'plegia', 'rrhea', 'rrhagia', 'cele', 'plasia', 'trophy', 'megaly'];
const prefixOf = (token: string) => MEANING_PREFIXES.find(prefix => token.startsWith(prefix) && token.length > prefix.length + 2);
const suffixOf = (token: string) => MEANING_SUFFIXES.find(suffix => token.endsWith(suffix) && token.length > suffix.length + 1);

/** Edit distance where swapping two adjacent letters ("typhiod") counts as one slip. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    rows[i] = [i];
    for (let j = 1; j <= b.length; j++) {
      if (i === 0) { rows[i][j] = j; continue; }
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}

export const similarity = (a: string, b: string): number => {
  const longest = Math.max(a.length, b.length);
  return longest ? 1 - levenshtein(a, b) / longest : 1;
};

/** Short words (<=3 letters) must match exactly; a one-letter slip in "no"/"hiv" is a different word, not a typo. */
const tokenSimilarity = (a: string, b: string): number => {
  if (a === b) return 1;
  if (a.length <= 3 || b.length <= 3) return 0;
  if (/\d/.test(a) || /\d/.test(b)) return 0;
  const [pa, pb] = [prefixOf(a), prefixOf(b)];
  if (pa && pb && pa !== pb) return 0;
  const [sa, sb] = [suffixOf(a), suffixOf(b)];
  if (sa && sb && sa !== sb) return 0;
  return similarity(a, b);
};

export type DiagnosisSuggestionTier = 'spelling' | 'likely' | 'possible' | 'none';

export type DiagnosisCandidate = {
  targetId: string;
  targetName: string;
  score: number;
  charSimilarity: number;
  tokenScore: number;
  tier: DiagnosisSuggestionTier;
  qualifierConflict: string[];
};

function compare(legacy: DiagnosisNameTokens, target: DiagnosisNameTokens) {
  const legacyKey = legacy.join('');
  const targetKey = target.join('');
  const charSimilarity = Math.max(
    similarity(legacyKey, targetKey),
    similarity([...legacy].sort().join(''), [...target].sort().join('')),
  );
  const used = new Set<number>();
  let matched = 0;
  let allTokensClose = legacy.length > 0 && legacy.length === target.length;
  for (const token of legacy) {
    let best = 0; let bestIndex = -1;
    target.forEach((candidate, index) => {
      if (used.has(index)) return;
      const s = tokenSimilarity(token, candidate);
      if (s > best) { best = s; bestIndex = index; }
    });
    if (best >= 0.8) { matched += best; used.add(bestIndex); } else allTokensClose = false;
  }
  const tokenScore = matched / Math.max(legacy.length, target.length, 1);
  // Qualifier words present on one side only (after allowing for typos) change the meaning.
  const qualifierConflict: string[] = [];
  const targetUnused = target.filter((_, index) => !used.has(index));
  const legacyUnmatched = legacy.filter(token => !target.some(candidate => tokenSimilarity(token, candidate) >= 0.8));
  for (const token of [...legacyUnmatched, ...targetUnused]) {
    // Single letters and numbers (B vs A, R vs L, type 1 vs 2) are meaning, never typos.
    if (QUALIFIER_WORDS.has(token) || token.length <= 2 || /\d/.test(token)) qualifierConflict.push(token);
  }
  // A legacy word with no counterpart at all (e.g. IUD vs implant) is a different thing, not a spelling slip.
  for (const token of legacyUnmatched) if (!qualifierConflict.includes(token)) qualifierConflict.push(token);
  return { charSimilarity, tokenScore, allTokensClose, qualifierConflict: [...new Set(qualifierConflict)] };
}

export function suggestDiagnosisMatches(
  legacyName: string,
  targets: Array<{ id: string; name: string }>,
  limit = 3,
): { candidates: DiagnosisCandidate[]; best: DiagnosisCandidate | null } {
  const legacy = diagnosisTokens(legacyName);
  if (!legacy.length) return { candidates: [], best: null };
  const scored = targets.map(target => {
    const parts = compare(legacy, diagnosisTokens(target.name));
    let score = 0.5 * parts.charSimilarity + 0.5 * parts.tokenScore;
    // "R/O malaria" still points at malaria: show it as a possible match (flagged), never as a safe one.
    const core = legacy.filter(token => !QUALIFIER_WORDS.has(token));
    const targetTokens = diagnosisTokens(target.name);
    if (core.length && core.length < legacy.length && core.every(token => targetTokens.some(candidate => tokenSimilarity(token, candidate) >= 0.8))) score = Math.max(score, 0.56);
    return { target, score, ...parts };
  }).sort((a, b) => b.score - a.score);

  const top = scored.slice(0, limit);
  const runnerUpScore = scored[1]?.score ?? 0;
  const candidates = top.map((entry, index): DiagnosisCandidate => {
    let tier: DiagnosisSuggestionTier = 'none';
    const conflict = entry.qualifierConflict.length > 0;
    if (entry.score >= 0.55) tier = 'possible';
    if (entry.score >= 0.75 && !conflict) tier = 'likely';
    const clearWinner = index === 0 && entry.score - runnerUpScore >= 0.05;
    if (!conflict && entry.allTokensClose && entry.charSimilarity >= 0.85 && (index > 0 ? false : clearWinner || runnerUpScore < 0.85)) tier = 'spelling';
    return {
      targetId: entry.target.id, targetName: entry.target.name,
      score: Math.round(entry.score * 1000) / 1000,
      charSimilarity: Math.round(entry.charSimilarity * 1000) / 1000,
      tokenScore: Math.round(entry.tokenScore * 1000) / 1000,
      tier, qualifierConflict: entry.qualifierConflict,
    };
  }).filter(candidate => candidate.tier !== 'none');
  return { candidates, best: candidates[0] ?? null };
}
