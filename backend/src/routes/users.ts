import { Router, Response } from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { AuthenticatedRequest, createAuthenticationChallenge, requireRoles } from '../auth';
import {
  getFrontendBaseUrl,
  sendAccountDeletedEmail,
  sendAccountRoleChangedEmail,
  sendAccountStatusChangedEmail,
  sendMfaResetByAdminEmail,
  sendPasswordResetEmail,
  sendSecurityAlertEmail,
  sendWelcomeUserEmail,
  type EmailSendResult,
} from '../lib/email';

async function recordEmailDeliveryAudit(
  actorUserId: number,
  targetUserId: number,
  sentAction: string,
  failedAction: string,
  email: string,
  delivery: EmailSendResult,
  extraDetails: Record<string, unknown> = {},
) {
  if (delivery.skipped) return;
  await prisma.auditLog.create({
    data: {
      userId: actorUserId,
      action: delivery.sent ? sentAction : failedAction,
      entity: 'User',
      entityId: targetUserId,
      details: JSON.stringify(
        delivery.sent
          ? { email, ...extraDetails }
          : { email, ...extraDetails, error: delivery.error },
      ),
    },
  }).catch(() => undefined);
}
import { sendApiError } from '../lib/api';
import { userCreateSchema, userPasswordResetSchema, userUpdateSchema } from '../validation/schemas';

const router = Router();
const safeUserSelect = {
  id: true,
  name: true,
  email: true,
  active: true,
  mfaEnabled: true,
  role: { select: { id: true, name: true } },
} as const;

router.get('/roles', requireRoles('Admin'), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const roles = await prisma.role.findMany({
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    res.json({ success: true, data: roles });
  } catch {
    res.status(500).json({ success: false, error: 'Unable to load roles' });
  }
});

router.get('/', requireRoles('Admin'), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const users = await prisma.user.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        active: true,
        mfaEnabled: true,
        role: { select: { id: true, name: true } },
      },
      orderBy: { name: 'asc' },
    });
    res.json({ success: true, data: users });
  } catch {
    res.status(500).json({ success: false, error: 'Unable to load users' });
  }
});

router.post('/', requireRoles('Admin'), async (req: AuthenticatedRequest, res: Response) => {
  const result = userCreateSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ success: false, error: 'Provide a valid name, email, password, and role' });
    return;
  }

  try {
    const role = await prisma.role.findUnique({ where: { id: result.data.roleId } });
    if (!role) {
      res.status(400).json({ success: false, error: 'Selected role does not exist' });
      return;
    }

    const passwordHash = await bcrypt.hash(result.data.password, 12);
    const created = await prisma.$transaction(async (database) => {
      const createdUser = await database.user.create({
        data: {
          name: result.data.name,
          email: result.data.email,
          passwordHash,
          roleId: role.id,
        },
        select: {
          ...safeUserSelect,
          sessionVersion: true,
        },
      });
      await database.auditLog.create({
        data: {
          userId: req.user!.id,
          action: 'USER_CREATED',
          entity: 'User',
          entityId: createdUser.id,
          details: JSON.stringify({ email: createdUser.email, role: role.name }),
        },
      });
      return createdUser;
    });

    const { sessionVersion, ...user } = created;
    const loginUrl = getFrontendBaseUrl(req.header('origin'));
    const resetToken = createAuthenticationChallenge(
      { id: user.id, sessionVersion },
      'password-reset',
      '24h',
    );
    const resetPasswordUrl = `${loginUrl}/?resetToken=${encodeURIComponent(resetToken)}`;
    const emailDelivery = await sendWelcomeUserEmail({
      name: user.name,
      email: user.email,
      roleName: role.name,
      temporaryPassword: result.data.password,
      loginUrl,
      resetPasswordUrl,
    });

    if (!emailDelivery.skipped) {
      await prisma.auditLog.create({
        data: {
          userId: req.user!.id,
          action: emailDelivery.sent ? 'USER_WELCOME_EMAIL_SENT' : 'USER_WELCOME_EMAIL_FAILED',
          entity: 'User',
          entityId: user.id,
          details: JSON.stringify(
            emailDelivery.sent
              ? { email: user.email, role: role.name }
              : { email: user.email, role: role.name, error: emailDelivery.error },
          ),
        },
      }).catch(() => undefined);
    }

    res.status(201).json({ success: true, data: user, meta: { emailDelivery } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      res.status(409).json({ success: false, error: 'A user with this email already exists' });
      return;
    }
    res.status(500).json({ success: false, error: 'Unable to create user' });
  }
});

