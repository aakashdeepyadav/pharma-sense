import { Router, Response } from 'express';
import { AuthenticatedRequest, requireRoles } from '../auth';
import { sendApiError } from '../lib/api';
import { seedDemoWorkspace } from '../lib/demoSeed';
import { demoSeedSchema } from '../validation/schemas';

const router = Router();

router.post('/seed-demo', requireRoles('Admin'), async (req: AuthenticatedRequest, res: Response) => {
  if (process.env.DISABLE_DEMO_SEED === 'true') {
    sendApiError(res, 403, 'DEMO_SEED_DISABLED', 'Demo data seeding is disabled in this environment');
    return;
  }

  const parsed = demoSeedSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    sendApiError(res, 400, 'VALIDATION_ERROR', 'Confirm demo seeding before running this action', parsed.error.issues);
    return;
  }

  try {
    const summary = await seedDemoWorkspace(req.user!.id, {
      includeRoleAccounts: parsed.data.includeRoleAccounts,
    });
    res.json({ success: true, data: summary });
  } catch {
    sendApiError(res, 500, 'DEMO_SEED_FAILED', 'Failed to seed demo workspace data');
  }
});

export default router;
