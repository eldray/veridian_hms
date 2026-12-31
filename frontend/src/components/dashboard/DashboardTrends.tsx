// Visit and collection trends as charts: daily visits (stacked), daily collections, and mix donuts.
import { useEffect, useMemo, useState } from 'react';
import { Activity, Banknote, CalendarClock, FlaskConical, Pill, ScanLine, TrendingUp, Users } from 'lucide-react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { getDashboardTrends, type DashboardTrendsResponse, type DashboardTrendView } from '../../api';

const RANGES = [7, 14, 30, 90] as const;
const money = (n: number) => `GHS ${n.toLocaleString('en-GB', { maximumFractionDigits: 0 })}`;
const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const LABELS: Record<string, string> = {
  cash: 'Cash', nhis: 'NHIS', private_insurance: 'Private insurance', corporate: 'Corporate',
  mobile_money: 'Mobile money', card: 'Card', bank_transfer: 'Bank transfer', cheque: 'Cheque',
};
const MIX_COLORS = ['var(--icon-cyan-text)', 'var(--icon-green-text)', 'var(--icon-purple-text)', 'var(--icon-orange-text)', 'var(--icon-yellow-text)'];
const tooltipStyle = { background: 'var(--bg-card)', borderColor: 'var(--border-color)', borderRadius: 10, color: 'var(--text-primary)', fontSize: 12 };
const axisTick = { fill: 'var(--text-tertiary)', fontSize: 10 };

function Tile({ icon: Icon, label, value, hint, color }: { icon: any; label: string; value: string; hint?: string; color: string }) {
  return (
    <div className="rounded-xl border p-2.5 min-w-0" style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)' }}>
      <div className="flex items-center gap-2 mb-1">
        <Icon className="w-4 h-4 flex-shrink-0" style={{ color }} aria-hidden="true" />
        <span className="text-[11px] font-medium truncate" style={{ color: 'var(--text-secondary)' }}>{label}</span>
      </div>
      <p className="text-xl font-bold leading-tight" style={{ color: 'var(--text-primary)' }}>{value}</p>
      {hint && <p className="text-[10px] mt-0.5 truncate" style={{ color: 'var(--text-tertiary)' }}>{hint}</p>}
    </div>
  );
}

function ChartCard({ title, subtitle, children, empty }: { title: string; subtitle: string; children: React.ReactNode; empty?: string | null }) {
  return (
    <div className="rounded-xl border p-2.5 min-w-0" style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)' }}>
      <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>{title}</p>
      <p className="text-[10px] mb-2" style={{ color: 'var(--text-tertiary)' }}>{subtitle}</p>
      {empty ? <div className="flex items-center justify-center text-xs h-[190px]" style={{ color: 'var(--text-tertiary)' }}>{empty}</div> : children}
    </div>
  );
}

