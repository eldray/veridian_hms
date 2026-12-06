import { RULES } from './rules';
import { buildCase } from './model';
import { ClaimInput, Finding, RuleDef, Severity } from './types';

const ORDER: Record<Severity, number> = { high: 0, med: 1, low: 2 };

export interface RunOptions { only?: string[]; skip?: string[]; rules?: RuleDef[] }

/** Runs the clinical rules over one claim / attendance and returns findings, most severe first. */
export function runClinicalRules(input: ClaimInput, opts: RunOptions = {}): Finding[] {
  const c = buildCase(input);
  const out: Finding[] = [];
  for (const rule of opts.rules ?? RULES) {
    if (opts.only && !opts.only.includes(rule.id)) continue;
    if (opts.skip?.includes(rule.id)) continue;
    try {
      rule.run(c, (severity, message, advice, extra) => {
        out.push({ ruleId: rule.id, category: rule.category, severity, message, advice, lines: extra?.lines });
      });
    } catch {
      // One faulty rule must never block clinical work: skip it.
    }
  }
  return out.sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
}

export { RULES };
