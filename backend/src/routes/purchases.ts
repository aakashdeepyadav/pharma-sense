import { Router, Response } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { AuthenticatedRequest, requireRoles } from '../auth';
import {
  purchaseListQuerySchema,
  purchaseSchema,
  receivePurchaseSchema,
  sendPurchaseSchema,
} from '../validation/schemas';
import { buildPaginationMeta, sendApiError } from '../lib/api';
import { extractEmailAddress, sendPurchaseOrderEmail, type EmailSendResult } from '../lib/email';
import { getWorkspaceSettings } from '../lib/settings';

const router = Router();
const receivingRoles = ['Admin', 'Pharmacist', 'Inventory Manager'];

function mergePurchaseNotes(existingNotes: string | null, addition?: string): string | undefined {
  const cleanAddition = addition?.trim();
  if (!cleanAddition) return undefined;
  const cleanExisting = existingNotes?.trim();
  if (!cleanExisting) return cleanAddition;
  if (cleanExisting.includes(cleanAddition)) return cleanExisting;
  const merged = `${cleanExisting}\n${cleanAddition}`;
  return merged.length > 500 ? merged.slice(0, 500) : merged;
}

async function dispatchPurchaseOrderEmail(purchase: {
  id: number;
  notes: string | null;
  supplier: { name: string; email: string | null; contactInfo: string | null };
  createdBy: { name: string };
  items: Array<{ quantity: number; medicine: { genericName: string; brandName: string; unit: string } }>;
}, userId: number, overrideEmail?: string): Promise<{ recipientEmail: string | null; emailDelivery: EmailSendResult | null }> {
  const recipientEmail = overrideEmail ?? extractEmailAddress(purchase.supplier);
  if (!recipientEmail) {
    return { recipientEmail: null, emailDelivery: null };
  }

  const settings = await getWorkspaceSettings();
  const emailDelivery = await sendPurchaseOrderEmail({
    purchaseId: purchase.id,
    pharmacyName: settings.pharmacyName,
    supplierName: purchase.supplier.name,
    supplierEmail: recipientEmail,
    orderedByName: purchase.createdBy.name,
    notes: purchase.notes,
    items: purchase.items.map((item) => ({
      medicineName: item.medicine.genericName,
      brandName: item.medicine.brandName,
      unit: item.medicine.unit,
      quantity: item.quantity,
    })),
  });

  if (!emailDelivery.skipped) {
    await prisma.auditLog.create({
      data: {
        userId,
        action: emailDelivery.sent ? 'PURCHASE_ORDER_EMAIL_SENT' : 'PURCHASE_ORDER_EMAIL_FAILED',
        entity: 'Purchase',
        entityId: purchase.id,
        details: JSON.stringify(
          emailDelivery.sent
            ? { email: recipientEmail, messageId: emailDelivery.messageId }
            : { email: recipientEmail, error: emailDelivery.error },
        ),
      },
    });
  }

  return { recipientEmail, emailDelivery };
}

