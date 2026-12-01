import { Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { BaseController } from '../../shared/base/BaseController';
import { CounterService } from './CounterService';
import { AuthRequest } from '../../middleware/authMiddleware';
import { UnauthorizedError } from '../../utils/errors';
import { parsePage, parsePageSize } from '../../shared/pagination';

export class CounterController extends BaseController {
  private service: CounterService;

  constructor(prisma: PrismaClient) {
    super();
    this.service = new CounterService(prisma);
  }

  private actor(req: AuthRequest): string {
    const actorId = req.user?.id || req.user?.userId;
    if (!actorId) throw new UnauthorizedError('Your sign-in is no longer valid. Please sign in again.');
    return actorId;
  }

  searchClients = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const query = String(req.query.query ?? '').trim();
    const limit = Math.min(parsePageSize(req.query.limit, 20), 50);
    const data = await this.service.searchClients(query, limit);
    return this.ok(res, data, 'Counter customers retrieved');
  });

  searchPatients = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const query = String(req.query.query ?? '').trim();
    const limit = Math.min(parsePageSize(req.query.limit, 20), 50);
    const data = await this.service.searchPatients(query, limit);
    return this.ok(res, data, 'Registered customers retrieved');
  });

  listTickets = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const result = await this.service.listTickets({
      query: req.query.query ? String(req.query.query) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      lens: req.query.lens ? String(req.query.lens) : undefined,
      dateFrom: req.query.fromDate ? new Date(String(req.query.fromDate)) : undefined,
      dateTo: req.query.toDate ? new Date(String(req.query.toDate)) : undefined,
      page: parsePage(req.query.page),
      limit: parsePageSize(req.query.limit, 50),
      sortBy: req.query.sortBy ? String(req.query.sortBy) as any : undefined,
      sortOrder: req.query.sortOrder === 'asc' ? 'asc' : req.query.sortOrder === 'desc' ? 'desc' : undefined,
    });
    return this.paginated(res, result.data, {
      page: result.pagination.page,
      limit: result.pagination.limit,
      total: result.pagination.total,
    }, 'Counter tickets retrieved');
  });

  summary = this.asyncHandler(async (_req: AuthRequest, res: Response) => {
    const data = await this.service.summary();
    return this.ok(res, data, 'Counter summary retrieved');
  });

  stockAvailability = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const ids = String(req.query.stockItemIds ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
      .slice(0, 60);
    const excludeMedicationId = req.query.medicationId ? String(req.query.medicationId).trim() : undefined;
    const counterAttendanceId = req.query.attendanceId ? String(req.query.attendanceId).trim() : undefined;
    const data = await this.service.stockAvailability(ids, this.actor(req), excludeMedicationId, counterAttendanceId);
    return this.ok(res, data, 'Stock availability retrieved');
  });

  getTicket = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = await this.service.getTicket(req.params.id);
    return this.ok(res, data, 'Counter ticket retrieved');
  });

  createTicket = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = await this.service.createTicket(req.body, this.actor(req));
    return this.created(res, data, 'Counter ticket opened');
  });

  addSaleItem = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = await this.service.addSaleItem(req.params.id, req.body, this.actor(req));
    return this.created(res, data, 'Item added to the ticket');
  });

  dispenseItem = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = await this.service.dispenseItem(req.params.id, req.params.medicationId, req.body, this.actor(req));
    return this.ok(res, data, 'Item handed over');
  });

  deleteSaleItem = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = await this.service.deleteSaleItem(req.params.id, req.params.medicationId);
    return this.ok(res, data, 'Item deleted from the ticket');
  });

  addLabOrder = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = await this.service.addLabOrder(req.params.id, req.body, this.actor(req));
    return this.created(res, data, 'Laboratory test requested');
  });

  deleteLabOrder = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = await this.service.deleteLabOrder(req.params.id, req.params.labTestId);
    return this.ok(res, data, 'Laboratory order deleted');
  });

  addScanOrder = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = await this.service.addScanOrder(req.params.id, req.body, this.actor(req));
    return this.created(res, data, 'Scan requested');
  });

  deleteScanOrder = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = await this.service.deleteScanOrder(req.params.id, req.params.scanId);
    return this.ok(res, data, 'Scan order deleted');
  });

  raiseBill = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = await this.service.raiseBill(req.params.id, this.actor(req));
    return this.created(res, data, 'Bill raised for the counter ticket');
  });

  getBill = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = await this.service.getBill(req.params.id);
    return this.ok(res, data, 'Counter bill retrieved');
  });

  closeTicket = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = await this.service.closeTicket(req.params.id, this.actor(req));
    return this.ok(res, data, 'Counter ticket closed');
  });

  linkClient = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = await this.service.linkClientToPatient(req.params.id, req.body.patientId);
    return this.ok(res, data, 'Counter customer linked to their patient folder');
  });
}
