import { Bill, BillLineItem, BillStatus, PaymentMode, PaymentMethod } from '@prisma/client';

// ✅ FIXED: Aligned with actual Prisma schema field names
export interface BillWithRelations extends Bill {
  Patient?: { id: string; surname: string; otherNames: string; folderNumber: string | null; contact?: string; } | null;
  CounterClient?: { id: string; name: string; ageYears: number | null; phone: string | null } | null;
  Attendance?: { id: string; attendanceNumber: string; attendanceType: string; dateTime?: Date; }; // ✅ Fixed field names
  BillLineItem?: BillLineItemWithRelations[];
  Payment?: PaymentRecord[]; // ✅ Renamed to avoid conflict
}

export interface BillLineItemWithRelations extends BillLineItem {
  serviceCatalog?: { id: string; name: string; code: string; serviceType: string; };
  voidedBy?: { id: string; fullName: string; };
}

// ✅ FIXED: Aligned with actual Prisma Payment model
export interface PaymentRecord {
  id: string;
  billId: string;
  amount: any; // Decimal
  paymentMethod: PaymentMethod; // ✅ Fixed from paymentMode
  transactionDate: Date;        // ✅ Fixed from paymentDate
  reference: string | null;     // ✅ Fixed from referenceNumber
  receivedById: string;         // ✅ Fixed from paidBy
  notes: string | null;
  createdAt: Date;
  allocations?: { id: string; paymentId: string; billLineItemId: string; amount: any; billLineItem?: BillLineItem }[];
}

export interface CreateBillInput {
  // Exactly one of these identifies who is being billed.
  patientId?: string;
  counterClientId?: string;
  attendanceId?: string;
  paymentMode?: PaymentMode;
  insuranceProviderId?: string;
  corporateAccountId?: string;
  items: {
    serviceCatalogId: string;
    quantity: number;
    unitPrice: number;
    insuranceCoveredPercent?: number;
  }[];
}

export interface UpdateBillInput {
  // General bill editing is intentionally limited to non-financial notes.
  // Totals, status and balances are derived from auditable billing workflows.
  notes?: string;
}

// ✅ FIXED: Aligned with Prisma Payment model
export interface AddPaymentInput {
  amount: number;
  paymentMethod: PaymentMethod; // ✅ Fixed from paymentMode
  reference?: string;           // ✅ Fixed from referenceNumber
  notes?: string;
  idempotencyKey?: string;
  selectedLineItemIds?: string[];
}

/**
 * Money handed back against a payment recorded on this bill. The amount may be
 * less than the payment's unrefunded remainder; several partial refunds are allowed.
 */
export interface RefundPaymentInput {
  paymentId: string;
  amount: number;
  refundMethod?: PaymentMethod;
  reference?: string;
  reason: string;
  idempotencyKey?: string;
}

export interface BillFilter {
  patientId?: string;
  counterClientId?: string;
  status?: BillStatus | BillStatus[];
  paymentMode?: PaymentMode;
  dateFrom?: Date;
  dateTo?: Date;
  attendanceId?: string;
  page?: number;
  limit?: number;
}

export interface VoidLineItemInput {
  reason: string;
}