router.patch('/:id', requireRoles('Admin'), async (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    res.status(400).json({ success: false, error: 'User id must be a positive integer' });
    return;
  }

  const result = userUpdateSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ success: false, error: 'Provide at least one valid user field' });
    return;
  }

  try {
    const updated = await prisma.$transaction(async (database) => {
      const existingUser = await database.user.findUnique({
        where: { id },
        include: { role: true },
      });
      if (!existingUser) throw new Error('USER_NOT_FOUND');

      const targetRole = result.data.roleId === undefined
        ? existingUser.role
        : await database.role.findUnique({ where: { id: result.data.roleId } });
      if (!targetRole) throw new Error('ROLE_NOT_FOUND');

      const deactivatingUser = existingUser.active && result.data.active === false;
      const roleChanged = targetRole.id !== existingUser.roleId;
      const statusChanged = result.data.active !== undefined && result.data.active !== existingUser.active;
      const emailChanged = result.data.email !== undefined && result.data.email !== existingUser.email;
      const removingAdmin = existingUser.role.name === 'Admin' && (
        targetRole.name !== 'Admin' || deactivatingUser
      );
      if (deactivatingUser && existingUser.id === req.user!.id) {
        throw new Error('CANNOT_DEACTIVATE_SELF');
      }
      if (removingAdmin) {
        const adminCount = await database.user.count({
          where: { active: true, role: { name: 'Admin' } },
        });
        if (adminCount <= 1) throw new Error('LAST_ADMIN');
      }

      const user = await database.user.update({
        where: { id },
        data: {
          ...(result.data.name === undefined ? {} : { name: result.data.name }),
          ...(result.data.email === undefined ? {} : { email: result.data.email }),
          ...(result.data.roleId === undefined ? {} : { roleId: targetRole.id }),
          ...(result.data.active === undefined ? {} : { active: result.data.active }),
          ...(deactivatingUser || roleChanged ? { sessionVersion: { increment: 1 } } : {}),
        },
        select: safeUserSelect,
      });
      await database.auditLog.create({
        data: {
          userId: req.user!.id,
          action: 'USER_UPDATED',
          entity: 'User',
          entityId: user.id,
          details: JSON.stringify(result.data),
        },
      });
      return {
        user,
        previousEmail: existingUser.email,
        previousRole: existingUser.role.name,
        roleChanged,
        statusChanged,
        emailChanged,
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    const loginUrl = getFrontendBaseUrl(req.header('origin'));
    const notifications: Array<{ event: string; delivery: EmailSendResult }> = [];

    if (updated.statusChanged) {
      const statusDelivery = await sendAccountStatusChangedEmail({
        name: updated.user.name,
        email: updated.user.email,
        active: updated.user.active,
        loginUrl,
      });
      notifications.push({ event: updated.user.active ? 'account_reactivated' : 'account_deactivated', delivery: statusDelivery });
      await recordEmailDeliveryAudit(
        req.user!.id,
        updated.user.id,
        'USER_STATUS_EMAIL_SENT',
        'USER_STATUS_EMAIL_FAILED',
        updated.user.email,
        statusDelivery,
        { active: updated.user.active },
      );
    }

    if (updated.roleChanged && updated.user.active) {
      const roleDelivery = await sendAccountRoleChangedEmail({
        name: updated.user.name,
        email: updated.user.email,
        previousRole: updated.previousRole,
        newRole: updated.user.role.name,
        loginUrl,
      });
      notifications.push({ event: 'role_changed', delivery: roleDelivery });
      await recordEmailDeliveryAudit(
        req.user!.id,
        updated.user.id,
        'USER_ROLE_CHANGED_EMAIL_SENT',
        'USER_ROLE_CHANGED_EMAIL_FAILED',
        updated.user.email,
        roleDelivery,
        { previousRole: updated.previousRole, newRole: updated.user.role.name },
      );
    }

    if (updated.emailChanged) {
      const emailChangeDelivery = await sendSecurityAlertEmail({
        name: updated.user.name,
        email: updated.previousEmail,
        eventTitle: 'Sign-in Email Address Changed',
        summary: `An administrator changed the sign-in email address on your PharmaSense account from ${updated.previousEmail} to ${updated.user.email}.`,
        loginUrl,
      });
      notifications.push({ event: 'email_changed', delivery: emailChangeDelivery });
      await recordEmailDeliveryAudit(
        req.user!.id,
        updated.user.id,
        'USER_EMAIL_CHANGED_NOTICE_SENT',
        'USER_EMAIL_CHANGED_NOTICE_FAILED',
        updated.previousEmail,
        emailChangeDelivery,
        { newEmail: updated.user.email },
      );
    }

    const lastDelivery = notifications[notifications.length - 1]?.delivery;
    res.json({
      success: true,
      data: updated.user,
      ...(notifications.length > 0 ? { meta: { emailDelivery: lastDelivery, notifications } } : {}),
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      res.status(409).json({ success: false, error: 'A user with this email already exists' });
      return;
    }
    if (error instanceof Error && error.message === 'USER_NOT_FOUND') {
      res.status(404).json({ success: false, error: 'User not found' });
      return;
    }
    if (error instanceof Error && error.message === 'ROLE_NOT_FOUND') {
      res.status(400).json({ success: false, error: 'Selected role does not exist' });
      return;
    }
    if (error instanceof Error && ['CANNOT_DEMOTE_SELF', 'CANNOT_DEACTIVATE_SELF', 'LAST_ADMIN'].includes(error.message)) {
      res.status(409).json({ success: false, error: 'At least one administrator must remain active' });
      return;
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
      res.status(409).json({ success: false, error: 'User roles changed concurrently; retry the request' });
      return;
    }
    res.status(500).json({ success: false, error: 'Unable to update user' });
  }
});

router.post('/:id/reset-password', requireRoles('Admin'), async (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    res.status(400).json({ success: false, error: 'User id must be a positive integer' });
    return;
  }

  const result = userPasswordResetSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ success: false, error: 'Password must be between 12 and 100 characters' });
    return;
  }

  try {
    const passwordHash = await bcrypt.hash(result.data.password, 12);
    const updated = await prisma.$transaction(async (database) => {
      const updatedUser = await database.user.update({
        where: { id },
        data: { passwordHash, sessionVersion: { increment: 1 } },
        select: {
          ...safeUserSelect,
          sessionVersion: true,
        },
      });
      await database.auditLog.create({
        data: {
          userId: req.user!.id,
          action: 'USER_PASSWORD_RESET',
          entity: 'User',
          entityId: updatedUser.id,
        },
      });
      return updatedUser;
    });
    const { sessionVersion, ...user } = updated;
    const loginUrl = getFrontendBaseUrl(req.header('origin'));
    const resetToken = createAuthenticationChallenge(
      { id: user.id, sessionVersion },
      'password-reset',
      '24h',
    );
    const resetPasswordUrl = `${loginUrl}/?resetToken=${encodeURIComponent(resetToken)}`;
    const emailDelivery = user.active
      ? await sendPasswordResetEmail({
          name: user.name,
          email: user.email,
          loginUrl,
          resetPasswordUrl,
          temporaryPassword: result.data.password,
        })
      : { sent: false as const, skipped: true as const, reason: 'User account is inactive' };

    if (!emailDelivery.skipped) {
      await prisma.auditLog.create({
        data: {
          userId: req.user!.id,
          action: emailDelivery.sent ? 'USER_PASSWORD_RESET_EMAIL_SENT' : 'USER_PASSWORD_RESET_EMAIL_FAILED',
          entity: 'User',
          entityId: user.id,
          details: JSON.stringify(
            emailDelivery.sent
              ? { email: user.email }
              : { email: user.email, error: emailDelivery.error },
          ),
        },
      }).catch(() => undefined);
    }

    res.json({ success: true, data: user, meta: { emailDelivery } });
  } catch {
    res.status(404).json({ success: false, error: 'User not found' });
  }
});

