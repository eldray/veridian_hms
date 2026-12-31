import { formatDate, formatDateTime } from '../utils/dateFormat';
import { formatPrescriptionDisplay } from '../utils/prescriptionDisplay';
import { useSmartBack } from '../utils/useSmartBack';
// src/pages/StockManagement.tsx - SPLIT COLUMNS + NICER
// List view: one data point per column (was: Item / Category / Dept+Hospital stacked / Reorder / Cost / Actions).
// Pagination: totalPages never 0, safePage clamps, filters/search reset to page 1 (was: could strand on empty page).
// No hard-coded colors: view toggle uses var(--*) tokens (was text-white).
// All handlers, modals, allocation/transaction logic and store calls preserved.
import { useEffect, useMemo, useState } from 'react';
import { confirmDialog } from '../context/ConfirmDialog';
import { useStockStore } from '../store/stockStore';
import { useDepartmentStore } from '../store/departmentStore';
import { useAuthStore } from '../store/authStore';
import { useToast } from '../store/toastStore';
import { Plus, Package, AlertTriangle, Edit, Trash2, RefreshCw, FileText, ClipboardList, History, TrendingUp, Grid, List, X, Warehouse } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { disposeAllStock, getStockItemMedicationHistory } from '../api';
import { Badge, Button, Card, cn, FilterSelect, INPUT, LinkButton, PageHeader, Pagination, SearchInput, SELECT, StatCard, TABLE_SHELL, TD, TD_MONO, TD_MUTED, TH, TH_ROW, TR } from '../components/ui';
import type { BadgeTone } from '../components/ui';

