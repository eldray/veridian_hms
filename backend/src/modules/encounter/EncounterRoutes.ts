// backend/src/modules/encounter/EncounterRouter.ts
import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { EncounterController } from './EncounterController';
import { protect, requireRole } from '../../middleware/authMiddleware';
import { auditSensitiveAccess } from '../../middleware/audit';
import { uploadScanImages, handleUploadError } from '../../middleware/uploadMiddleware';
import prismaClient from '../../core/database/prisma.client';
import { WardChargeService } from '../../cron/wardChargeCron';

export function createEncounterRoutes(prisma: PrismaClient): Router {
  const router = Router();

  const controller = new EncounterController(prisma);

  // Global authentication
  router.use(protect);
  router.use(auditSensitiveAccess('Encounter'));

  // ============================================
  // SPECIFIC ROUTES FIRST (BEFORE dynamic :id routes)
  // ============================================

  // DAYCASE
  router.get('/daycase', requireRole(['admin', 'doctor', 'nurse', 'midwife', 'records']), controller.getDaycasePatients);
  router.post('/:id/convert-to-ipd', requireRole(['admin', 'super_admin', 'doctor']), controller.convertDaycaseToIPD);

  // WORKLISTS (read-only — each queue is restricted to its responsible department)
  router.get('/vitals/latest', requireRole(['admin', 'doctor', 'nurse', 'midwife']), controller.getLatestVitals);
  router.get('/vitals/batch', requireRole(['admin', 'doctor', 'nurse', 'midwife']), controller.getVitalsByEncounters);
  router.get('/worklist/vitals', requireRole(['admin', 'doctor', 'nurse', 'midwife']), controller.getVitalsWorklist);
  router.get('/worklist/medical', requireRole(['admin', 'doctor', 'nurse', 'midwife']), controller.getMedicalWorklist);
  router.get('/worklist/lab', requireRole(['admin', 'doctor', 'nurse', 'midwife', 'lab_tech']), controller.getLabWorklist);
  router.get('/worklist/pharmacy', requireRole(['admin', 'pharmacist']), controller.getPharmacyWorklist);
  router.get('/worklist/scans', requireRole(['admin', 'doctor', 'midwife', 'sonographer']), controller.getRadiologyWorklist);
  router.get('/worklist/procedures', requireRole(['admin', 'doctor', 'nurse', 'midwife']), controller.getProceduresWorklist);
  router.get('/worklist/maternal', requireRole(['admin', 'doctor', 'midwife']), controller.getMaternalWorklist);
  router.post('/:id/maternal/start', requireRole(['admin', 'super_admin', 'doctor', 'midwife']), controller.startMaternalTask);
  // Closed visits still carrying an unanswered lab, scan or procedure — the warning tab.
  router.get('/worklist/outstanding', requireRole(['admin', 'doctor', 'nurse', 'midwife', 'lab_tech', 'sonographer']), controller.getOutstandingWorklist);
  router.get('/worklist/summary', requireRole(['admin', 'doctor', 'nurse', 'midwife', 'lab_tech', 'pharmacist', 'sonographer']), controller.getWorklistSummary);

  // STATS
  router.get('/stats', requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife', 'records', 'accounts']), controller.getStats);

  // ADMISSIONS
  router.get(
    '/admissions',
    requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife', 'records', 'accounts']),
    controller.getAllAdmissions,
  );
  router.get(
    '/admissions/stats',
    requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife', 'records', 'accounts']),
    controller.getAdmissionStats,
  );
  router.post(
    '/admissions',
    requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife']),
    controller.createAdmission,
  );

  const admissionReaders = requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife', 'records', 'accounts']);
  router.get('/admissions/patient/:patientId', admissionReaders, controller.getAdmissionsByPatient);
  router.get('/admissions/:id', admissionReaders, controller.getAdmissionById);
  router.put('/admissions/:id', requireRole(['admin', 'super_admin', 'doctor']), controller.updateAdmission);
  router.post('/admissions/:id/cancel', requireRole(['admin', 'super_admin']), controller.deleteAdmission);
  // Backward-compatible endpoint; this now performs an audited cancellation, never a hard delete.
  router.delete('/admissions/:id', requireRole(['admin', 'super_admin']), controller.deleteAdmission);
  router.post(
    '/admissions/:id/notes',
    requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife']),
    controller.addDailyNotes,
  );

  // Older daily-notes path kept for backward compatibility
  router.post(
    '/:id/admissions/notes',
    requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife']),
    controller.addDailyNotes,
  );

  // TERMINAL TRANSITIONS (discharge / refer / abscond / complete)
  router.post('/:id/discharge', requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife']), controller.dischargeEncounter);
  router.post('/:id/refer', requireRole(['admin', 'super_admin', 'doctor']), controller.referEncounter);
  router.post('/:id/abscond', requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife']), controller.abscondEncounter);
  router.post('/:id/complete', requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife']), controller.completeEncounter);
  router.post('/:id/death', requireRole(['admin', 'super_admin', 'doctor']), controller.recordDeath);

  // WARD CHARGES
  router.get('/:id/ward-charges', requireRole(['admin', 'doctor', 'nurse', 'midwife', 'records', 'accounts']), async (req, res, next) => {
    try {
      const records = await prismaClient.wardChargeRecord.findMany({
        where: { attendanceId: req.params.id },
        include: { ward: true, billLineItem: true },
        orderBy: { chargeDate: 'desc' },
      });
      return res.json({ success: true, data: records });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/ward-charges/generate', requireRole(['admin', 'super_admin', 'accounts']), async (req, res, next) => {
    try {
      const chargeDate = req.body?.date ? new Date(req.body.date) : new Date();
      if (Number.isNaN(chargeDate.getTime())) {
        return res.status(400).json({ success: false, message: 'date must be a valid date' });
      }
      const result = await WardChargeService.generateDailyWardCharges(chargeDate);
      return res.json({ success: true, data: result, message: 'Daily ward charges generated' });
    } catch (error) {
      return next(error);
    }
  });

  // BED OCCUPANCY
  router.get('/bed-occupancy', requireRole(['admin', 'doctor', 'nurse', 'midwife', 'records']), controller.getBedOccupancy);

  // DETENTION / OBSERVATION
  router.get('/detention', requireRole(['admin', 'doctor', 'nurse', 'midwife', 'records']), controller.getDetentionPatients);
  router.post('/:id/convert-detention-to-ipd', requireRole(['admin', 'super_admin', 'doctor']), controller.convertDetentionToIPD);

  // FORMAL IPD
  router.get('/formal-ipd', requireRole(['admin', 'doctor', 'nurse', 'midwife', 'records']), controller.getFormalIPDPatients);

  // ============================================
  // DYNAMIC ID ROUTES (LAST)
  // ============================================

  router.post('/', requireRole(['admin', 'super_admin', 'records', 'doctor', 'nurse', 'midwife']), controller.create);
  const encounterReaders = ['admin', 'doctor', 'nurse', 'midwife', 'records', 'accounts', 'lab_tech', 'sonographer'];
  const encounterDetailReaders = [...encounterReaders, 'pharmacist'];
  router.get('/', requireRole(encounterReaders), controller.getAll);
  // Pharmacists need the selected encounter to dispense its prescriptions, but do not need the general encounter list.
  router.get('/:id', requireRole(encounterDetailReaders), controller.getById);
  router.get('/:id/clinical-checks', requireRole(['admin', 'doctor', 'nurse', 'midwife', 'records', 'pharmacist']), controller.getClinicalChecks);
  router.post('/:id/finalize-clinical', requireRole(['doctor', 'nurse', 'midwife']), controller.finalizeClinicalRecord);
  router.put('/:id', requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife']), controller.update);
  router.put('/:id/status', requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife']), controller.updateStatus);
  router.delete('/:id', requireRole(['admin', 'super_admin']), controller.delete);

  // ============================================
  // CLINICAL SUB-ROUTES
  // ============================================
  // Reads: any authenticated. Writes: the clinicians who actually produce these records.

  // DIAGNOSIS
  router.post('/:id/diagnosis', requireRole(['admin', 'super_admin', 'doctor']), controller.addDiagnosis);
  // The fixed /primary path must precede the diagnosisId parameter route.
  router.put('/:id/diagnosis/primary', requireRole(['admin', 'super_admin', 'doctor']), controller.setPrimaryDiagnosis);
  router.put('/:id/diagnosis/:diagnosisId', requireRole(['admin', 'super_admin', 'doctor']), controller.updateDiagnosis);
  router.delete('/:id/diagnosis/:diagnosisId', requireRole(['admin', 'super_admin', 'doctor']), controller.removeDiagnosis);

  // VITALS
  router.get('/:id/vitals', requireRole(['admin', 'doctor', 'nurse', 'midwife']), controller.getVitalsByEncounter);
  router.post('/:id/vitals/start', requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife']), controller.startVitalsTask);
  router.post('/:id/vitals', requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife']), controller.addVitals);
  router.put('/vitals/:vitalsId', requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife']), controller.updateVitals);
  router.delete('/vitals/:vitalsId', requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife']), controller.deleteVitals);

  // PRESCRIPTIONS + DISPENSING
  router.post('/:id/prescriptions', requireRole(['admin', 'super_admin', 'doctor', 'pharmacist']), controller.addPrescription);
  router.post(
    '/:encounterId/medications/:medicationId/start-dispensing',
    requireRole(['admin', 'super_admin', 'pharmacist']),
    controller.startMedicationDispensing,
  );
  router.put(
    '/:encounterId/medications/:medicationId/dispense',
    requireRole(['admin', 'super_admin', 'pharmacist']),
    controller.dispenseMedication,
  );
  router.patch(
    '/:encounterId/medications/:medicationId',
    requireRole(['admin', 'super_admin', 'pharmacist', 'doctor', 'nurse']),
    controller.updateMedication,
  );
  router.delete(
    '/:encounterId/medications/:medicationId',
    requireRole(['admin', 'super_admin', 'doctor', 'pharmacist']),
    controller.removeMedication,
  );

  // LAB
  router.post('/:id/lab-tests', requireRole(['admin', 'super_admin', 'doctor']), controller.addLabTest);
  router.put('/lab-tests/:labTestId/status', requireRole(['admin', 'super_admin', 'lab_tech']), controller.updateLabTestStatus);
  router.delete('/:encounterId/lab-tests/:labTestId', requireRole(['admin', 'super_admin', 'doctor', 'lab_tech']), controller.removeLabTest);

  // SCANS
  router.post('/:id/scans', requireRole(['admin', 'super_admin', 'doctor']), controller.addScan);
  router.post('/scans/:scanId/upload-images', requireRole(['admin', 'super_admin', 'sonographer', 'doctor']), uploadScanImages, handleUploadError, controller.uploadScanImages);
  router.put('/scans/:scanId/status', requireRole(['admin', 'super_admin', 'sonographer']), controller.updateScanStatus);
  router.delete('/:encounterId/scans/:scanId', requireRole(['admin', 'super_admin', 'doctor', 'sonographer']), controller.removeScan);

  // PROCEDURES
  router.post('/:id/procedures', requireRole(['admin', 'super_admin', 'doctor']), controller.addProcedure);
  router.put('/procedures/:procedureId/status', requireRole(['admin', 'super_admin', 'doctor']), controller.updateProcedureStatus);
  router.delete('/:encounterId/procedures/:procedureId', requireRole(['admin', 'super_admin', 'doctor']), controller.removeProcedure);

  // SERVICES RENDERED
  router.post('/:id/services', requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife']), controller.addService);
  router.post('/:id/services/bulk', requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife']), controller.addServices);
  router.delete('/:encounterId/services/:serviceRenderedId', requireRole(['admin', 'super_admin', 'doctor', 'nurse']), controller.removeService);

  // CONSUMABLES
  router.get('/:id/consumables', requireRole(['admin', 'doctor', 'nurse', 'midwife', 'pharmacist']), controller.getConsumableUses);
  router.post('/:id/consumables', requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife', 'pharmacist']), controller.recordConsumableUse);
  router.patch('/:id/consumables/:transactionId', requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife', 'pharmacist']), controller.updateConsumableUse);
  router.delete('/:id/consumables/:transactionId', requireRole(['admin', 'super_admin', 'doctor', 'nurse', 'midwife', 'pharmacist']), controller.deleteConsumableUse);

  return router;
}