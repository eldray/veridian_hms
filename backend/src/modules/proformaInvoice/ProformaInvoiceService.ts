import { PrismaClient, Prisma, ProformaInvoiceStatus } from '@prisma/client';
import { BaseService } from '../../shared/base/BaseService';
import { ProformaInvoiceRepository } from './ProformaInvoiceRepository';
import { NotFoundError, ValidationError } from '../../utils/errors';
import { computeLineTax, loadTaxConfiguration, mergeTaxBreakdowns } from '../../utils/tax';
import { calculateNHISMedicineAllocation, isPayerCovered, resolveConfiguredNHISTariff, resolveUnitPrice } from '../../utils/pricing';

// ✅ Helper to safely convert Prisma Decimal objects to JS numbers for math
const toNumber = (val: any): number => val ? parseFloat(val.toString()) : 0;
const money2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
// Prescribing levels NHIA recognises; billing uses the same list to decide a medicine is covered.
const NHIS_PRESCRIBING_LEVELS = ['A', 'M', 'B1', 'B2', 'C', 'D', 'SM'];

export class ProformaInvoiceService extends BaseService {
  private repository: ProformaInvoiceRepository;
  private prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    super('ProformaInvoiceService');
    this.prisma = prisma;
    this.repository = new ProformaInvoiceRepository(prisma);
  }

  private async generateReferenceNumber(): Promise<string> {
    const year = new Date().getFullYear();
    const month = String(new Date().getMonth() + 1).padStart(2, '0');
    const count = await this.prisma.proformaInvoice.count({
      where: { createdAt: { gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1) } }
    });
    return `EST-${year}${month}-${String(count + 1).padStart(4, '0')}`;
  }

  // ✅ FIXED: Safely parse Decimals before math
  private calculateTotals(items: any[], discount: number = 0) {
    // The estimate total is what the client pays: for NHIS the covered share of a line is
    // settled by the scheme, so it is left out of the subtotal (and the tax, which was already
    // worked out on the client's share only).
    const subtotal = items.reduce((sum, item) => sum + (item.patientResponsibility !== undefined
      ? toNumber(item.patientResponsibility)
      : toNumber(item.unitPrice) * item.quantity), 0);
    // Line tax is already component-resolved (VAT + levies), so the invoice total
    // is the sum of the stored amounts rather than a fresh percentage calculation.
    const taxAmount = items.reduce((sum, item) => sum + toNumber(item.vatAmount), 0);
    return { subtotal, taxAmount, totalAmount: subtotal + taxAmount - discount };
  }

  // The catalog carries a price per payment mode, so a line left blank is filled
  // from the tier that matches the basis the line was raised on — not always cash.
  private tierPrice(pricing: any, basis: string): number {
    const row = Array.isArray(pricing) ? pricing[0] : pricing;
    if (!row) return 0;
    const byBasis: Record<string, string> = {
      cash: 'cashPrice', nhis: 'nhisPrice', private_insurance: 'insurancePrice', corporate: 'corporatePrice',
    };
    return toNumber(row[byBasis[basis] || 'cashPrice']);
  }

  /**
   * Prices every line of an estimate. For NHIS lines linked to the catalog, coverage is decided
   * here with the same rules billing uses, so an estimate shows what NHIS covers and what the
   * client actually pays instead of quoting the full tariff as the client's cost:
   *  - a covered service is priced at the NHIS tariff, covered 100% by the scheme;
   *  - a covered medicine follows its NHIS payer rule (coverage, prescribing level, tariff);
   *  - anything not covered falls back to the cash price and is fully the client's to pay.
   */
  private async processItems(items: any[], taxConfig: any) {
    const processedItems: any[] = [];
    const lineTaxes: any[] = [];
    const now = new Date();
    let nhisProviderId: string | null | undefined;

    for (const item of items) {
      let pricing: any = null;
      let nhisCoveredPerUnit: number | null = null; // set only when coverage was decided for this line

      if (item.serviceCatalogId) {
        const isNhisLine = item.pricingBasis === 'nhis';
        if (isNhisLine && nhisProviderId === undefined) {
          nhisProviderId = (await this.prisma.insuranceProvider.findFirst({ where: { type: 'nhis', isActive: true }, select: { id: true } }))?.id ?? null;
        }
        const pricingWhere: any = isNhisLine
          ? { isActive: true, effectiveDate: { lte: now }, OR: [{ expiryDate: null }, { expiryDate: { gt: now } }] }
          : { isActive: true };
        const include: any = { pricing: { where: pricingWhere, take: 1, orderBy: { effectiveDate: 'desc' } } }; // 1-to-N pricing
        if (isNhisLine) include.StockItem = { include: { payerRules: { where: { insuranceProviderId: nhisProviderId ?? '' }, take: 1 } } };

        const service: any = await this.prisma.serviceCatalog.findUnique({ where: { id: item.serviceCatalogId }, include });
        if (!service) throw new NotFoundError(`Service catalog item not found: ${item.serviceCatalogId}`);
        pricing = Array.isArray(service.pricing) ? service.pricing[0] : service.pricing;

        if (isNhisLine && pricing) {
          if (service.stockItemId) {
            const cashPrice = toNumber(pricing.cashPrice);
            if (!(cashPrice > 0)) throw new ValidationError(`No valid active cash price is configured for medicine: ${service.name}`);
            const rule = service.StockItem?.payerRules?.[0];
            const tariff = resolveConfiguredNHISTariff(rule?.tariffPrice, pricing.nhisPrice);
            const inWindow = !!rule && (!rule.effectiveFrom || rule.effectiveFrom <= now) && (!rule.effectiveTo || rule.effectiveTo >= now);
            const covered = !!rule && rule.isCovered === true && inWindow && tariff !== null &&
              NHIS_PRESCRIBING_LEVELS.includes(String(rule.prescribingLevel ?? '').trim().toUpperCase());
            let allocation;
            try {
              allocation = calculateNHISMedicineAllocation({
                cashPrice, nhisTariff: tariff ?? 0, covered,
                copaymentMode: rule?.copaymentMode,
                copaymentAmount: rule?.copaymentAmount == null ? null : Number(rule.copaymentAmount),
                copaymentPercentage: rule?.copaymentPercentage ?? null,
              });
            } catch (e: any) {
              throw new ValidationError(`${service.name}: ${e?.message || 'NHIS medicine coverage is not configured correctly'}`);
            }
            item.unitPrice = money2(allocation.nhisCoveredAmount + allocation.patientPayableAmount);
            nhisCoveredPerUnit = allocation.nhisCoveredAmount;
          } else {
            const opts = { isNHISCovered: service.isNHISCovered };
            item.unitPrice = resolveUnitPrice(pricing, 'nhis', opts);
            nhisCoveredPerUnit = isPayerCovered(pricing, 'nhis', opts) ? item.unitPrice : 0;
          }
        } else if (item.unitPrice === undefined || item.unitPrice === null || item.unitPrice === '') {
          item.unitPrice = this.tierPrice(service.pricing, item.pricingBasis);
        }
      }

      const unitPrice = toNumber(item.unitPrice);
      const totalPrice = unitPrice * item.quantity;
      let isInsuranceCovered = !!item.isInsuranceCovered;
      let insuranceCoverage = toNumber(item.insuranceCoverage) || 0;
      if (nhisCoveredPerUnit !== null) {
        insuranceCoverage = money2(Math.min(totalPrice, nhisCoveredPerUnit * item.quantity));
        isInsuranceCovered = insuranceCoverage > 0;
      }
      const patientResponsibility = isInsuranceCovered ? money2(totalPrice - insuranceCoverage) : totalPrice;

      // Tax is derived from the catalog, never trusted from the browser. Custom lines
      // (no catalog link) stay exempt unless the caller supplies an explicit rate.
      const lineTax = computeLineTax(
        patientResponsibility,
        {
          isTaxable: pricing ? pricing.isTaxable === true : item.isTaxable === true,
          overrideRate: pricing ? pricing.vatRate ?? 0 : item.vatRate ?? 0,
        },
        taxConfig,
        item.pricingBasis || 'cash',
      );
      if (lineTax.total > 0) lineTaxes.push(lineTax);

      processedItems.push({
        ...item,
        unitPrice,
        vatRate: lineTax.effectiveRate,
        vatAmount: lineTax.total,
        taxBreakdown: lineTax.total > 0 ? lineTax : undefined,
        totalPrice,
        isInsuranceCovered,
        insuranceCoverage,
        patientResponsibility,
      });
    }
    return { processedItems, lineTaxes };
  }

  async create(data: any, userId: string) {
    this.logInfo('Creating proforma invoice', { patientId: data.patientId });

    // A quote can stand on its own for a walk-in client who is not registered yet,
    // so the patient is only checked when one is attached.
    if (data.patientId && !(await this.prisma.patient.findUnique({ where: { id: data.patientId } }))) throw new NotFoundError('Patient not found');
    if (data.attendanceId && !(await this.prisma.attendance.findUnique({ where: { id: data.attendanceId } }))) throw new NotFoundError('Attendance not found');
    if (data.admissionId && !(await this.prisma.admission.findUnique({ where: { id: data.admissionId } }))) throw new NotFoundError('Admission not found');
    if (data.corporateAccountId && !(await this.prisma.corporateAccount.findUnique({ where: { id: data.corporateAccountId } }))) throw new NotFoundError('Corporate account not found');

    const taxConfig = await loadTaxConfiguration(this.prisma);
    const { processedItems, lineTaxes } = await this.processItems(data.items, taxConfig);

    const { subtotal, taxAmount, totalAmount } = this.calculateTotals(processedItems, data.discount || 0);
    const taxBreakdown = mergeTaxBreakdowns(lineTaxes, processedItems[0]?.pricingBasis || 'cash');
    const validityDays = data.validityDays || 7;
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + validityDays);

    return this.repository.create({
      referenceNumber: await this.generateReferenceNumber(),
      patientId: data.patientId, attendanceId: data.attendanceId, admissionId: data.admissionId,
      corporateAccountId: data.corporateAccountId, status: 'DRAFT', subtotal, discount: data.discount || 0,
      taxAmount, taxBreakdown, totalAmount, validityDays, expiresAt, notes: data.notes, termsAndConditions: data.termsAndConditions,
      createdById: userId, items: processedItems
    });
  }

  async getAll(filters: any) {
    const result = await this.repository.findManyInvoices({
      patientId: filters.patientId, corporateAccountId: filters.accountId, status: filters.status,
      attendanceId: filters.encounterId, fromDate: filters.fromDate, toDate: filters.toDate,
      page: filters.page, limit: filters.limit
    });
    return { data: result.items, pagination: { page: result.page, limit: result.limit, total: result.total, pages: result.totalPages } };
  }

  async getById(id: string) {
    const invoice = await this.repository.findById(id);
    if (!invoice) throw new NotFoundError('Proforma invoice not found');
    return invoice;
  }

  async update(id: string, data: any, userId: string) {
    const existing = await this.repository.findById(id);
    if (!existing) throw new NotFoundError('Proforma invoice not found');
    if (existing.status !== 'DRAFT') throw new ValidationError('Only draft proforma invoices can be updated');

    let updateData: any = { notes: data.notes, termsAndConditions: data.termsAndConditions, discount: data.discount, validityDays: data.validityDays };

    if (Array.isArray(data.items)) {
      if (data.items.length === 0) throw new ValidationError('At least one proforma invoice item is required');
      const taxConfig = await loadTaxConfiguration(this.prisma);
      const { processedItems, lineTaxes } = await this.processItems(data.items, taxConfig);
      const { subtotal, taxAmount, totalAmount } = this.calculateTotals(processedItems, data.discount || existing.discount);
      const taxBreakdown = mergeTaxBreakdowns(lineTaxes, processedItems[0]?.pricingBasis || 'cash');
      updateData = { ...updateData, subtotal, taxAmount, taxBreakdown: taxBreakdown ?? Prisma.DbNull, totalAmount, items: processedItems };
    }

    if (data.validityDays && data.validityDays !== existing.validityDays) {
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + data.validityDays);
      updateData.expiresAt = expiresAt;
    }

    return this.repository.update(id, updateData);
  }

  async send(id: string, userId: string) {
    const existing = await this.repository.findById(id);
    if (!existing) throw new NotFoundError('Proforma invoice not found');
    if (existing.status !== 'DRAFT') throw new ValidationError('Only draft proforma invoices can be sent');
    return this.repository.updateStatus(id, 'SENT', { updatedAt: new Date() });
  }

  async accept(id: string, userId: string) {
    const existing = await this.repository.findById(id);
    if (!existing) throw new NotFoundError('Proforma invoice not found');
    if (existing.status !== 'SENT') throw new ValidationError('Only sent proforma invoices can be accepted');
    if (existing.expiresAt && new Date() > existing.expiresAt) throw new ValidationError('Proforma invoice has expired');
    return this.repository.updateStatus(id, 'APPROVED', { approvedById: userId, approvedAt: new Date() });
  }

  async reject(id: string, reason: string, userId: string) {
    const existing = await this.repository.findById(id);
    if (!existing) throw new NotFoundError('Proforma invoice not found');
    if (existing.status !== 'SENT') throw new ValidationError('Only sent proforma invoices can be rejected');
    return this.repository.updateStatus(id, 'REJECTED', { notes: reason });
  }

  async delete(id: string, userId: string) {
    const existing = await this.repository.findById(id);
    if (!existing) throw new NotFoundError('Proforma invoice not found');
    if (existing.status !== 'DRAFT') throw new ValidationError('Only draft proforma invoices can be deleted');
    await this.repository.delete(id);
    return { success: true };
  }

  async getStatistics(filters: any) { return this.repository.getStatistics(filters); }
  async getExpiringSoon(days: number = 7) { return this.repository.getExpiringSoon(days); }
  async getByPatientId(patientId: string) { return this.repository.findByPatient(patientId); }
  async getByCorporateAccountId(corporateAccountId: string) { return this.repository.findByCorporateAccount(corporateAccountId); }
}