router.get('/', async (req: AuthenticatedRequest, res: Response) => {
  const result = purchaseListQuerySchema.safeParse(req.query);
  if (!result.success) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Request validation failed', result.error.issues);
    return;
  }

  try {
    const [total, purchases] = await Promise.all([
      prisma.purchase.count(),
      prisma.purchase.findMany({
        include: {
          supplier: true,
          createdBy: { select: { name: true, email: true } },
          items: { include: { medicine: true }, orderBy: { id: 'asc' } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (result.data.page - 1) * result.data.pageSize,
        take: result.data.pageSize,
      }),
    ]);
    res.json({
      success: true,
      data: purchases,
      meta: buildPaginationMeta(total, result.data.page, result.data.pageSize, 'createdAt', 'desc'),
    });
  } catch {
    res.status(500).json({ success: false, error: 'Failed to fetch purchases' });
  }
});

router.get('/:id', async (req: AuthenticatedRequest, res: Response) => {
  const purchaseId = Number(req.params.id);
  if (!Number.isInteger(purchaseId) || purchaseId < 1) {
    sendApiError(res, 400, 'INVALID_PURCHASE_ID', 'Purchase id must be a positive integer');
    return;
  }

  try {
    const purchase = await prisma.purchase.findUnique({
      where: { id: purchaseId },
      include: {
        supplier: true,
        createdBy: { select: { name: true, email: true } },
        items: { include: { medicine: true }, orderBy: { id: 'asc' } },
      },
    });
    if (!purchase) {
      sendApiError(res, 404, 'PURCHASE_NOT_FOUND', 'Purchase not found');
      return;
    }
    res.json({ success: true, data: purchase });
  } catch {
    sendApiError(res, 500, 'FETCH_PURCHASE_FAILED', 'Failed to fetch purchase');
  }
});

router.post('/', requireRoles(...receivingRoles), async (req: AuthenticatedRequest, res: Response) => {
  const result = purchaseSchema.safeParse(req.body);
  if (!result.success) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Request validation failed', result.error.issues);
    return;
  }
  if (!req.user) {
    res.status(401).json({ success: false, error: 'Authentication required' });
    return;
  }

  const isOrdered = result.data.status === 'ORDERED';

  try {
    const purchase = await prisma.$transaction(async (database) => {
      const createdPurchase = await database.purchase.create({
        data: {
          supplierId: result.data.supplierId,
          createdById: req.user!.id,
          status: result.data.status,
          orderedAt: isOrdered ? new Date() : null,
          notes: result.data.notes,
          items: { create: result.data.items },
        },
        include: {
          items: { include: { medicine: true }, orderBy: { id: 'asc' } },
          supplier: true,
          createdBy: { select: { name: true, email: true } },
        },
      });
      await database.auditLog.create({
        data: {
          userId: req.user!.id,
          action: isOrdered ? 'PURCHASE_ORDER_SENT' : 'PURCHASE_CREATED',
          entity: 'Purchase',
          entityId: createdPurchase.id,
          details: JSON.stringify({ status: createdPurchase.status, itemCount: createdPurchase.items.length }),
        },
      });
      return createdPurchase;
    });

    if (isOrdered) {
      const { recipientEmail, emailDelivery } = await dispatchPurchaseOrderEmail(
        purchase,
        req.user.id,
        result.data.supplierEmail,
      );
      res.status(201).json({
        success: true,
        data: purchase,
        meta: { recipientEmail, emailDelivery },
      });
      return;
    }

    res.status(201).json({ success: true, data: purchase });
  } catch {
    sendApiError(res, 500, 'CREATE_PURCHASE_FAILED', 'Failed to create purchase');
  }
});

router.post('/:id/send', requireRoles(...receivingRoles), async (req: AuthenticatedRequest, res: Response) => {
  const purchaseId = Number(req.params.id);
  if (!Number.isInteger(purchaseId) || purchaseId < 1) {
    sendApiError(res, 400, 'INVALID_PURCHASE_ID', 'Purchase id must be a positive integer');
    return;
  }
  const parsed = sendPurchaseSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Request validation failed', parsed.error.issues);
    return;
  }
  if (!req.user) {
    res.status(401).json({ success: false, error: 'Authentication required' });
    return;
  }

  try {
    const purchase = await prisma.$transaction(async (database) => {
      const existing = await database.purchase.findUnique({
        where: { id: purchaseId },
        include: {
          items: { include: { medicine: true }, orderBy: { id: 'asc' } },
          supplier: true,
          createdBy: { select: { name: true, email: true } },
        },
      });
      if (!existing) throw new Error('PURCHASE_NOT_FOUND');
      if (existing.status === 'RECEIVED') throw new Error('PURCHASE_ALREADY_RECEIVED');

      const mergedNotes = mergePurchaseNotes(existing.notes, parsed.data.notes);
      const updated = await database.purchase.update({
        where: { id: purchaseId },
        data: {
          status: 'ORDERED',
          orderedAt: existing.orderedAt ?? new Date(),
          ...(mergedNotes !== undefined ? { notes: mergedNotes } : {}),
        },
        include: {
          items: { include: { medicine: true }, orderBy: { id: 'asc' } },
          supplier: true,
          createdBy: { select: { name: true, email: true } },
        },
      });
      await database.auditLog.create({
        data: {
          userId: req.user!.id,
          action: 'PURCHASE_ORDER_SENT',
          entity: 'Purchase',
          entityId: purchaseId,
          details: JSON.stringify({ itemCount: existing.items.length }),
        },
      });
      return updated;
    });

    const { recipientEmail, emailDelivery } = await dispatchPurchaseOrderEmail(
      purchase,
      req.user.id,
      parsed.data.supplierEmail,
    );
    res.json({ success: true, data: purchase, meta: { recipientEmail, emailDelivery } });
  } catch (error) {
    if (error instanceof Error && error.message === 'PURCHASE_NOT_FOUND') {
      sendApiError(res, 404, 'PURCHASE_NOT_FOUND', 'Purchase not found');
      return;
    }
    if (error instanceof Error && error.message === 'PURCHASE_ALREADY_RECEIVED') {
      sendApiError(res, 409, 'PURCHASE_ALREADY_RECEIVED', 'Purchase has already been received');
      return;
    }
    sendApiError(res, 500, 'SEND_PURCHASE_FAILED', 'Failed to send purchase order');
  }
});