router.post('/:id/send-reset-link', requireRoles('Admin'), async (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    res.status(400).json({ success: false, error: 'User id must be a positive integer' });
    return;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id },
      select: { id: true, name: true, email: true, active: true, sessionVersion: true },
    });
    if (!user) {
      res.status(404).json({ success: false, error: 'User not found' });
      return;
    }
    if (!user.active) {
      res.status(409).json({ success: false, error: 'Activate the user account before sending a password reset link' });
      return;
    }

    const loginUrl = getFrontendBaseUrl(req.header('origin'));
    const resetToken = createAuthenticationChallenge(
      { id: user.id, sessionVersion: user.sessionVersion },
      'password-reset',
      '24h',
    );
    const resetPasswordUrl = `${loginUrl}/?resetToken=${encodeURIComponent(resetToken)}`;
    const emailDelivery = await sendPasswordResetEmail({
      name: user.name,
      email: user.email,
      loginUrl,
      resetPasswordUrl,
    });

    if (emailDelivery.skipped) {
      sendApiError(res, 503, 'EMAIL_NOT_CONFIGURED', emailDelivery.reason);
      return;
    }

    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: emailDelivery.sent ? 'USER_PASSWORD_RESET_LINK_SENT' : 'USER_PASSWORD_RESET_EMAIL_FAILED',
        entity: 'User',
        entityId: user.id,
        details: JSON.stringify(
          emailDelivery.sent
            ? { email: user.email }
            : { email: user.email, error: emailDelivery.error },
        ),
      },
    });

    if (!emailDelivery.sent) {
      sendApiError(res, 502, 'EMAIL_DELIVERY_FAILED', emailDelivery.error);
      return;
    }

    res.json({ success: true, data: { email: user.email }, meta: { emailDelivery } });
  } catch {
    sendApiError(res, 500, 'SEND_RESET_LINK_FAILED', 'Unable to send password reset link');
  }
});

