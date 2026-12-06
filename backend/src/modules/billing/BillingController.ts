import { Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { PrismaClient } from '@prisma/client';
import { BaseController } from '../../shared/base/BaseController';
import { BillingService } from './BillingService';
import { AuthRequest } from '../../middleware/authMiddleware';
import { parseReportRange as inclusiveReportRange } from '../../utils/reportDates';

export class BillingController extends BaseController {
  private service: BillingService;

  constructor(prisma: PrismaClient) {
    super();
    this.service = new BillingService(prisma);
  }

  // ============================================
  // GET ALL BILLS WITH PAGINATION
  // ============================================
  getAll = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, parseInt(req.query.limit as string) || 50);

    const filters = {
      patientId: req.query.patientId as string,
      attendanceId: req.query.attendanceId as string | undefined,
      status: req.query.status as any,
      paymentMode: req.query.paymentMode as any,
      dateFrom: req.query.dateFrom ? new Date(req.query.dateFrom as string) : undefined,
      dateTo: req.query.dateTo ? new Date(req.query.dateTo as string) : undefined,
      page, limit
    };

    const result = await this.service.getBills(filters);
    return this.paginated(res, result.bills, { page, limit, total: result.total }, 'Bills retrieved successfully');
  });

  // ============================================
  // GET BILL BY ID
  // ============================================
  getById = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const bill = await this.service.getBillById(req.params.id);
    return this.ok(res, bill, 'Bill retrieved successfully');
  });

  // ============================================
  // CREATE BILL (Keeps your exact express-validator logic)
  // ============================================
  create = [
    body('patientId').notEmpty().withMessage('Patient ID is required'),
    body('attendanceId').notEmpty().withMessage('Attendance ID is required'),
    body('paymentMode').isIn(['cash', 'nhis', 'private_insurance', 'corporate']).withMessage('Valid payment mode is required'),
    body('items').isArray({ min: 1 }).withMessage('At least one bill item is required'),
    body('corporateAccountId').optional().custom((value, { req }) => {
      if (req.body.paymentMode === 'corporate' && !value) throw new Error('Corporate Account ID is required for corporate payment mode');
      return true;
    }),

    this.asyncHandler(async (req: AuthRequest, res: Response) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return this.badRequest(res, 'Validation failed', errors.array() as any[]);

      const bill = await this.service.createBill(req.body, req.user!.id);
      return this.created(res, bill, 'Bill created successfully');
    })
  ];

  // ============================================
  // ADD PAYMENT TO BILL
  // ============================================
  addPayment = [
    body('amount').isFloat({ min: 0.01 }).withMessage('Valid amount is required'),
    body('paymentMethod').isIn(['cash', 'card', 'bank_transfer', 'cheque']).withMessage('Valid payment method is required'),
    body('idempotencyKey').isUUID().withMessage('A valid payment idempotency key is required'),
    body('selectedLineItemIds').optional().isArray({ min: 1 }).withMessage('Select at least one bill item.'),
    body('selectedLineItemIds.*').optional().isString().notEmpty(),

    this.asyncHandler(async (req: AuthRequest, res: Response) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return this.badRequest(res, 'Validation failed', errors.array() as any[]);

      try {
        const result = await this.service.addPaymentToBill(req.params.id, req.body, req.user!.id);
        (req as any).auditHandled = true;
        return this.ok(res, result, 'Payment added successfully');
      } catch (error: any) {
        if (error?.statusCode === 404 || error?.message === 'Bill not found') return this.notFound(res, 'Bill');
        if (error?.statusCode === 400) return this.badRequest(res, error.message);
        if (error?.statusCode === 409 || /payment is still pending|exceeds the patient's outstanding balance|cancelled bill|idempotency key.*different payment details|already been used for another bill|fully paid bill/i.test(error?.message || '')) {
          return this.conflict(res, error.message);
        }
        throw error;
      }
    })
  ];

  // ============================================
  // REFUND A RECORDED PAYMENT
  // ============================================
  refundPayment = [
    body('idempotencyKey').isUUID().withMessage('A valid refund idempotency key is required'),
    body('paymentId').notEmpty().withMessage('Select the payment being refunded'),
    body('amount').isFloat({ gt: 0 }).withMessage('A refund amount greater than zero is required'),
    body('refundMethod').optional().isIn(['cash', 'mobile_money', 'card', 'bank_transfer', 'cheque']).withMessage('Valid refund method is required'),
    body('reference').optional().isString().isLength({ max: 120 }).withMessage('Reference is too long'),
    body('reason').trim().isLength({ min: 3, max: 500 }).withMessage('A refund reason of at least 3 characters is required'),

    this.asyncHandler(async (req: AuthRequest, res: Response) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return this.badRequest(res, 'Validation failed', errors.array() as any[]);

      try {
        const result = await this.service.refundPayment(req.params.id, req.body, req.user!.id);
        (req as any).auditHandled = true;
        return this.ok(res, result, 'Refund processed successfully');
      } catch (error: any) {
        if (error?.statusCode === 404 || error?.message === 'Bill not found') return this.notFound(res, 'Bill');
        if (error?.statusCode === 400) return this.badRequest(res, error.message);
        if (error?.statusCode === 409 || /refund exceeds|was voided|cancelled bill/i.test(error?.message || '')) {
          return this.conflict(res, error.message);
        }
        throw error;
      }
    })
  ];

  // ============================================
  // UPDATE BILL STATUS
  // ============================================
  updateStatus = [
    body('status').isIn(['draft', 'pending', 'partial', 'paid', 'cancelled']).withMessage('Valid status is required'),

    this.asyncHandler(async (req: AuthRequest, res: Response) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return this.badRequest(res, 'Validation failed', errors.array() as any[]);

      try {
        const bill = await this.service.updateBillStatus(req.params.id, req.body, req.user!.id);
        return this.ok(res, bill, 'Bill status updated successfully');
      } catch (error: any) {
        if (error?.message === 'Bill not found') return this.notFound(res, 'Bill');
        if (error?.statusCode === 409 || /cannot set a bill to paid or partial directly|cannot change the status of a bill with recorded payments|cannot cancel a bill with recorded payments/i.test(error?.message || '')) {
          return this.conflict(res, error.message);
        }
        throw error;
      }
    })
  ];

  // ============================================
  // GET BILL STATISTICS
  // ============================================
  getStatistics = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const stats = await this.service.getStatistics((req.query.period as string) || 'month');
    return this.ok(res, stats, 'Statistics retrieved successfully');
  });

  getCollections = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const range = this.parseReportRange(req);
    if (!range) return this.badRequest(res, 'Valid dateFrom and dateTo query parameters are required');
    if (range.from > range.to) return this.badRequest(res, 'dateFrom must be earlier than or equal to dateTo');

    const collections = await this.service.getCollections(range.from, range.to);
    return this.ok(res, collections, 'Payment collections retrieved successfully');
  });

  // ============================================
  // TAX SUMMARY (per-levy filing view)
  // ============================================
  getTaxSummary = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const range = this.parseReportRange(req);
    if (!range) return this.badRequest(res, 'Valid dateFrom and dateTo query parameters are required');
    if (range.from > range.to) return this.badRequest(res, 'dateFrom must be earlier than or equal to dateTo');

    const summary = await this.service.getTaxSummary(range.from, range.to);
    return this.ok(res, summary, 'Tax summary retrieved successfully');
  });

  // ============================================
  // REVENUE LINES (one row per charged line in the window)
  // ============================================
  getRevenueLines = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const range = this.parseReportRange(req);
    if (!range) return this.badRequest(res, 'Valid dateFrom and dateTo query parameters are required');
    if (range.from > range.to) return this.badRequest(res, 'dateFrom must be earlier than or equal to dateTo');

    const text = (value: unknown): string | undefined =>
      typeof value === 'string' && value.trim() ? value.trim() : undefined;

    const report = await this.service.getRevenueLines(range.from, range.to, {
      paymentMode: text(req.query.paymentMode),
      billStatus: text(req.query.billStatus),
      serviceType: text(req.query.serviceType),
      search: text(req.query.search),
      limit: Number(req.query.limit) > 0 ? Number(req.query.limit) : undefined,
    });
    return this.ok(res, report, 'Revenue lines retrieved successfully');
  });

  /**
   * The two money reports take a closed date window and nothing else. A missing or unruly
   * range is a bad request, not an unbounded table scan.
   *
   * The window is run through the shared report-range parser: new Date("2026-10-27") is the very
   * first instant of the day, so a plain parse made `lte` midnight and dropped every payment and
   * every charged line taken on the last day — which is the whole of today on the range the
   * Reports screen opens with.
   */
  private parseReportRange(req: AuthRequest): { from: Date; to: Date } | null {
    const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined;
    const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined;
    if (!dateFrom || !dateTo) return null;
    const range = inclusiveReportRange(dateFrom, dateTo);
    if (!range || !range.gte || !range.lte) return null;
    return { from: range.gte, to: range.lte };
  }

  // ============================================
  // GET BILL LINE ITEMS
  // ============================================
  getLineItems = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const result = await this.service.getLineItems(req.params.id);
    return this.ok(res, result, 'Line items retrieved successfully');
  });

  // ============================================
  // VOID BILL LINE ITEM
  // ============================================
  voidLineItem = [
    body('reason').notEmpty().withMessage('Void reason is required'),

    this.asyncHandler(async (req: AuthRequest, res: Response) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return this.badRequest(res, 'Validation failed', errors.array() as any[]);

      try {
        const result = await this.service.voidLineItem(req.params.lineItemId, req.user!.id, req.body.reason);
        (req as any).auditHandled = true;
        return this.ok(res, result, 'Bill line item voided successfully');
      } catch (error: any) {
        if (error?.statusCode === 409 || /recorded payments would exceed the revised patient liability|cannot void a line item on a cancelled bill/i.test(error?.message || '')) {
          return this.conflict(res, error.message);
        }
        if (/line item not found|bill not found/i.test(error?.message || '')) {
          return this.notFound(res, error.message);
        }
        throw error;
      }
    })
  ];

  // ============================================
  // APPLY WAIVER TO BILL
  // ============================================
  applyWaiver = [
    body('waiverId').notEmpty().withMessage('Waiver ID is required'),

    this.asyncHandler(async (req: AuthRequest, res: Response) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return this.badRequest(res, 'Validation failed', errors.array() as any[]);

      const result = await this.service.applyWaiver(req.params.billId, req.body.waiverId, req.user!.id);
      (req as any).auditHandled = true;
      return this.ok(res, result, 'Waiver applied successfully');
    })
  ];
}