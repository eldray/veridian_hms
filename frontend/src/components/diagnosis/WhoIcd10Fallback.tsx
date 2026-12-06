// Shared "More from the full WHO ICD-10 list" results block for diagnosis pickers.
// Picking a code asks the server for (or creates) the Diagnosis row, then hands it to onPick.
import { useEffect, useState } from 'react';
import { searchWhoIcd10, adoptWhoIcd10, type WhoIcd10Hit } from '../../api';
import { useToast } from '../../store/toastStore';
import { describeApiError, describeApiErrorTitle } from '../../utils/apiError';

interface Props {
  term: string;
  /** Codes already listed above in the curated results. */
  hideCodes?: Set<string>;
  onPick: (diagnosis: any) => void;
}

export default function WhoIcd10Fallback({ term, hideCodes, onPick }: Props) {
  const [hits, setHits] = useState<WhoIcd10Hit[]>([]);
  const [loading, setLoading] = useState(false);
  const [adopting, setAdopting] = useState<string | null>(null);
  const { error } = useToast();
  const q = term.trim();

  useEffect(() => {
    if (q.length < 2) { setHits([]); return; }
    let cancelled = false;
    const t = setTimeout(() => {
      setLoading(true);
      searchWhoIcd10(q, 20)
        .then(r => { if (!cancelled) setHits(r); })
        .catch(() => { if (!cancelled) setHits([]); })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q]);

  const shown = hits.filter(h => !hideCodes?.has(h.code) || !h.inCuratedList);
  if (q.length < 2 || (!loading && shown.length === 0)) return null;

  const pick = async (h: WhoIcd10Hit) => {
    if (adopting) return;
    setAdopting(h.code);
    try { onPick(await adoptWhoIcd10(h.code)); }
    catch (err: any) { error(describeApiErrorTitle(err, 'Could not use this code'), describeApiError(err, 'The WHO ICD-10 code could not be added.')); }
    finally { setAdopting(null); }
  };

  return (
    <div className="mt-2">
      <p className="px-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)]">More from the full WHO ICD-10 list</p>
      {loading && shown.length === 0 && <p className="px-1 text-[11px] text-[var(--text-tertiary)]">Searching…</p>}
      <div className="space-y-1">
        {shown.map(h => (
          <button key={h.code} type="button" onClick={() => pick(h)} disabled={!!adopting}
            className="w-full text-left p-3 rounded-lg border border-dashed border-[var(--border-color)] hover:bg-[var(--bg-main)] disabled:opacity-60">
            <div className="font-semibold text-base whitespace-normal break-words text-[var(--text-primary)]">{h.name}</div>
            <div className="text-xs text-[var(--text-secondary)]">
              ICD-10: {h.code}
              <span className="ml-2 rounded-full bg-[var(--icon-yellow-bg)] px-1.5 py-0.5 text-[9px] font-semibold text-[var(--icon-yellow-text)]">
                {adopting === h.code ? 'Adding…' : 'Not in curated list'}
              </span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
