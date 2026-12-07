// backend/src/modules/insuranceClaim/InsuranceClaimValidators.ts
import { z } from 'zod';

export const GenerateClaimSchema = z.object({
  attendanceId: z.string().min(1, 'attendanceId is required'),
});

export const UpdateClaimDraftSchema = z.object({
  claimCheckCode: z.string().max(5).regex(/^\d{0,5}$/, 'CCC must contain up to five digits').optional(),
  notes: z.string().max(5000).optional(),
  preAuthNumber: z.string().max(100).optional(),
  principalGDRG: z.string().max(50).optional(),
  mdcCode: z.string().max(20).optional(),
  // The NHIS header fields the claim form edits. Without them here, validateBody strips them and
  // the desk's edits to type of service, attendance, outcome and dates never reach the database.
  typeOfService: z.enum(['OPD', 'IPD', 'DIA', 'PHC']).optional(),
  // DIA claims have no type of attendance; the field is blank for that service type.
  typeOfAttendance: z.enum(['EAE', 'CFU', 'ANC', 'PNC']).or(z.literal('')).optional(),
  serviceOutcome: z.enum(['DISC', 'DIED', 'TFOT', 'ABSC']).optional(),
  datesOfService: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).min(1).max(366).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const ClaimItemSchema = z.object({
  itemCategory: z.enum(['diagnosis', 'investigation', 'medicine', 'procedure', 'service', 'gdrg']),
  itemType: z.string().max(4).nullable().optional(),
  code: z.string(),
  description: z.string().min(1),
  quantity: z.number().int().nonnegative().optional(),
  noOfDays: z.number().int().positive().nullable().optional(),
  unitPrice: z.number().nonnegative().optional(),
  lineTotal: z.number().nonnegative().optional(),
  serviceDate: z.string().nullable().optional(),
  // Structured prescription details can legitimately exceed 200 characters when dosage,
  // frequency, duration, route, instructions and quantity unit are combined.
  // The database column is TEXT, so allow a practical bounded length without truncating clinical data.
  prescriptionText: z.string().max(2000).nullable().optional(),
  clinician: z.string().max(200).nullable().optional(),
  prescriberNo: z.string().max(100).nullable().optional(),
  billLineItemId: z.string().nullable().optional(),
  serviceCatalogId: z.string().nullable().optional(),
  diagnosisId: z.string().nullable().optional(),
  gdrgTariffId: z.string().nullable().optional(),
  labTestId: z.string().nullable().optional(),
  scanId: z.string().nullable().optional(),
  procedureId: z.string().nullable().optional(),
  medicationId: z.string().nullable().optional(),
}).superRefine((item, ctx) => {
  // Zero is valid only for a prescribed medicine not supplied by the hospital.
  if (item.quantity === 0 && item.itemCategory !== 'medicine') {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['quantity'], message: 'Only medicine claim lines may have zero quantity.' });
  }
  if (!item.code.trim() && !(item.itemCategory === 'medicine' && item.quantity === 0)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['code'], message: 'A code is required for every billable claim item.' });
  }
});

export const ReplaceClaimItemsSchema = z.object({
  // A draft may temporarily have no line items while a user removes/rebuilds its sections.
  // Finalization separately requires at least one payable item.
  items: z.array(ClaimItemSchema),
});

export const GenerateBatchSchema = z.object({
  insuranceType: z.enum(['nhis', 'private', 'corporate']),
  periodYear: z.number().int().min(2000).max(2100),
  periodMonth: z.number().int().min(1).max(12),
  insuranceProviderId: z.string().min(1).optional(),
  corporateAccountId: z.string().min(1).optional(),
  description: z.string().max(500).optional(),
});
export const PremierPatientPaymentSchema = z.object({
  amount: z.number().positive().max(10000000),
  paymentMethod: z.enum(['cash', 'mobile_money', 'card', 'bank_transfer', 'cheque']),
  reference: z.string().max(120).optional(),
  idempotencyKey: z.string().min(8).max(120),
  notes: z.string().max(1000).optional(),
});
