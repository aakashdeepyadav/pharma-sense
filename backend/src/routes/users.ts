import { Router, Response } from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { AuthenticatedRequest, createAuthenticationChallenge, requireRoles } from '../auth';
import { getFrontendBaseUrl, sendPasswordResetEmail, sendWelcomeUserEmail } from '../lib/email';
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
    const updatedUser = await prisma.$transaction(async (database) => {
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
      return user;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    res.json({ success: true, data: updatedUser });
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
    res.json({ success: true, data: user });
  } catch {
    res.status(404).json({ success: false, error: 'User not found' });
  }
});

export default router;
