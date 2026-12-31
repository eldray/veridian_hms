import { formatDate } from '../utils/dateFormat';
import { useSmartBack } from '../utils/useSmartBack';
// src/pages/InvoiceManagement.tsx - COMPLETE UPDATED VERSION WITH SEARCHABLE ITEMS
// Consistency fixes vs pasted version:
//  - Pagination: always rendered in one place (was only inside the non-empty branch),
//    totalPages never 0, safePage clamps so filtering can't strand you on an empty page.
//  - Created By: resolved from createdById via useUserStore when User is not embedded
//    (same id-instead-of-name bug as StockTransactions) + titleCase names.
//  - Detail modal: Received At shows Ward OR Department (was Department only).
//  - Search also matches the resolved creator name.
// Searchable item picker, form, print, export and store calls preserved.
import { useEffect, useState, useRef, useMemo } from 'react';
import { confirmDialog } from '../context/ConfirmDialog';
import { useStockStore } from '../store/stockStore';
import { useAuthStore } from '../store/authStore';
import { useToast } from '../store/toastStore';
import { useDepartmentStore } from '../store/departmentStore';
import { useWardStore } from '../store/wardStore';
import { useUserStore } from '../store/userStore';
import { useHospitalStore } from '../store/hospitalStore';
import { getSuppliers, createSupplier, updateSupplier, type SupplierRecord } from '../api';
import {
  Plus, Search, FileText, Edit, Trash2, RefreshCw, Download, Eye, Filter, X, Package,
  Building, Calendar, DollarSign, AlertCircle, CheckCircle, Printer, ChevronDown,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  Button, cn, INPUT, PageHeader, Pagination, SearchInput, SELECT, StatCard,
  TABLE_SHELL, TD, TD_MONO, TD_MUTED, TH, TH_ROW, TR,
} from '../components/ui';

const getLocalDateInputValue = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};
const getDefaultInvoiceDateRange = () => {
  const today = new Date();
  return {
    startDate: getLocalDateInputValue(new Date(today.getFullYear(), today.getMonth(), 1)),
    endDate: getLocalDateInputValue(today),
  };
};

const titleCase = (s: any) => String(s ?? '').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).trim();

interface InvoiceItem { id?: string; stockItemId: string; quantity: number; unitCost: number | null; batchNumber?: string; expiryDate?: string; recoveredFromMovement?: boolean; stockItem?: { name: string; unitOfMeasure?: string; currentStock?: number }; StockItem?: { name: string; unitOfMeasure: string; currentStock?: number }; }
interface Invoice {
  id: string; invoiceNumber: string; supplierName: string; supplierId?: string | null; invoiceDate: string; totalAmount: number; notes?: string;
  createdById: string; createdAt: string; updatedAt: string; invoiceItem?: InvoiceItem[]; InvoiceItem?: InvoiceItem[]; invoiceItems?: InvoiceItem[]; items?: InvoiceItem[];
  user?: { fullName: string }; User?: { fullName: string }; stockTransaction?: Array<{ id: string; transactionType?: string; stockItemId?: string; quantity?: number; stockItem?: { name: string; drugCode?: string; unitOfMeasure?: string }; StockItem?: { name: string; drugCode?: string; unitOfMeasure?: string } }>; StockTransaction?: Array<{ id: string; transactionType?: string; stockItemId?: string; quantity?: number; stockItem?: { name: string; drugCode?: string; unitOfMeasure?: string }; StockItem?: { name: string; drugCode?: string; unitOfMeasure?: string } }>; receivedAtDepartmentId?: string; receivedAtDepartment?: { id: string; name: string };
  receivedAtWardId?: string; receivedAtWard?: { id: string; wardName: string };
}

interface SearchableStockItemSelectProps { value: string; onChange: (value: string) => void; items: any[]; placeholder?: string; }

