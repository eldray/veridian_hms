import { formatDate } from '../utils/dateFormat';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, Edit, Plus, RefreshCw, Search, X } from 'lucide-react';
import { createSupplier, getSuppliers, updateSupplier, type SupplierRecord } from '../api';
import { useToast } from '../store/toastStore';
import { Button, INPUT, PageHeader, StatCard, TABLE_SHELL, TD, TD_MUTED, TH, TH_ROW, TR, cn } from '../components/ui';

type SupplierForm = {
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  isActive: boolean;
};

const emptyForm: SupplierForm = {
  name: '', contactPerson: '', phone: '', email: '', address: '', notes: '', isActive: true,
};

const money = (value: number) => `GHS ${Number(value || 0).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function SupplierManagement() {
  const navigate = useNavigate();
  const { success, error: toastError } = useToast();
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<SupplierRecord | null>(null);
  const [form, setForm] = useState<SupplierForm>(emptyForm);

  const loadSuppliers = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await getSuppliers();
      setSuppliers(Array.isArray(rows) ? rows : []);
    } catch (err: any) {
      toastError('Unable to load suppliers', err?.response?.data?.message || err.message || 'Please try again.');
    } finally {
      setLoading(false);
    }
  }, [toastError]);

  useEffect(() => { void loadSuppliers(); }, [loadSuppliers]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return suppliers;
    return suppliers.filter(s => [s.name, s.contactPerson, s.phone, s.email, s.address]
      .some(value => String(value || '').toLowerCase().includes(term)));
  }, [suppliers, search]);

  const activeCount = suppliers.filter(s => s.isActive).length;
  const totalPurchases = suppliers.reduce((sum, s) => sum + Number(s.totalPurchaseValue || 0), 0);
  const totalInvoices = suppliers.reduce((sum, s) => sum + Number(s.invoiceCount || 0), 0);

  const openNew = () => {
    setEditing(null);
    setForm(emptyForm);
    setShowForm(true);
  };

  const openEdit = (supplier: SupplierRecord) => {
    setEditing(supplier);
    setForm({
      name: supplier.name || '',
      contactPerson: supplier.contactPerson || '',
      phone: supplier.phone || '',
      email: supplier.email || '',
      address: supplier.address || '',
      notes: supplier.notes || '',
      isActive: supplier.isActive,
    });
    setShowForm(true);
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      const payload = { ...form, name: form.name.trim() };
      const saved = editing
        ? await updateSupplier(editing.id, payload)
        : await createSupplier(payload);
      await loadSuppliers();
      setShowForm(false);
      success(editing ? 'Supplier updated' : 'Supplier added', saved?.name || payload.name);
    } catch (err: any) {
      toastError('Supplier not saved', err?.response?.data?.message || err.message || 'Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5 lg:space-y-6 p-3 sm:p-4 lg:p-6">
      <PageHeader
        title="Suppliers"
        subtitle="Manage supplier contacts and keep track of purchase history"
        icon={Building2}
        accent="purple"
        onBack={() => navigate('/dashboard/invoices')}
        actions={(
          <>
            <Button variant="secondary" icon={RefreshCw} loading={loading} onClick={loadSuppliers}>Refresh</Button>
            <Button icon={Plus} onClick={openNew}>Add Supplier</Button>
          </>
        )}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard label="Total Suppliers" icon={Building2} accent="purple" value={suppliers.length} />
        <StatCard label="Active Suppliers" icon={Building2} accent="green" value={activeCount} />
        <StatCard label="Purchase Invoices" icon={Building2} accent="cyan" value={totalInvoices} />
        <StatCard label="Total Purchases" icon={Building2} accent="yellow" value={money(totalPurchases)} />
      </div>

      <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-tertiary)]" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search supplier, contact, phone or email..." className={cn(INPUT, 'w-full pl-9')} />
        </div>
        <p className="text-xs text-[var(--text-secondary)]">{filtered.length} supplier{filtered.length === 1 ? '' : 's'} shown</p>
      </div>

      <div className={TABLE_SHELL}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className={TH_ROW}>
              <tr>
                <th className={TH}>Supplier</th>
                <th className={TH}>Contact Person</th>
                <th className={TH}>Phone</th>
                <th className={TH}>Email</th>
                <th className={cn(TH, 'text-center')}>Invoices</th>
                <th className={cn(TH, 'text-right')}>Total Purchases</th>
                <th className={TH}>Last Purchase</th>
                <th className={TH}>Status</th>
                <th className={cn(TH, 'text-center')}>Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(supplier => (
                <tr key={supplier.id} className={TR}>
                  <td className={cn(TD, 'font-semibold text-[var(--text-primary)]')}>{supplier.name}</td>
                  <td className={TD_MUTED}>{supplier.contactPerson || '—'}</td>
                  <td className={TD_MUTED}>{supplier.phone || '—'}</td>
                  <td className={TD_MUTED}>{supplier.email || '—'}</td>
                  <td className={cn(TD, 'text-center tabular-nums')}>{supplier.invoiceCount || 0}</td>
                  <td className={cn(TD, 'text-right tabular-nums font-medium')}>{money(supplier.totalPurchaseValue)}</td>
                  <td className={TD_MUTED}>{supplier.lastPurchaseDate ? formatDate(supplier.lastPurchaseDate) : '—'}</td>
                  <td className={TD}><span className={supplier.isActive ? 'text-[var(--icon-green-text)]' : 'text-[var(--text-tertiary)]'}>{supplier.isActive ? 'Active' : 'Inactive'}</span></td>
                  <td className={cn(TD, 'text-center')}><Button size="xs" variant="ghost" icon={Edit} onClick={() => openEdit(supplier)}>Edit</Button></td>
                </tr>
              ))}
              {!loading && filtered.length === 0 && (
                <tr><td colSpan={9} className="px-5 py-14 text-center">
                  <Building2 className="w-9 h-9 mx-auto mb-3 text-[var(--text-tertiary)]" />
                  <p className="font-medium text-[var(--text-primary)]">{search ? 'No matching suppliers' : 'No suppliers recorded yet'}</p>
                  <p className="text-xs text-[var(--text-secondary)] mt-1">{search ? 'Try another search term.' : 'Add a supplier to start tracking purchase history.'}</p>
                </td></tr>
              )}
              {loading && <tr><td colSpan={9} className="px-5 py-12 text-center text-sm text-[var(--text-secondary)]">Loading suppliers...</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {showForm && (
        <div className="fixed inset-0 z-[70] bg-black/50 flex items-center justify-center p-4" onClick={() => setShowForm(false)}>
          <form onSubmit={save} onClick={event => event.stopPropagation()} className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] shadow-2xl">
            <div className="px-5 py-4 border-b border-[var(--border-color)] flex items-center justify-between">
              <div><h2 className="font-bold text-[var(--text-primary)]">{editing ? 'Edit Supplier' : 'Add Supplier'}</h2><p className="text-xs text-[var(--text-secondary)] mt-1">Only the supplier name is required. Other details are optional.</p></div>
              <Button type="button" variant="ghost" icon={X} onClick={() => setShowForm(false)} />
            </div>
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="sm:col-span-2 text-xs font-medium text-[var(--text-secondary)]">Supplier Name *
                <input required autoFocus value={form.name} onChange={e => setForm(v => ({ ...v, name: e.target.value }))} className={cn(INPUT, 'mt-1 w-full')} placeholder="Company or supplier name" />
              </label>
              <label className="text-xs font-medium text-[var(--text-secondary)]">Contact Person
                <input value={form.contactPerson} onChange={e => setForm(v => ({ ...v, contactPerson: e.target.value }))} className={cn(INPUT, 'mt-1 w-full')} />
              </label>
              <label className="text-xs font-medium text-[var(--text-secondary)]">Phone
                <input value={form.phone} onChange={e => setForm(v => ({ ...v, phone: e.target.value }))} className={cn(INPUT, 'mt-1 w-full')} />
              </label>
              <label className="text-xs font-medium text-[var(--text-secondary)]">Email
                <input type="email" value={form.email} onChange={e => setForm(v => ({ ...v, email: e.target.value }))} className={cn(INPUT, 'mt-1 w-full')} />
              </label>
              <label className="text-xs font-medium text-[var(--text-secondary)]">Address
                <input value={form.address} onChange={e => setForm(v => ({ ...v, address: e.target.value }))} className={cn(INPUT, 'mt-1 w-full')} />
              </label>
              <label className="sm:col-span-2 text-xs font-medium text-[var(--text-secondary)]">Notes
                <textarea rows={3} value={form.notes} onChange={e => setForm(v => ({ ...v, notes: e.target.value }))} className={cn(INPUT, 'mt-1 w-full resize-y')} />
              </label>
              {editing && <label className="sm:col-span-2 flex items-center gap-2 text-sm text-[var(--text-secondary)]"><input type="checkbox" checked={form.isActive} onChange={e => setForm(v => ({ ...v, isActive: e.target.checked }))} /> Active supplier</label>}
            </div>
            <div className="px-5 py-4 border-t border-[var(--border-color)] flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setShowForm(false)}>Cancel</Button>
              <Button type="submit" loading={saving} disabled={saving || !form.name.trim()}>{editing ? 'Save Changes' : 'Save Supplier'}</Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
