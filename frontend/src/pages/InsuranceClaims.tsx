import { formatDate } from '../utils/dateFormat';
// src/pages/InsuranceClaims.tsx - SPLIT COLUMNS + PAGINATION + SORT
import { getPatientName as resolvePatientName } from '../utils/patient';
// Fixes: group header colSpan was hard-coded (12/14) and drifted from real columns -> now computed.
// Table: Claim # | Patient | Folder # | Attendance # | Payer | Status | GDRG (tariff) | Medications (items) | Claim total (billed) | Submitted | Actions
// TOTALS LABELLING — the bug being fixed:
//   Example: GDRG GHS 3,507.29 + Medications GHS 1,859.99 = GHS 5,367.28, but Claim total was GHS 4,700.93.
//   Those three numbers are NOT a sum. GDRG is the NHIS tariff for the diagnosis package, Medications is
//   the sum of medication line items, and Claim total is claim.totalClaimAmount — the amount actually
//   billed to the payer (tariff rules / caps / adjustments applied upstream). Showing them side-by-side
//   as "GDRG / Medications / Total" made it look like the maths was wrong. So every total is now labelled
//   with WHAT it is (tariff / items / billed), and a note says the components do not sum to the billed total.
// Pagination: totalPages=Math.max(1,...) + safePage clamp (was: could strand on empty page).
// Sorting: click Claim total / Submitted to sort. Eligible worklist: now a table (one data point per column), not stacked divs.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useInsuranceStore } from '../store/insuranceStore';
import { useToast } from '../store/toastStore';
import { useAuthStore } from '../store/authStore';
import { confirmDialog } from '../context/ConfirmDialog';
import { Plus, FileText, Download, Eye, DollarSign, PlayCircle, Calendar, User, Activity, RefreshCw, Lock, Printer, ArrowUpDown, Trash2, Send } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import InsuranceTabs, { INSURANCE_FAMILIES, insuranceSectionPath, type InsuranceFamily } from '../components/InsuranceTabs';
import { Badge, cn, Button, Card, FilterSelect, INPUT, TD_MONO, PageHeader, Pagination, SearchInput, StatCard, statusTone, TABLE_SHELL, TD, TH, TH_ROW, TR } from '../components/ui';
import { PatientAvatar } from '../components/patients/PatientAvatar';
import { submitClaimToClaimIt, getClaimEligibleAttendances } from '../api';
const localDateInputValue = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const currentMonthStart = () => localDateInputValue(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
const currentLocalDate = () => localDateInputValue(new Date());

export default function InsuranceClaims({ family }: { family: InsuranceFamily }) {
  const familyMeta = INSURANCE_FAMILIES.find((f) => f.key === family) ?? INSURANCE_FAMILIES[0];
  const navigate = useNavigate(); const { success, error: toastError } = useToast(); const { hasRole } = useAuthStore();
  const canDeleteDraft = hasRole(['admin', 'accounts']);
  const canSendToClaimIt = family === 'nhis' && hasRole(['admin', 'accounts']);
  const { nhisClaims, getNHISClaims, generateNHISClaim, privateClaims, getPrivateInsuranceClaims, generatePrivateInsuranceClaim, corporateClaims, getCorporateClaims, generateCorporateClaim, finalizeClaim, deleteClaimDraft, downloadClaimXml, printClaim, isLoading: claimsLoading } = useInsuranceStore();
  // Visits ready for a claim load on their own, so they never hold up the claims table.
  const [eligibleAttendances, setEligibleAttendances] = useState<any[]>([]);
  const eligibleRequest = useRef(0);
  const [searchTerm, setSearchTerm] = useState('');
  const activeTab: InsuranceFamily = family; const [showPendingAttendances, setShowPendingAttendances] = useState(false);
  const [processingClaims, setProcessingClaims] = useState<Set<string>>(new Set()); const [startDate, setStartDate] = useState(currentMonthStart); const [endDate, setEndDate] = useState(currentLocalDate);
  const [currentPage, setCurrentPage] = useState(1); const [itemsPerPage, setItemsPerPage] = useState(50);
  const [sortKey, setSortKey] = useState<'total'|'submitted'>('submitted'); const [sortDir, setSortDir] = useState<'asc'|'desc'>('desc');
  const isLoading = claimsLoading;
  const currentClaims = activeTab === 'nhis' ? nhisClaims : activeTab === 'private' ? privateClaims : corporateClaims;
  const paymentModeForTab = activeTab === 'nhis' ? 'nhis' : activeTab === 'private' ? 'private_insurance' : 'corporate';
  const loadClaims = async () => {
    // This screen lists drafts only (finalized claims live in Claim Batches), so ask the server
    // for drafts instead of fetching every claim with its line items and discarding most of them.
    const filters: any = { page: 1, limit: 100, status: 'draft' }; if (startDate) filters.dateFrom = new Date(`${startDate}T00:00:00`).toISOString(); if (endDate) filters.dateTo = new Date(`${endDate}T23:59:59.999`).toISOString();
    try { if (activeTab === 'nhis') await getNHISClaims(filters); else if (activeTab === 'private') await getPrivateInsuranceClaims(filters); else await getCorporateClaims(filters); }
    catch (e: any) { toastError('Load failed', e?.response?.data?.message || e?.message || 'Could not fetch claims'); }
  };
  // Claim eligibility is based on when an attendance was closed, not when it was opened (inpatient
  // stays can start in a prior month), so this list is not date-filtered. The server returns only
  // closed visits for this payer that have no claim, in light rows.
  const loadEligible = async () => {
    const requestId = ++eligibleRequest.current;
    try {
      const res = await getClaimEligibleAttendances(activeTab);
      if (requestId === eligibleRequest.current) setEligibleAttendances(res.data);
    } catch { if (requestId === eligibleRequest.current) setEligibleAttendances([]); }
  };
  // Claims and eligible visits load in parallel; only the claims table waits on a spinner.
  const loadData = async () => { await Promise.all([loadClaims(), loadEligible()]); };
  useEffect(() => { loadClaims(); }, [activeTab, startDate, endDate]);
  useEffect(() => { setEligibleAttendances([]); loadEligible(); }, [activeTab]);
  const getPatientFullName = (p:any) => resolvePatientName(p);
  const currentStats = useMemo(()=>({ total: currentClaims.length, draft: currentClaims.filter((c:any)=>c.status==='draft').length, submitted: currentClaims.filter((c:any)=>c.status!=='draft').length, totalAmount: currentClaims.reduce((s:number,c:any)=>s+(c.totalClaimAmount||0),0), draftAmount: currentClaims.filter((c:any)=>c.status==='draft').reduce((s:number,c:any)=>s+(Number(c.totalClaimAmount)||0),0) }), [currentClaims]);
  const summarize = (claim:any)=>{ const items=Array.isArray(claim?.items)?claim.items:[]; const t=items.reduce((s:any,it:any)=>{ const a=Number(it?.lineTotal??it?.amount??it?.total??0)||0; const cat=String(it?.itemCategory??it?.category??'').toLowerCase(); const code=String(it?.code??'').toLowerCase(); if(cat==='service'||(!cat&&code.includes('service'))) s.services+=a; if(cat==='procedure') s.procedures+=a; if(cat==='investigation'||code.includes('lab')||code.includes('scan')) s.labs+=a; if(cat==='medicine'||cat==='medication'||code.includes('med')) s.medications+=a; if(cat==='gdrg'||code.includes('gdrg')||it?.gdrgTariff||it?.gdrgAmount) s.gdrg+=a||Number(it?.gdrgTariff?.nhiaTariff??it?.gdrgAmount??0); return s; },{services:0,procedures:0,labs:0,medications:0,gdrg:0}); const claimTotal=Number(claim?.totalClaimAmount??0)||(t.services+t.procedures+t.labs+t.medications+t.gdrg); if(activeTab==='nhis'){ const inferred=t.gdrg>0?t.gdrg:(claim?.principalGDRG||claim?.gdrgTariff?.nhiaTariff||claim?.gdrgAmount?Number(typeof claim.principalGDRG==='number'?claim.principalGDRG:claim.gdrgTariff?.nhiaTariff??claim.gdrgAmount??0):claimTotal>0&&t.medications>0?Math.max(claimTotal-t.medications,0):0); return {services:0,procedures:0,labs:0,medications:t.medications,gdrg:inferred,total:claimTotal||inferred+t.medications}; } return {...t,total:claimTotal}; };
  const filteredClaims = useMemo(()=>{ const q=searchTerm.toLowerCase(); const list=currentClaims.filter((claim:any)=>{ const mS=!q||claim.claimNumber?.toLowerCase().includes(q)||getPatientFullName(claim.patient).toLowerCase().includes(q)||claim.insuranceProvider?.name?.toLowerCase().includes(q)||claim.corporateAccount?.companyName?.toLowerCase().includes(q); const normalizedStatus=claim.status==='draft'?'draft':'finalized'; const mSt=normalizedStatus==='draft'; const attendanceDate=claim.Attendance?.dateTime||claim.attendance?.dateTime; let mD=true; if(startDate) mD=mD&&!!attendanceDate&&new Date(attendanceDate)>=new Date(`${startDate}T00:00:00`); if(endDate) mD=mD&&!!attendanceDate&&new Date(attendanceDate)<=new Date(`${endDate}T23:59:59.999`); return mS&&mSt&&mD; }); return [...list].sort((a:any,b:any)=>{ const av=sortKey==='total'?summarize(a).total:new Date(a.submissionDate||0).getTime(); const bv=sortKey==='total'?summarize(b).total:new Date(b.submissionDate||0).getTime(); return sortDir==='asc'?av-bv:bv-av; }); }, [currentClaims, searchTerm, startDate, endDate, sortKey, sortDir]);
  const totalPages = Math.max(1, Math.ceil(filteredClaims.length/itemsPerPage)); const safePage = Math.min(currentPage, totalPages);
  const paginatedClaims = filteredClaims.slice((safePage-1)*itemsPerPage, safePage*itemsPerPage);
  useEffect(()=>{ setCurrentPage(1); }, [searchTerm, activeTab, startDate, endDate]);
  const mark=(id:string)=>setProcessingClaims(p=>new Set(p).add(id)); const unmark=(id:string)=>setProcessingClaims(p=>{const n=new Set(p); n.delete(id); return n;});
  const handleGenerateClaim=async(id:string)=>{ try{ mark(id); if(activeTab==='nhis'){ await generateNHISClaim(id); success('NHIS Claim Generated','Claim draft created successfully'); } else if(activeTab==='private'){ await generatePrivateInsuranceClaim(id); success('Private Insurance Claim Generated','Claim draft created successfully'); } else { await generateCorporateClaim(id); success('Corporate Claim Generated','Claim created successfully'); } await loadData(); setShowPendingAttendances(false); } catch(e:any){ toastError('Generation failed', e?.response?.data?.message||e?.message||'Could not generate claim'); } finally{ unmark(id); } };
  const handleGenerateAllClaims = async () => {
    const eligible = [...eligibleAttendances].sort((a: any, b: any) => new Date(a.dateTime).getTime() - new Date(b.dateTime).getTime());
    if (!eligible.length) return;
    const confirmed = await confirmDialog({
      title: `Generate all ${eligible.length} ${familyMeta.label} claims?`,
      message: `This will create a separate draft claim for every eligible closed attendance (including absconded and deceased visits) assigned to this payer. Existing claims will not be duplicated. You can review each draft before finalizing.`,
      confirmText: `Generate all ${eligible.length}`,
      type: 'warning',
    });
    if (!confirmed) return;

    const ids = eligible.map((attendance: any) => attendance.id);
    setProcessingClaims((current) => new Set([...current, ...ids]));
    let nextIndex = 0;
    let generated = 0;
    const failures: Array<{ attendance: any; message: string }> = [];
    const generateOne = async (attendance: any) => {
      try {
        if (activeTab === 'nhis') await generateNHISClaim(attendance.id);
        else if (activeTab === 'private') await generatePrivateInsuranceClaim(attendance.id);
        else await generateCorporateClaim(attendance.id);
        generated += 1;
      } catch (e: any) {
        failures.push({
          attendance,
          message: e?.response?.data?.message || e?.message || 'Could not generate claim',
        });
      }
    };
    const worker = async () => {
      while (nextIndex < eligible.length) {
        const index = nextIndex++;
        await generateOne(eligible[index]);
      }
    };

    try {
      // Premier OPD benefits carry deferred amounts forward, so private claims must be
      // generated in attendance-date order rather than concurrently.
      const workerCount = activeTab === 'private' ? 1 : Math.min(5, eligible.length);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
      if (generated) success('Bulk claim generation complete', `${generated} ${familyMeta.label} draft claim${generated === 1 ? '' : 's'} created${failures.length ? `; ${failures.length} failed` : ''}.`);
      if (failures.length) {
        const preview = failures.slice(0, 3).map((item) => `${item.attendance.attendanceNumber || item.attendance.id}: ${item.message}`).join(' | ');
        toastError(`${failures.length} claim${failures.length === 1 ? '' : 's'} not generated`, preview + (failures.length > 3 ? ` | and ${failures.length - 3} more` : ''));
      }
      await loadData();
      setShowPendingAttendances(false);
    } finally {
      setProcessingClaims((current) => {
        const remaining = new Set(current);
        ids.forEach((id) => remaining.delete(id));
        return remaining;
      });
    }
  };
  const handleFinalizeClaim=async(id:string)=>{ try{ mark(id); await finalizeClaim(id); success('Claim finalized','Claim is now ready for submission'); await loadData(); navigate(insuranceSectionPath(family, 'batches')); } catch(e:any){ toastError('Finalize failed', e?.response?.data?.message||e?.message||'Could not finalize claim'); } finally{ unmark(id); } };
  const handleSendClaimToClaimIt = async (claim: any) => {
    try {
      mark(claim.id);
      const result = await submitClaimToClaimIt(claim.id);
      const title =
        result.outcome === 'passed' ? 'Sent to CLAIM-it'
        : result.outcome === 'warned' ? 'Accepted with warnings'
        : result.outcome === 'error' ? 'Rejected by CLAIM-it'
        : 'Outcome not confirmed';
      if (result.outcome === 'error' || result.outcome === 'unknown') toastError(title, result.message);
      else success(title, result.message);
      await loadData();
    } catch (e: any) {
      toastError('Not sent to CLAIM-it', e?.response?.data?.message || e?.message || 'The claim could not be sent to CLAIM-it.');
    } finally {
      unmark(claim.id);
    }
  };
  const handleDeleteClaim=async(claim:any)=>{ const confirmed=await confirmDialog({title:'Delete draft claim?',message:`Delete draft ${claim.claimNumber}? Its line items will also be deleted. Finalized or tracked claims cannot be deleted.`,confirmText:'Delete draft',type:'warning'}); if(!confirmed)return; try{mark(claim.id);await deleteClaimDraft(claim.id);success('Draft deleted',`${claim.claimNumber} was deleted`);await loadData();}catch(e:any){toastError('Delete failed',e?.response?.data?.message||e?.message||'Could not delete draft claim');}finally{unmark(claim.id);} };
  const handleDownloadXML=async(id:string)=>{ try{ mark(id); await downloadClaimXml(id); success('XML ready','Claim XML file is downloading'); } catch(e:any){ toastError('Download failed', e?.message||'Could not generate XML'); } finally{ unmark(id); } };
  const handlePrintClaim=async(id:string)=>{ try{ mark(id); await printClaim(id); success('Print ready','Claim data ready for printing'); } catch(e:any){ toastError('Print failed', e?.message||'Could not generate print format'); } finally{ unmark(id); } };
  const getDateFilterDisplay=()=> startDate&&endDate?`${formatDate(startDate)} - ${formatDate(endDate)}`:startDate?`From ${formatDate(startDate)}`:endDate?`Until ${formatDate(endDate)}`:'All Dates';
  const providerSubtotals = useMemo(() => {
    if (activeTab !== 'private') return [];
    const groups = new Map<string, { label: string; count: number; totals: { services: number; procedures: number; labs: number; medications: number; total: number } }>();
    filteredClaims.forEach((claim: any) => {
      const label = claim.insuranceProvider?.name || claim.InsuranceProvider?.name || 'Unassigned provider';
      const group = groups.get(label) ?? { label, count: 0, totals: { services: 0, procedures: 0, labs: 0, medications: 0, total: 0 } };
      const values = summarize(claim);
      group.count += 1;
      group.totals.services += values.services;
      group.totals.procedures += values.procedures;
      group.totals.labs += values.labs;
      group.totals.medications += values.medications;
      group.totals.total += values.total;
      groups.set(label, group);
    });
    return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [activeTab, filteredClaims]);
  const groupedClaims = useMemo(()=>{ const groups=new Map<string,any>(); paginatedClaims.forEach((claim:any)=>{ const k=activeTab==='nhis'?'NHIS':activeTab==='corporate'?(claim.corporateAccount?.companyName||'Unassigned corporate account'):(claim.insuranceProvider?.name||'Unassigned provider'); const cur=groups.get(k)??{label:k,claims:[],totals:{services:0,procedures:0,labs:0,medications:0,gdrg:0,total:0}}; const s=summarize(claim); cur.claims.push(claim); cur.totals.services+=activeTab==='nhis'?0:s.services; cur.totals.procedures+=activeTab==='nhis'?0:s.procedures; cur.totals.labs+=activeTab==='nhis'?0:s.labs; cur.totals.medications+=s.medications; cur.totals.gdrg+=activeTab==='nhis'?s.gdrg:0; cur.totals.total+=s.total; groups.set(k,cur); }); return [...groups.values()]; }, [activeTab, paginatedClaims]);
  // Columns: Claim | Patient | Folder | Attendance | Payer? | Status | 2-3 amount cols | Total | Approved | Paid | Submitted | Actions
  const columnCount = 4 + (activeTab==='nhis'?0:1) + 1 + (activeTab==='nhis'?2:4) + 3; // Claim,Patient,Folder,Attendance + Payer? + Status + breakdown cols + Claim total,Submitted,Actions
  const toggleSort=(k:'total'|'submitted')=>{ if(sortKey===k) setSortDir(d=>d==='asc'?'desc':'asc'); else { setSortKey(k); setSortDir('desc'); } };
  return (<div className="w-full min-w-0 max-w-full overflow-x-hidden space-y-4 p-3 sm:space-y-5 sm:p-4 lg:p-6 text-[var(--text-primary)]">
    <PageHeader title={`${familyMeta.label} claims`} subtitle="Prepare and review draft claims here. Finalized claims move to Claim Batches for monthly batching." meta={`${filteredClaims.length} draft claims • GHS ${currentStats.draftAmount.toFixed(2)} draft value • ${getDateFilterDisplay()}`} icon={familyMeta.icon} accent={familyMeta.accent} backTo="/dashboard" tabs={<InsuranceTabs family={family} section="claims" />} actions={<><Button variant="soft" accent="green" icon={Plus} onClick={()=>setShowPendingAttendances(v=>!v)}>New Claim ({eligibleAttendances.length})</Button><Button icon={RefreshCw} loading={isLoading} onClick={loadData}>Refresh</Button></>} />
    <div className="grid min-w-0 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-3"><StatCard label="Draft claims" value={currentStats.draft} accent="yellow" /><StatCard label="Draft value" size="money" value={`GHS ${currentStats.draftAmount.toFixed(2)}`} /><StatCard label="Visits ready for claims" value={eligibleAttendances.length} accent="green" /></div>
    {showPendingAttendances && eligibleAttendances.length>0 && (<Card title={`Eligible for ${familyMeta.label} claims (${eligibleAttendances.length})`} description="Closed visits (completed, discharged, referred, absconded or deceased) assigned to this payer that have no claim yet. NHIS outcomes are preloaded from the attendance." icon={PlayCircle} accent="green" padded={false}><div className="flex justify-end px-3 pt-3"><Button variant="soft" accent="green" icon={PlayCircle} disabled={eligibleAttendances.length === 0 || processingClaims.size > 0} loading={processingClaims.size > 0} onClick={handleGenerateAllClaims}>Generate all {eligibleAttendances.length} claims</Button></div><div className="overflow-x-auto"><table className="w-full text-sm"><thead className={TH_ROW}><tr><th className={TH}>Visit #</th><th className={TH}>Patient</th><th className={TH}>Date</th><th className={TH}>Type</th><th className={TH}>Attendance outcome</th><th className={TH}>Claim source</th><th className={cn(TH,'text-right')}>Actions</th></tr></thead><tbody>{eligibleAttendances.slice(0,5).map(att=>(<tr key={att.id} className={TR}><td className={TD_MONO}>{att.attendanceNumber}</td><td className={TD}><div className="flex items-center gap-2 min-w-0"><PatientAvatar imageUrl={att.patient?.imageUrl} name={getPatientFullName(att.patient)} size="sm" className="rounded-full bg-[var(--icon-cyan-bg)]" fallbackClassName="text-[var(--icon-cyan-text)]" /><span className="truncate hms-display-uppercase">{getPatientFullName(att.patient)}</span></div></td><td className={TD}>{formatDate(att.dateTime)}</td><td className={TD}>{att.attendanceType}</td><td className={TD}>{att.status==='expired'||att.Admission?.dischargeStatus==='expired'||att.clinicalOutcome==='deceased'?'Deceased':att.status==='absconded'?'Absconded':att.status==='referred'?'Referred':att.status==='discharged'?'Discharged':'Completed'}</td><td className={TD}>Attendance services</td><td className={cn(TD,'text-right')}><Button size="sm" variant="soft" accent="green" icon={Plus} loading={processingClaims.has(att.id)} onClick={()=>handleGenerateClaim(att.id)}>Generate claim</Button></td></tr>))}</tbody></table></div>{eligibleAttendances.length>5&&<p className="text-center text-sm text-[var(--text-secondary)] py-2">+{eligibleAttendances.length-5} more eligible attendances</p>}</Card>)}
    <Card><div className="flex flex-col sm:flex-row gap-3 items-center justify-between"><SearchInput className="w-full sm:max-w-sm" value={searchTerm} onChange={setSearchTerm} placeholder={activeTab==='corporate'?'Search by claim number, patient, or company…':'Search by claim number, patient, or provider…'} /><div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3"><div className="flex min-w-0 flex-wrap items-center gap-2"><input type="date" aria-label="Attendance date from" value={startDate} onChange={e=>setStartDate(e.target.value)} className={INPUT} /><span className="text-[var(--text-tertiary)] text-sm">to</span><input type="date" aria-label="Attendance date to" value={endDate} onChange={e=>setEndDate(e.target.value)} className={INPUT} /><Button size="sm" variant="soft" onClick={()=>{setStartDate(currentMonthStart());setEndDate(currentLocalDate());}}>This month</Button><Button size="sm" variant="soft" accent="cyan" onClick={()=>{const today=currentLocalDate();setStartDate(today);setEndDate(today);}}>Today</Button></div><FilterSelect aria-label="Rows per page" value={String(itemsPerPage)} onChange={v=>{setItemsPerPage(Number(v)); setCurrentPage(1);}} options={[{value:'10',label:'10 per page'},{value:'20',label:'20 per page'},{value:'50',label:'50 per page'}]} /></div></div></Card>
    {isLoading ? (<div className="space-y-3">{[1,2,3].map(i=>(<div key={i} className="bg-[var(--bg-card)] rounded-xl p-4 border border-[var(--border-color)] animate-pulse"><div className="h-4 bg-[var(--bg-main)] rounded w-1/4 mb-3"></div><div className="h-3 bg-[var(--bg-main)] rounded w-1/2 mb-2"></div><div className="h-3 bg-[var(--bg-main)] rounded w-2/3"></div></div>))}</div>) : filteredClaims.length===0 ? (<Card className="py-8 text-center"><FileText className="w-14 h-14 text-[var(--text-tertiary)] mx-auto mb-3" /><p className="text-[var(--text-secondary)]">No {familyMeta.label} draft claims found</p>{eligibleAttendances.length>0&&<p className="text-[var(--text-tertiary)] text-sm mt-1">{eligibleAttendances.length} closed visits ready for claims</p>}</Card>) : (<><div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] px-4 py-3"><div className={cn("grid min-w-0 gap-2 sm:gap-3", activeTab === 'nhis' ? "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4" : "grid-flow-col auto-cols-[minmax(180px,1fr)] overflow-x-auto pb-1")}>{activeTab==='nhis'?<><TotalsBlock label="GDRG (tariff)" hint="Tariff for the diagnosis package, all claims shown" value={`GHS ${filteredClaims.reduce((sum:number,c:any)=>sum+summarize(c).gdrg,0).toFixed(2)}`} /><TotalsBlock label="Medications (items)" hint="Sum of medication line items, all claims shown" value={`GHS ${filteredClaims.reduce((sum:number,c:any)=>sum+summarize(c).medications,0).toFixed(2)}`} /></>:<><TotalsBlock label="Consultations / services" hint="Sum of consultation and service line items, all claims shown" value={`GHS ${filteredClaims.reduce((sum:number,c:any)=>sum+summarize(c).services,0).toFixed(2)}`} /><TotalsBlock label="Procedures (items)" hint="Sum of procedure line items, all claims shown" value={`GHS ${filteredClaims.reduce((sum:number,c:any)=>sum+summarize(c).procedures,0).toFixed(2)}`} /><TotalsBlock label="Labs & imaging (items)" hint="Sum of laboratory and imaging line items, all claims shown" value={`GHS ${filteredClaims.reduce((sum:number,c:any)=>sum+summarize(c).labs,0).toFixed(2)}`} /><TotalsBlock label="Medications (items)" hint="Sum of medication line items, all claims shown" value={`GHS ${filteredClaims.reduce((sum:number,c:any)=>sum+summarize(c).medications,0).toFixed(2)}`} /></>}<TotalsBlock label="Claim total (billed)" hint="Amount actually billed to the payer, all claims shown" value={`GHS ${filteredClaims.reduce((sum:number,c:any)=>sum+summarize(c).total,0).toFixed(2)}`} strong /></div><p className="mt-2 text-xs text-[var(--text-secondary)]"></p></div><div className={cn(TABLE_SHELL, "w-full min-w-0 max-w-full overflow-hidden")}><div className="w-full min-w-0 max-w-full overflow-x-auto overscroll-x-contain"><table className={cn("w-full", activeTab === 'nhis' ? "min-w-[1180px] text-sm" : "table-fixed min-w-0 text-[11px] [&_th]:!px-2 [&_th]:!py-2 [&_td]:!px-2 [&_td]:!py-2 [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap")}><colgroup>{activeTab !== 'nhis' && <>{['8%','12%','6%','7%','9%','6%','7%','7%','7%','7%','8%','7%','9%'].map((width,index)=><col key={index} style={{width}} />)}</>}</colgroup><thead className={TH_ROW}><tr>{/* Short labels wrap cleanly in the narrow private/corporate columns; title keeps the full meaning accessible. */}<th title="Claim number" className={cn(TH, activeTab!=='nhis' && '!whitespace-normal !text-[10px] !leading-tight')}>Claim #</th><th title="Patient name" className={cn(TH, activeTab!=='nhis' && '!whitespace-normal !text-[10px] !leading-tight')}>Patient</th><th title="Patient folder number" className={cn(TH, activeTab!=='nhis' && '!whitespace-normal !text-[10px] !leading-tight')}>Folder #</th><th title="Attendance number" className={cn(TH, activeTab!=='nhis' && '!whitespace-normal !text-[10px] !leading-tight')}>Visit #</th>{activeTab!=='nhis'&&<th title={activeTab==='corporate'?'Corporate account':'Insurance provider'} className={cn(TH,'!whitespace-normal !text-[10px] !leading-tight')}>{activeTab==='corporate'?'Company':'Provider'}</th>}<th title="Claim status" className={cn(TH, activeTab!=='nhis' && '!whitespace-normal !text-[10px] !leading-tight')}>Status</th>{activeTab==='nhis'?<><th className={cn(TH,'text-right')}>GDRG (tariff)</th><th className={cn(TH,'text-right')}>Medications (items)</th></>:<><th title="Services and consultations" className={cn(TH,'text-right !whitespace-normal !text-[10px] !leading-tight')}>Services</th><th title="Procedures" className={cn(TH,'text-right !whitespace-normal !text-[10px] !leading-tight')}>Procedures</th><th title="Laboratory and imaging investigations" className={cn(TH,'text-right !whitespace-normal !text-[10px] !leading-tight')}>Labs &amp; imaging</th><th title="Medications" className={cn(TH,'text-right !whitespace-normal !text-[10px] !leading-tight')}>Meds</th></>}<th title="Total amount billed to the payer" className={cn(TH,'text-right !whitespace-normal !text-[10px] !leading-tight')}><button className="inline-flex items-center gap-1" onClick={()=>toggleSort('total')}>Claim total <ArrowUpDown className="w-3 h-3 shrink-0" /></button></th><th title="Date submitted to the insurer" className={cn(TH, activeTab!=='nhis' && '!whitespace-normal !text-[10px] !leading-tight')}><button className="inline-flex items-center gap-1" onClick={()=>toggleSort('submitted')}>Submitted <ArrowUpDown className="w-3 h-3 shrink-0" /></button></th><th className={cn(TH,'text-center !whitespace-normal !text-[10px] !leading-tight')}>Actions</th></tr></thead><tbody>{groupedClaims.map((group:any)=>(<Fragment key={group.label}><tr className="bg-[var(--bg-main)]"><td colSpan={columnCount} className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">{group.label} <span className="normal-case font-normal">— {group.claims.length} claim{group.claims.length === 1 ? '' : 's'}</span></td></tr>{group.claims.map((claim:any)=>{ const it=summarize(claim); return (<tr key={claim.id} className={TR}><td className={TD_MONO}>{claim.claimNumber}</td><td className={TD}><div className="flex items-center gap-2 min-w-0"><PatientAvatar imageUrl={claim.patient?.imageUrl || claim.Patient?.imageUrl} name={getPatientFullName(claim.patient || claim.Patient)} size="sm" className="rounded-full bg-[var(--icon-cyan-bg)]" fallbackClassName="text-[var(--icon-cyan-text)]" /><span className="truncate hms-display-uppercase">{getPatientFullName(claim.patient || claim.Patient)}</span></div></td><td className={TD_MONO}>{claim.Patient?.folderNumber||claim.patient?.folderNumber||'—'}</td><td className={TD_MONO}>{claim.Attendance?.attendanceNumber||claim.attendance?.attendanceNumber||'—'}</td>{activeTab!=='nhis'&&<td className={TD}>{activeTab==='corporate'?claim.corporateAccount?.companyName||'—':claim.insuranceProvider?.name||'—'}</td>}<td className={TD}><Badge tone={statusTone(claim.status==='draft'?'draft':'finalized')} dot size="sm">{claim.status==='draft'?'Draft':'Finalized'}</Badge></td>{activeTab==='nhis'?<><td className={cn(TD,'text-right')} title="GDRG tariff for this claim — not added to Medications to make the Claim total">GHS {it.gdrg.toFixed(2)}</td><td className={cn(TD,'text-right')} title="Sum of medication line items on this claim">GHS {it.medications.toFixed(2)}</td></>:<><td className={cn(TD,'text-right')}>GHS {it.services.toFixed(2)}</td><td className={cn(TD,'text-right')}>GHS {it.procedures.toFixed(2)}</td><td className={cn(TD,'text-right')}>GHS {it.labs.toFixed(2)}</td><td className={cn(TD,'text-right')} title="Sum of medication line items on this claim">GHS {it.medications.toFixed(2)}</td></>}<td className={cn(TD,'text-right font-medium')} title="Amount billed to the payer (claim.totalClaimAmount) — components do not sum to this">GHS {it.total.toFixed(2)}</td><td className={TD}>{claim.submissionDate?formatDate(claim.submissionDate):'—'}</td><td className={TD}><div className="flex min-w-[144px] items-center justify-center gap-1">{claim.status==='finalized'&&<>{canSendToClaimIt&&<Button size="sm" variant="ghost" iconOnly icon={Send} title="Send to CLAIM-it" className="text-[var(--icon-green-text)]" disabled={processingClaims.has(claim.id)} onClick={()=>handleSendClaimToClaimIt(claim)} />}<Button size="sm" variant="ghost" iconOnly icon={Download} title="Download XML" disabled={processingClaims.has(claim.id)} onClick={()=>handleDownloadXML(claim.id)} /><Button size="sm" variant="ghost" iconOnly icon={Printer} title="Print claim" disabled={processingClaims.has(claim.id)} onClick={()=>handlePrintClaim(claim.id)} /></>}<Button size="sm" variant="ghost" iconOnly icon={Eye} title={claim.status==='draft'?'Edit claim':'View claim'} onClick={()=>navigate(`/dashboard/insurance/claims/${claim.id}/edit`)} />{claim.status==='draft'&&<Button size="sm" variant="ghost" iconOnly icon={Lock} title="Finalize claim" className="text-[var(--icon-purple-text)]" disabled={processingClaims.has(claim.id)} onClick={()=>handleFinalizeClaim(claim.id)} />}{claim.status==='draft'&&canDeleteDraft&&<Button size="sm" variant="ghost" iconOnly icon={Trash2} title="Delete draft claim" className="text-[var(--icon-red-text)]" disabled={processingClaims.has(claim.id)} onClick={()=>handleDeleteClaim(claim)} />}</div></td></tr>); })}</Fragment>))}</tbody><tfoot>
  {activeTab === 'private' && providerSubtotals.map((provider) => (
    <tr key={provider.label} className="border-t border-[var(--border-color)] bg-[var(--bg-main)]">
      <td className={cn(TD, 'font-semibold')} colSpan={6}>{provider.label} subtotal <span className="ml-1 text-xs font-normal text-[var(--text-tertiary)]">({provider.count} claim{provider.count === 1 ? '' : 's'})</span></td>
      <td className={cn(TD, 'text-right')}>GHS {provider.totals.services.toFixed(2)}</td>
      <td className={cn(TD, 'text-right')}>GHS {provider.totals.procedures.toFixed(2)}</td>
      <td className={cn(TD, 'text-right')}>GHS {provider.totals.labs.toFixed(2)}</td>
      <td className={cn(TD, 'text-right')}>GHS {provider.totals.medications.toFixed(2)}</td>
      <td className={cn(TD, 'text-right font-semibold')}>GHS {provider.totals.total.toFixed(2)}</td>
      <td className={TD} colSpan={2}></td>
    </tr>
  ))}
  <tr className="border-t-2 border-[var(--border-color)] bg-[var(--bg-main)] font-medium">
    <td className={TD} colSpan={activeTab==='nhis'?5:6}>Grand total — all {filteredClaims.length} filtered claims</td>
    {activeTab==='nhis'?<><td className={cn(TD,'text-right')}><span className="block text-[11px] font-normal text-[var(--text-tertiary)]">GDRG (tariff)</span>GHS {filteredClaims.reduce((sum:number,c:any)=>sum+summarize(c).gdrg,0).toFixed(2)}</td><td className={cn(TD,'text-right')}><span className="block text-[11px] font-normal text-[var(--text-tertiary)]">Medications (items)</span>GHS {filteredClaims.reduce((sum:number,c:any)=>sum+summarize(c).medications,0).toFixed(2)}</td></>:<><td className={cn(TD,'text-right')}><span className="block text-[11px] font-normal text-[var(--text-tertiary)]">Services (items)</span>GHS {filteredClaims.reduce((sum:number,c:any)=>sum+summarize(c).services,0).toFixed(2)}</td><td className={cn(TD,'text-right')}><span className="block text-[11px] font-normal text-[var(--text-tertiary)]">Procedures (items)</span>GHS {filteredClaims.reduce((sum:number,c:any)=>sum+summarize(c).procedures,0).toFixed(2)}</td><td className={cn(TD,'text-right')}><span className="block text-[11px] font-normal text-[var(--text-tertiary)]">Labs & imaging (items)</span>GHS {filteredClaims.reduce((sum:number,c:any)=>sum+summarize(c).labs,0).toFixed(2)}</td><td className={cn(TD,'text-right')}><span className="block text-[11px] font-normal text-[var(--text-tertiary)]">Medications (items)</span>GHS {filteredClaims.reduce((sum:number,c:any)=>sum+summarize(c).medications,0).toFixed(2)}</td></>}
    <td className={cn(TD,'text-right font-bold')}><span className="block text-[11px] font-normal text-[var(--text-tertiary)]">Claim total (billed)</span>GHS {filteredClaims.reduce((sum:number,c:any)=>sum+summarize(c).total,0).toFixed(2)}</td>
    <td className={TD} colSpan={2}></td>
  </tr>
</tfoot></table></div></div><Pagination page={safePage} totalPages={totalPages} itemsPerPage={itemsPerPage} totalItems={filteredClaims.length} noun="claims" onChange={(p)=>setCurrentPage(Math.max(1,Math.min(p,totalPages)))} /></>)}
  </div>);
}

// Totals bar block: label, amount, and hint stay grouped inside each KPI card.
// Private and corporate KPI cards stay in one horizontal row; narrow screens scroll horizontally.
function TotalsBlock({ label, hint, value, strong }: { label: string; hint: string; value: string; strong?: boolean }) {
  return (
    <div className="min-w-0 w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] px-3 py-2">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">{label}</p>
      <p className={strong ? 'mt-0.5 text-lg font-bold text-[var(--text-primary)]' : 'mt-0.5 text-lg font-semibold text-[var(--text-primary)]'}>{value}</p>
      <p className="text-[11px] text-[var(--text-tertiary)]">{hint}</p>
    </div>
  );
}