function SearchableStockItemSelect({ value, onChange, items, placeholder = 'Search for an item...' }: SearchableStockItemSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedLabel, setSelectedLabel] = useState('');
  const wrapperRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (value) { const selected = items.find(item => item.id === value); setSelectedLabel(selected ? `${selected.name} (${selected.currentStock} ${selected.unitOfMeasure} available)` : ''); }
    else setSelectedLabel('');
  }, [value, items]);
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) { if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) setIsOpen(false); }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);
  const filteredItems = items.filter(item =>
    item.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (item.drugCode || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (item.category || '').toLowerCase().includes(searchTerm.toLowerCase())
  );
  const handleSelect = (item: any) => { onChange(item.id); setSelectedLabel(`${item.name} (${item.currentStock} ${item.unitOfMeasure} available)`); setIsOpen(false); setSearchTerm(''); };
  return (
    <div ref={wrapperRef} className="relative w-full">
      <div onClick={() => setIsOpen(!isOpen)} className="w-full px-3 py-2 bg-[var(--bg-card)] border border-[var(--border-color)] rounded-lg cursor-pointer flex items-center justify-between hover:border-[var(--icon-cyan-text)] transition-colors">
        <span className={`text-sm ${selectedLabel ? 'text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]'}`}>{selectedLabel || placeholder}</span>
        <ChevronDown className={`w-4 h-4 text-[var(--text-tertiary)] transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </div>
      {isOpen && (
        <div className="absolute z-50 w-full mt-1 bg-[var(--bg-card)] border border-[var(--border-color)] rounded-lg shadow-lg overflow-hidden">
          <div className="p-2 border-b border-[var(--border-color)]">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 transform -translate-y-1/2 text-[var(--text-tertiary)]" />
              <input type="text" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder="Search by name, code, or category..." className="w-full pl-10 pr-4 py-2 bg-[var(--bg-main)] border border-[var(--border-color)] rounded-lg text-[var(--text-primary)] text-sm focus:outline-none focus:border-[var(--icon-cyan-text)]" autoFocus onClick={(e) => e.stopPropagation()} />
            </div>
            <div className="text-xs text-[var(--text-tertiary)] mt-1">{filteredItems.length} of {items.length} items found</div>
          </div>
          <div className="max-h-60 overflow-y-auto">
            {filteredItems.length === 0 ? (
              <div className="p-4 text-center text-[var(--text-tertiary)] text-sm">{searchTerm ? 'No matching items found' : 'No items available'}</div>
            ) : filteredItems.map((item) => {
              const isSelected = value === item.id;
              return (
                <button key={item.id} onClick={() => handleSelect(item)} className={`w-full text-left px-3 py-2 hover:bg-[var(--bg-main)] transition-colors ${isSelected ? 'bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]' : 'text-[var(--text-primary)]'}`}>
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-medium text-sm">{item.name}</span>
                      <div className="flex items-center gap-2 text-xs text-[var(--text-tertiary)]">
                        <span>Stock: {item.currentStock} {item.unitOfMeasure}</span>
                        {item.drugCode && <span>• Code: {item.drugCode}</span>}
                        {item.category && <span>• {item.category}</span>}
                      </div>
                    </div>
                    {isSelected && <CheckCircle className="w-4 h-4 text-[var(--icon-cyan-text)]" />}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

const getInvoiceItems = (invoice: Invoice | null | undefined): InvoiceItem[] => {
  if (!invoice) return [];
  // API normalizeResponse converts Prisma relation keys to camelCase.
  // Keep the legacy PascalCase aliases as a compatibility fallback.
  const savedItems = invoice.invoiceItem ?? invoice.InvoiceItem ?? invoice.invoiceItems ?? invoice.items ?? [];
  if (savedItems.length) {
    return savedItems.map((item) => ({
      ...item,
      StockItem: item.stockItem ?? item.StockItem,
    }));
  }

  // Older invoices may have no InvoiceItem rows. Recover the actual received
  // lines from the purchase movements linked to the invoice.
  const movements = invoice.stockTransaction ?? invoice.StockTransaction ?? [];
  return movements
    .filter((movement) => movement.transactionType === 'purchase' && movement.stockItemId)
    .map((movement) => ({
      id: movement.id,
      stockItemId: movement.stockItemId as string,
      quantity: Number(movement.quantity || 0),
      unitCost: null,
      batchNumber: undefined,
      recoveredFromMovement: true,
      StockItem: movement.stockItem ?? movement.StockItem,
    }));
};

const getInvoiceItemCount = (invoice: Invoice): number => getInvoiceItems(invoice).length;

export default function InvoiceManagement() {
  const goBack = useSmartBack('/dashboard/stock');
  const { purchaseInvoices, stockItems, getPurchaseInvoices, getPurchaseInvoice, getStockItems, createPurchaseInvoice, updatePurchaseInvoice, deletePurchaseInvoice, isLoading } = useStockStore();
  const { departments, getDepartments } = useDepartmentStore();
  const { wards, getWards } = useWardStore();
  const { hasRole } = useAuthStore();
  const { users, getAllUsers } = useUserStore();
  const { hospital } = useHospitalStore();
  const { success, error: toastError } = useToast();
  const navigate = useNavigate();
  // Match API permissions: Pharmacy/Admin may create or edit; only Admin may delete.
  const canManageInvoices = hasRole(['super_admin', 'admin', 'pharmacist']);
  const canDeleteInvoices = hasRole(['super_admin', 'admin']);
  const canViewStaffDirectory = hasRole(['super_admin', 'admin', 'hr_officer']);
  const [searchTerm, setSearchTerm] = useState('');
  const [supplierFilter, setSupplierFilter] = useState('all');
  const [invoiceDateRange, setInvoiceDateRange] = useState(getDefaultInvoiceDateRange);
  const [showFilters, setShowFilters] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [showSupplierModal, setShowSupplierModal] = useState(false);
  const [showSupplierEditor, setShowSupplierEditor] = useState(false);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [editingSupplier, setEditingSupplier] = useState<SupplierRecord | null>(null);
  const [supplierForm, setSupplierForm] = useState({ name: '', contactPerson: '', phone: '', email: '', address: '', notes: '', isActive: true });
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [formData, setFormData] = useState({
    invoiceNumber: '', supplierName: '', supplierId: '', invoiceDate: new Date().toISOString().split('T')[0], totalAmount: 0, notes: '',
    receivingLocationType: 'department' as 'department' | 'ward', receivedAtDepartmentId: '', receivedAtWardId: '',
    invoiceItems: [],
  });
  const [draftInvoiceItem, setDraftInvoiceItem] = useState({ stockItemId: '', quantity: 1, unitCost: 0, batchNumber: '', expiryDate: '' });

  useEffect(() => { loadData(); }, []);
  const loadData = async () => {
    try {
      // Pharmacy and Records can read purchase invoices but are not allowed to
      // browse the staff directory. Do not make invoice loading depend on that
      // separately protected HR endpoint.
      const requests = [getPurchaseInvoices(), getStockItems(), getDepartments(), getWards()];
      if (canViewStaffDirectory) requests.push(getAllUsers());
      await Promise.all(requests);
      const supplierRows = await getSuppliers();
      setSuppliers(Array.isArray(supplierRows) ? supplierRows : []);
    } catch (err) {
      console.error('Failed to load purchase invoice data:', err);
      toastError('Load failed', 'Could not load purchase invoice data');
    }
  };

  // Created By — resolve id to name when User is not embedded.
  const userNameById = useMemo(() => {
    const m = new Map<string, string>();
    (users || []).forEach((u: any) => { if (u?.id) m.set(String(u.id), (u.fullName || u.name || '').trim()); });
    return m;
  }, [users]);
  const getCreator = (inv: Invoice) => {
    const embedded = (inv.User?.fullName || '').trim();
    if (embedded) return titleCase(embedded);
    const resolved = inv.createdById ? userNameById.get(String(inv.createdById)) : undefined;
    return resolved ? titleCase(resolved) : 'Unknown';
  };

  const invoices = purchaseInvoices || [];
  const getUniqueSuppliers = () => Array.from(new Set([...suppliers.map(s => s.name), ...invoices.map(inv => inv.supplierName)].filter(Boolean))).sort();
  const dateFilteredInvoices = invoices.filter(invoice => {
    // Invoice dates are calendar dates; compare their YYYY-MM-DD portion to avoid
    // timezone shifts moving an invoice into the previous/next day.
    const invoiceDate = String(invoice.invoiceDate || '').slice(0, 10);
    return (!invoiceDateRange.startDate || invoiceDate >= invoiceDateRange.startDate) &&
      (!invoiceDateRange.endDate || invoiceDate <= invoiceDateRange.endDate);
  });
  const filteredInvoices = dateFilteredInvoices.filter(invoice => {
    const q = searchTerm.toLowerCase();
    const matchesSearch = !q ||
      invoice.invoiceNumber?.toLowerCase().includes(q) ||
      invoice.supplierName?.toLowerCase().includes(q) ||
      getCreator(invoice).toLowerCase().includes(q);
    const matchesSupplier = supplierFilter === 'all' || invoice.supplierName === supplierFilter;
    return matchesSearch && matchesSupplier;
  });
  const sortedInvoices = [...filteredInvoices].sort((a, b) => new Date(b.invoiceDate).getTime() - new Date(a.invoiceDate).getTime());
  const totalPages = Math.max(1, Math.ceil(sortedInvoices.length / itemsPerPage));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedInvoices = sortedInvoices.slice((safePage - 1) * itemsPerPage, safePage * itemsPerPage);
  const handlePageChange = (page: number) => setCurrentPage(Math.max(1, Math.min(page, totalPages)));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validItems = formData.invoiceItems.filter(item => item.stockItemId && item.quantity > 0 && item.unitCost > 0);
    if (validItems.length === 0) { toastError('Validation', 'Please add at least one valid invoice item'); return; }
    try {
      const submitData = {
        ...formData, totalAmount: calculateTotal(), supplierName: formData.supplierName.trim(), supplierId: formData.supplierId || undefined,
        receivedAtDepartmentId: formData.receivingLocationType === 'department' ? (formData.receivedAtDepartmentId || undefined) : undefined,
        receivedAtWardId: formData.receivingLocationType === 'ward' ? (formData.receivedAtWardId || undefined) : undefined,
        invoiceItems: validItems.map(item => ({ stockItemId: item.stockItemId, quantity: item.quantity, unitCost: item.unitCost, batchNumber: item.batchNumber, expiryDate: item.expiryDate })),
      };
      if (editingInvoice) { await updatePurchaseInvoice(editingInvoice.id, submitData); success('Updated', 'Invoice updated successfully'); }
      else { await createPurchaseInvoice(submitData); success('Created', 'Invoice created and stock updated'); }
      setShowForm(false); setEditingInvoice(null); resetForm(); await loadData();
    } catch (err: any) { console.error('Failed to save invoice:', err); toastError('Save failed', err.message || 'Could not save invoice'); }
  };
  const handleViewInvoice = async (invoice: Invoice) => {
    // The paginated invoice list may omit nested lines in older/API-normalized responses.
    // Always load the canonical invoice detail before rendering its item table.
    setSelectedInvoice(invoice);
    setShowDetailModal(true);
    try {
      const detailed = await getPurchaseInvoice(invoice.id);
      setSelectedInvoice(detailed as Invoice);
    } catch (err: any) {
      console.error('Failed to load purchase invoice details:', err);
      toastError('Details unavailable', err?.response?.data?.message || err?.message || 'Could not load the invoice items.');
    }
  };

  const handleDelete = async (id: string) => {
    if (!(await confirmDialog({ title: 'Delete invoice', message: 'Delete this invoice? This will reverse all stock movements.', confirmText: 'Delete' }))) return;
    try { await deletePurchaseInvoice(id); success('Deleted', 'Invoice deleted and stock reversed'); await loadData(); }
    catch (err: any) { console.error('Failed to delete invoice:', err); toastError('Delete failed', err.message || 'Could not delete invoice'); }
  };
  const handleEdit = (invoice: Invoice) => {
    setEditingInvoice(invoice);
    setDraftInvoiceItem({ stockItemId: '', quantity: 1, unitCost: 0, batchNumber: '', expiryDate: '' });
    setFormData({
      invoiceNumber: invoice.invoiceNumber, supplierName: invoice.supplierName, supplierId: invoice.supplierId || suppliers.find(s => s.name.toLowerCase() === invoice.supplierName.toLowerCase())?.id || '', invoiceDate: invoice.invoiceDate.split('T')[0],
      totalAmount: invoice.totalAmount, notes: invoice.notes || '',
      receivingLocationType: invoice.receivedAtWardId ? 'ward' : 'department',
      receivedAtDepartmentId: invoice.receivedAtDepartmentId || '', receivedAtWardId: invoice.receivedAtWardId || '',
      invoiceItems: getInvoiceItems(invoice).map(item => ({ stockItemId: item.stockItemId, quantity: item.quantity, unitCost: Number(item.unitCost || 0), batchNumber: item.batchNumber || '', expiryDate: item.expiryDate ? item.expiryDate.split('T')[0] : '' })),
    });
    setShowForm(true);
  };
  const resetForm = () => {
    setFormData({ invoiceNumber: '', supplierName: '', supplierId: '', invoiceDate: new Date().toISOString().split('T')[0], totalAmount: 0, notes: '', receivingLocationType: 'department', receivedAtDepartmentId: '', receivedAtWardId: '', invoiceItems: [] });
    setDraftInvoiceItem({ stockItemId: '', quantity: 1, unitCost: 0, batchNumber: '', expiryDate: '' });
    setEditingInvoice(null);
  };
  const openNewSupplier = () => {
    setEditingSupplier(null);
    setSupplierForm({ name: '', contactPerson: '', phone: '', email: '', address: '', notes: '', isActive: true });
    setShowSupplierEditor(true);
  };
  const openEditSupplier = (supplier: SupplierRecord) => {
    setEditingSupplier(supplier);
    setSupplierForm({
      name: supplier.name || '', contactPerson: supplier.contactPerson || '', phone: supplier.phone || '',
      email: supplier.email || '', address: supplier.address || '', notes: supplier.notes || '', isActive: supplier.isActive,
    });
    setShowSupplierEditor(true);
  };
  const saveSupplier = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      const payload = { ...supplierForm, name: supplierForm.name.trim() };
      const saved = editingSupplier
        ? await updateSupplier(editingSupplier.id, payload)
        : await createSupplier(payload);
      const supplierRows = await getSuppliers();
      setSuppliers(Array.isArray(supplierRows) ? supplierRows : []);
      setFormData(prev => ({ ...prev, supplierId: saved.id, supplierName: saved.name }));
      setShowSupplierEditor(false);
      setShowSupplierModal(false);
      success(editingSupplier ? 'Supplier updated' : 'Supplier added', saved.name);
    } catch (err: any) {
      toastError('Supplier not saved', err?.response?.data?.message || err.message || 'Could not save supplier');
    }
  };

  const addDraftInvoiceItem = () => {
    if (!draftInvoiceItem.stockItemId) { toastError('Select an item', 'Search for and select a stock item before adding it.'); return; }
    if (!Number.isSafeInteger(draftInvoiceItem.quantity) || draftInvoiceItem.quantity <= 0) { toastError('Check quantity', 'Enter a positive whole-number quantity.'); return; }
    if (!Number.isFinite(draftInvoiceItem.unitCost) || draftInvoiceItem.unitCost <= 0) { toastError('Check unit cost', 'Enter a unit cost greater than zero.'); return; }
    if (formData.invoiceItems.some(item => item.stockItemId === draftInvoiceItem.stockItemId)) { toastError('Duplicate item', 'This stock item is already on the invoice. Update its existing line instead.'); return; }
    setFormData(prev => ({ ...prev, invoiceItems: [...prev.invoiceItems, draftInvoiceItem], totalAmount: calculateTotalWithItems([...prev.invoiceItems, draftInvoiceItem]) }));
    setDraftInvoiceItem({ stockItemId: '', quantity: 1, unitCost: 0, batchNumber: '', expiryDate: '' });
  };
  const removeInvoiceItem = (index: number) => setFormData(prev => ({ ...prev, invoiceItems: prev.invoiceItems.filter((_, i) => i !== index) }));
  const updateInvoiceItem = (index: number, field: string, value: any) => {
    // Single functional update — the pasted version called setFormData twice, the second
    // one recomputing the total from stale items. One update keeps item + total in sync.
    setFormData(prev => {
      const invoiceItems = prev.invoiceItems.map((item, i) => i === index ? { ...item, [field]: value } : item);
      return { ...prev, invoiceItems, totalAmount: calculateTotalWithItems(invoiceItems) };
    });
  };
  const calculateTotalWithItems = (items: any[]) => items.reduce((total, item) => total + (item.quantity * item.unitCost), 0);
  const calculateTotal = () => calculateTotalWithItems(formData.invoiceItems);
  const getStockItemName = (id: string) => { const item = stockItems.find(i => i.id === id); return item?.name || 'Unknown Item'; };
  const getStockItemUnit = (id: string) => { const item = stockItems.find(i => i.id === id); return item?.unitOfMeasure || 'unit'; };
  const getReceivedAt = (inv: Invoice) => inv.receivedAtWard?.wardName || inv.receivedAtDepartment?.name || '—';

  const exportToCSV = () => {
    const headers = ['Invoice Number', 'Supplier', 'Date', 'Total Amount', 'Items Count', 'Created By'];
    const csvData = sortedInvoices.map(inv => [inv.invoiceNumber, inv.supplierName, formatDate(inv.invoiceDate), inv.totalAmount.toFixed(2), getInvoiceItemCount(inv), getCreator(inv)]);
    const csvContent = [headers, ...csvData].map(row => row.map(field => `"${String(field).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `invoices-${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
    success('Exported', `${sortedInvoices.length} invoices exported to CSV`);
  };
  const printInvoice = (invoice: Invoice) => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;
    const escape = (value: unknown) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const items = getInvoiceItems(invoice);
    const total = Number(invoice.totalAmount) || items.reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unitCost) || 0), 0);
    const rows = items.map((item, index) => {
      const quantity = Number(item.quantity) || 0;
      const unitCost = item.unitCost == null ? null : Number(item.unitCost);
      const itemName = item.StockItem?.name || item.stockItem?.name || getStockItemName(item.stockItemId);
      return `<tr><td class="muted">${index + 1}</td><td>${escape(itemName)}</td><td class="num">${quantity.toLocaleString('en-GH')}</td><td class="num">${unitCost == null ? '—' : `GHS ${unitCost.toFixed(2)}`}</td><td class="num">${unitCost == null ? '—' : `GHS ${(quantity * unitCost).toFixed(2)}`}</td><td>${escape(item.batchNumber || '—')}</td></tr>`;
    }).join('') || '<tr><td colspan="6" class="empty">No invoice items recorded.</td></tr>';
    const hospitalName = hospital?.name || 'Hospital';
    const hospitalMeta = [hospital?.address, hospital?.phone && `Tel: ${hospital.phone}`, hospital?.email].filter(Boolean).map(escape).join(' · ');
    printWindow.document.write(`<!DOCTYPE html><html lang="en-GH"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Purchase invoice ${escape(invoice.invoiceNumber)}</title>
<style>
:root{--ink:#17211b;--muted:#647067;--rule:#d7ded8;--wash:#f3f6f3;--accent:#14532d}
*{box-sizing:border-box}body{margin:0;background:#e9eeea;color:var(--ink);font:10pt/1.45 "Segoe UI",Arial,sans-serif}
.toolbar{position:sticky;top:0;z-index:5;display:flex;justify-content:center;gap:8px;padding:12px;background:#fff;border-bottom:1px solid var(--rule)}
.toolbar button{padding:8px 18px;border:1px solid var(--accent);border-radius:6px;background:var(--accent);color:#fff;font-weight:600;cursor:pointer}.toolbar .alt{background:#fff;color:var(--accent)}
.page{width:210mm;min-height:260mm;margin:14px auto;padding:15mm;background:#fff;box-shadow:0 1px 8px #0002}
.letterhead{padding-bottom:10px;border-bottom:2px solid var(--accent)}.hospital{font-size:17pt;font-weight:750;color:var(--accent)}.hospital-meta{font-size:8.5pt;color:var(--muted);margin-top:3px}
.title{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;margin:18px 0 12px}.title h1{font-size:16pt;margin:0;letter-spacing:.04em}.ref{text-align:right;font-size:9pt;color:var(--muted)}
.details{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));border:1px solid var(--rule);margin-bottom:16px}.detail{padding:8px 10px;border-right:1px solid var(--rule);border-bottom:1px solid var(--rule)}.label{display:block;font-size:7.5pt;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);font-weight:700}.value{font-weight:600}
table{width:100%;border-collapse:collapse;font-size:9pt}th{background:var(--wash);font-size:8pt;text-transform:uppercase;letter-spacing:.04em;text-align:left}th,td{padding:8px;border:1px solid var(--rule);vertical-align:top}.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.muted{color:var(--muted)}.empty{text-align:center;color:var(--muted);padding:20px}
.total{margin:14px 0 0 auto;width:280px;padding:12px;border:1px solid var(--rule);background:var(--wash);display:flex;justify-content:space-between;font-size:12pt;font-weight:750}
.notes{margin-top:18px;padding:10px;border-left:3px solid var(--accent);background:var(--wash);white-space:pre-wrap}.signatures{display:flex;gap:24px;margin-top:48px}.signature{flex:1;border-top:1px solid var(--ink);padding-top:6px;font-size:8.5pt}.footer{margin-top:24px;padding-top:8px;border-top:1px solid var(--rule);display:flex;justify-content:space-between;gap:10px;color:var(--muted);font-size:8pt}
@page{size:A4;margin:0}@media print{body{background:#fff}.toolbar{display:none!important}.page{width:auto;min-height:0;margin:0;padding:0;box-shadow:none}.details,.total,table{break-inside:avoid}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body><div class="toolbar"><button onclick="window.print()">Print invoice</button><button class="alt" onclick="window.close()">Close</button></div><main class="page">
<header class="letterhead"><div class="hospital">${escape(hospitalName)}</div><div class="hospital-meta">${hospitalMeta}</div></header>
<div class="title"><h1>PURCHASE INVOICE</h1><div class="ref">Supplier invoice record<br><b>${escape(invoice.invoiceNumber)}</b></div></div>
<section class="details"><div class="detail"><span class="label">Invoice number</span><span class="value">${escape(invoice.invoiceNumber)}</span></div><div class="detail"><span class="label">Supplier</span><span class="value">${escape(invoice.supplierName)}</span></div><div class="detail"><span class="label">Invoice date</span><span class="value">${escape(new Date(invoice.invoiceDate).toLocaleDateString('en-GB'))}</span></div><div class="detail"><span class="label">Received at</span><span class="value">${escape(getReceivedAt(invoice))}</span></div><div class="detail"><span class="label">Recorded by</span><span class="value">${escape(getCreator(invoice))}</span></div><div class="detail"><span class="label">Items recorded</span><span class="value">${items.length}</span></div></section>
<table><thead><tr><th style="width:5%">#</th><th>Item description</th><th class="num">Qty</th><th class="num">Unit cost</th><th class="num">Line total</th><th>Batch</th></tr></thead><tbody>${rows}</tbody></table>
<div class="total"><span>Total amount</span><span>GHS ${total.toFixed(2)}</span></div>
${invoice.notes ? `<div class="notes"><span class="label">Notes</span>${escape(invoice.notes)}</div>` : ''}
<div class="signatures"><div class="signature">Received / checked by</div><div class="signature">Authorised by</div></div>
<footer class="footer"><span>${escape(hospitalName)} · Purchase invoice ${escape(invoice.invoiceNumber)}</span><span>Printed ${escape(new Date().toLocaleString('en-GB'))}</span></footer>
</main></body></html>`);
    printWindow.document.close();
    printWindow.focus();
  };
  const clearFilters = () => {
    setSearchTerm('');
    setSupplierFilter('all');
    setInvoiceDateRange(getDefaultInvoiceDateRange());
    setCurrentPage(1);
  };
  const hasActiveFilters = searchTerm !== '' || supplierFilter !== 'all' ||
    invoiceDateRange.startDate !== getDefaultInvoiceDateRange().startDate ||
    invoiceDateRange.endDate !== getDefaultInvoiceDateRange().endDate;
  const summaryStats = {
    totalInvoices: filteredInvoices.length,
    totalSpent: filteredInvoices.reduce((sum, inv) => sum + (Number(inv.totalAmount) || 0), 0),
    uniqueSuppliers: new Set(filteredInvoices.map(inv => inv.supplierName).filter(Boolean)).size,
    totalItems: filteredInvoices.reduce((sum, inv) => sum + getInvoiceItemCount(inv), 0),
  };
  const activeStockItems = stockItems.filter(item => item.isActive);

  return (
    <div className="space-y-4 sm:space-y-5 p-3 sm:p-4 lg:space-y-6 lg:p-6">
      <PageHeader title="Purchase Invoices" subtitle="Manage supplier purchases and stock updates" icon={FileText} accent="yellow" onBack={goBack}
        actions={(
          <>
            <Button variant="soft" accent="green" icon={Download} disabled={sortedInvoices.length === 0} onClick={exportToCSV}>Export CSV</Button>
            <Button icon={RefreshCw} loading={isLoading} onClick={loadData}>Refresh</Button>
            <Button variant={showFilters || hasActiveFilters ? 'soft' : 'secondary'} accent="cyan" icon={Filter} onClick={() => setShowFilters(!showFilters)}>Filters{hasActiveFilters && <span className="ml-1 w-2 h-2 bg-[var(--icon-red-text)] rounded-full"></span>}</Button>
            {canManageInvoices && (<Button variant="soft" accent="purple" icon={Building} onClick={() => navigate('/dashboard/suppliers')}>Manage Suppliers</Button>)}
            {canManageInvoices && (<Button variant="soft" accent="cyan" icon={Plus} onClick={() => setShowForm(true)}>New Invoice</Button>)}
          </>
        )} />
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Total Invoices" icon={FileText} accent="cyan" value={summaryStats.totalInvoices} />
        <StatCard label="Total Spent" size="money" icon={DollarSign} accent="green" value={`$${summaryStats.totalSpent.toFixed(2)}`} />
        <StatCard label="Suppliers" icon={Building} accent="purple" value={summaryStats.uniqueSuppliers} />
        <StatCard label="Items Purchased" icon={Package} accent="yellow" value={summaryStats.totalItems} />
      </div>
      {showFilters && (
        <div className="bg-[var(--bg-card)] rounded-xl p-5 shadow-sm border border-[var(--border-color)]">
          <div className="flex items-center justify-between mb-4 pb-3 border-b border-[var(--border-color)]">
            <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2"><Filter className="w-4 h-4" />Filter Invoices</h3>
            <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Close filters" onClick={() => setShowFilters(false)} />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">From date</label>
              <input type="date" value={invoiceDateRange.startDate} max={invoiceDateRange.endDate || undefined}
                onChange={e => { setInvoiceDateRange(prev => ({ ...prev, startDate: e.target.value })); setCurrentPage(1); }}
                className={cn(INPUT, 'w-full')} />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">To date</label>
              <input type="date" value={invoiceDateRange.endDate} min={invoiceDateRange.startDate || undefined}
                max={getLocalDateInputValue(new Date())}
                onChange={e => { setInvoiceDateRange(prev => ({ ...prev, endDate: e.target.value })); setCurrentPage(1); }}
                className={cn(INPUT, 'w-full')} />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Supplier</label>
              <select value={supplierFilter} onChange={e => { setSupplierFilter(e.target.value); setCurrentPage(1); }} className={cn(SELECT, 'w-full')}>
                <option value="all">All Suppliers</option>
                {getUniqueSuppliers().map(supplier => (<option key={supplier} value={supplier}>{supplier}</option>))}
              </select>
            </div>
            <div className="flex items-end gap-2"><Button variant="secondary" onClick={clearFilters}>Clear Filters</Button></div>
          </div>
        </div>
      )}
      <div className="flex flex-col sm:flex-row gap-4">
        <SearchInput className="flex-1" placeholder="Search by invoice number, supplier, or creator..." value={searchTerm} onChange={(v) => { setSearchTerm(v); setCurrentPage(1); }} />
        <div className="flex items-center gap-2">
          <span className="text-sm text-[var(--text-secondary)]">Show:</span>
          <select value={itemsPerPage} onChange={(e) => { setItemsPerPage(Number(e.target.value)); setCurrentPage(1); }} className={cn(SELECT)}>
            <option value={10}>10</option><option value={25}>25</option><option value={50}>50</option><option value={100}>100</option>
          </select>
          <span className="text-sm text-[var(--text-secondary)]">per page</span>
        </div>
      </div>
      {isLoading ? (
        <div className="space-y-3">{[...Array(5)].map((_, i) => (<div key={i} className="bg-[var(--bg-card)] rounded-xl p-4 border border-[var(--border-color)] animate-pulse"><div className="flex items-center gap-4"><div className="h-10 w-10 bg-[var(--bg-main)] rounded-lg"></div><div className="flex-1"><div className="h-4 bg-[var(--bg-main)] rounded w-1/4 mb-2"></div><div className="h-3 bg-[var(--bg-main)] rounded w-1/2"></div></div></div></div>))}</div>
      ) : sortedInvoices.length === 0 ? (
        <div className="bg-[var(--bg-card)] rounded-xl p-6 text-center border border-[var(--border-color)]">
          <div className="w-12 h-12 bg-[var(--bg-main)] rounded-full flex items-center justify-center mx-auto mb-3"><FileText className="w-6 h-6 text-[var(--text-tertiary)]" /></div>
          <h3 className="text-base font-semibold text-[var(--text-primary)] mb-1">No Invoices Found</h3>
          <p className="text-sm text-[var(--text-secondary)] mb-4">{hasActiveFilters ? 'Try adjusting your search or filter criteria' : 'Get started by creating your first purchase invoice'}</p>
          {hasActiveFilters ? (<Button variant="soft" accent="cyan" icon={X} onClick={clearFilters}>Clear All Filters</Button>) : canManageInvoices && (<Button variant="soft" accent="cyan" icon={Plus} onClick={() => setShowForm(true)}>Create First Invoice</Button>)}
        </div>
      ) : (
        <div className={TABLE_SHELL}>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className={TH_ROW}><tr>
                <th className={TH}>Invoice #</th><th className={TH}>Supplier</th><th className={TH}>Received At</th><th className={TH}>Date</th>
                <th className={cn(TH, 'text-right')}>Total Amount</th><th className={cn(TH, 'text-center')}>Items</th><th className={TH}>Created By</th><th className={cn(TH, 'text-center')}>Actions</th>
              </tr></thead>
              <tbody>
                {paginatedInvoices.map(invoice => (
                  <tr key={invoice.id} className={TR}>
                    <td className={TD_MONO}>{invoice.invoiceNumber}</td>
                    <td className={TD}><div className="flex items-center gap-2"><Building className="w-3.5 h-3.5 text-[var(--text-tertiary)]" /><span className="text-[var(--text-primary)]">{invoice.supplierName}</span></div></td>
                    <td className={TD_MUTED}>{getReceivedAt(invoice)}</td>
                    <td className={TD}><div className="flex items-center gap-2"><Calendar className="w-3.5 h-3.5 text-[var(--text-tertiary)]" /><span className="text-[var(--text-secondary)]">{formatDate(invoice.invoiceDate)}</span></div></td>
                    <td className={cn(TD, 'text-right font-bold text-[var(--icon-green-text)]')}>${invoice.totalAmount.toFixed(2)}</td>
                    <td className={cn(TD, 'text-center')}><span className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-full bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]"><Package className="w-3 h-3" />{getInvoiceItemCount(invoice)} items</span></td>
                    <td className={TD_MUTED}>{getCreator(invoice)}</td>
                    <td className={cn(TD, 'text-center')}>
                      <div className="flex items-center justify-center gap-1.5">
                        <Button size="xs" variant="ghost" iconOnly icon={Eye} className="text-[var(--icon-cyan-text)]" aria-label="View details" onClick={() => handleViewInvoice(invoice)} />
                        <Button size="xs" variant="ghost" iconOnly icon={Printer} className="text-[var(--icon-purple-text)]" aria-label="Print invoice" onClick={() => printInvoice(invoice)} />
                        {canManageInvoices && <Button size="xs" variant="ghost" iconOnly icon={Edit} className="text-[var(--icon-yellow-text)]" aria-label="Edit invoice" onClick={() => handleEdit(invoice)} />}
                        {canDeleteInvoices && <Button size="xs" variant="ghost" iconOnly icon={Trash2} className="text-[var(--icon-red-text)]" aria-label="Delete invoice" onClick={() => handleDelete(invoice.id)} />}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {/* Pagination — always in the same place, like StockTransactions / Referrals, even with 0 rows */}
      <Pagination page={safePage} totalPages={totalPages} itemsPerPage={itemsPerPage} totalItems={sortedInvoices.length} noun="invoices" onChange={handlePageChange} />

      {showForm && (
        <div className="fixed inset-0 bg-black/50 flex items-start sm:items-center justify-center p-3 sm:p-4 z-50 overflow-y-auto overscroll-contain" onClick={() => { setShowForm(false); resetForm(); }}>
          <div className="bg-[var(--bg-card)] rounded-xl w-full max-w-7xl max-h-[calc(100dvh-1.5rem)] flex flex-col overflow-hidden shadow-2xl border border-[var(--border-color)]" onClick={e => e.stopPropagation()}>
            <div className="sticky top-0 z-20 bg-[var(--bg-card)] border-b-[3px] border-[var(--icon-cyan-text)] px-4 sm:px-5 md:px-6 py-4 flex items-center justify-between">
              <div>
                <p className="text-[15px] font-bold tracking-[3px] uppercase text-[var(--icon-cyan-text)]">Purchase Invoice</p>
                <h2 className="text-xl font-bold text-[var(--text-primary)] mt-1">{editingInvoice ? 'Edit Invoice' : 'Create Purchase Invoice'}</h2>
                <p className="text-xs text-[var(--text-secondary)] mt-1">Record supplier details, received location and stock items.</p>
              </div>
              <Button variant="ghost" iconOnly icon={X} aria-label="Close" onClick={() => { setShowForm(false); resetForm(); }} />
            </div>
            <form onSubmit={handleSubmit} className="px-5 md:px-8 py-5 space-y-4 bg-[var(--bg-main)] overflow-y-auto min-h-0">
              <section className="bg-[var(--bg-card)] border border-[var(--border-color)] rounded-xl p-5 md:p-6 shadow-sm space-y-4">
                <div className="flex items-center gap-2 pb-3 border-b border-[var(--border-color)]"><Building className="w-4 h-4 text-[var(--icon-cyan-text)]" /><h3 className="text-sm font-bold text-[var(--text-primary)]">Invoice Information</h3></div>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-[1fr_1.2fr_2.1fr_1fr] gap-3 items-end">
                <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Invoice Number *</label><input type="text" required disabled={!!editingInvoice} placeholder="INV-001" value={formData.invoiceNumber} onChange={e => setFormData({ ...formData, invoiceNumber: e.target.value })} className={cn(INPUT, 'w-full disabled:opacity-75')} /></div>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Supplier *</label>
                  <div className="flex gap-2">
                    <select required value={formData.supplierId} onChange={e => {
                      const supplier = suppliers.find(item => item.id === e.target.value);
                      setFormData(prev => ({ ...prev, supplierId: e.target.value, supplierName: supplier?.name || '' }));
                    }} className={cn(SELECT, 'w-full min-w-0')}>
                      <option value="">Select supplier...</option>
                      {suppliers.filter(supplier => supplier.isActive || supplier.id === formData.supplierId).map(supplier => (
                        <option key={supplier.id} value={supplier.id}>{supplier.name}{!supplier.isActive ? ' (Inactive)' : ''}</option>
                      ))}
                    </select>
                    <Button type="button" variant="soft" accent="purple" icon={Plus} onClick={openNewSupplier} title="Add supplier" />
                  </div>
                </div>
                <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Received At Department/Store or Ward *</label>
                  <div className="grid grid-cols-2 gap-2">
                    <select value={formData.receivingLocationType} disabled={!!editingInvoice} onChange={e => setFormData({ ...formData, receivingLocationType: e.target.value as 'department' | 'ward', receivedAtDepartmentId: '', receivedAtWardId: '' })} className={cn(SELECT, 'w-full disabled:opacity-75')}>
                      <option value="department">Department / Store</option><option value="ward">Ward</option>
                    </select>
                    {formData.receivingLocationType === 'department' ? (
                      <select required disabled={!!editingInvoice} value={formData.receivedAtDepartmentId} onChange={e => setFormData({ ...formData, receivedAtDepartmentId: e.target.value })} className={cn(SELECT, 'w-full disabled:opacity-75')}><option value="">Select department...</option>{departments.map(dept => <option key={dept.id} value={dept.id}>{dept.name}</option>)}</select>
                    ) : (
                      <select required disabled={!!editingInvoice} value={formData.receivedAtWardId} onChange={e => setFormData({ ...formData, receivedAtWardId: e.target.value })} className={cn(SELECT, 'w-full disabled:opacity-75')}><option value="">Select ward...</option>{wards.filter(ward => ward.isActive).map(ward => <option key={ward.id} value={ward.id}>{ward.wardName}</option>)}</select>
                    )}
                  </div>
                </div>
                <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Invoice Date *</label><input type="date" required value={formData.invoiceDate} onChange={e => setFormData({ ...formData, invoiceDate: e.target.value })} className={cn(INPUT, 'w-full')} /></div>
              </div>
              </section>
              <section className="bg-[var(--bg-card)] border border-[var(--border-color)] rounded-xl p-5 md:p-6 shadow-sm space-y-4">
                <div className="flex items-center gap-2 pb-3 border-b border-[var(--border-color)]"><Package className="w-4 h-4 text-[var(--icon-cyan-text)]" /><h3 className="text-sm font-bold text-[var(--text-primary)]">Invoice items</h3><span className="px-2 py-0.5 rounded-full text-xs font-bold bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]">{formData.invoiceItems.length}</span></div>
                {editingInvoice && <div className="flex items-start gap-2.5 p-3 bg-[var(--icon-yellow-bg)]/20 border border-[var(--icon-yellow-bg)]/30 rounded-lg text-xs text-[var(--text-secondary)]"><AlertCircle className="w-4 h-4 text-[var(--icon-yellow-text)] shrink-0 mt-0.5" /><span>Items cannot be modified after an invoice is created to preserve stock logs. To change items, close this form, delete the invoice, and create a new one.</span></div>}
                {!editingInvoice && (
                  <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] p-3 md:p-4 space-y-3">
                    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_110px_140px_150px_160px_auto] gap-3 items-end">
                      <label className="block text-xs font-semibold text-[var(--text-secondary)]">Search stock item
                        <SearchableStockItemSelect value={draftInvoiceItem.stockItemId} onChange={(value) => setDraftInvoiceItem(item => ({ ...item, stockItemId: value }))} items={activeStockItems.filter(item => !formData.invoiceItems.some(line => line.stockItemId === item.id))} placeholder="Search by name, code or category…" />
                      </label>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)]">Quantity
                        <input type="number" min="1" step="1" value={draftInvoiceItem.quantity} onChange={event => setDraftInvoiceItem(item => ({ ...item, quantity: Number.parseInt(event.target.value, 10) || 0 }))} className={cn(INPUT, 'mt-1 w-full text-center')} />
                      </label>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)]">Unit cost
                        <input type="number" min="0.01" step="0.01" value={draftInvoiceItem.unitCost || ''} onChange={event => setDraftInvoiceItem(item => ({ ...item, unitCost: Number.parseFloat(event.target.value) || 0 }))} className={cn(INPUT, 'mt-1 w-full text-right')} />
                      </label>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)]">Batch number
                        <input type="text" value={draftInvoiceItem.batchNumber} onChange={event => setDraftInvoiceItem(item => ({ ...item, batchNumber: event.target.value }))} placeholder="Optional" className={cn(INPUT, 'mt-1 w-full')} />
                      </label>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)]">Expiry date
                        <input type="date" value={draftInvoiceItem.expiryDate} onChange={event => setDraftInvoiceItem(item => ({ ...item, expiryDate: event.target.value }))} className={cn(INPUT, 'mt-1 w-full')} />
                      </label>
                      <Button type="button" variant="soft" icon={Plus} onClick={addDraftInvoiceItem} disabled={!draftInvoiceItem.stockItemId}>Add item</Button>
                    </div>
                    <p className="text-xs text-[var(--text-tertiary)]">Select a stock item, enter its quantity and cost, then add it to the invoice table.</p>
                  </div>
                )}
                <div className="overflow-x-auto rounded-lg border border-[var(--border-color)]">
                  <table className="w-full min-w-[1050px] text-sm">
                    <thead className={TH_ROW}><tr>
                      <th className={TH}>Stock item</th><th className={cn(TH, 'w-28 text-center')}>Quantity</th>
                      <th className={cn(TH, 'w-36 text-right')}>Unit cost</th><th className={cn(TH, 'w-40')}>Batch number</th>
                      <th className={cn(TH, 'w-44')}>Expiry date</th>{!editingInvoice && <th className={cn(TH, 'w-12 text-center')}></th>}
                    </tr></thead>
                    <tbody>
                      {formData.invoiceItems.map((item, index) => (
                        <tr key={item.stockItemId || index} className={TR}>
                          <td className={cn(TD, 'min-w-[320px]')}><div className="font-medium text-[var(--text-primary)]">{getStockItemName(item.stockItemId)}</div><div className="mt-0.5 text-xs text-[var(--text-tertiary)]">{getStockItemUnit(item.stockItemId)}</div></td>
                          <td className={TD}><input type="number" min="1" required disabled={!!editingInvoice} value={item.quantity} onChange={event => updateInvoiceItem(index, 'quantity', Number.parseInt(event.target.value, 10) || 0)} className={cn(INPUT, 'w-full text-center disabled:opacity-75')} /></td>
                          <td className={TD}><input type="number" step="0.01" min="0" required disabled={!!editingInvoice} value={item.unitCost} onChange={event => updateInvoiceItem(index, 'unitCost', Number.parseFloat(event.target.value) || 0)} className={cn(INPUT, 'w-full text-right disabled:opacity-75')} /></td>
                          <td className={TD}><input type="text" placeholder="Optional" disabled={!!editingInvoice} value={item.batchNumber} onChange={event => updateInvoiceItem(index, 'batchNumber', event.target.value)} className={cn(INPUT, 'w-full disabled:opacity-75')} /></td>
                          <td className={TD}><input type="date" disabled={!!editingInvoice} value={item.expiryDate} onChange={event => updateInvoiceItem(index, 'expiryDate', event.target.value)} className={cn(INPUT, 'w-full disabled:opacity-75')} /></td>
                          {!editingInvoice && <td className={cn(TD, 'text-center')}><Button type="button" variant="ghost" size="xs" iconOnly icon={Trash2} aria-label="Remove item" className="text-[var(--icon-red-text)]" onClick={() => removeInvoiceItem(index)} /></td>}
                        </tr>
                      ))}
                      {formData.invoiceItems.length === 0 && <tr><td colSpan={editingInvoice ? 5 : 6} className="px-3 py-8 text-center text-xs text-[var(--text-tertiary)]">No items added yet. Search for a stock item above, enter quantity and cost, then click Add item.</td></tr>}
                    </tbody>
                    <tfoot className="bg-[var(--bg-main)] border-t border-[var(--border-color)]"><tr>
                      <td colSpan={editingInvoice ? 4 : 5} className="px-3 py-2.5 text-right text-sm font-semibold text-[var(--text-secondary)]">Invoice total</td>
                      <td className="px-3 py-2.5 text-right font-bold text-[var(--icon-cyan-text)]">${calculateTotal().toFixed(2)}</td>
                    </tr></tfoot>
                  </table>
                </div>
              </section>
              <section className="grid grid-cols-1 lg:grid-cols-[1.5fr_1fr] gap-4 bg-[var(--bg-card)] border border-[var(--border-color)] rounded-xl p-4 shadow-sm items-end">
                <div><label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Notes</label><textarea placeholder="Additional notes about this invoice..." rows={2} value={formData.notes} onChange={e => setFormData({ ...formData, notes: e.target.value })} className={cn(INPUT, 'w-full resize-none')} /></div>
                <div className="bg-[var(--bg-main)] rounded-lg p-4 border border-[var(--border-color)]">
                  <div className="flex justify-between items-center mb-2"><span className="text-sm text-[var(--text-secondary)]">Subtotal:</span><span className="text-sm font-medium text-[var(--text-primary)]">${calculateTotal().toFixed(2)}</span></div>
                  <div className="flex justify-between items-center pt-2 border-t border-[var(--border-color)]"><span className="text-base font-bold text-[var(--text-primary)]">Total:</span><span className="text-xl font-bold text-[var(--icon-cyan-text)]">${calculateTotal().toFixed(2)}</span></div>
                </div>
              </section>
              <div className="sticky bottom-0 flex gap-3 pt-4 border-t border-[var(--border-color)] bg-[var(--bg-main)]">
                <Button variant="secondary" className="flex-1" onClick={() => { setShowForm(false); resetForm(); }}>Cancel</Button>
                <Button type="submit" variant="soft" accent="cyan" className="flex-1" disabled={formData.invoiceItems.length === 0}>{editingInvoice ? 'Update Invoice' : 'Create Invoice'}</Button>
              </div>
            </form>
          </div>
        </div>
      )}
      {showSupplierModal && (
        <div className="fixed inset-0 bg-black/50 flex items-start sm:items-center justify-center p-3 sm:p-4 z-[60] overflow-y-auto overscroll-contain" onClick={() => setShowSupplierModal(false)}>
          <div className="bg-[var(--bg-card)] rounded-xl w-full max-w-5xl max-h-[calc(100dvh-1.5rem)] flex flex-col overflow-hidden shadow-2xl border border-[var(--border-color)]" onClick={event => event.stopPropagation()}>
            <div className="px-4 sm:px-5 py-4 border-b border-[var(--border-color)] flex items-center justify-between gap-3">
              <div><h2 className="text-lg font-bold text-[var(--text-primary)]">Supplier Management</h2><p className="text-xs text-[var(--text-secondary)] mt-1">Keep supplier contacts and purchase history in one place.</p></div>
              <div className="flex items-center gap-2">
                <Button variant="soft" accent="purple" icon={Plus} onClick={openNewSupplier}>Add Supplier</Button>
                <Button variant="ghost" iconOnly icon={X} aria-label="Close suppliers" onClick={() => setShowSupplierModal(false)} />
              </div>
            </div>
            <div className="p-5 overflow-auto">
              <div className="overflow-x-auto border border-[var(--border-color)] rounded-lg">
                <table className="w-full text-sm">
                  <thead className={TH_ROW}><tr><th className={TH}>Supplier</th><th className={TH}>Contact</th><th className={TH}>Phone</th><th className={cn(TH, 'text-center')}>Invoices</th><th className={cn(TH, 'text-right')}>Total Purchases</th><th className={TH}>Last Purchase</th><th className={TH}>Status</th><th className={cn(TH, 'text-center')}>Action</th></tr></thead>
                  <tbody>
                    {suppliers.map(supplier => (
                      <tr key={supplier.id} className={TR}>
                        <td className={cn(TD, 'font-medium text-[var(--text-primary)]')}>{supplier.name}</td>
                        <td className={TD_MUTED}>{supplier.contactPerson || '—'}</td>
                        <td className={TD_MUTED}>{supplier.phone || '—'}</td>
                        <td className={cn(TD, 'text-center tabular-nums')}>{supplier.invoiceCount || 0}</td>
                        <td className={cn(TD, 'text-right font-medium tabular-nums')}>GHS {Number(supplier.totalPurchaseValue || 0).toFixed(2)}</td>
                        <td className={TD_MUTED}>{supplier.lastPurchaseDate ? formatDate(supplier.lastPurchaseDate) : '—'}</td>
                        <td className={TD}><span className={supplier.isActive ? 'text-[var(--icon-green-text)]' : 'text-[var(--text-tertiary)]'}>{supplier.isActive ? 'Active' : 'Inactive'}</span></td>
                        <td className={cn(TD, 'text-center')}><Button size="xs" variant="ghost" icon={Edit} onClick={() => openEditSupplier(supplier)}>Edit</Button></td>
                      </tr>
                    ))}
                    {suppliers.length === 0 && <tr><td colSpan={8} className="px-4 py-10 text-center text-sm text-[var(--text-tertiary)]">No suppliers recorded yet. Add your first supplier.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
      {showSupplierEditor && (
        <div className="fixed inset-0 bg-black/60 flex items-start sm:items-center justify-center p-3 sm:p-4 z-[70] overflow-y-auto overscroll-contain" onClick={() => setShowSupplierEditor(false)}>
          <form onSubmit={saveSupplier} className="bg-[var(--bg-card)] rounded-xl w-full max-w-xl max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain p-4 sm:p-5 shadow-2xl border border-[var(--border-color)] space-y-4" onClick={event => event.stopPropagation()}>
            <div className="flex items-center justify-between"><div><h3 className="text-base font-bold text-[var(--text-primary)]">{editingSupplier ? 'Edit Supplier' : 'Add Supplier'}</h3><p className="text-xs text-[var(--text-secondary)] mt-1">Only the supplier name is required.</p></div><Button type="button" variant="ghost" iconOnly icon={X} aria-label="Close" onClick={() => setShowSupplierEditor(false)} /></div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-xs font-medium text-[var(--text-secondary)] sm:col-span-2">Supplier name *<input required value={supplierForm.name} onChange={e => setSupplierForm(prev => ({ ...prev, name: e.target.value }))} className={cn(INPUT, 'mt-1 w-full')} placeholder="Supplier or company name" /></label>
              <label className="text-xs font-medium text-[var(--text-secondary)]">Contact person<input value={supplierForm.contactPerson} onChange={e => setSupplierForm(prev => ({ ...prev, contactPerson: e.target.value }))} className={cn(INPUT, 'mt-1 w-full')} /></label>
              <label className="text-xs font-medium text-[var(--text-secondary)]">Phone<input value={supplierForm.phone} onChange={e => setSupplierForm(prev => ({ ...prev, phone: e.target.value }))} className={cn(INPUT, 'mt-1 w-full')} placeholder="024..." /></label>
              <label className="text-xs font-medium text-[var(--text-secondary)]">Email<input type="email" value={supplierForm.email} onChange={e => setSupplierForm(prev => ({ ...prev, email: e.target.value }))} className={cn(INPUT, 'mt-1 w-full')} /></label>
              <label className="text-xs font-medium text-[var(--text-secondary)]">Address<input value={supplierForm.address} onChange={e => setSupplierForm(prev => ({ ...prev, address: e.target.value }))} className={cn(INPUT, 'mt-1 w-full')} /></label>
              <label className="text-xs font-medium text-[var(--text-secondary)] sm:col-span-2">Notes<textarea rows={2} value={supplierForm.notes} onChange={e => setSupplierForm(prev => ({ ...prev, notes: e.target.value }))} className={cn(INPUT, 'mt-1 w-full resize-none')} /></label>
              {editingSupplier && <label className="flex items-center gap-2 text-sm text-[var(--text-secondary)] sm:col-span-2"><input type="checkbox" checked={supplierForm.isActive} onChange={e => setSupplierForm(prev => ({ ...prev, isActive: e.target.checked }))} /> Active supplier</label>}
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-[var(--border-color)]"><Button type="button" variant="secondary" onClick={() => setShowSupplierEditor(false)}>Cancel</Button><Button type="submit" variant="soft" accent="purple">{editingSupplier ? 'Save Changes' : 'Save Supplier'}</Button></div>
          </form>
        </div>
      )}
      {showDetailModal && selectedInvoice && (
        <div className="fixed inset-0 bg-black/50 flex items-start sm:items-center justify-center p-3 sm:p-4 z-50 overflow-y-auto overscroll-contain" onClick={() => setShowDetailModal(false)}>
          <div className="bg-[var(--bg-card)] rounded-xl w-full max-w-3xl max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain" onClick={e => e.stopPropagation()}>
            <div className="sticky top-0 bg-[var(--bg-card)] border-b border-[var(--border-color)] px-4 sm:px-6 py-4 flex items-center justify-between gap-3">
              <div><h2 className="text-lg font-bold text-[var(--text-primary)]">Invoice Details</h2><p className="text-xs text-[var(--text-secondary)] font-mono">{selectedInvoice.invoiceNumber}</p></div>
              <Button variant="ghost" iconOnly icon={X} aria-label="Close" onClick={() => setShowDetailModal(false)} />
            </div>
            <div className="p-6 space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div><p className="text-xs text-[var(--text-secondary)]">Supplier</p><p className="text-sm font-medium text-[var(--text-primary)] mt-0.5">{selectedInvoice.supplierName}</p></div>
                <div><p className="text-xs text-[var(--text-secondary)]">Received At</p><p className="text-sm font-medium text-[var(--text-primary)] mt-0.5">{getReceivedAt(selectedInvoice)}</p></div>
                <div><p className="text-xs text-[var(--text-secondary)]">Invoice Date</p><p className="text-sm text-[var(--text-primary)] mt-0.5">{formatDate(selectedInvoice.invoiceDate)}</p></div>
                <div><p className="text-xs text-[var(--text-secondary)]">Created By</p><p className="text-sm text-[var(--text-primary)] mt-0.5">{getCreator(selectedInvoice)}</p></div>
                <div><p className="text-xs text-[var(--text-secondary)]">Created At</p><p className="text-sm text-[var(--text-primary)] mt-0.5">{new Date(selectedInvoice.createdAt).toLocaleString()}</p></div>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-3">Invoice Items</h3>
                {getInvoiceItems(selectedInvoice).some(item => item.recoveredFromMovement) && <div className="mb-3 rounded-lg border border-[var(--icon-yellow-bg)] bg-[var(--icon-yellow-bg)]/20 px-3 py-2 text-xs text-[var(--text-secondary)]">These item names and received quantities were recovered from the stock receipt ledger. Original unit costs and batch details were not stored for these lines, so they are intentionally not estimated.</div>}
                <div className="border border-[var(--border-color)] rounded-lg overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className={TH_ROW}><tr><th className={TH}>Item</th><th className={cn(TH, 'text-center')}>Quantity</th><th className={cn(TH, 'text-right')}>Unit Cost</th><th className={cn(TH, 'text-right')}>Total</th><th className={TH}>Batch #</th></tr></thead>
                    <tbody>
                      {getInvoiceItems(selectedInvoice).map((item, idx) => (
                        <tr key={idx} className={TR}>
                          <td className={cn(TD, 'whitespace-normal')}>{item.StockItem?.name || getStockItemName(item.stockItemId)}</td>
                          <td className={cn(TD, 'text-center')}>{item.quantity} {item.StockItem?.unitOfMeasure || item.stockItem?.unitOfMeasure || getStockItemUnit(item.stockItemId)}</td>
                          <td className={cn(TD, 'text-right')}>{item.unitCost == null ? '—' : `${Number(item.unitCost).toFixed(2)}`}</td>
                          <td className={cn(TD, 'text-right font-medium text-[var(--icon-green-text)]')}>{item.unitCost == null ? '—' : `${(item.quantity * Number(item.unitCost)).toFixed(2)}`}</td>
                          <td className={TD_MUTED}>{item.batchNumber || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-[var(--bg-main)] border-t border-[var(--border-color)]"><tr><td colSpan={3} className="px-4 py-2 text-right font-bold text-[var(--text-primary)]">Total:</td><td className="px-4 py-2 text-right font-bold text-[var(--icon-green-text)]">${selectedInvoice.totalAmount.toFixed(2)}</td><td></td></tr></tfoot>
                  </table>
                </div>
              </div>
              {selectedInvoice.notes && (<div><h3 className="text-sm font-semibold text-[var(--text-primary)] mb-2">Notes</h3><div className="bg-[var(--bg-main)] p-3 rounded-lg border border-[var(--border-color)]"><p className="text-sm text-[var(--text-secondary)]">{selectedInvoice.notes}</p></div></div>)}
              <div className="flex justify-end gap-3 pt-4 border-t border-[var(--border-color)]">
                <Button variant="soft" accent="purple" icon={Printer} onClick={() => printInvoice(selectedInvoice)}>Print</Button>
                <Button variant="soft" accent="cyan" onClick={() => setShowDetailModal(false)}>Close</Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