router.post('/:id/receive', requireRoles(...receivingRoles), async (req: AuthenticatedRequest, res: Response) => {
  const purchaseId = Number(req.params.id);
  if (!Number.isInteger(purchaseId) || purchaseId < 1) {
    sendApiError(res, 400, 'INVALID_PURCHASE_ID', 'Purchase id must be a positive integer');
    return;
  }
  const parsed = receivePurchaseSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Request validation failed', parsed.error.issues);
    return;
  }
  if (!req.user) {
    res.status(401).json({ success: false, error: 'Authentication required' });
    return;
  }

  try {
    const purchase = await prisma.$transaction(async (database) => {
      const existingPurchase = await database.purchase.findUnique({
        where: { id: purchaseId },
        include: { items: { orderBy: { id: 'asc' } } },
      });
      if (!existingPurchase) throw new Error('PURCHASE_NOT_FOUND');
      if (existingPurchase.status === 'RECEIVED') throw new Error('PURCHASE_ALREADY_RECEIVED');

      const incomingItems = parsed.data.items;
      const resolvedItems: Array<{
        medicineId: number;
        batchNumber: string;
        mfgDate: Date;
        expiryDate: Date;
        quantity: number;
        purchasePrice: Prisma.Decimal | number;
        sellingPrice: Prisma.Decimal | number;
      }> = [];

      if (incomingItems) {
        const existingById = new Map(existingPurchase.items.map((item) => [item.id, item]));
        const matchedExistingIds = new Set<number>();

        for (let index = 0; index < incomingItems.length; index += 1) {
          const incoming = incomingItems[index];
          const targetExisting = incoming.purchaseItemId !== undefined
            ? existingById.get(incoming.purchaseItemId)
            : existingPurchase.items[index];

          if (incoming.purchaseItemId !== undefined && !targetExisting) {
            throw new Error('INVALID_PURCHASE_ITEM');
          }
          if (targetExisting && matchedExistingIds.has(targetExisting.id)) {
            throw new Error('DUPLICATE_PURCHASE_ITEM');
          }

          const medicineId = incoming.medicineId ?? targetExisting?.medicineId;
          if (!medicineId) {
            throw new Error('INVALID_PURCHASE_ITEM');
          }

          if (targetExisting) {
            matchedExistingIds.add(targetExisting.id);
            await database.purchaseItem.update({
              where: { id: targetExisting.id },
              data: {
                medicineId,
                batchNumber: incoming.batchNumber,
                mfgDate: incoming.mfgDate,
                expiryDate: incoming.expiryDate,
                quantity: incoming.quantity,
                purchasePrice: incoming.purchasePrice,
                sellingPrice: incoming.sellingPrice,
              },
            });
          } else {
            await database.purchaseItem.create({
              data: {
                purchaseId,
                medicineId,
                batchNumber: incoming.batchNumber,
                mfgDate: incoming.mfgDate,
                expiryDate: incoming.expiryDate,
                quantity: incoming.quantity,
                purchasePrice: incoming.purchasePrice,
                sellingPrice: incoming.sellingPrice,
              },
            });
          }

          resolvedItems.push({
            medicineId,
            batchNumber: incoming.batchNumber,
            mfgDate: incoming.mfgDate,
            expiryDate: incoming.expiryDate,
            quantity: incoming.quantity,
            purchasePrice: incoming.purchasePrice,
            sellingPrice: incoming.sellingPrice,
          });
        }

        if (matchedExistingIds.size < existingPurchase.items.length) {
          throw new Error('INCOMPLETE_PURCHASE_RECEIPT');
        }
      } else {
        for (const item of existingPurchase.items) {
          if (
            !item.batchNumber
            || !item.mfgDate
            || !item.expiryDate
            || item.purchasePrice === null
            || item.sellingPrice === null
          ) {
            throw new Error('MISSING_RECEIVE_ITEM_DETAILS');
          }
          resolvedItems.push({
            medicineId: item.medicineId,
            batchNumber: item.batchNumber,
            mfgDate: item.mfgDate,
            expiryDate: item.expiryDate,
            quantity: item.quantity,
            purchasePrice: item.purchasePrice,
            sellingPrice: item.sellingPrice,
          });
        }
      }

      for (const item of resolvedItems) {
        const batch = await database.batch.create({
          data: {
            medicineId: item.medicineId,
            supplierId: existingPurchase.supplierId,
            batchNumber: item.batchNumber,
            mfgDate: item.mfgDate,
            expiryDate: item.expiryDate,
            quantity: item.quantity,
            purchasePrice: item.purchasePrice,
            sellingPrice: item.sellingPrice,
          },
        });
        await database.stockTransaction.create({
          data: {
            batchId: batch.id,
            userId: req.user!.id,
            type: 'IN',
            quantity: item.quantity,
            notes: `Purchase Order #${purchaseId} received`,
          },
        });
      }

      const mergedNotes = mergePurchaseNotes(
        existingPurchase.notes,
        parsed.data.notes ? `[Received] ${parsed.data.notes}` : undefined,
      );

      const receivedPurchase = await database.purchase.update({
        where: { id: purchaseId },
        data: {
          status: 'RECEIVED',
          receivedAt: new Date(),
          ...(mergedNotes !== undefined ? { notes: mergedNotes } : {}),
        },
        include: {
          items: { include: { medicine: true }, orderBy: { id: 'asc' } },
          supplier: true,
          createdBy: { select: { name: true, email: true } },
        },
      });
      await database.auditLog.create({
        data: {
          userId: req.user!.id,
          action: 'PURCHASE_RECEIVED',
          entity: 'Purchase',
          entityId: purchaseId,
          details: JSON.stringify({ itemCount: resolvedItems.length }),
        },
      });
      return receivedPurchase;
    });
    res.json({ success: true, data: purchase });
  } catch (error) {
    if (error instanceof Error && error.message === 'PURCHASE_NOT_FOUND') {
      sendApiError(res, 404, 'PURCHASE_NOT_FOUND', 'Purchase not found');
      return;
    }
    if (error instanceof Error && error.message === 'PURCHASE_ALREADY_RECEIVED') {
      sendApiError(res, 409, 'PURCHASE_ALREADY_RECEIVED', 'Purchase has already been received');
      return;
    }
    if (error instanceof Error && error.message === 'MISSING_RECEIVE_ITEM_DETAILS') {
      sendApiError(
        res,
        400,
        'VALIDATION_ERROR',
        'Provide batch number, manufacturing date, expiry date, and prices for all items when receiving this order',
      );
      return;
    }
    if (
      error instanceof Error
      && (error.message === 'INVALID_PURCHASE_ITEM'
        || error.message === 'DUPLICATE_PURCHASE_ITEM'
        || error.message === 'INCOMPLETE_PURCHASE_RECEIPT')
    ) {
      sendApiError(res, 400, 'VALIDATION_ERROR', 'Received items must match every item on the purchase order');
      return;
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      sendApiError(res, 409, 'DUPLICATE_BATCH', 'A batch with this medicine and batch number already exists');
      return;
    }
    sendApiError(res, 500, 'RECEIVE_PURCHASE_FAILED', 'Failed to receive purchase');
  }
});

export default router;
