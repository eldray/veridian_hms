import { Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { PrismaClient } from '@prisma/client';
import { BaseController } from '../../shared/base/BaseController';
import { BillService } from './BillService';
import { AuthRequest } from '../../middleware/authMiddleware';
import { CreateBillInput, AddPaymentInput, VoidLineItemInput, RefundPaymentInput } from './BillTypes';

import prisma from '../../core/database/prisma.client';
const billService = new BillService(prisma);

// ✅ Kept your exact validation arrays
export const createBillValidation = [
  body('patientId').notEmpty().withMessage('Patient ID is required'),
  body('attendanceId').notEmpty().withMessage('Attendance ID is required'),
  body('items').isArray({ min: 1 }).withMessage('At least one line item is required'),
  body('items.*.serviceCatalogId').notEmpty().withMessage('Service catalog ID is required for each item'),
  body('items.*.quantity').isInt({ min: 1 }).withMessage('Quantity must be at least 1'),
  body('items.*.unitPrice').optional().isFloat({ min: 0 }).withMessage('Unit price must be non-negative'),
  body('paymentMode').optional().isIn(['cash', 'nhis', 'private_insurance', 'corporate']).withMessage('Invalid payment mode'),
  body('insuranceProviderId').optional().isString(),
  body('corporateAccountId').optional().isString(),
  body('insuranceProviderId').custom((value, { req }) => {
    if (['nhis', 'private_insurance'].includes(req.body.paymentMode) && !value) {
      throw new Error('Insurance Provider ID is required for insured bills');
    }
    return true;
  }),
  body('corporateAccountId').custom((value, { req }) => {
    if (req.body.paymentMode === 'corporate' && !value) {
      throw new Error('Corporate Account ID is required for corporate bills');
    }
    return true;
  })
];

export const updateBillValidation = [
  body('notes').optional().isString()
];

export const addPaymentValidation = [
  body('amount').isFloat({ min: 0.01 }).withMessage('Payment amount must be greater than 0'),
  body('paymentMethod').isIn(['cash', 'card', 'bank_transfer', 'cheque']).withMessage('Invalid payment method'), // ✅ Fixed to paymentMethod
  body('reference').optional().isString(),
  body('notes').optional().isString(),
  body('idempotencyKey').isUUID().withMessage('A valid payment idempotency key is required'),
  body('selectedLineItemIds').optional().isArray({ min: 1 }).withMessage('Select at least one bill item.'),
  body('selectedLineItemIds.*').optional().isString().notEmpty()
];

export const voidLineItemValidation = [
  body('reason').notEmpty().withMessage('Void reason is required')
];

export const refundPaymentValidation = [
  body('idempotencyKey').isUUID().withMessage('A valid refund idempotency key is required'),
  body('paymentId').notEmpty().withMessage('Select the payment being refunded'),
  body('amount').isFloat({ gt: 0 }).withMessage('A refund amount greater than zero is required'),
  body('refundMethod').optional().isIn(['cash', 'mobile_money', 'card', 'bank_transfer', 'cheque']).withMessage('Invalid refund method'),
  body('reference').optional().isString().isLength({ max: 120 }).withMessage('Reference is too long'),
  body('reason').trim().isLength({ min: 3, max: 500 }).withMessage('A refund reason of at least 3 characters is required')
];

export const applyWaiverValidation = [
  body('waiverId').notEmpty().withMessage('Waiver ID is required')
];

export class BillController extends BaseController {
  
  getBills = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const { patientId, attendanceId, status, paymentMode, dateFrom, dateTo, page = 1, limit = 50 } = req.query;
    const pageNum = Math.max(1, parseInt(page as string));
    const limitNum = Math.min(100, Math.max(1, parseInt(limit as string)));

    const filters: any = { page: pageNum, limit: limitNum };
    if (patientId) filters.patientId = patientId;
    // AttendanceDetails requests bills for one visit. Preserve this filter so the
    // patient-wide billing list cannot leak into an attendance-scoped view.
    if (attendanceId) filters.attendanceId = String(attendanceId);
    if (status) filters.status = typeof status === 'string' && status.includes(',') ? status.split(',').map((s: string) => s.trim()) : status;
    if (paymentMode) filters.paymentMode = paymentMode;
    if (dateFrom) filters.dateFrom = new Date(dateFrom as string);
    if (dateTo) filters.dateTo = new Date(dateTo as string);

    const result = await billService.getAllBills(filters, pageNum, limitNum);
    return this.paginated(res, result.bills, { page: pageNum, limit: limitNum, total: result.total }, 'Bills retrieved successfully');
  });

  getBillById = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      const bill = await billService.getBillById(req.params.id);
      return this.ok(res, bill, 'Bill retrieved successfully');
    } catch (error: any) {
      if (error.message === 'Bill not found') return this.notFound(res, 'Bill');
      if (error.message?.includes('payment history cannot be deleted')) return this.conflict(res, error.message);
      throw error;
    }
  });

  createBill = [
    ...createBillValidation,
    this.asyncHandler(async (req: AuthRequest, res: Response) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return this.badRequest(res, 'Validation failed', errors.array() as any[]);
      if (!req.user?.id) return this.unauthorized(res, 'User authentication required');

      const bill = await billService.createBill(req.body as CreateBillInput, req.user.id);
      return this.created(res, bill, 'Bill created successfully');
    })
  ];

  updateBill = [
    ...updateBillValidation,
    this.asyncHandler(async (req: AuthRequest, res: Response) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return this.badRequest(res, 'Validation failed', errors.array() as any[]);

      try {
        const bill = await billService.updateBill(req.params.id, req.body);
        return this.ok(res, bill, 'Bill updated successfully');
      } catch (error: any) {
        if (error.message === 'Bill not found') return this.notFound(res, 'Bill');
        if (error.message?.startsWith('Cannot directly edit bill financial field')) return this.badRequest(res, error.message);
        throw error;
      }
    })
  ];

  deleteBill = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      if (!req.user?.id) return this.unauthorized(res, 'User authentication required');
      await billService.deleteBill(req.params.id, req.user.id);
      return this.ok(res, null, 'Bill deleted successfully');
    } catch (error: any) {
      if (error.message === 'Bill not found') return this.notFound(res, 'Bill');
      if (/cannot be deleted|payment history cannot be deleted/i.test(error.message || '')) return this.conflict(res, error.message);
      throw error;
    }
  });

  addPaymentToBill = [
    ...addPaymentValidation,
    this.asyncHandler(async (req: AuthRequest, res: Response) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return this.badRequest(res, 'Validation failed', errors.array() as any[]);
      if (!req.user?.id) return this.unauthorized(res, 'User authentication required');

      try {
        const result = await billService.addPayment(req.params.id, req.body as AddPaymentInput, req.user.id);
        (req as any).auditHandled = true;
        return this.ok(res, result, 'Payment added successfully');
      } catch (error: any) {
        if (error.message === 'Bill not found') return this.notFound(res, 'Bill');
        // Payment validation/race failures are expected client conflicts, not server crashes.
        if (error?.statusCode === 409 || /exceeds the patient's outstanding balance|cancelled bill|payment is still pending|confirmed Mobile Money intent|confirmed through the MTN MoMo workflow|already been used for another bill|already been used with different payment details|fully paid bill/i.test(error.message || '')) {
          return this.conflict(res, error.message);
        }
        if (error?.statusCode === 400 || /payment amount must be greater than zero/i.test(error.message || '')) {
          return this.badRequest(res, error.message);
        }
        throw error;
      }
    })
  ];

  refundPayment = [
    ...refundPaymentValidation,
    this.asyncHandler(async (req: AuthRequest, res: Response) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return this.badRequest(res, 'Validation failed', errors.array() as any[]);
      if (!req.user?.id) return this.unauthorized(res, 'User authentication required');

      try {
        const result = await billService.refundPayment(req.params.id, req.body as RefundPaymentInput, req.user.id);
        (req as any).auditHandled = true;
        return this.ok(res, result, 'Refund processed successfully');
      } catch (error: any) {
        if (error.message === 'Bill not found') return this.notFound(res, 'Bill');
        if (error?.statusCode === 404 || error.message === 'Payment not found on this bill.') return this.notFound(res, 'Payment');
        if (error?.statusCode === 400 || /refund amount must be greater than zero|refund reason is required/i.test(error.message || '')) {
          return this.badRequest(res, error.message);
        }
        if (error?.statusCode === 409 || /refund exceeds|was voided|cancelled bill/i.test(error.message || '')) {
          return this.conflict(res, error.message);
        }
        throw error;
      }
    })
  ];

  voidBillLineItem = [
    ...voidLineItemValidation,
    this.asyncHandler(async (req: AuthRequest, res: Response) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return this.badRequest(res, 'Validation failed', errors.array() as any[]);
      if (!req.user?.id) return this.unauthorized(res, 'User authentication required');

      try {
        const { reason }: VoidLineItemInput = req.body;
        const result = await billService.voidLineItem(req.params.lineItemId, req.user.id, reason);
        const updatedBill = await billService.getBillById(result.billId);
        (req as any).auditHandled = true;
        return this.ok(res, { voidedItem: result, updatedBill }, 'Bill line item voided successfully');
      } catch (error: any) {
        if (error.message === 'Line item not found' || error.message === 'Bill not found') return this.notFound(res, error.message);
        if (error?.statusCode === 409 || /recorded payments would exceed the revised patient liability/i.test(error?.message || '')) {
          return this.conflict(res, error.message);
        }
        throw error;
      }
    })
  ];

  getBillStatistics = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const { dateFrom, dateTo } = req.query;
    const startDate = dateFrom ? new Date(dateFrom as string) : undefined;
    const endDate = dateTo ? new Date(dateTo as string) : undefined;
    const stats = await billService.getStatistics(startDate, endDate);
    return this.ok(res, stats, 'Statistics retrieved successfully');
  });

  getBillLineItems = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      const lineItems = await billService.getLineItems(req.params.id);
      const bill = await billService.getBillById(req.params.id);

      // ✅ FIXED: Safely parse Decimals for summary calculation
      const toNum = (val: any) => val ? parseFloat(val.toString()) : 0;

      return this.ok(res, {
        bill: { id: bill?.id, billNumber: bill?.billNumber, status: bill?.status, totalAmount: bill?.totalAmount, paidAmount: bill?.paidAmount, balance: bill?.balance },
        lineItems,
        summary: (() => {
          const subtotal = lineItems.reduce((sum, i) => sum + toNum(i.lineTotal), 0);
          const taxAmount = lineItems.reduce((sum, i) => sum + toNum(i.vatAmount), 0);
          return {
            totalItems: lineItems.length,
            subtotal,
            taxAmount,
            insuranceCovered: lineItems.reduce((sum, i) => sum + toNum(i.insuranceCoveredAmount), 0),
            patientPayable: lineItems.reduce((sum, i) => sum + toNum(i.patientPayableAmount), 0) + taxAmount
          };
        })()
      }, 'Line items retrieved successfully');
    } catch (error: any) {
      if (error.message === 'Bill not found') return this.notFound(res, 'Bill');
      throw error;
    }
  });

  getBillBreakdown = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      const breakdown = await billService.getBreakdown(req.params.id);
      return this.ok(res, breakdown, 'Billing breakdown retrieved successfully');
    } catch (error: any) {
      if (error.message === 'Bill not found') return this.notFound(res, 'Bill');
      throw error;
    }
  });

  getBillReport = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      const report = await billService.getReport(req.params.id);
      return this.ok(res, report, 'Bill report generated successfully');
    } catch (error: any) {
      if (error.message === 'Bill not found') return this.notFound(res, 'Bill');
      throw error;
    }
  });

  generateBillFromEncounter = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!req.user?.id) return this.unauthorized(res, 'User authentication required');
    try {
      const bill = await billService.generateFromEncounter(req.params.encounterId, req.user.id);
      return this.created(res, bill, 'Bill generated from encounter successfully');
    } catch (error: any) {
      if (error.message === 'Encounter not found') return this.notFound(res, 'Encounter');
      if (error.message === 'No billable items found for this encounter') {
        return this.badRequest(res, error.message);
      }
      if (error.message?.includes('Claims-only') ||
          error.message?.includes('legacy private-insurance or corporate bill') ||
          error.message?.includes('payer does not match the attendance payment mode')) {
        return this.conflict(res, error.message);
      }
      if (error.message === 'A bill already exists for this encounter' ||
          error.message?.includes('legacy bill without source links')) {
        return this.conflict(res, error.message);
      }
      throw error;
    }
  });

  applyWaiverToBill = [
    ...applyWaiverValidation,
    this.asyncHandler(async (req: AuthRequest, res: Response) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return this.badRequest(res, 'Validation failed', errors.array() as any[]);

      try {
        const { waiverId } = req.body;
        if (!req.user?.id) return this.unauthorized(res, 'User authentication required');
        const result = await billService.applyWaiver(req.params.billId, waiverId, req.user.id);
        (req as any).auditHandled = true;
        return this.ok(res, result, 'Waiver applied successfully');
      } catch (error: any) {
        if (error.message === 'Waiver not found' || error.message === 'Bill not found') return this.notFound(res, error.message);
        if (/only approved waivers can be applied|already been applied|does not belong to this bill|exceeds the remaining patient liability/i.test(error?.message || '')) {
          return this.conflict(res, error.message);
        }
        throw error;
      }
    })
  ];
}

export const billController = new BillController();