type StockItem = ReturnType<typeof useStockStore.getState>['stockItems'][number];
const titleCase = (s: any) => String(s ?? '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (x) => x.toUpperCase()).trim();
const fmtDate = (d?: string | null) => d ? formatDate(d) : '—';
const currentMonthHistoryRange = () => { const now = new Date(); const year = now.getFullYear(); const month = String(now.getMonth() + 1).padStart(2, '0'); const day = String(now.getDate()).padStart(2, '0'); return { startDate: `${year}-${month}-01`, endDate: `${year}-${month}-${day}` }; };

export default function StockManagement() {
  const goBack = useSmartBack('/dashboard');
  const { stockItems, transactions, getStockItems, createStockItem, updateStockItem, deleteStockItem, createStockTransaction, allocateStockToDepartment, getLowStockItems, getStockItemTransactionHistory, isLoading } = useStockStore();
  const { user, hasRole } = useAuthStore();
  const { departments, getDepartments } = useDepartmentStore();
  const { success, error: toastError } = useToast();
  const navigate = useNavigate();
  const [searchTerm, setSearchTerm] = useState('');
  const [filterCategory, setFilterCategory] = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');
  const [showForm, setShowForm] = useState(false);
  const [showTransactionForm, setShowTransactionForm] = useState(false);
  const [showAllocationForm, setShowAllocationForm] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showBulkDisposeForm, setShowBulkDisposeForm] = useState(false);
  const [bulkDisposeReason, setBulkDisposeReason] = useState('');
  const [bulkDisposeConfirmation, setBulkDisposeConfirmation] = useState('');
  const [bulkDisposalLoading, setBulkDisposalLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyDates, setHistoryDates] = useState(currentMonthHistoryRange);
  const [medicationHistory, setMedicationHistory] = useState<any[]>([]);
  const [allocationData, setAllocationData] = useState({ quantity: 0, departmentId: '' });
  const [editingItem, setEditingItem] = useState<StockItem | null>(null);
  const [selectedItem, setSelectedItem] = useState<StockItem | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(9);
  const [viewMode, setViewMode] = useState<'grid' | 'line'>('line');
  const isAdmin = hasRole(['admin', 'pharmacist']);
  const canDelete = hasRole(['admin', 'super_admin']);
  const canAllocateStock = hasRole(['admin', 'super_admin']);
  const canChooseStockDepartment = hasRole(['admin', 'super_admin']);
  const canDisposeStock = hasRole(['admin', 'super_admin']);
  // Resolve the user's primary department first, then an unambiguous single
  // department membership. Auth now returns the User.departments relation.
  const authUser = user as any;
  const userDepartment = authUser?.department;
  const userDepartments = Array.isArray(authUser?.departments) ? authUser.departments : [];
  const departmentCandidates = [
    authUser?.departmentId,
    userDepartment && typeof userDepartment === 'object' ? userDepartment.id : '',
    userDepartment && typeof userDepartment === 'object' ? userDepartment.name : userDepartment,
    ...(userDepartments.length === 1 ? [userDepartments[0]?.id, userDepartments[0]?.name] : []),
  ];
  const assignedDepartmentId = String(
    departmentCandidates.find((candidate: any) =>
      candidate && departments.some((department: any) =>
        String(department.id) === String(candidate) ||
        String(department.name || '').trim().toLowerCase() === String(candidate).trim().toLowerCase()
      )
    ) && departments.find((department: any) =>
      departmentCandidates.some((candidate: any) =>
        candidate && (String(department.id) === String(candidate) ||
          String(department.name || '').trim().toLowerCase() === String(candidate).trim().toLowerCase())
      )
    )?.id || ''
  );
  const apiError = (err: any, fallback: string): string => err?.response?.data?.message || err?.message || fallback;
  const [formData, setFormData] = useState({ name: '', drugCode: '', category: 'medication', description: '', strength: '', unitOfMeasure: '', reorderLevel: 10, costPrice: 0, cashPrice: '', nhisPrice: '', insurancePrice: '', corporatePrice: '', supplier: '', departmentId: '', quantityReceived: 0, batchNumber: '', expiryDate: '', isMedication: true, isActive: true });
  const [transactionData, setTransactionData] = useState({ transactionType: 'purchase' as 'purchase' | 'adjustment' | 'requisition' | 'sale' | 'write_off', quantity: 0, adjustmentDirection: 'increase' as 'increase' | 'decrease', reference: '', notes: '', batchNumber: '', departmentId: assignedDepartmentId });

  useEffect(() => { loadAllData(); }, []);
  useEffect(() => {
    if (!showForm || editingItem) return;
    const pharmacyId = departments.find((department: any) => String(department.name || '').trim().toLowerCase() === 'pharmacy')?.id || '';
    const defaultDepartmentId = canChooseStockDepartment ? pharmacyId : assignedDepartmentId;
    setFormData(current => current.departmentId ? current : { ...current, departmentId: defaultDepartmentId });
  }, [showForm, editingItem, departments, canChooseStockDepartment, user]);
  const loadAllData = async () => {
    try { await Promise.all([getStockItems(), getLowStockItems(), getDepartments({ isActive: true })]); setCurrentPage(1); }
    catch (err) { console.error('Failed to load stock data:', err); toastError('Load failed', 'Could not load stock data'); }
  };
  const getUniqueCategories = () => { const categories = new Set(stockItems.map(item => item.category).filter(Boolean)); return Array.from(categories).sort(); };
  const filteredItems = useMemo(() => {
    const q = searchTerm.toLowerCase();
    return stockItems.filter(item => {
      const matchesSearch = item.name.toLowerCase().includes(q) || (item.description?.toLowerCase().includes(q)) || (item.drugCode?.toLowerCase().includes(q)) || (item.supplier?.toLowerCase().includes(q)) || (item.batchNumber?.toLowerCase().includes(q));
      const matchesCategory = filterCategory === 'all' || item.category === filterCategory;
      let matchesStatus = true;
      if (filterStatus === 'low-stock') matchesStatus = item.currentStock <= item.reorderLevel;
      else if (filterStatus === 'in-stock') matchesStatus = item.currentStock > item.reorderLevel;
      else if (filterStatus === 'out-of-stock') matchesStatus = item.currentStock === 0;
      else if (filterStatus === 'inactive') matchesStatus = !item.isActive;
      return matchesSearch && matchesCategory && matchesStatus;
    });
  }, [stockItems, searchTerm, filterCategory, filterStatus]);
  const lowStockItems = useMemo(() => stockItems.filter(item => item.currentStock <= item.reorderLevel), [stockItems]);
  const totalPages = Math.max(1, Math.ceil(filteredItems.length / itemsPerPage));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedItems = filteredItems.slice((safePage - 1) * itemsPerPage, safePage * itemsPerPage);
  const handlePageChange = (page: number) => setCurrentPage(Math.max(1, Math.min(page, totalPages)));
  const handleItemsPerPageChange = (value: number) => { setItemsPerPage(value); setCurrentPage(1); };
  const resetPage = () => setCurrentPage(1);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { drugCode, cashPrice, nhisPrice, insurancePrice, corporatePrice, departmentId, quantityReceived, ...rest } = formData;
      const priceFields: Record<string, number> = {};
      (Object.entries({ cashPrice, nhisPrice, insurancePrice, corporatePrice }) as [string, string][]).forEach(([k, v]) => { if (String(v).trim() !== '') priceFields[k] = Number(v); });
      const openingQuantity = Number(quantityReceived) || 0;
      if (!editingItem && openingQuantity > 0 && (!departmentId || !String(formData.batchNumber || '').trim() || !formData.expiryDate)) {
        throw new Error('Select a receiving department and enter the opening batch number and expiry date before receiving opening stock.');
      }
      const submitData = { ...rest, departmentId: departmentId || undefined, ...(openingQuantity > 0 ? { quantityReceived: openingQuantity } : {}), ...priceFields, ...(drugCode.trim() ? { drugCode: drugCode.trim().toUpperCase() } : {}), reorderLevel: Number(formData.reorderLevel), costPrice: Number(formData.costPrice) };
      if (editingItem) {
        const updateData = { ...submitData } as any;
        delete updateData.departmentId;
        delete updateData.quantityReceived;
        await updateStockItem(editingItem.id, updateData);
        success('Updated', 'Stock item updated successfully');
      } else { await createStockItem(submitData); success('Created', 'Stock item added successfully'); }
      setShowForm(false); setEditingItem(null); resetForm(); await loadAllData();
    } catch (err: any) { toastError('Save failed', apiError(err, 'Could not save stock item')); }
  };
  const openStockHistory = async (item: StockItem, dates = historyDates) => {
    setSelectedItem(item); setShowHistory(true); setHistoryLoading(true);
    try { const [, clinical] = await Promise.all([getStockItemTransactionHistory(item.id, 1, 200, dates), getStockItemMedicationHistory(item.id)]); setMedicationHistory(Array.isArray(clinical?.medications) ? clinical.medications : []); }
    catch (err: any) { toastError('History unavailable', apiError(err, "Could not load this item's stock history")); }
    finally { setHistoryLoading(false); }
  };
  const handleTransactionSubmit = async (e: React.FormEvent) => {
    e.preventDefault(); if (!selectedItem) return;
    if (transactionData.transactionType === 'write_off') {
      const approved = await confirmDialog({ title: 'Confirm stock disposal', message: `You are disposing ${transactionData.quantity} ${selectedItem.unitOfMeasure} of ${selectedItem.name}. This will reduce stock and create an audit write-off record. Continue?`, confirmText: 'Dispose Stock' });
      if (!approved) return;
    }
    try {
      await createStockTransaction({ stockItemId: selectedItem.id, ...transactionData, quantity: transactionData.transactionType === 'adjustment' && transactionData.adjustmentDirection === 'decrease' ? -Math.abs(transactionData.quantity) : transactionData.quantity, departmentId: transactionData.transactionType === 'write_off' && canDisposeStock ? (transactionData.departmentId || undefined) : (transactionData.departmentId || (user as any)?.departmentId || undefined), ...(transactionData.transactionType === 'write_off' ? { batchNumber: transactionData.batchNumber.trim() } : {}) } as Parameters<typeof createStockTransaction>[0]);
      success('Recorded', 'Transaction completed successfully'); setShowTransactionForm(false); setSelectedItem(null); resetTransactionForm(); await loadAllData();
    } catch (err: any) { toastError('Transaction failed', apiError(err, 'Could not record transaction')); }
  };
  const handleBulkDispose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canDisposeStock || bulkDisposeConfirmation !== 'DISPOSE ALL' || !bulkDisposeReason.trim()) return;
    setBulkDisposalLoading(true);
    try {
      const result = await disposeAllStock({ notes: bulkDisposeReason.trim(), reference: `BULK-DISPOSAL-${new Date().toISOString()}` });
      await loadAllData();
      setShowBulkDisposeForm(false);
      setBulkDisposeReason('');
      setBulkDisposeConfirmation('');
      if (result.failedCount > 0) {
        toastError('Bulk disposal partially completed', `${result.disposedQuantity} units disposed in ${result.disposedMovements} movements; ${result.failedCount} item/location(s) need review. ${(result.failures || []).slice(0, 3).map((f: any) => `${f.item}: ${f.reason}`).join(' | ')} ${result.note || ''}`);
      } else {
        success('Bulk disposal completed', `${result.disposedQuantity} units disposed across ${result.disposedMovements} audited stock movements. ${result.note || ''}`);
      }
    } catch (err: any) {
      toastError('Bulk disposal failed', apiError(err, 'Could not dispose all stock'));
    } finally { setBulkDisposalLoading(false); }
  };

  const openSingleDisposal = (item: StockItem) => {
    if (!canDisposeStock) return;
    setSelectedItem(item);
    const firstBatch = ((item as any).StockBatch || []).find((batch: any) => Number(batch.quantity) > 0);
    const firstBalance = (((item as any).stockBalances || []) as any[]).find(balance => Number(balance.quantity) > 0 && !balance.wardId);
    const initialDepartmentId = firstBatch?.departmentId ?? firstBalance?.departmentId ?? (user as any)?.departmentId ?? departments[0]?.id ?? '';
    setTransactionData({ transactionType: 'write_off', quantity: 0, adjustmentDirection: 'decrease', reference: '', notes: '', batchNumber: firstBatch?.batchNumber || '', departmentId: initialDepartmentId });
    setShowTransactionForm(true);
  };

  const handleAllocationSubmit = async (e: React.FormEvent) => {
    e.preventDefault(); if (!selectedItem) return;
    try { await allocateStockToDepartment(selectedItem.id, allocationData); success('Allocated', 'Stock moved to the selected department; hospital total is unchanged'); setShowAllocationForm(false); setSelectedItem(null); setAllocationData({ quantity: 0, departmentId: '' }); await loadAllData(); }
    catch (err: any) { toastError('Allocation failed', apiError(err, 'Could not allocate unassigned stock')); }
  };
  const handleEdit = (item: StockItem) => {
    setEditingItem(item);
    const currentPrice = (item as any).ServiceCatalog?.[0]?.pricing?.[0];
    const priceText = (v: unknown) => (currentPrice && v !== undefined && v !== null ? String(Number(v)) : '');
    setFormData({ name: item.name, drugCode: item.drugCode || '', departmentId: '', quantityReceived: 0, cashPrice: priceText(currentPrice?.cashPrice), nhisPrice: priceText(currentPrice?.nhisPrice), insurancePrice: priceText(currentPrice?.insurancePrice), corporatePrice: priceText(currentPrice?.corporatePrice), category: item.category, description: item.description || '', strength: item.strength || '', unitOfMeasure: item.unitOfMeasure, reorderLevel: item.reorderLevel, costPrice: item.costPrice || 0, supplier: item.supplier || '', batchNumber: item.batchNumber || '', expiryDate: item.expiryDate?.split('T')[0] || '', isMedication: item.isMedication ?? true, isActive: item.isActive ?? true });
    setShowForm(true);
  };
  const handleDelete = async (id: string) => {
    if (!canDelete) return;
    if (!(await confirmDialog({ title: 'Delete stock item', message: 'Delete this item? This action cannot be undone.', confirmText: 'Delete' }))) return;
    try { await deleteStockItem(id); success('Deleted', 'Item removed successfully'); await loadAllData(); }
    catch (err: any) { toastError('Delete failed', apiError(err, 'Could not delete item')); }
  };
  const resetForm = () => setFormData({ name: '', drugCode: '', cashPrice: '', nhisPrice: '', insurancePrice: '', corporatePrice: '', category: 'medication', description: '', strength: '', unitOfMeasure: '', reorderLevel: 10, costPrice: 0, supplier: '', departmentId: '', quantityReceived: 0, batchNumber: '', expiryDate: '', isMedication: true, isActive: true });
  const resetTransactionForm = () => setTransactionData({ transactionType: 'purchase', quantity: 0, adjustmentDirection: 'increase', reference: '', notes: '', batchNumber: '', departmentId: (user as any)?.departmentId || '' });
  const handleCancel = () => { setShowForm(false); setEditingItem(null); resetForm(); };
  const handleTransactionCancel = () => { setShowTransactionForm(false); setSelectedItem(null); resetTransactionForm(); };
  const getInventoryBreakdown = (item: StockItem) => {
    const balances = ((item as any).stockBalances || []) as Array<any>;
    const locations = new Map<string, { id: string; name: string; quantity: number; departmentId?: string }>();
    let ledgerTotal = 0;
    for (const balance of balances) {
      const quantity = Math.max(0, Number(balance.quantity) || 0); ledgerTotal += quantity;
      const id = String(balance.locationKey || balance.departmentId || (balance.wardId ? `WARD:${balance.wardId}` : '__UNASSIGNED__'));
      const name = balance.department?.name || balance.ward?.wardName || 'Unassigned stock';
      const current = locations.get(id) || { id, name, quantity: 0, departmentId: balance.departmentId || undefined };
      current.quantity += quantity; locations.set(id, current);
    }
    const adminView = hasRole(['admin', 'super_admin']);
    const hospitalTotal = adminView && balances.length > 0 ? ledgerTotal : Math.max(0, Number(item.currentStock) || 0);
    const departmentId = assignedDepartmentId;
    const currentDepartment = departmentId ? [...locations.values()].filter(l => l.departmentId === String(departmentId)).reduce((s, l) => s + l.quantity, 0) : null;
    return { hospitalTotal, currentDepartment, departments: [...locations.values()].sort((a, b) => a.name.localeCompare(b.name)), hasDepartmentBatches: locations.size > 0 };
  };
  const getRelevantStockQuantity = (item: StockItem) => { const inv = getInventoryBreakdown(item); return hasRole(['admin', 'super_admin']) ? inv.hospitalTotal : (inv.currentDepartment ?? inv.hospitalTotal); };
  const isLowStock = (item: StockItem) => getRelevantStockQuantity(item) <= item.reorderLevel;
  const getStockStatusBadge = (item: StockItem): { label: string; tone: BadgeTone } => {
    const quantity = getRelevantStockQuantity(item);
    if (quantity === 0) return { label: 'OUT OF STOCK', tone: 'red' };
    if (isLowStock(item)) return { label: 'LOW STOCK', tone: 'yellow' };
    return { label: 'IN STOCK', tone: 'green' };
  };
  // One breakdown per row, computed once — the pasted list called getInventoryBreakdown() 6+ times per row.
  const rows = useMemo(() => paginatedItems.map(item => ({ item, inv: getInventoryBreakdown(item), status: getStockStatusBadge(item), low: isLowStock(item) })), [paginatedItems, user]);
  const gridRows = rows;

  return (
    <div className="space-y-4 p-4 sm:p-5">
      <PageHeader title="Stock Management" subtitle="Track inventory and manage stock levels" icon={Warehouse} accent="blue" onBack={goBack}
        actions={<>
          <LinkButton to="/dashboard/invoices" icon={FileText}>Invoices</LinkButton>
          <LinkButton to="/dashboard/requisitions" icon={ClipboardList}>Requisitions</LinkButton>
          <LinkButton to="/dashboard/transactions" icon={History}>Transactions</LinkButton>
          {canDisposeStock && (<Button variant="dangerSoft" icon={Trash2} onClick={() => setShowBulkDisposeForm(true)}>Dispose All Stock</Button>)}
          {isAdmin && (<Button variant="soft" icon={Plus} onClick={() => setShowForm(true)}>Add Item</Button>)}
        </>} />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Total Items" value={stockItems.length} icon={Package} />
        <StatCard label="Low Stock Items" value={lowStockItems.length} icon={AlertTriangle} accent="yellow" />
        <StatCard label="Categories" value={getUniqueCategories().length} icon={Grid} accent="purple" />
        <StatCard label="Total Value" size="money" icon={TrendingUp} accent="green" value={`₵${stockItems.reduce((sum, item) => sum + (item.costPrice * item.currentStock), 0).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} />
      </div>
      {lowStockItems.length > 0 && (
        <div className="bg-[var(--icon-yellow-bg)] border-l-4 border-[var(--icon-yellow-text)] rounded-r-xl p-4">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-[var(--icon-yellow-text)] flex-shrink-0" />
            <div className="min-w-0"><p className="font-bold text-[var(--icon-yellow-text)] text-sm">{lowStockItems.length} item{lowStockItems.length > 1 ? 's' : ''} below reorder level</p><p className="text-xs text-[var(--icon-yellow-text)] truncate max-w-md">{lowStockItems.map(i => i.name).join(', ')}</p></div>
            <Button variant="soft" accent="yellow" size="sm" className="ml-auto shrink-0" onClick={() => { setFilterStatus('low-stock'); resetPage(); }}>View All</Button>
          </div>
        </div>
      )}
      <Card>
        <div className="flex flex-col lg:flex-row gap-3 min-w-0">
          <SearchInput className="w-full lg:flex-1 min-w-0" value={searchTerm} onChange={(v) => { setSearchTerm(v); resetPage(); }} placeholder="Search by name, description, code, supplier, or batch..." />
          <FilterSelect aria-label="Filter by category" value={filterCategory} onChange={(v) => { setFilterCategory(v); resetPage(); }} className="min-w-[140px]" options={[{ value: 'all', label: 'All Categories' }, ...getUniqueCategories().map(c => ({ value: c, label: titleCase(c) }))]} />
          <FilterSelect aria-label="Filter by stock status" value={filterStatus} onChange={(v) => { setFilterStatus(v); resetPage(); }} className="min-w-[140px]" options={[{ value: 'all', label: 'All Status' }, { value: 'low-stock', label: 'Low Stock' }, { value: 'in-stock', label: 'In Stock' }, { value: 'out-of-stock', label: 'Out of Stock' }, { value: 'inactive', label: 'Inactive' }]} />
          <div className="flex items-center gap-1 p-1 bg-[var(--bg-main)] border border-[var(--border-color)] rounded-lg self-start">
            <button onClick={() => setViewMode('grid')} aria-label="Grid view" className={`p-1.5 rounded-md transition-all ${viewMode === 'grid' ? 'bg-[var(--icon-cyan-text)] text-[var(--bg-card)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}><Grid className="w-4 h-4" /></button>
            <button onClick={() => setViewMode('line')} aria-label="List view" className={`p-1.5 rounded-md transition-all ${viewMode === 'line' ? 'bg-[var(--icon-cyan-text)] text-[var(--bg-card)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}><List className="w-4 h-4" /></button>
          </div>
          <Button icon={RefreshCw} loading={isLoading} onClick={loadAllData}>Refresh</Button>
        </div>
        <div className="flex items-center justify-between mt-4 pt-3 border-t border-[var(--border-color)]">
          <div className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
            <span id="stock-items-per-page-label">Show:</span>
            <select aria-labelledby="stock-items-per-page-label" value={itemsPerPage} onChange={(e) => handleItemsPerPageChange(Number(e.target.value))} className={cn(SELECT, 'py-1 text-xs')}>
              <option value={6}>6</option><option value={9}>9</option><option value={12}>12</option><option value={24}>24</option><option value={48}>48</option>
            </select><span>per page</span>
          </div>
          <span className="text-xs text-[var(--text-tertiary)]">{filteredItems.length} item{filteredItems.length === 1 ? '' : 's'} found</span>
        </div>
      </Card>

      {isLoading && filteredItems.length === 0 ? (
        <div className={viewMode === 'grid' ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4' : 'space-y-3'}>
          {[...Array(itemsPerPage)].map((_, i) => (<div key={i} className="bg-[var(--bg-card)] rounded-xl p-4 border border-[var(--border-color)] animate-pulse"><div className="flex items-center gap-3"><div className="w-10 h-10 bg-[var(--bg-main)] rounded-lg"></div><div className="flex-1"><div className="h-4 bg-[var(--bg-main)] rounded w-3/4 mb-2"></div><div className="h-3 bg-[var(--bg-main)] rounded w-1/2"></div></div></div></div>))}
        </div>
      ) : filteredItems.length === 0 ? (
        <Card className="py-10 text-center">
          <Package className="w-14 h-14 text-[var(--text-tertiary)] mx-auto mb-3" />
          <h3 className="text-lg font-semibold text-[var(--text-primary)] mb-2">No items found</h3>
          <p className="text-sm text-[var(--text-secondary)] mb-4">{searchTerm || filterCategory !== 'all' || filterStatus !== 'all' ? 'Try adjusting your search or filters' : 'Get started by adding your first stock item'}</p>
          {isAdmin && !searchTerm && filterCategory === 'all' && filterStatus === 'all' && (<Button variant="soft" icon={Plus} onClick={() => setShowForm(true)}>Add First Item</Button>)}
        </Card>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {gridRows.map(({ item, inv, status, low }) => (
            <div key={item.id} className={cn('bg-[var(--bg-card)] rounded-xl border transition-all hover:shadow-md overflow-hidden', low ? 'border-[var(--icon-yellow-text)]' : 'border-[var(--border-color)]')}>
              <div className="p-4">
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={cn('w-10 h-10 rounded-lg flex items-center justify-center shrink-0', low ? 'bg-[var(--icon-yellow-bg)]' : 'bg-[var(--icon-cyan-bg)]')}><Package className={cn('w-5 h-5', low ? 'text-[var(--icon-yellow-text)]' : 'text-[var(--icon-cyan-text)]')} /></div>
                    <div className="min-w-0"><h3 className="font-semibold text-[var(--text-primary)] text-sm truncate">{item.name}</h3><p className="text-xs text-[var(--text-tertiary)] font-mono">{item.drugCode || 'No code'}</p></div>
                  </div>
                  <Badge tone={status.tone} dot size="sm">{status.label}</Badge>
                </div>
                <div className="flex flex-wrap gap-1.5 mb-3"><Badge>{titleCase(item.category)}</Badge>{item.strength && <Badge>{item.strength}</Badge>}<Badge>{item.unitOfMeasure}</Badge>{!item.isActive && <Badge tone="red">Inactive</Badge>}</div>
                {item.description && <p className="text-xs text-[var(--text-secondary)] line-clamp-2 mb-3">{item.description}</p>}
                {/* Stock bar: filled portion = stock vs reorder target, so low stock reads at a glance */}
                <div className="mb-3">
                  <div className="flex justify-between text-xs mb-1"><span className="text-[var(--text-secondary)]">Hospital total</span><span className="font-bold text-[var(--text-primary)]">{inv.hospitalTotal} {item.unitOfMeasure}</span></div>
                  <div className="h-2 rounded-full bg-[var(--bg-main)] overflow-hidden"><div className={cn('h-full rounded-full', low ? 'bg-[var(--icon-yellow-text)]' : 'bg-[var(--icon-cyan-text)]')} style={{ width: `${Math.min(100, inv.hospitalTotal === 0 ? 0 : Math.max(8, (inv.hospitalTotal / Math.max(inv.hospitalTotal, item.reorderLevel * 2)) * 100))}%` }} /></div>
                  <div className="flex justify-between text-[11px] text-[var(--text-tertiary)] mt-1"><span>This dept: {inv.currentDepartment === null ? '—' : inv.currentDepartment}</span><span>Reorder at {item.reorderLevel}</span></div>
                </div>
                <div className="grid grid-cols-2 gap-2 text-center text-xs mb-3">
                  <div className="bg-[var(--bg-main)] rounded-lg py-2"><p className="text-[var(--text-tertiary)]">Supplier</p><p className="font-semibold text-[var(--text-primary)] truncate px-1">{item.supplier || '—'}</p></div>
                  <div className="bg-[var(--bg-main)] rounded-lg py-2"><p className="text-[var(--text-tertiary)]">Expiry</p><p className="font-semibold text-[var(--text-primary)]">{fmtDate(item.expiryDate)}</p></div>
                </div>
                {hasRole(['admin', 'super_admin']) && (
                  <div className="mb-3 rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] p-2.5">
                    <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">Stock by location</p>
                    {inv.departments.length > 0 ? inv.departments.map(d => (
                      <div key={d.id} className="flex items-center justify-between gap-3 py-0.5 text-xs">
                        <span className="min-w-0 truncate text-[var(--text-secondary)]">{d.name}</span>
                        <span className="shrink-0 font-semibold tabular-nums text-[var(--text-primary)]">{d.quantity} {item.unitOfMeasure}</span>
                      </div>
                    )) : (
                      <p className="text-xs text-[var(--text-tertiary)]">{inv.hospitalTotal > 0 ? 'Location not recorded — check stock history or allocate unassigned stock.' : 'No stock recorded at any location.'}</p>
                    )}
                  </div>
                )}
                {isAdmin && (
                  <div className="flex gap-2 pt-3 border-t border-[var(--border-color)]">
                    <Button variant="outline" size="sm" className="flex-1" onClick={() => { setSelectedItem(item); resetTransactionForm(); setShowTransactionForm(true); }}>Stock In/Out</Button>
                    {canDisposeStock && (<Button variant="dangerSoft" size="sm" icon={Trash2} onClick={() => openSingleDisposal(item)}>Dispose</Button>)}
                    {canAllocateStock && (<Button variant="soft" accent="green" size="sm" className="flex-1" onClick={() => { setSelectedItem(item); setAllocationData({ quantity: 0, departmentId: departments[0]?.id || '' }); setShowAllocationForm(true); }}>Allocate</Button>)}
                    <Button variant="ghost" size="sm" iconOnly icon={Edit} aria-label={`Edit ${item.name}`} className="text-[var(--icon-green-text)]" onClick={() => handleEdit(item)} />
                    {canDelete && (<Button variant="dangerSoft" size="sm" iconOnly icon={Trash2} aria-label={`Delete ${item.name}`} onClick={() => handleDelete(item.id)} />)}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className={TABLE_SHELL}><div className="w-full overflow-x-auto"><table className="w-full min-w-[1180px] table-fixed border-separate border-spacing-0 text-xs">
          <colgroup>
            <col style={{ width: '17%' }} /><col style={{ width: '6%' }} /><col style={{ width: '8%' }} /><col style={{ width: '7%' }} />
            <col style={{ width: '4%' }} /><col style={{ width: '6%' }} /><col style={{ width: '6%' }} /><col style={{ width: '12%' }} />
            <col style={{ width: '5%' }} /><col style={{ width: '7%' }} /><col style={{ width: '7%' }} /><col style={{ width: '7%' }} /><col style={{ width: '8%' }} />
          </colgroup>
          <thead className={TH_ROW}><tr>
            <th className={cn(TH, '!px-2 !py-2 text-left text-[10px] leading-tight whitespace-normal')}>Item</th>
            <th className={cn(TH, '!px-1.5 !py-2 text-left text-[10px] leading-tight')}>Code</th>
            <th className={cn(TH, '!px-1.5 !py-2 text-left text-[10px] leading-tight')}>Category</th>
            <th className={cn(TH, '!px-1.5 !py-2 text-left text-[10px] leading-tight')}>Strength</th>
            <th className={cn(TH, '!px-1 !py-2 text-center text-[10px] leading-tight')}>Unit</th>
            <th className={cn(TH, '!px-1 !py-2 text-right text-[10px] leading-tight')}>This Dept</th>
            <th className={cn(TH, '!px-1 !py-2 text-right text-[10px] leading-tight')}>Hospital Total</th>
            <th className={cn(TH, '!px-1.5 !py-2 text-left text-[10px] leading-tight')}>Stock by Location</th>
            <th className={cn(TH, '!px-1 !py-2 text-right text-[10px] leading-tight')}>Reorder</th>
            <th className={cn(TH, '!px-1 !py-2 text-center text-[10px] leading-tight')}>Status</th>
            <th className={cn(TH, '!px-1.5 !py-2 text-left text-[10px] leading-tight')}>Supplier</th>
            <th className={cn(TH, '!px-1.5 !py-2 text-left text-[10px] leading-tight')}>Nearest Expiry</th>
            <th className={cn(TH, '!px-1 !py-2 text-center text-[10px] leading-tight')}>Actions</th>
          </tr></thead><tbody>
          {rows.map(({ item, inv, status, low }) => (
            <tr key={item.id} className={cn(TR, 'align-middle', low && 'bg-[var(--icon-yellow-bg)]')}>
              <td className={cn(TD, '!px-2 !py-2 overflow-hidden')}><div className="flex min-w-0 items-center gap-2"><div className={cn('w-7 h-7 rounded-md flex items-center justify-center flex-shrink-0', low ? 'bg-[var(--icon-yellow-bg)]' : 'bg-[var(--icon-cyan-bg)]')}><Package className={cn('w-3.5 h-3.5', low ? 'text-[var(--icon-yellow-text)]' : 'text-[var(--icon-cyan-text)]')} /></div><p title={item.name} className="min-w-0 truncate font-semibold text-[var(--text-primary)] text-xs leading-tight">{item.name}</p></div></td>
              <td className={cn(TD_MONO, '!px-1.5 !py-2 truncate')} title={item.drugCode || ''}>{item.drugCode || '—'}</td>
              <td className={cn(TD, '!px-1.5 !py-2 overflow-hidden')}><div className="truncate"><Badge size="sm">{titleCase(item.category)}</Badge></div></td>
              <td className={cn(TD, '!px-1.5 !py-2 truncate')} title={item.strength || ''}>{item.strength || '—'}</td>
              <td className={cn(TD, '!px-1 !py-2 text-center truncate')}>{item.unitOfMeasure}</td>
              <td className={cn(TD, '!px-1 !py-2 text-right font-semibold tabular-nums')}>{inv.currentDepartment === null ? '—' : inv.currentDepartment}</td>
              <td className={cn(TD, '!px-1 !py-2 text-right font-bold tabular-nums text-[var(--icon-cyan-text)]')}>{inv.hospitalTotal}</td>
              <td className={cn(TD, '!px-1.5 !py-2 overflow-hidden')}>
                {inv.departments.length > 0 ? (
                  <div className="space-y-0.5">
                    {inv.departments.map(d => <div key={d.id} className="flex items-center justify-between gap-1 text-[10px] leading-tight"><span className="min-w-0 truncate text-[var(--text-secondary)]" title={d.name}>{d.name}</span><span className="shrink-0 font-semibold tabular-nums text-[var(--text-primary)]">{d.quantity}</span></div>)}
                  </div>
                ) : <span className="text-[10px] leading-tight text-[var(--text-tertiary)]">{inv.hospitalTotal > 0 ? 'Location not recorded' : '—'}</span>}
              </td>
              <td className={cn(TD, '!px-1 !py-2 text-right tabular-nums')}>{item.reorderLevel}</td>
              <td className={cn(TD, '!px-1 !py-2 text-center overflow-hidden')}><div className="flex justify-center"><Badge size="sm" tone={status.tone} dot>{status.label}</Badge></div></td>
              <td className={cn(TD, '!px-1.5 !py-2 truncate')} title={item.supplier || ''}>{item.supplier || '—'}</td>
              <td className={cn(TD, '!px-1.5 !py-2 whitespace-nowrap')}>{fmtDate(item.expiryDate)}</td>
              
              
              <td className={cn(TD, '!px-1 !py-1.5')}>{isAdmin && (<div className="flex flex-wrap items-center justify-center gap-0.5">
                <Button variant="ghost" size="sm" iconOnly icon={History} aria-label={`View stock history for ${item.name}`} title={`View stock history for ${item.name}`} onClick={() => { const dates = currentMonthHistoryRange(); setHistoryDates(dates); void openStockHistory(item, dates); }} />
                <Button variant="ghost" size="sm" iconOnly icon={TrendingUp} aria-label={`Stock in/out for ${item.name}`} className="text-[var(--icon-cyan-text)]" onClick={() => { setSelectedItem(item); setShowTransactionForm(true); }} />
                {canDisposeStock && (<Button variant="dangerSoft" size="sm" iconOnly icon={Trash2} aria-label={`Dispose stock for ${item.name}`} title={`Dispose stock for ${item.name}`} onClick={() => openSingleDisposal(item)} />)}
                {canAllocateStock && (<Button variant="soft" accent="green" size="sm" iconOnly icon={Package} aria-label={`Allocate unassigned stock for ${item.name}`} onClick={() => { setSelectedItem(item); setAllocationData({ quantity: 0, departmentId: departments[0]?.id || '' }); setShowAllocationForm(true); }} />)}
                <Button variant="ghost" size="sm" iconOnly icon={Edit} aria-label={`Edit ${item.name}`} className="text-[var(--icon-green-text)]" onClick={() => handleEdit(item)} />
                {canDelete && (<Button variant="dangerSoft" size="sm" iconOnly icon={Trash2} aria-label={`Delete ${item.name}`} onClick={() => handleDelete(item.id)} />)}
              </div>)}</td>
            </tr>
          ))}
        </tbody></table></div></div>
      )}
      <Pagination page={safePage} totalPages={totalPages} itemsPerPage={itemsPerPage} totalItems={filteredItems.length} noun="items" onChange={handlePageChange} />


      {showHistory && selectedItem && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-3 sm:p-6" onClick={() => setShowHistory(false)}>
          <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] shadow-xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-[var(--border-color)] px-5 py-4"><div><h2 className="text-lg font-bold text-[var(--text-primary)]">Stock History · {selectedItem.name}</h2><p className="text-xs text-[var(--text-secondary)]">{selectedItem.drugCode || 'No item code'} · Current balance: {selectedItem.currentStock} {selectedItem.unitOfMeasure}</p></div><Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Close stock history" onClick={() => setShowHistory(false)} /></div>
            <div className="flex flex-wrap items-end gap-3 border-b border-[var(--border-color)] p-4"><div><label className="mb-1 block text-xs text-[var(--text-secondary)]">From</label><input type="date" value={historyDates.startDate} onChange={e => setHistoryDates(v => ({ ...v, startDate: e.target.value }))} className={cn(INPUT, 'w-full')} /></div><div><label className="mb-1 block text-xs text-[var(--text-secondary)]">To</label><input type="date" value={historyDates.endDate} min={historyDates.startDate || undefined} onChange={e => setHistoryDates(v => ({ ...v, endDate: e.target.value }))} className={cn(INPUT, 'w-full')} /></div><Button variant="soft" accent="cyan" loading={historyLoading} onClick={() => void openStockHistory(selectedItem, historyDates)}>Apply dates</Button><Button variant="secondary" onClick={() => { const empty = { startDate: '', endDate: '' }; setHistoryDates(empty); void openStockHistory(selectedItem, empty); }}>All dates</Button><span className="ml-auto text-xs text-[var(--text-secondary)]">{transactions.length} stock movements</span></div>
            <div className="min-h-0 flex-1 overflow-auto p-4">
              {historyLoading ? <p className="py-12 text-center text-sm text-[var(--text-secondary)]">Loading item history…</p> : <>
                <h3 className="mb-2 font-semibold text-[var(--text-primary)]">Stock movements</h3>
                {transactions.length === 0 ? <p className="py-6 text-center text-sm text-[var(--text-secondary)]">No stock movements found for this item and date range.</p> : <div className={TABLE_SHELL}><table className="w-full min-w-[1050px]"><thead><tr><th className={TH}>Date &amp; time</th><th className={TH}>Movement</th><th className={TH}>Supplier / reference</th><th className={TH}>Batch / invoice</th><th className={cn(TH, 'text-right')}>Quantity</th><th className={cn(TH, 'text-right')}>Balance after</th><th className={TH}>Department</th><th className={TH}>Recorded by</th><th className={TH}>Notes</th></tr></thead><tbody>{transactions.map((t: any) => { const incoming = ['purchase', 'transfer_in'].includes(t.transactionType) || (t.transactionType === 'adjustment' && t.adjustmentDirection !== 'decrease'); const signed = t.transactionType === 'adjustment' ? (t.adjustmentDirection === 'decrease' ? -1 : 1) * Math.abs(Number(t.quantity) || 0) : (incoming ? 1 : -1) * Math.abs(Number(t.quantity) || 0); return <tr key={t.id} className={TR}><td className={TD}>{new Date(t.transactionDate).toLocaleString()}</td><td className={TD}><Badge tone={incoming ? 'green' : 'red'}>{titleCase(t.transactionType)}</Badge></td><td className={TD}>{t.Invoice ? <><span className="font-medium">{t.Invoice.supplierName}</span><span className="block text-xs text-[var(--text-tertiary)]">Invoice {t.Invoice.invoiceNumber}</span></> : <span>{t.Requisition?.requisitionNumber || t.reference || '—'}</span>}</td><td className={TD_MONO}>{Array.isArray(t.batchAllocations) && t.batchAllocations.length ? t.batchAllocations.map((batch: any) => `${batch.batchNumber || 'Batch'} (${batch.quantity})`).join(', ') : t.reference || '—'}</td><td className={cn(TD, 'text-right font-semibold', signed >= 0 ? 'text-[var(--icon-green-text)]' : 'text-[var(--icon-red-text)]')}>{signed > 0 ? '+' : ''}{signed}</td><td className={cn(TD, 'text-right')}>{t.balanceAfter ?? '—'}</td><td className={TD}>{t.Department?.name || '—'}</td><td className={TD}>{t.User?.fullName || 'System'}</td><td className={TD}>{t.notes || '—'}</td></tr>; })}</tbody></table></div>}
                <h3 className="mb-2 mt-6 font-semibold text-[var(--text-primary)]">Dispensing &amp; administration records</h3>
                {medicationHistory.length === 0 ? <p className="py-4 text-sm text-[var(--text-secondary)]">No linked prescription records found for this medicine.</p> : <div className={TABLE_SHELL}><table className="w-full min-w-[900px]"><thead><tr><th className={TH}>Prescribed</th><th className={TH}>Patient / folder</th><th className={TH}>Prescription</th><th className={TH}>Dispensed</th><th className={TH}>Administration</th><th className={TH}>Staff</th></tr></thead><tbody>{medicationHistory.filter((m: any) => { const dates = [m.prescribedAt, m.dispensedAt, m.administeredAt, ...(m.doses || []).map((d: any) => d.administeredAt)].filter(Boolean).map((d: string) => new Date(d)); const from = historyDates.startDate ? new Date(historyDates.startDate + 'T00:00:00') : null; const to = historyDates.endDate ? new Date(historyDates.endDate + 'T23:59:59.999') : null; return dates.some((d: Date) => (!from || d >= from) && (!to || d <= to)); }).map((m: any) => <tr key={m.id} className={TR}><td className={TD}>{formatDateTime(m.prescribedAt)}</td><td className={TD}>{m.Attendance?.Patient ? <>{`${m.Attendance.Patient.surname} ${m.Attendance.Patient.otherNames || ''}`.trim().toUpperCase()}<span className="block text-xs text-[var(--text-tertiary)]">{m.Attendance.Patient.folderNumber || ''}</span></> : '—'}</td><td className={TD}>{m.quantity} X {formatPrescriptionDisplay(m.dosage, m.frequency, m.duration) || 'DOSE NOT RECORDED'}</td><td className={TD}>{m.dispensedAt ? formatDateTime(m.dispensedAt) : m.status === 'dispensed' ? 'Dispensed (date not recorded)' : 'Not dispensed'}<span className="block text-xs text-[var(--text-tertiary)]">{m.User_Medication_dispensedByIdToUser?.fullName || m.dispensedById || ''}</span></td><td className={TD}>{m.doses?.length ? m.doses.filter((d: any) => d.status === 'administered').map((d: any) => `${formatDateTime(d.administeredAt || d.scheduledAt)} by ${d.administeredBy?.fullName || 'staff'}`).join('; ') : m.administeredAt ? formatDateTime(m.administeredAt) : 'No administration record'}</td><td className={TD}>{m.User_Medication_administeredByIdToUser?.fullName || m.User_Medication_dispensedByIdToUser?.fullName || '—'}</td></tr>)}</tbody></table></div>}
              </>}
              <p className="mt-3 text-xs text-[var(--text-tertiary)]">Administration entries are clinical records and do not create a second stock deduction. Legacy transactions may have incomplete links or staff details.</p>
            </div>
          </div>
        </div>
      )}
      {showForm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" onClick={handleCancel}>
          <div className="bg-[var(--bg-card)] rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="sticky top-0 bg-[var(--bg-card)] border-b border-[var(--border-color)] px-6 py-4 flex items-center justify-between"><h2 className="text-lg font-bold text-[var(--text-primary)]">{editingItem ? 'Edit Stock Item' : 'Add New Stock Item'}</h2><Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Close form" onClick={handleCancel} /></div>
            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Name *</label><input type="text" required value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })} className={cn(INPUT, 'w-full')} /></div>
                <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">{editingItem ? 'Canonical Drug / Item Code' : 'Drug / Item Code'}</label><input type="text" readOnly={!!editingItem} placeholder="Leave blank to auto-generate" value={formData.drugCode} onChange={e => setFormData({ ...formData, drugCode: e.target.value.toUpperCase() })} className={cn(INPUT, 'w-full', editingItem && 'cursor-not-allowed opacity-75')} />{editingItem && <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">This code is fixed because prescriptions, billing and claims share it.</p>}</div>
                <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Category *</label><select value={formData.category} onChange={e => setFormData({ ...formData, category: e.target.value })} className={cn(SELECT, 'w-full')}>{getUniqueCategories().map(c => (<option key={c} value={c}>{titleCase(c)}</option>))}</select></div>
                <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Unit of Measure *</label><input type="text" required placeholder="e.g., Tablet, Bottle, Box" value={formData.unitOfMeasure} onChange={e => setFormData({ ...formData, unitOfMeasure: e.target.value })} className={cn(INPUT, 'w-full')} /></div>
                <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Strength</label><input type="text" placeholder="e.g., 500mg, 10ml" value={formData.strength} onChange={e => setFormData({ ...formData, strength: e.target.value })} className={cn(INPUT, 'w-full')} /></div>
                <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Reorder Level *</label><input type="number" min="0" required value={formData.reorderLevel} onChange={e => setFormData({ ...formData, reorderLevel: parseInt(e.target.value) || 0 })} className={cn(INPUT, 'w-full')} /></div>
                <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Cost Price *</label><input type="number" step="0.01" min="0" required value={formData.costPrice} onChange={e => setFormData({ ...formData, costPrice: parseFloat(e.target.value) || 0 })} className={cn(INPUT, 'w-full')} /></div>
                <div className="md:col-span-2"><p className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Patient prices (₵) <span className="font-normal">— leave NHIS / Corporate blank to bill at the cash price</span></p><div className="grid grid-cols-2 md:grid-cols-4 gap-3">{([['cashPrice', 'Cash'], ['nhisPrice', 'NHIS'], ['insurancePrice', 'Insurance'], ['corporatePrice', 'Corporate']] as const).map(([key, label]) => (<div key={key}><label className="block text-[11px] text-[var(--text-secondary)] mb-1">{label}</label><input type="number" step="0.01" min="0" value={formData[key]} onChange={e => setFormData({ ...formData, [key]: e.target.value })} className={cn(INPUT, 'w-full')} /></div>))}</div></div>
                {!editingItem && (
                  <>
                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Department / Store for Opening Stock</label>
                    {canChooseStockDepartment ? (
                      <select value={formData.departmentId} onChange={e => setFormData({ ...formData, departmentId: e.target.value })} className={cn(SELECT, 'w-full')}>
                        <option value="">Select receiving department...</option>
                        {departments.filter((department: any) => department.isActive !== false).map((department: any) => <option key={department.id} value={department.id}>{department.name}</option>)}
                      </select>
                    ) : (
                      <div className={cn(INPUT, 'w-full flex items-center')}>{departments.find((department: any) => department.id === assignedDepartmentId)?.name || 'Your assigned department'}</div>
                    )}
                    <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">Opening stock is posted to this location. If no opening quantity is entered, the medicine is added to the catalogue only.</p>
                  </div>
                  <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Opening Quantity</label><input type="number" min="0" step="1" value={formData.quantityReceived} onChange={e => setFormData({ ...formData, quantityReceived: Number.parseInt(e.target.value, 10) || 0 })} className={cn(INPUT, 'w-full')} /><p className="mt-1 text-[11px] text-[var(--text-tertiary)]">Leave at 0 if stock will be received later by purchase invoice.</p></div>
  
                  </>
                )}
                <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Supplier</label><input type="text" placeholder="Supplier name" value={formData.supplier} onChange={e => setFormData({ ...formData, supplier: e.target.value })} className={cn(INPUT, 'w-full')} /></div>
                <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Batch Number {Number(formData.quantityReceived) > 0 ? '*' : ''}</label><input type="text" required={Number(formData.quantityReceived) > 0} placeholder="Batch/Lot number" value={formData.batchNumber} onChange={e => setFormData({ ...formData, batchNumber: e.target.value })} className={cn(INPUT, 'w-full')} /></div>
                <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Expiry Date {Number(formData.quantityReceived) > 0 ? '*' : ''}</label><input type="date" required={Number(formData.quantityReceived) > 0} value={formData.expiryDate} onChange={e => setFormData({ ...formData, expiryDate: e.target.value })} className={cn(INPUT, 'w-full')} /></div>
              </div>
              <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Description</label><textarea rows={3} value={formData.description} onChange={e => setFormData({ ...formData, description: e.target.value })} className={cn(INPUT, 'w-full resize-none')} placeholder="Optional description" /></div>
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2"><input type="checkbox" checked={formData.isMedication} onChange={e => setFormData({ ...formData, isMedication: e.target.checked })} className="rounded border-[var(--border-color)]" /><span className="text-sm text-[var(--text-primary)]">Is Medication</span></label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={formData.isActive} onChange={e => setFormData({ ...formData, isActive: e.target.checked })} className="rounded border-[var(--border-color)]" /><span className="text-sm text-[var(--text-primary)]">Active</span></label>
              </div>
              <div className="flex gap-3 pt-4 border-t border-[var(--border-color)]"><Button type="button" variant="secondary" className="flex-1" onClick={handleCancel}>Cancel</Button><Button type="submit" variant="soft" className="flex-1">{editingItem ? 'Update Item' : 'Create Item'}</Button></div>
            </form>
          </div>
        </div>
      )}
      {showAllocationForm && selectedItem && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" onClick={() => setShowAllocationForm(false)}>
          <div className="bg-[var(--bg-card)] rounded-xl w-full max-w-md" onClick={e => e.stopPropagation()}>
            <div className="border-b border-[var(--border-color)] px-6 py-4 flex items-center justify-between"><h2 className="text-lg font-bold text-[var(--text-primary)]">Allocate Unassigned Stock</h2><Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Close allocation form" onClick={() => setShowAllocationForm(false)} /></div>
            <form onSubmit={handleAllocationSubmit} className="p-6 space-y-4">
              <div className="bg-[var(--bg-main)] rounded-lg p-3"><p className="text-sm text-[var(--text-secondary)]">Selected item</p><p className="font-semibold text-[var(--text-primary)]">{selectedItem.name}</p><p className="text-xs text-[var(--text-tertiary)] mt-1">Unassigned balance: {getInventoryBreakdown(selectedItem).departments.find(d => d.id === '__UNASSIGNED__')?.quantity || 0} {selectedItem.unitOfMeasure}</p><p className="text-xs text-[var(--text-tertiary)]">This is an internal allocation; the hospital total will not change.</p></div>
              <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Receiving department *</label><select required value={allocationData.departmentId} onChange={e => setAllocationData({ ...allocationData, departmentId: e.target.value })} className={cn(SELECT, 'w-full')}><option value="">Unassigned stock</option>{departments.filter((d: any) => d.isActive !== false).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
              <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Quantity to allocate *</label><input type="number" min="1" step="1" required value={allocationData.quantity || ''} onChange={e => setAllocationData({ ...allocationData, quantity: Number(e.target.value) || 0 })} className={cn(INPUT, 'w-full')} /></div>
              <div className="flex gap-3 pt-4 border-t border-[var(--border-color)]"><Button type="button" variant="secondary" className="flex-1" onClick={() => setShowAllocationForm(false)}>Cancel</Button><Button type="submit" variant="soft" accent="green" className="flex-1">Allocate Stock</Button></div>
            </form>
          </div>
        </div>
      )}
      {showBulkDisposeForm && canDisposeStock && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-[60]" onClick={() => !bulkDisposalLoading && setShowBulkDisposeForm(false)}>
          <div className="bg-[var(--bg-card)] rounded-xl w-full max-w-lg border border-[var(--border-color)]" onClick={e => e.stopPropagation()}>
            <div className="px-6 py-4 border-b border-[var(--border-color)]"><h2 className="text-lg font-bold text-[var(--text-primary)]">Dispose all facility stock</h2><p className="text-sm text-[var(--text-secondary)] mt-1">This writes off every available department, ward and unassigned stock balance, with a separate audit movement for each batch/location.</p></div>
            <form onSubmit={handleBulkDispose} className="p-6 space-y-4">
              <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Disposal reason *</label><textarea required rows={3} value={bulkDisposeReason} onChange={e => setBulkDisposeReason(e.target.value)} className={cn(INPUT, 'w-full resize-none')} placeholder="Explain why the entire facility stock is being disposed of" /></div>
              <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Type DISPOSE ALL to confirm *</label><input required value={bulkDisposeConfirmation} onChange={e => setBulkDisposeConfirmation(e.target.value)} className={cn(INPUT, 'w-full')} placeholder="DISPOSE ALL" /></div>
              <p className="text-xs text-[var(--icon-red-text)]">This action reduces recorded stock to zero where disposal is possible. It cannot be undone as a single operation; each successful write-off is permanently recorded in stock transactions.</p>
              <div className="flex gap-3 pt-3 border-t border-[var(--border-color)]"><Button type="button" variant="secondary" className="flex-1" disabled={bulkDisposalLoading} onClick={() => setShowBulkDisposeForm(false)}>Cancel</Button><Button type="submit" variant="danger" className="flex-1" loading={bulkDisposalLoading} disabled={bulkDisposeConfirmation !== 'DISPOSE ALL' || !bulkDisposeReason.trim()}>Dispose All Stock</Button></div>
            </form>
          </div>
        </div>
      )}
      {showTransactionForm && selectedItem && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" onClick={handleTransactionCancel}>
          <div className="bg-[var(--bg-card)] rounded-xl w-full max-w-md" onClick={e => e.stopPropagation()}>
            <div className="sticky top-0 bg-[var(--bg-card)] border-b border-[var(--border-color)] px-6 py-4 flex items-center justify-between"><h2 className="text-lg font-bold text-[var(--text-primary)]">{transactionData.transactionType === 'write_off' ? 'Dispose Stock' : 'Stock Transaction'}</h2><Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Close transaction form" onClick={handleTransactionCancel} /></div>
            <form onSubmit={handleTransactionSubmit} className="p-6 space-y-4">
              <div className="bg-[var(--bg-main)] rounded-lg p-3 mb-2"><p className="text-sm text-[var(--text-secondary)]">Selected Item</p><p className="font-semibold text-[var(--text-primary)]">{selectedItem.name}</p><p className="text-xs text-[var(--text-tertiary)]">Current stock: {selectedItem.currentStock} {selectedItem.unitOfMeasure}</p></div>
              <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Transaction Type *</label><select required value={transactionData.transactionType} onChange={e => setTransactionData({ ...transactionData, transactionType: e.target.value as any })} className={cn(SELECT, 'w-full')}><option value="purchase">Purchase (Add Stock)</option><option value="sale">Sale (Remove Stock)</option><option value="adjustment">Adjustment (Manual)</option><option value="requisition">Requisition (Remove Stock)</option>{canDisposeStock && <option value="write_off">Dispose / Write-off (Remove Stock)</option>}</select></div>
              {transactionData.transactionType === 'adjustment' && (<div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Adjustment Direction *</label><select required value={transactionData.adjustmentDirection} onChange={e => setTransactionData({ ...transactionData, adjustmentDirection: e.target.value as 'increase' | 'decrease' })} className={cn(SELECT, 'w-full')}><option value="increase">Increase stock</option><option value="decrease">Decrease stock</option></select></div>)}
              {(() => { const stockIn = transactionData.transactionType === 'purchase' || (transactionData.transactionType === 'adjustment' && transactionData.adjustmentDirection === 'increase'); const departmentLabel = stockIn ? 'Receiving Department' : 'Issuing Department'; return <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">{departmentLabel} *</label><select required value={transactionData.departmentId} onChange={e => setTransactionData({ ...transactionData, departmentId: e.target.value })} className={cn(SELECT, 'w-full')}><option value="">Select {departmentLabel.toLowerCase()}</option>{departments.filter((d: any) => d.isActive !== false).map((d: any) => (<option key={d.id} value={d.id}>{d.name}</option>))}</select><p className="text-xs text-[var(--text-tertiary)] mt-1">{stockIn ? 'Stock will be added to this department and the hospital total.' : 'Stock will be deducted from this department and the hospital total.'}</p></div>; })()}
              {transactionData.transactionType === 'write_off' && (<div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Batch Number {selectedItem && (selectedItem as any).StockBatch?.length ? '*' : '(required for batch-tracked items)'}</label><input type="text" required={Boolean((selectedItem as any)?.StockBatch?.length)} value={transactionData.batchNumber} onChange={e => setTransactionData({ ...transactionData, batchNumber: e.target.value })} placeholder="Enter the exact affected batch number" className={cn(INPUT, 'w-full')} /><p className="text-xs text-[var(--text-tertiary)] mt-1">For batch-tracked stock, enter the exact affected batch number. Expired or inactive batches can be written off for reconciliation.</p></div>)}
              <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Quantity *</label><input type="number" min="1" required value={transactionData.quantity} onChange={e => setTransactionData({ ...transactionData, quantity: parseInt(e.target.value) || 0 })} className={cn(INPUT, 'w-full')} /></div>
              <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Reference (Optional)</label><input type="text" placeholder="e.g., PO-123, INV-456" value={transactionData.reference} onChange={e => setTransactionData({ ...transactionData, reference: e.target.value })} className={cn(INPUT, 'w-full')} /></div>
              <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">{['write_off', 'adjustment'].includes(transactionData.transactionType) ? 'Reason *' : 'Notes'}</label><textarea rows={2} required={['write_off', 'adjustment'].includes(transactionData.transactionType)} value={transactionData.notes} onChange={e => setTransactionData({ ...transactionData, notes: e.target.value })} className={cn(INPUT, 'w-full resize-none')} placeholder="Optional notes" /></div>
              <div className="flex gap-3 pt-4 border-t border-[var(--border-color)]"><Button type="button" variant="secondary" className="flex-1" onClick={handleTransactionCancel}>Cancel</Button><Button type="submit" variant={transactionData.transactionType === 'write_off' ? 'danger' : 'soft'} className="flex-1">{transactionData.transactionType === 'write_off' ? 'Confirm Disposal' : 'Record Transaction'}</Button></div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