function Donut({ data, label, format }: { data: Array<{ name: string; value: number }>; label: string; format?: (n: number) => string }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  return (
    <div className="flex items-center gap-3" role="img" aria-label={label}>
      <div className="relative flex-shrink-0" style={{ width: 150, height: 150 }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius={46} outerRadius={70} paddingAngle={2} stroke="none">
              {data.map((_, i) => <Cell key={i} fill={MIX_COLORS[i % MIX_COLORS.length]} />)}
            </Pie>
            <Tooltip contentStyle={tooltipStyle} formatter={(v: any, n: any) => [Number(v).toLocaleString(), n]} />
          </PieChart>
        </ResponsiveContainer>
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <span className="text-xs font-bold text-center px-2" style={{ color: 'var(--text-primary)' }}>{format ? format(total) : total.toLocaleString()}</span>
        </div>
      </div>
      <ul className="space-y-1.5 min-w-0 text-xs">
        {data.map((d, i) => (
          <li key={d.name} className="flex items-center gap-2 min-w-0">
            <span className="w-2.5 h-2.5 rounded-sm flex-shrink-0" style={{ background: MIX_COLORS[i % MIX_COLORS.length] }} />
            <span className="truncate" style={{ color: 'var(--text-secondary)' }}>{d.name}</span>
            <span className="ml-auto pl-2 font-semibold" style={{ color: 'var(--text-primary)' }}>{total ? Math.round((d.value / total) * 100) : 0}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DashboardTrends() {
  const [days, setDays] = useState<(typeof RANGES)[number]>(14);
  const [data, setData] = useState<DashboardTrendsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const end = new Date();
    const start = new Date(end.getTime() - (days - 1) * 86400000);
    const ymd = (d: Date) => d.toISOString().slice(0, 10);
    setLoading(true); setFailed(false);
    getDashboardTrends({ startDate: ymd(start), endDate: ymd(end) })
      .then(res => { if (active) setData(res); })
      .catch(() => { if (active) setFailed(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [days]);

  const series = useMemo(() => (data?.days ?? []).map(d => ({ ...d, label: shortDate(d.date) })), [data]);
  const views = data?.views ?? [];
  const has = (v: DashboardTrendView) => views.includes(v);
  const t = data?.totals;
  const hasVisits = (t?.attendances ?? 0) > 0;
  const mode = (data?.byPaymentMode ?? []).map(m => ({ name: LABELS[m.mode] ?? m.mode, value: m.count })).filter(m => m.value > 0);
  const methods = (data?.collectionsByMethod ?? []).map(m => ({ name: LABELS[m.method] ?? m.method, value: m.amount })).filter(m => m.value > 0);
  const showVisits = has('visits'); const showCollections = has('collections');
  const showLab = has('lab'); const showScans = has('scans'); const showDispensing = has('dispensing');

  // A role with no permitted charts sees no Trends section at all.
  if (!loading && !failed && !views.length) return null;

  const grouped = (title: string, subtitle: string, a: keyof DashboardTrendsResponse['days'][number], b: keyof DashboardTrendsResponse['days'][number], total: number | null | undefined, aName: string, bName: string) => (
    <ChartCard title={title} subtitle={subtitle} empty={loading ? 'Loading…' : (total ?? 0) > 0 ? null : 'Nothing in this period'}>
      <div style={{ width: '100%', height: 190 }} role="img" aria-label={title}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={series} margin={{ top: 4, right: 8, bottom: 0, left: -18 }}>
            <CartesianGrid vertical={false} stroke="var(--border-color)" />
            <XAxis dataKey="label" tick={axisTick} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={24} />
            <YAxis tick={axisTick} axisLine={false} tickLine={false} allowDecimals={false} />
            <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'var(--bg-main)' }} />
            <Bar dataKey={a as string} name={aName} fill="var(--icon-cyan-text)" radius={[4, 4, 0, 0]} maxBarSize={14} />
            <Bar dataKey={b as string} name={bName} fill="var(--icon-green-text)" radius={[4, 4, 0, 0]} maxBarSize={14} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );

  return (
    <section className="flex flex-col gap-3" aria-label="Trends">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-4 h-4" style={{ color: 'var(--icon-cyan-text)' }} aria-hidden="true" />
          <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Trends</h2>
        </div>
        <div className="inline-flex rounded-lg border overflow-hidden" style={{ borderColor: 'var(--border-color)' }} role="group" aria-label="Trend period">
          {RANGES.map(r => (
            <button key={r} type="button" onClick={() => setDays(r)} aria-pressed={days === r}
              className="px-3 py-1 text-xs font-medium"
              style={{ background: days === r ? 'var(--icon-cyan-bg)' : 'var(--bg-card)', color: days === r ? 'var(--icon-cyan-text)' : 'var(--text-secondary)' }}>
              {r}d
            </button>
          ))}
        </div>
      </div>

      {failed ? (
        <p className="text-xs rounded-xl border p-3" style={{ color: 'var(--text-tertiary)', borderColor: 'var(--border-color)', background: 'var(--bg-card)' }}>Trends could not be loaded. Pick a period again to retry.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            {showVisits && <Tile icon={Users} label={`Visits, last ${days} days`} value={loading ? '…' : (t?.attendances ?? 0).toLocaleString()} color="var(--icon-cyan-text)" />}
            {showVisits && <Tile icon={Activity} label="Average per day" value={loading ? '…' : String(t?.averagePerDay ?? 0)} color="var(--icon-green-text)" />}
            {showVisits && <Tile icon={CalendarClock} label="Busiest day" value={loading || !t?.busiestDay ? '—' : `${t.busiestDay.total} visits`} hint={t?.busiestDay ? shortDate(t.busiestDay.date) : undefined} color="var(--icon-orange-text)" />}
            {showCollections && <Tile icon={Banknote} label={`Collections, last ${days} days`} value={loading ? '…' : money(t?.collections ?? 0)} color="var(--icon-purple-text)" />}
            {showLab && <Tile icon={FlaskConical} label="Lab tests requested" value={loading ? '…' : (t?.labRequested ?? 0).toLocaleString()} hint={loading ? undefined : `${(t?.labCompleted ?? 0).toLocaleString()} completed`} color="var(--icon-purple-text)" />}
            {showScans && <Tile icon={ScanLine} label="Scans requested" value={loading ? '…' : (t?.scansRequested ?? 0).toLocaleString()} hint={loading ? undefined : `${(t?.scansCompleted ?? 0).toLocaleString()} completed`} color="var(--icon-cyan-text)" />}
            {showDispensing && <Tile icon={Pill} label="Medicines dispensed" value={loading ? '…' : (t?.dispensed ?? 0).toLocaleString()} color="var(--icon-yellow-text)" />}
          </div>

          <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-2 xl:[&>*:last-child:nth-child(odd)]:col-span-2">
            {showVisits && (
              <ChartCard title="Visits per day" subtitle="General, maternal and emergency" empty={loading ? 'Loading…' : hasVisits ? null : 'No visits in this period'}>
                <div style={{ width: '100%', height: 190 }} role="img" aria-label="Visits per day, stacked by visit type">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={series} margin={{ top: 4, right: 8, bottom: 0, left: -18 }}>
                      <CartesianGrid vertical={false} stroke="var(--border-color)" />
                      <XAxis dataKey="label" tick={axisTick} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={24} />
                      <YAxis tick={axisTick} axisLine={false} tickLine={false} allowDecimals={false} />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Area type="monotone" dataKey="general" name="General" stackId="v" stroke="var(--icon-cyan-text)" fill="var(--icon-cyan-text)" fillOpacity={0.35} />
                      <Area type="monotone" dataKey="maternal" name="Maternal" stackId="v" stroke="var(--icon-purple-text)" fill="var(--icon-purple-text)" fillOpacity={0.35} />
                      <Area type="monotone" dataKey="emergency" name="Emergency" stackId="v" stroke="var(--icon-red-text)" fill="var(--icon-red-text)" fillOpacity={0.35} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </ChartCard>
            )}
            {showCollections && (
              <ChartCard title="Collections per day" subtitle="Payments received, voided payments excluded" empty={loading ? 'Loading…' : (t?.collections ?? 0) > 0 ? null : 'No collections in this period'}>
                <div style={{ width: '100%', height: 190 }} role="img" aria-label="Collections per day">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={series} margin={{ top: 4, right: 8, bottom: 0, left: -8 }}>
                      <CartesianGrid vertical={false} stroke="var(--border-color)" />
                      <XAxis dataKey="label" tick={axisTick} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={24} />
                      <YAxis tick={axisTick} axisLine={false} tickLine={false} tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
                      <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'var(--bg-main)' }} formatter={(v: any) => [money(Number(v)), 'Collected']} />
                      <Bar dataKey="collections" fill="var(--icon-green-text)" radius={[4, 4, 0, 0]} maxBarSize={22} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </ChartCard>
            )}
            {showLab && grouped('Lab tests per day', 'Requested and completed', 'labRequested', 'labCompleted', t?.labRequested, 'Requested', 'Completed')}
            {showScans && grouped('Scans per day', 'Requested and completed', 'scansRequested', 'scansCompleted', t?.scansRequested, 'Requested', 'Completed')}
            {showDispensing && (
              <ChartCard title="Medicines dispensed per day" subtitle="Items handed out, cancelled excluded" empty={loading ? 'Loading…' : (t?.dispensed ?? 0) > 0 ? null : 'Nothing dispensed in this period'}>
                <div style={{ width: '100%', height: 190 }} role="img" aria-label="Medicines dispensed per day">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={series} margin={{ top: 4, right: 8, bottom: 0, left: -18 }}>
                      <CartesianGrid vertical={false} stroke="var(--border-color)" />
                      <XAxis dataKey="label" tick={axisTick} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={24} />
                      <YAxis tick={axisTick} axisLine={false} tickLine={false} allowDecimals={false} />
                      <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'var(--bg-main)' }} />
                      <Bar dataKey="dispensed" name="Dispensed" fill="var(--icon-yellow-text)" radius={[4, 4, 0, 0]} maxBarSize={22} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </ChartCard>
            )}
            {(showVisits || showCollections) && (
              <ChartCard title="Payment mix" subtitle={`Last ${days} days`} empty={loading ? 'Loading…' : (showVisits && mode.length) || (showCollections && methods.length) ? null : 'Nothing in this period'}>
                <div className={`grid grid-cols-1 gap-4 ${showVisits && showCollections ? 'sm:grid-cols-2' : ''}`}>
                  {showVisits && (
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold mb-2" style={{ color: 'var(--text-secondary)' }}>Visits by payment mode</p>
                      {mode.length ? <Donut data={mode} label="Visits by payment mode" /> : <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>No visits in this period</p>}
                    </div>
                  )}
                  {showCollections && (
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold mb-2" style={{ color: 'var(--text-secondary)' }}>Collections by method</p>
                      {methods.length ? <Donut data={methods} label="Collections by payment method" format={money} /> : <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>No collections in this period</p>}
                    </div>
                  )}
                </div>
              </ChartCard>
            )}
          </div>
        </>
      )}
    </section>
  );
}
