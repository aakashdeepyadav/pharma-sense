import { Router, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { buildPaginationMeta, sendApiError } from '../lib/api';
import { lookupScannedMedicine } from '../lib/medicineLookup';
import { medicineQuerySchema, medicineScanLookupSchema, medicineSchema, medicineUpdateSchema } from '../validation/schemas';
import { AuthenticatedRequest, requireRoles } from '../auth';

const router = Router();

// Get all medicines
router.get('/', async (req: Request, res: Response) => {
  const query = medicineQuerySchema.safeParse(req.query);
  if (!query.success) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Request validation failed', query.error.issues);
    return;
  }

  try {
    const where: any = {
      ...(query.data.active === undefined ? {} : { active: query.data.active }),
      ...(query.data.barcode ? { barcode: query.data.barcode } : {}),
      ...(query.data.search
        ? {
            OR: [
              { genericName: { contains: query.data.search, mode: 'insensitive' as const } },
              { brandName: { contains: query.data.search, mode: 'insensitive' as const } },
              { manufacturer: { contains: query.data.search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [total, medicines] = await Promise.all([
      prisma.medicine.count({ where }),
      prisma.medicine.findMany({
        where,
        include: { category: true, batches: true },
        orderBy: [{ [query.data.sortBy]: query.data.sortOrder }, { id: 'asc' }] as Prisma.MedicineOrderByWithRelationInput[],
        skip: (query.data.page - 1) * query.data.pageSize,
        take: query.data.pageSize,
      }),
    ]);

    res.json({
      success: true,
      data: medicines,
      meta: buildPaginationMeta(
        total,
        query.data.page,
        query.data.pageSize,
        query.data.sortBy,
        query.data.sortOrder,
      ),
    });
  } catch (error) {
    sendApiError(res, 500, 'FETCH_MEDICINES_FAILED', 'Failed to fetch medicines');
  }
});

// Identify scanned barcode or QR payload using local inventory, openFDA, and OpenAPI_KEY (OpenAI)
router.post('/scan-lookup', async (req: Request, res: Response) => {
  const parsedBody = medicineScanLookupSchema.safeParse(req.body ?? {});
  if (!parsedBody.success) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Provide a scanned barcode or QR value', parsedBody.error.issues);
    return;
  }

  try {
    const result = await lookupScannedMedicine(parsedBody.data);
    res.json({ success: true, data: result });
  } catch {
    sendApiError(res, 500, 'SCAN_LOOKUP_FAILED', 'Failed to inspect scanned barcode or QR code');
  }
});

router.get('/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    sendApiError(res, 400, 'INVALID_MEDICINE_ID', 'Medicine id must be a positive integer');
    return;
  }

  try {
    const medicine = await prisma.medicine.findUnique({
      where: { id },
      include: { category: true, batches: true },
    });
    if (!medicine) {
      sendApiError(res, 404, 'MEDICINE_NOT_FOUND', 'Medicine not found');
      return;
    }
    res.json({ success: true, data: medicine });
  } catch {
    sendApiError(res, 500, 'FETCH_MEDICINE_FAILED', 'Failed to fetch medicine');
  }
});

// Add a new medicine
router.post('/', requireRoles('Admin', 'Pharmacist', 'Inventory Manager'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = medicineSchema.safeParse(req.body);
    if (!result.success) {
      sendApiError(res, 400, 'VALIDATION_ERROR', 'Request validation failed', result.error.issues);
      return;
    }

    if (!req.user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const medicine = await prisma.$transaction(async (database) => {
      const createdMedicine = await database.medicine.create({ data: result.data });
      await database.auditLog.create({
        data: {
          userId: req.user!.id,
          action: 'MEDICINE_CREATED',
          entity: 'Medicine',
          entityId: createdMedicine.id,
          details: JSON.stringify({ genericName: createdMedicine.genericName, brandName: createdMedicine.brandName }),
        },
      });
      return createdMedicine;
    });
    res.status(201).json({ success: true, data: medicine });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      sendApiError(res, 409, 'DUPLICATE_BARCODE', 'A medicine with this barcode already exists');
      return;
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
      sendApiError(res, 400, 'INVALID_CATEGORY', 'Selected category does not exist');
      return;
    }
    sendApiError(res, 500, 'CREATE_MEDICINE_FAILED', 'Failed to add medicine');
  }
});

router.patch('/:id', requireRoles('Admin', 'Pharmacist', 'Inventory Manager'), async (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  const result = medicineUpdateSchema.safeParse(req.body);
  if (!Number.isInteger(id) || id < 1) {
    sendApiError(res, 400, 'INVALID_MEDICINE_ID', 'Medicine id must be a positive integer');
    return;
  }
  if (!result.success || Object.keys(result.data).length === 0) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Provide at least one valid medicine field');
    return;
  }

  try {
    if (!req.user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const medicine = await prisma.$transaction(async (database) => {
      const updatedMedicine = await database.medicine.update({ where: { id }, data: result.data });
      await database.auditLog.create({
        data: {
          userId: req.user!.id,
          action: 'MEDICINE_UPDATED',
          entity: 'Medicine',
          entityId: updatedMedicine.id,
          details: JSON.stringify(result.data),
        },
      });
      return updatedMedicine;
    });
    res.json({ success: true, data: medicine });
  } catch {
    sendApiError(res, 404, 'MEDICINE_NOT_FOUND', 'Medicine not found');
  }
});

export default router;
