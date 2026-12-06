import { Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { PrismaClient } from '@prisma/client';
import { BaseController } from '../../shared/base/BaseController';
import { DiagnosisService } from './DiagnosisService';
import { WhoIcd10Service } from './WhoIcd10Service';

interface AuthRequest extends Request {
  user?: any;
}

export class DiagnosisController extends BaseController {
  private service: DiagnosisService;
  private who: WhoIcd10Service;

  constructor(prisma: PrismaClient) {
    super();
    this.service = new DiagnosisService(prisma);
    this.who = new WhoIcd10Service(prisma);
  }

  getAll = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      // ✅ Use BaseController's safe pagination parser
      // Diagnoses are a reference list (thousands of ICD rows). Same approach as lab tests/scans/procedures:
      // allow up to 1000 per request and default to 1000 when the caller sends no limit.
      const { page } = this.getPaginationParams(req, 1000);
      const limit = req.query.limit ? this.getPaginationParams(req, 1000).limit : 1000;
      const { morbidityGroup, isActive, search, searchField } = req.query;

      const filters = {
        page,
        limit,
        morbidityGroup: morbidityGroup as any,
        isActive: isActive === 'true' || isActive === 'false' ? isActive === 'true' : undefined,
        search: search as string,
        searchField: searchField as any
      };

      const result = await this.service.getDiagnoses(filters);
      return this.paginated(res, result.data, result.pagination, 'Diagnoses retrieved successfully');
    } catch (e: any) {
      return this.error(res, e);
    }
  });

  getById = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      const diagnosis = await this.service.getDiagnosisById(req.params.id);
      return this.ok(res, diagnosis, 'Diagnosis retrieved successfully');
    } catch (e: any) {
      return this.error(res, e);
    }
  });

  create = [
    body('name').notEmpty().withMessage('Diagnosis name is required').trim(),
    body('icdCode').notEmpty().withMessage('ICD code is required').trim().toUpperCase(),
    body('morbidityGroup').notEmpty().withMessage('Morbidity group is required'),
    this.asyncHandler(async (req: AuthRequest, res: Response) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return this.badRequest(res, 'Validation failed', errors.array() as any[]);

      try {
        const diagnosis = await this.service.createDiagnosis(req.body);
        return this.created(res, diagnosis, 'Diagnosis created successfully');
      } catch (e: any) {
        // ✅ BaseController.error() automatically catches Prisma P2002 (Duplicate ICD Code)
        return this.error(res, e);
      }
    })
  ];

  update = [
    body('name').optional().trim(),
    body('icdCode').optional().trim().toUpperCase(),
    body('morbidityGroup').optional(),
    body('isActive').optional().isBoolean(),
    body('isCurated').optional().isBoolean(),
    this.asyncHandler(async (req: AuthRequest, res: Response) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return this.badRequest(res, 'Validation failed', errors.array() as any[]);

      try {
        const diagnosis = await this.service.updateDiagnosis(req.params.id, req.body);
        return this.ok(res, diagnosis, 'Diagnosis updated successfully');
      } catch (e: any) {
        // ✅ Catches P2025 (Not Found) and P2002 (Duplicate ICD Code)
        return this.error(res, e);
      }
    })
  ];

  delete = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      await this.service.deleteDiagnosis(req.params.id);
      return this.ok(res, null, 'Diagnosis deleted successfully');
    } catch (e: any) {
      return this.error(res, e);
    }
  });

  search = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      const q = (req.query.q || req.query.query) as string;
      const field = (req.query.field || 'all') as any;
      if (!q || q.trim().length < 2) {
        return this.badRequest(res, 'Search query must be at least 2 characters');
      }
      const { page, limit } = this.getPaginationParams(req);
      const result = await this.service.searchDiagnoses(q, field, page, limit);
      return this.paginated(res, result.data, result.pagination, 'Diagnoses searched successfully');
    } catch (e: any) {
      return this.error(res, e);
    }
  });

  // GET /api/diagnoses/who/search?q= — full WHO ICD-10 list (fallback when not in the curated list)
  searchWho = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      const q = String(req.query.q || '');
      if (q.trim().length < 2) return this.badRequest(res, 'Search query must be at least 2 characters');
      const limit = Math.min(Number(req.query.limit) || 25, 60);
      return this.ok(res, await this.who.search(q, limit), 'WHO ICD-10 codes searched successfully');
    } catch (e: any) {
      return this.error(res, e);
    }
  });

  // POST /api/diagnoses/who/adopt { code } — returns (creating if needed) the Diagnosis row for a WHO code
  adoptWho = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      const code = String(req.body?.code || '').trim();
      if (!code) return this.badRequest(res, 'ICD-10 code is required');
      const result = await this.who.adopt(code);
      return (result.created ? this.created : this.ok).call(this, res, result.diagnosis, result.created ? 'Diagnosis added from WHO ICD-10 list' : 'Diagnosis already exists');
    } catch (e: any) {
      if (/not a valid WHO/.test(e?.message || '')) return this.badRequest(res, e.message);
      return this.error(res, e);
    }
  });

  // GET /api/diagnoses/non-curated — usage report for promoting WHO-picked diagnoses (admin)
  nonCuratedUsage = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      const from = req.query.from ? new Date(String(req.query.from)) : undefined;
      const to = req.query.to ? new Date(String(req.query.to)) : undefined;
      return this.ok(res, await this.who.usageReport(from, to), 'Non-curated diagnosis usage retrieved');
    } catch (e: any) {
      return this.error(res, e);
    }
  });

  getStats = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      const stats = await this.service.getDiagnosisStats();
      return this.ok(res, stats, 'Diagnosis statistics retrieved');
    } catch (e: any) {
      return this.error(res, e);
    }
  });

  getMorbidityGroups = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      const groups = await this.service.getMorbidityGroups();
      return this.ok(res, groups, 'Morbidity groups retrieved');
    } catch (e: any) {
      return this.error(res, e);
    }
  });

  getByMorbidityGroup = this.asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      const { morbidityGroup } = req.params;
      const { page, limit } = this.getPaginationParams(req);
      
      const result = await this.service.getDiagnosesByMorbidityGroup(morbidityGroup, page, limit);
      return this.paginated(res, result.diagnoses, result.pagination, 'Diagnoses by morbidity group retrieved');
    } catch (e: any) {
      return this.error(res, e);
    }
  });
}