import { Router, Response } from 'express';
import prisma from '../lib/prisma';
import { AuthenticatedRequest, requireRoles } from '../auth';
import { sendApiError } from '../lib/api';
import { isEmailConfigured } from '../lib/email';
import { getWorkspaceSettings } from '../lib/settings';
import { isMfaEncryptionConfigured } from '../mfa';
import { workspaceSettingsUpdateSchema } from '../validation/schemas';

const router = Router();

function isOpenAiConfigured() {
  return Boolean(
    (process.env.OpenAPI_KEY ?? process.env.OPENAI_API_KEY ?? '').trim(),
  );
}

router.get('/', async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const workspace = await getWorkspaceSettings();
    res.json({
      success: true,
      data: {
        workspace,
        capabilities: {
          requirePrivilegedMfa: process.env.REQUIRE_PRIVILEGED_MFA === 'true',
          mfaEncryptionConfigured: isMfaEncryptionConfigured(),
          emailConfigured: isEmailConfigured(),
          aiLookupConfigured: isOpenAiConfigured(),
          demoSeedEnabled: process.env.DISABLE_DEMO_SEED !== 'true',
        },
      },
    });
  } catch {
    sendApiError(res, 500, 'LOAD_SETTINGS_FAILED', 'Unable to load workspace settings');
  }
});

router.patch('/workspace', requireRoles('Admin'), async (req: AuthenticatedRequest, res: Response) => {
  const parsed = workspaceSettingsUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Provide valid workspace setting values', parsed.error.issues);
    return;
  }

  try {
    const updated = await prisma.$transaction(async (database) => {
      const existing = await database.workspaceSetting.findUnique({ where: { id: 1 } });
      const next = await database.workspaceSetting.upsert({
        where: { id: 1 },
        create: {
          id: 1,
          pharmacyName: parsed.data.pharmacyName ?? 'PharmaSense',
          expiryWarningDays: parsed.data.expiryWarningDays ?? 30,
          forecastWindowDays: parsed.data.forecastWindowDays ?? 7,
          forecastHorizonDays: parsed.data.forecastHorizonDays ?? 7,
          replenishmentWindowDays: parsed.data.replenishmentWindowDays ?? 30,
          replenishmentTargetDays: parsed.data.replenishmentTargetDays ?? 14,
          updatedById: req.user!.id,
        },
        update: {
          ...(parsed.data.pharmacyName === undefined ? {} : { pharmacyName: parsed.data.pharmacyName }),
          ...(parsed.data.expiryWarningDays === undefined ? {} : { expiryWarningDays: parsed.data.expiryWarningDays }),
          ...(parsed.data.forecastWindowDays === undefined ? {} : { forecastWindowDays: parsed.data.forecastWindowDays }),
          ...(parsed.data.forecastHorizonDays === undefined ? {} : { forecastHorizonDays: parsed.data.forecastHorizonDays }),
          ...(parsed.data.replenishmentWindowDays === undefined ? {} : { replenishmentWindowDays: parsed.data.replenishmentWindowDays }),
          ...(parsed.data.replenishmentTargetDays === undefined ? {} : { replenishmentTargetDays: parsed.data.replenishmentTargetDays }),
          updatedById: req.user!.id,
        },
      });
      await database.auditLog.create({
        data: {
          userId: req.user!.id,
          action: 'WORKSPACE_SETTINGS_UPDATED',
          entity: 'WorkspaceSetting',
          entityId: 1,
          details: JSON.stringify({
            updatedFields: Object.keys(parsed.data),
            previous: existing
              ? {
                  pharmacyName: existing.pharmacyName,
                  expiryWarningDays: existing.expiryWarningDays,
                  forecastWindowDays: existing.forecastWindowDays,
                  forecastHorizonDays: existing.forecastHorizonDays,
                  replenishmentWindowDays: existing.replenishmentWindowDays,
                  replenishmentTargetDays: existing.replenishmentTargetDays,
                }
              : null,
            next: parsed.data,
          }),
        },
      });
      return next;
    });

    res.json({
      success: true,
      data: {
        workspace: {
          pharmacyName: updated.pharmacyName,
          expiryWarningDays: updated.expiryWarningDays,
          forecastWindowDays: updated.forecastWindowDays,
          forecastHorizonDays: updated.forecastHorizonDays,
          replenishmentWindowDays: updated.replenishmentWindowDays,
          replenishmentTargetDays: updated.replenishmentTargetDays,
          updatedAt: updated.updatedAt.toISOString(),
        },
      },
    });
  } catch {
    sendApiError(res, 500, 'SAVE_SETTINGS_FAILED', 'Unable to save workspace settings');
  }
});

export default router;