router.post('/:id/reset-mfa', requireRoles('Admin'), async (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    res.status(400).json({ success: false, error: 'User id must be a positive integer' });
    return;
  }
  if (id === req.user!.id) {
    res.status(409).json({ success: false, error: 'Use an MFA recovery code to regain access to your own account' });
    return;
  }

  const input = z.object({ currentPassword: z.string().min(12).max(100) }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, error: 'Enter your password to confirm the MFA reset' });
    return;
  }

  try {
    const administrator = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { passwordHash: true } });
    if (!administrator || !(await bcrypt.compare(input.data.currentPassword, administrator.passwordHash))) {
      res.status(401).json({ success: false, error: 'Administrator password is incorrect' });
      return;
    }
    const user = await prisma.$transaction(async (database) => {
      const updated = await database.user.update({
        where: { id },
        data: {
          mfaEnabled: false,
          mfaSecretEncrypted: null,
          mfaRecoveryCodes: null,
          mfaLastUsedStep: null,
          sessionVersion: { increment: 1 },
        },
        select: safeUserSelect,
      });
      await database.auditLog.create({
        data: {
          userId: req.user!.id,
          action: 'USER_MFA_RESET',
          entity: 'User',
          entityId: updated.id,
        },
      });
      return updated;
    });
    const loginUrl = getFrontendBaseUrl(req.header('origin'));
    const emailDelivery = user.active
      ? await sendMfaResetByAdminEmail({
          name: user.name,
          email: user.email,
          loginUrl,
        })
      : { sent: false as const, skipped: true as const, reason: 'User account is inactive' };
    await recordEmailDeliveryAudit(
      req.user!.id,
      user.id,
      'USER_MFA_RESET_EMAIL_SENT',
      'USER_MFA_RESET_EMAIL_FAILED',
      user.email,
      emailDelivery,
    );
    res.json({ success: true, data: user, meta: { emailDelivery } });
  } catch {
    res.status(404).json({ success: false, error: 'User not found' });
  }
});

router.delete('/:id', requireRoles('Admin'), async (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    res.status(400).json({ success: false, error: 'User id must be a positive integer' });
    return;
  }
  if (id === req.user!.id) {
    res.status(409).json({ success: false, error: 'You cannot delete your own administrator account' });
    return;
  }

  try {
    const deletedUser = await prisma.$transaction(async (database) => {
      const existing = await database.user.findUnique({
        where: { id },
        include: {
          role: true,
          _count: {
            select: {
              transactions: true,
              auditLogs: true,
              purchases: true,
              replenishmentReviews: true,
            },
          },
        },
      });
      if (!existing) throw new Error('USER_NOT_FOUND');

      if (existing.role.name === 'Admin' && existing.active) {
        const activeAdminCount = await database.user.count({
          where: { active: true, role: { name: 'Admin' } },
        });
        if (activeAdminCount <= 1) throw new Error('LAST_ADMIN');
      }

      const historyCount =
        existing._count.transactions +
        existing._count.auditLogs +
        existing._count.purchases +
        existing._count.replenishmentReviews;
      if (historyCount > 0) {
        throw new Error('USER_HAS_HISTORY');
      }

      await database.user.delete({ where: { id } });
      await database.auditLog.create({
        data: {
          userId: req.user!.id,
          action: 'USER_DELETED',
          entity: 'User',
          entityId: id,
          details: JSON.stringify({ email: existing.email, role: existing.role.name }),
        },
      });
      return { id: existing.id, name: existing.name, email: existing.email, role: existing.role.name };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    const emailDelivery = await sendAccountDeletedEmail({
      name: deletedUser.name,
      email: deletedUser.email,
    });
    await recordEmailDeliveryAudit(
      req.user!.id,
      deletedUser.id,
      'USER_DELETED_EMAIL_SENT',
      'USER_DELETED_EMAIL_FAILED',
      deletedUser.email,
      emailDelivery,
    );

    res.json({
      success: true,
      data: { deleted: true, id: deletedUser.id },
      meta: { emailDelivery },
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'USER_NOT_FOUND') {
      res.status(404).json({ success: false, error: 'User not found' });
      return;
    }
    if (error instanceof Error && error.message === 'LAST_ADMIN') {
      res.status(409).json({ success: false, error: 'At least one administrator must remain active' });
      return;
    }
    if (error instanceof Error && error.message === 'USER_HAS_HISTORY') {
      sendApiError(
        res,
        409,
        'USER_HAS_HISTORY',
        'This user has inventory or audit history. Deactivate the account instead to preserve the audit trail.',
      );
      return;
    }
    res.status(500).json({ success: false, error: 'Unable to delete user' });
  }
});

export default router;
