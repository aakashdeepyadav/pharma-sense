import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import { app } from './server';
import { createAccessToken } from './auth';
import prisma from './lib/prisma';
import { totpForStep, totpStepAt } from './mfa';

let server: ReturnType<typeof app.listen>;
let baseUrl = '';
const seededAdminPassword = process.env.SEED_ADMIN_PASSWORD ?? '';

async function createUserForRole(roleName: string) {
  const role = await prisma.role.findUnique({ where: { name: roleName } });
  assert.ok(role, `Expected seeded ${roleName} role`);
  return prisma.user.create({
    data: {
      name: `${roleName} Authorization Test`,
      email: `authz-${crypto.randomUUID()}@pharmasense.local`,
      passwordHash: 'test-only-unused-password-hash',
      roleId: role.id,
    },
  });
}

before(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

describe('PharmaSense API', () => {
  it('reports database health', async () => {
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { status: 'ok', database: 'ok' });
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(response.headers.get('x-powered-by'), null);
  });

  it('reports lightweight liveness health for keep-awake pings', async () => {
    const response = await fetch(`${baseUrl}/health/live`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = (await response.json()) as {
      status: string;
      service: string;
      uptimeSeconds: number;
      timestamp: string;
    };
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'pharmasense-api');
    assert.equal(typeof body.uptimeSeconds, 'number');
    assert.ok(!Number.isNaN(Date.parse(body.timestamp)));
  });

  it('protects inventory routes from anonymous access', async () => {
    const response = await fetch(`${baseUrl}/api/v1/medicines`);
    assert.equal(response.status, 401);
  });

  it('rejects invalid login input', async () => {
    const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email', password: 'short' }),
    });
    assert.equal(response.status, 400);
  });

  it('does not issue a login challenge or access token to an inactive user', async () => {
    const role = await prisma.role.findUnique({ where: { name: 'Staff' } });
    assert.ok(role);
    const user = await prisma.user.create({
      data: {
        name: 'Inactive Login Test',
        email: `inactive-${crypto.randomUUID()}@pharmasense.local`,
        passwordHash: await bcrypt.hash('valid-test-password', 4),
        active: false,
        roleId: role.id,
      },
    });
    try {
      const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user.email, password: 'valid-test-password' }),
      });
      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), { success: false, error: 'Invalid email or password' });
    } finally {
      await prisma.user.delete({ where: { id: user.id } });
    }
  });

  it('requires privileged MFA enrollment and checks authenticator and single-use recovery codes', async () => {
    const previousRequireMfa = process.env.REQUIRE_PRIVILEGED_MFA;
    const previousEncryptionKey = process.env.MFA_ENCRYPTION_KEY;
    process.env.REQUIRE_PRIVILEGED_MFA = 'true';
    process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 11).toString('base64');
    const role = await prisma.role.findUnique({ where: { name: 'Admin' } });
    assert.ok(role);
    const password = `Mfa-Test-${crypto.randomUUID()}`;
    const user = await prisma.user.create({
      data: {
        name: 'MFA Integration User',
        email: `mfa-${crypto.randomUUID()}@pharmasense.local`,
        passwordHash: await bcrypt.hash(password, 4),
        roleId: role.id,
      },
    });

    try {
      const login = async () => fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user.email, password }),
      });
      const enrollmentResponse = await login();
      assert.equal(enrollmentResponse.status, 200);
      const enrollment = (await enrollmentResponse.json()) as { data: { mfaSetupRequired: boolean; challengeToken: string } };
      assert.equal(enrollment.data.mfaSetupRequired, true);

      const limitedAccess = await fetch(`${baseUrl}/api/v1/reports/summary`, {
        headers: { Authorization: `Bearer ${enrollment.data.challengeToken}` },
      });
      assert.equal(limitedAccess.status, 401);

      const setupResponse = await fetch(`${baseUrl}/api/v1/auth/mfa/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enrollmentToken: enrollment.data.challengeToken }),
      });
      assert.equal(setupResponse.status, 200);
      const setup = (await setupResponse.json()) as { data: { secret: string; otpauthUrl: string } };
      assert.match(setup.data.otpauthUrl, /^otpauth:\/\/totp\//u);

      const enrollmentStep = totpStepAt();
      const confirmResponse = await fetch(`${baseUrl}/api/v1/auth/mfa/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enrollmentToken: enrollment.data.challengeToken, code: totpForStep(setup.data.secret, enrollmentStep) }),
      });
      assert.equal(confirmResponse.status, 200);
      const confirmed = (await confirmResponse.json()) as { data: { token: string; recoveryCodes: string[] } };
      assert.equal(confirmed.data.recoveryCodes.length, 10);
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).mfaEnabled, true);

      const verificationLogin = await login();
      const verification = (await verificationLogin.json()) as { data: { mfaRequired: boolean; challengeToken: string } };
      assert.equal(verification.data.mfaRequired, true);
      const reusedTotpResponse = await fetch(`${baseUrl}/api/v1/auth/mfa/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeToken: verification.data.challengeToken, code: totpForStep(setup.data.secret, enrollmentStep) }),
      });
      assert.equal(reusedTotpResponse.status, 401);

      const recoveryResponse = await fetch(`${baseUrl}/api/v1/auth/mfa/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeToken: verification.data.challengeToken, code: confirmed.data.recoveryCodes[0] }),
      });
      assert.equal(recoveryResponse.status, 200);

      const anotherLogin = await login();
      const anotherChallenge = (await anotherLogin.json()) as { data: { challengeToken: string } };
      const reusedRecoveryResponse = await fetch(`${baseUrl}/api/v1/auth/mfa/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeToken: anotherChallenge.data.challengeToken, code: confirmed.data.recoveryCodes[0] }),
      });
      assert.equal(reusedRecoveryResponse.status, 401);
    } finally {
      await prisma.$transaction(async (database) => {
        await database.auditLog.deleteMany({ where: { userId: user.id } });
        await database.user.delete({ where: { id: user.id } });
      });
      if (previousRequireMfa === undefined) delete process.env.REQUIRE_PRIVILEGED_MFA;
      else process.env.REQUIRE_PRIVILEGED_MFA = previousRequireMfa;
      if (previousEncryptionKey === undefined) delete process.env.MFA_ENCRYPTION_KEY;
      else process.env.MFA_ENCRYPTION_KEY = previousEncryptionKey;
    }
  });

  it('requires administrator reauthentication to reset another user MFA', async () => {
    const administrator = await prisma.user.findUnique({ where: { email: 'admin@pharmasense.local' } });
    assert.ok(administrator);
    const target = await createUserForRole('Staff');
    await prisma.user.update({
      where: { id: target.id },
      data: {
        mfaEnabled: true,
        mfaSecretEncrypted: 'encrypted-test-secret',
        mfaRecoveryCodes: JSON.stringify(['test-hash']),
        mfaLastUsedStep: 12,
      },
    });
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${createAccessToken({ id: administrator.id, role: 'Admin', sessionVersion: administrator.sessionVersion })}`,
    };
    try {
      const missingPassword = await fetch(`${baseUrl}/api/v1/users/${target.id}/reset-mfa`, { method: 'POST', headers });
      assert.equal(missingPassword.status, 400);

      const wrongPassword = await fetch(`${baseUrl}/api/v1/users/${target.id}/reset-mfa`, {
        method: 'POST', headers, body: JSON.stringify({ currentPassword: 'incorrect-password-123' }),
      });
      assert.equal(wrongPassword.status, 401);

      const selfReset = await fetch(`${baseUrl}/api/v1/users/${administrator.id}/reset-mfa`, {
        method: 'POST', headers, body: JSON.stringify({ currentPassword: seededAdminPassword }),
      });
      assert.equal(selfReset.status, 409);

      const reset = await fetch(`${baseUrl}/api/v1/users/${target.id}/reset-mfa`, {
        method: 'POST', headers, body: JSON.stringify({ currentPassword: seededAdminPassword }),
      });
      assert.equal(reset.status, 200);
      const updated = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
      assert.equal(updated.mfaEnabled, false);
      assert.equal(updated.mfaSecretEncrypted, null);
      assert.equal(updated.mfaRecoveryCodes, null);
      assert.equal(updated.mfaLastUsedStep, null);
      assert.equal(updated.sessionVersion, target.sessionVersion + 1);
      assert.equal(await prisma.auditLog.count({ where: { action: 'USER_MFA_RESET', entityId: target.id } }), 1);
    } finally {
      await prisma.$transaction(async (database) => {
        await database.auditLog.deleteMany({ where: { entityId: target.id } });
        await database.user.delete({ where: { id: target.id } });
      });
    }
  });

  it('rejects undersized JWT signing secrets', () => {
    const originalSecret = process.env.JWT_SECRET;
    try {
      process.env.JWT_SECRET = 'too-short';
      assert.throws(() => createAccessToken({ id: 1, role: 'Admin' }), /at least 32 bytes/);
      process.env.JWT_SECRET = 'replace-with-a-long-random-secret';
      assert.throws(() => createAccessToken({ id: 1, role: 'Admin' }), /unique secret/);
    } finally {
      if (originalSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = originalSecret;
    }
  });

  it('revokes a token on logout', async () => {
    const token = createAccessToken({ id: 1, role: 'Admin' });
    const logoutResponse = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(logoutResponse.status, 200);
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const savedRevocation = await prisma.revokedAccessToken.findUnique({ where: { tokenHash } });
    assert.ok(savedRevocation);
    assert.notEqual(savedRevocation.tokenHash, token);

    const protectedResponse = await fetch(`${baseUrl}/api/v1/reports/summary`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(protectedResponse.status, 401);
  });

  it('allows the seeded admin to read reports', async () => {
    const loginResponse = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@pharmasense.local', password: seededAdminPassword }),
    });
    assert.equal(loginResponse.status, 200);
    const login = (await loginResponse.json()) as { data: { token: string } };
    const response = await fetch(`${baseUrl}/api/v1/reports/summary`, {
      headers: { Authorization: `Bearer ${login.data.token}` },
    });
    assert.equal(response.status, 200);
    const result = (await response.json()) as { success: boolean; data: { medicineCount: number } };
    assert.equal(result.success, true);
    assert.equal(typeof result.data.medicineCount, 'number');
  });

  it('returns non-overlapping stock transaction pages', async () => {
    const loginResponse = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@pharmasense.local', password: seededAdminPassword }),
    });
    assert.equal(loginResponse.status, 200);
    const login = (await loginResponse.json()) as { data: { token: string } };
    const headers = { Authorization: `Bearer ${login.data.token}` };
    const [firstResponse, secondResponse] = await Promise.all([
      fetch(`${baseUrl}/api/v1/inventory/transactions?page=1&pageSize=100`, { headers }),
      fetch(`${baseUrl}/api/v1/inventory/transactions?page=2&pageSize=100`, { headers }),
    ]);
    assert.equal(firstResponse.status, 200);
    assert.equal(secondResponse.status, 200);
    const firstPage = (await firstResponse.json()) as { data: { id: number }[] };
    const secondPage = (await secondResponse.json()) as { data: { id: number }[] };
    const firstIds = new Set(firstPage.data.map(({ id }) => id));
    assert.equal(firstIds.size, firstPage.data.length);
    assert.ok(secondPage.data.length > 0);
    assert.ok(secondPage.data.every(({ id }) => !firstIds.has(id)));
  });

  it('shares replenishment review decisions and records the authenticated reviewer', async () => {
    const reviewer = await createUserForRole('Pharmacist');
    const staff = await createUserForRole('Staff');
    const category = await prisma.category.create({
      data: { name: `review-${crypto.randomUUID()}-category` },
    });
    const medicine = await prisma.medicine.create({
      data: {
        genericName: `review-${crypto.randomUUID()}-medicine`,
        brandName: 'Review workflow test',
        categoryId: category.id,
        reorderLevel: 5,
        unit: 'Tablet',
      },
    });
    const reviewerHeaders = {
      'Content-Type': 'application/json',
      Authorization: ['Be', 'arer'].join('') + ' ' + createAccessToken({ id: reviewer.id, role: 'Pharmacist' }),
    };
    const staffHeaders = {
      'Content-Type': 'application/json',
      Authorization: ['Be', 'arer'].join('') + ' ' + createAccessToken({ id: staff.id, role: 'Staff' }),
    };

    try {
      const decisionResponse = await fetch(`${baseUrl}/api/v1/reports/replenishment/decision`, {
        method: 'POST',
        headers: reviewerHeaders,
        body: JSON.stringify({ medicineId: medicine.id, decision: 'APPROVED' }),
      });
      assert.equal(decisionResponse.status, 200);
      const decisionResult = (await decisionResponse.json()) as {
        data: {
          review: {
            decision: string;
            reviewer: { id: number; name: string };
          };
        };
      };
      assert.equal(decisionResult.data.review.decision, 'APPROVED');
      assert.equal(decisionResult.data.review.reviewer.id, reviewer.id);
      assert.equal(decisionResult.data.review.reviewer.name, reviewer.name);

      const reportResponse = await fetch(`${baseUrl}/api/v1/reports/replenishment`, {
        headers: {
          Authorization: ['Be', 'arer'].join('') + ' ' + createAccessToken({ id: reviewer.id, role: 'Pharmacist' }),
        },
      });
      assert.equal(reportResponse.status, 200);
      const reportResult = (await reportResponse.json()) as {
        data: Array<{
          medicineId: number;
          status: string;
          review: { decision: string; reviewer: { id: number; name: string } } | null;
        }>;
      };
      const recommendation = reportResult.data.find((item) => item.medicineId === medicine.id);
      assert.ok(recommendation);
      assert.equal(recommendation.status, 'REPLENISH');
      assert.equal(recommendation.review?.decision, 'APPROVED');
      assert.equal(recommendation.review?.reviewer.id, reviewer.id);

      const staffDecisionResponse = await fetch(`${baseUrl}/api/v1/reports/replenishment/decision`, {
        method: 'POST',
        headers: staffHeaders,
        body: JSON.stringify({ medicineId: medicine.id, decision: 'DISMISSED' }),
      });
      assert.equal(staffDecisionResponse.status, 403);

      const updateResponse = await fetch(`${baseUrl}/api/v1/reports/replenishment/decision`, {
        method: 'POST',
        headers: reviewerHeaders,
        body: JSON.stringify({ medicineId: medicine.id, decision: 'DISMISSED' }),
      });
      assert.equal(updateResponse.status, 200);
      const savedReview = await prisma.replenishmentReview.findUniqueOrThrow({
        where: { medicineId: medicine.id },
      });
      assert.equal(savedReview.decision, 'DISMISSED');

      const auditCount = await prisma.auditLog.count({
        where: {
          action: 'REPLENISHMENT_DECISION',
          entity: 'Medicine',
          entityId: medicine.id,
          userId: reviewer.id,
        },
      });
      assert.equal(auditCount, 2);
    } finally {
      await prisma.replenishmentReview.deleteMany({ where: { medicineId: medicine.id } });
      await prisma.auditLog.deleteMany({
        where: { action: 'REPLENISHMENT_DECISION', entityId: medicine.id },
      });
      await prisma.medicine.delete({ where: { id: medicine.id } });
      await prisma.category.delete({ where: { id: category.id } });
      await prisma.user.delete({ where: { id: reviewer.id } });
      await prisma.user.delete({ where: { id: staff.id } });
    }
  });

  it('smokes an authenticated inventory receiving and issuing workflow', async () => {
    const runId = `smoke-${Date.now()}`;
    let categoryId: number | undefined;
    let supplierId: number | undefined;
    let medicineId: number | undefined;
    let batchId: number | undefined;

    try {
      const loginResponse = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@pharmasense.local', password: seededAdminPassword }),
      });
      assert.equal(loginResponse.status, 200);
      const login = (await loginResponse.json()) as { data: { token: string } };
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${login.data.token}`,
      };

      const categoryResponse = await fetch(`${baseUrl}/api/v1/categories`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: `${runId}-category` }),
      });
      assert.equal(categoryResponse.status, 201);
      categoryId = ((await categoryResponse.json()) as { data: { id: number } }).data.id;

      const supplierResponse = await fetch(`${baseUrl}/api/v1/suppliers`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: `${runId}-supplier` }),
      });
      assert.equal(supplierResponse.status, 201);
      supplierId = ((await supplierResponse.json()) as { data: { id: number } }).data.id;

      const medicineResponse = await fetch(`${baseUrl}/api/v1/medicines`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          genericName: `${runId}-medicine`,
          brandName: `${runId}-brand`,
          categoryId,
          reorderLevel: 2,
          unit: 'Tablet',
        }),
      });
      assert.equal(medicineResponse.status, 201);
      medicineId = ((await medicineResponse.json()) as { data: { id: number } }).data.id;

      const batchResponse = await fetch(`${baseUrl}/api/v1/batches`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          medicineId,
          supplierId,
          batchNumber: `${runId}-batch`,
          mfgDate: '2025-01-01',
          expiryDate: '2030-01-01',
          quantity: 12,
          purchasePrice: 1.25,
          sellingPrice: 2.5,
        }),
      });
      assert.equal(batchResponse.status, 201);
      batchId = ((await batchResponse.json()) as { data: { id: number } }).data.id;

      const issueResponse = await fetch(`${baseUrl}/api/v1/inventory/transactions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ batchId, type: 'OUT', quantity: 5, notes: runId }),
      });
      assert.equal(issueResponse.status, 201);

      const batchListResponse = await fetch(`${baseUrl}/api/v1/batches?pageSize=100`, { headers });
      assert.equal(batchListResponse.status, 200);
      const batches = (await batchListResponse.json()) as {
        data: Array<{ id: number; quantity: number }>;
      };
      assert.equal(batches.data.find((batch) => batch.id === batchId)?.quantity, 7);
    } finally {
      await prisma.auditLog.deleteMany({ where: { details: { contains: runId } } });
      if (batchId) {
        await prisma.stockTransaction.deleteMany({ where: { batchId } });
        await prisma.batch.deleteMany({ where: { id: batchId } });
      }
      if (medicineId) await prisma.medicine.deleteMany({ where: { id: medicineId } });
      if (supplierId) await prisma.supplier.deleteMany({ where: { id: supplierId } });
      if (categoryId) await prisma.category.deleteMany({ where: { id: categoryId } });
    }
  });

  it('keeps active alerts visible and reopens them when the same condition returns', async () => {
    const runId = `alert-lifecycle-${crypto.randomUUID()}`;
    const category = await prisma.category.create({ data: { name: `${runId}-category` } });
    const supplier = await prisma.supplier.create({ data: { name: `${runId}-supplier` } });
    const medicine = await prisma.medicine.create({
      data: {
        genericName: `${runId}-medicine`,
        brandName: 'Alert lifecycle test',
        categoryId: category.id,
        unit: 'Tablet',
        reorderLevel: 0,
      },
    });
    const batch = await prisma.batch.create({
      data: {
        medicineId: medicine.id,
        supplierId: supplier.id,
        batchNumber: `${runId}-batch`,
        mfgDate: new Date('2025-01-01T00:00:00Z'),
        expiryDate: new Date('2035-01-01T00:00:00Z'),
        quantity: 0,
        purchasePrice: 1,
        sellingPrice: 2,
      },
    });
    const expiredBatch = await prisma.batch.create({
      data: {
        medicineId: medicine.id,
        supplierId: supplier.id,
        batchNumber: `${runId}-expired-batch`,
        mfgDate: new Date('2019-01-01T00:00:00Z'),
        expiryDate: new Date('2020-01-01T00:00:00Z'),
        quantity: 6,
        purchasePrice: 1,
        sellingPrice: 2,
      },
    });
    const fingerprint = `OUT_OF_STOCK:${medicine.id}`;

    try {
      const loginResponse = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@pharmasense.local', password: seededAdminPassword }),
      });
      assert.equal(loginResponse.status, 200);
      const login = (await loginResponse.json()) as { data: { token: string } };
      const headers = { Authorization: `Bearer ${login.data.token}` };

      const fetchCurrentAlert = async () => {
        const response = await fetch(`${baseUrl}/api/v1/alerts`, { headers });
        assert.equal(response.status, 200);
        const result = (await response.json()) as {
          data: Array<{ id: number; fingerprint: string; status: string }>;
        };
        return result.data.find((alert) => alert.fingerprint === fingerprint);
      };

      const firstAlert = await fetchCurrentAlert();
      assert.ok(firstAlert);
      assert.equal(firstAlert.status, 'OPEN');
      assert.equal((await fetchCurrentAlert())?.status, 'OPEN');

      const acknowledgeResponse = await fetch(
        `${baseUrl}/api/v1/alerts/${firstAlert.id}/acknowledge`,
        { method: 'PATCH', headers },
      );
      assert.equal(acknowledgeResponse.status, 200);
      assert.equal((await fetchCurrentAlert())?.status, 'ACKNOWLEDGED');

      await prisma.batch.update({ where: { id: batch.id }, data: { quantity: 2 } });
      assert.equal(await fetchCurrentAlert(), undefined);
      assert.equal((await prisma.alert.findUniqueOrThrow({ where: { fingerprint } })).status, 'RESOLVED');

      await prisma.batch.update({ where: { id: batch.id }, data: { quantity: 0 } });
      const reopenedAlert = await fetchCurrentAlert();
      assert.ok(reopenedAlert);
      assert.equal(reopenedAlert.status, 'OPEN');
    } finally {
      const medicineAlerts = await prisma.alert.findMany({ where: { medicineId: medicine.id }, select: { id: true } });
      if (medicineAlerts.length > 0) {
        await prisma.auditLog.deleteMany({
          where: { entity: 'Alert', entityId: { in: medicineAlerts.map((alert) => alert.id) } },
        });
        await prisma.alert.deleteMany({ where: { medicineId: medicine.id } });
      }
      await prisma.batch.delete({ where: { id: batch.id } });
      await prisma.batch.delete({ where: { id: expiredBatch.id } });
      await prisma.medicine.delete({ where: { id: medicine.id } });
      await prisma.category.delete({ where: { id: category.id } });
      await prisma.supplier.delete({ where: { id: supplier.id } });
    }
  });

  it('paginates purchase history and validates its page parameters', async () => {
    const runId = `purchase-pages-${crypto.randomUUID()}`;
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@pharmasense.local' } });
    const supplier = await prisma.supplier.create({ data: { name: `${runId}-supplier` } });
    const purchases = await Promise.all([1, 2].map(() => prisma.purchase.create({
      data: { supplierId: supplier.id, createdById: admin.id },
    })));

    try {
      const loginResponse = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@pharmasense.local', password: seededAdminPassword }),
      });
      assert.equal(loginResponse.status, 200);
      const login = (await loginResponse.json()) as { data: { token: string } };
      const headers = { Authorization: `Bearer ${login.data.token}` };

      const readPage = async (page: number) => {
        const response = await fetch(`${baseUrl}/api/v1/purchases?page=${page}&pageSize=1`, { headers });
        assert.equal(response.status, 200);
        return (await response.json()) as {
          data: Array<{ id: number }>;
          meta: { page: number; pageSize: number; total: number; totalPages: number };
        };
      };
      const firstPage = await readPage(1);
      const secondPage = await readPage(2);
      assert.equal(firstPage.data.length, 1);
      assert.equal(secondPage.data.length, 1);
      assert.equal(firstPage.meta.pageSize, 1);
      assert.ok(firstPage.meta.total >= 2);
      assert.notEqual(firstPage.data[0].id, secondPage.data[0].id);

      const invalidResponse = await fetch(`${baseUrl}/api/v1/purchases?page=0`, { headers });
      assert.equal(invalidResponse.status, 400);
    } finally {
      await prisma.purchase.deleteMany({ where: { id: { in: purchases.map((purchase) => purchase.id) } } });
      await prisma.supplier.delete({ where: { id: supplier.id } });
    }
  });

  it('records a replenishment review decision for a medicine', async () => {
    const medicine = await prisma.medicine.findFirst();
    assert.ok(medicine, 'Expected a seeded medicine for replenishment review testing');

    const loginResponse = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@pharmasense.local', password: seededAdminPassword }),
    });
    assert.equal(loginResponse.status, 200);
    const login = (await loginResponse.json()) as { data: { token: string } };

    const response = await fetch(`${baseUrl}/api/v1/reports/replenishment/decision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${login.data.token}`,
      },
      body: JSON.stringify({ medicineId: medicine.id, decision: 'APPROVED', notes: 'Approved for review' }),
    });

    assert.equal(response.status, 200);
    const body = (await response.json()) as { success: boolean; data: { medicineId: number; review: { decision: string } } };
    assert.equal(body.success, true);
    assert.equal(body.data.medicineId, medicine.id);
    assert.equal(body.data.review.decision, 'APPROVED');

    const audit = await prisma.auditLog.findFirst({
      where: {
        action: 'REPLENISHMENT_DECISION',
        entity: 'Medicine',
        entityId: medicine.id,
      },
    });
    assert.ok(audit);
    assert.match(audit.details ?? '', /APPROVED|Approved/i);
  });

  it('returns a forecast risk summary for medicines', async () => {
    const loginResponse = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@pharmasense.local', password: seededAdminPassword }),
    });
    const login = (await loginResponse.json()) as { data: { token: string } };
    const response = await fetch(`${baseUrl}/api/v1/reports/forecast-risk`, {
      headers: { Authorization: `Bearer ${login.data.token}` },
    });
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      success: boolean;
      data: Array<{ medicineId: number; riskLevel: string; monitoringStatus?: string }>;
    };
    assert.equal(body.success, true);
    assert.ok(Array.isArray(body.data));
    assert.ok(body.data.some((item) => typeof item.medicineId === 'number'));
    assert.ok(body.data.every((item) => ['LOW', 'MEDIUM', 'HIGH', 'INSUFFICIENT_DATA'].includes(item.riskLevel)));
    assert.ok(body.data.every((item) => !item.monitoringStatus || ['OK', 'WATCH', 'INSUFFICIENT_DATA'].includes(item.monitoringStatus)));
  });

  it('returns ML forecast insights and metrics', async () => {
    const loginResponse = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@pharmasense.local', password: seededAdminPassword }),
    });
    const login = (await loginResponse.json()) as { data: { token: string } };
    const response = await fetch(`${baseUrl}/api/v1/reports/forecast-ml`, {
      headers: { Authorization: `Bearer ${login.data.token}` },
    });
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      success: boolean;
      data: { available: boolean; metrics: { model: string } | null };
    };
    assert.equal(body.success, true);
    assert.equal(typeof body.data.available, 'boolean');
    if (body.data.available) {
      assert.ok(body.data.metrics?.model);
    }
  });

  it('returns a live LightGBM prediction from recent stock issue history', async () => {
    const admin = await prisma.user.findUnique({ where: { email: 'admin@pharmasense.local' } });
    assert.ok(admin);
    const runId = `lightgbm-inference-${crypto.randomUUID()}`;
    const category = await prisma.category.create({ data: { name: `${runId}-category` } });
    const supplier = await prisma.supplier.create({ data: { name: `${runId}-supplier` } });
    const medicine = await prisma.medicine.create({
      data: {
        genericName: `${runId}-medicine`,
        brandName: 'LightGBM inference test',
        categoryId: category.id,
        unit: 'Tablet',
        reorderLevel: 10,
      },
    });
    const batch = await prisma.batch.create({
      data: {
        medicineId: medicine.id,
        supplierId: supplier.id,
        batchNumber: `${runId}-batch`,
        mfgDate: new Date('2025-01-01T00:00:00Z'),
        expiryDate: new Date('2035-01-01T00:00:00Z'),
        quantity: 1000,
        purchasePrice: 1,
        sellingPrice: 2,
      },
    });
    const today = new Date();
    const forecastDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    const firstHistoryDay = new Date(forecastDate);
    firstHistoryDay.setUTCDate(firstHistoryDay.getUTCDate() - 30);

    try {
      await prisma.stockTransaction.createMany({
        data: Array.from({ length: 30 }, (_, index) => ({
          batchId: batch.id,
          userId: admin.id,
          type: 'OUT',
          quantity: 4 + (index % 6),
          timestamp: new Date(firstHistoryDay.getTime() + index * 24 * 60 * 60 * 1000),
        })),
      });
      const response = await fetch(`${baseUrl}/api/v1/reports/forecast-ml/predictions?medicineId=${medicine.id}`, {
        headers: { Authorization: `Bearer ${createAccessToken({ id: admin.id, role: 'Admin' })}` },
      });
      assert.equal(response.status, 200);
      const body = (await response.json()) as {
        success: boolean;
        data: {
          model: string;
          trainingDataSource: string;
          horizonDays: number;
          forecasts: Array<{
            medicineId: number;
            medicineName: string;
            forecastDate: string;
            status: string;
            predictedQuantity: number | null;
            predictedAverageDailyDemand: number | null;
            horizonForecast: Array<{ date: string; predictedQuantity: number }>;
            historyDays: number;
            demandDays: number;
          }>;
        };
      };
      assert.equal(body.success, true);
      assert.equal(body.data.model, 'lightgbm_l1_tuned');
      assert.equal(body.data.trainingDataSource, 'operational');
      assert.equal(body.data.horizonDays, 7);
      const item = body.data.forecasts[0];
      assert.equal(item.medicineId, medicine.id);
      assert.equal(item.medicineName, medicine.genericName);
      assert.equal(item.forecastDate, forecastDate.toISOString().slice(0, 10));
      assert.equal(item.status, 'READY');
      assert.equal(item.historyDays, 30);
      assert.equal(item.demandDays, 30);
      assert.ok(Number.isFinite(item.predictedQuantity));
      assert.ok((item.predictedQuantity ?? -1) >= 0);
      assert.ok(Number.isFinite(item.predictedAverageDailyDemand));
      assert.equal(item.horizonForecast.length, 7);
      assert.equal(item.horizonForecast[0].date, forecastDate.toISOString().slice(0, 10));
      assert.equal(item.horizonForecast[0].predictedQuantity, item.predictedQuantity);
      assert.ok(item.horizonForecast.every((point) => Number.isFinite(point.predictedQuantity) && point.predictedQuantity >= 0));

      const replenishmentResponse = await fetch(`${baseUrl}/api/v1/reports/replenishment`, {
        headers: { Authorization: `Bearer ${createAccessToken({ id: admin.id, role: 'Admin' })}` },
      });
      assert.equal(replenishmentResponse.status, 200);
      const replenishmentBody = (await replenishmentResponse.json()) as {
        success: boolean;
        data: Array<{ medicineId: number; mlPredictedDailyDemand: number | null; mlRecommendedUnits: number | null }>;
      };
      const mlReplenishmentItem = replenishmentBody.data.find((entry) => entry.medicineId === medicine.id);
      assert.ok(mlReplenishmentItem);
      assert.ok(Number.isFinite(mlReplenishmentItem.mlPredictedDailyDemand));
      assert.ok(Number.isFinite(mlReplenishmentItem.mlRecommendedUnits));
    } finally {
      await prisma.stockTransaction.deleteMany({ where: { batchId: batch.id } });
      await prisma.batch.delete({ where: { id: batch.id } });
      await prisma.medicine.delete({ where: { id: medicine.id } });
      await prisma.supplier.delete({ where: { id: supplier.id } });
      await prisma.category.delete({ where: { id: category.id } });
    }
  });

  it('checks Python ML readiness, protects ML retrain by role, and returns JSON for invalid routes or JSON', async () => {
    const admin = await prisma.user.findUnique({ where: { email: 'admin@pharmasense.local' } });
    assert.ok(admin);
    const staff = await createUserForRole('Staff');
    const adminHeaders = { Authorization: `Bearer ${createAccessToken({ id: admin.id, role: 'Admin' })}` };
    const staffHeaders = { Authorization: `Bearer ${createAccessToken({ id: staff.id, role: 'Staff' })}` };

    try {
      const readinessResponse = await fetch(`${baseUrl}/api/v1/reports/forecast-ml/readiness`, {
        headers: adminHeaders,
      });
      assert.equal(readinessResponse.status, 200);
      const readinessBody = (await readinessResponse.json()) as {
        success: boolean;
        data: { available: boolean; baseline_ready?: boolean; production_ready: boolean; metrics: { rows: number } };
      };
      assert.equal(readinessBody.success, true);
      if (readinessBody.data.available) {
        assert.equal(readinessBody.data.baseline_ready, true);
        assert.equal(readinessBody.data.production_ready, false);
        assert.ok(readinessBody.data.metrics.rows > 0);
      }

      const forbiddenRetrain = await fetch(`${baseUrl}/api/v1/reports/forecast-ml/retrain`, {
        method: 'POST',
        headers: { ...staffHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ exportOperational: true }),
      });
      assert.equal(forbiddenRetrain.status, 403);

      const notFoundResponse = await fetch(`${baseUrl}/api/v1/non-existent-endpoint`, {
        headers: adminHeaders,
      });
      assert.equal(notFoundResponse.status, 404);
      const notFoundBody = (await notFoundResponse.json()) as {
        success: boolean;
        error: { code: string };
      };
      assert.equal(notFoundBody.success, false);
      assert.equal(notFoundBody.error.code, 'ROUTE_NOT_FOUND');

      const badJsonResponse = await fetch(`${baseUrl}/api/v1/medicines`, {
        method: 'POST',
        headers: { ...adminHeaders, 'Content-Type': 'application/json' },
        body: '{"broken":',
      });
      assert.equal(badJsonResponse.status, 400);
      const badJsonBody = (await badJsonResponse.json()) as {
        success: boolean;
        error: { code: string };
      };
      assert.equal(badJsonBody.success, false);
      assert.equal(badJsonBody.error.code, 'INVALID_JSON');
    } finally {
      await prisma.user.delete({ where: { id: staff.id } });
    }
  });

  it('rejects invalid forecast parameters', async () => {
    const loginResponse = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@pharmasense.local', password: seededAdminPassword }),
    });
    const login = (await loginResponse.json()) as { data: { token: string } };
    const response = await fetch(`${baseUrl}/api/v1/reports/forecast-baseline?medicineId=1&horizon=0`, {
      headers: { Authorization: `Bearer ${login.data.token}` },
    });
    assert.equal(response.status, 400);
  });

  it('rejects invalid purchase requests', async () => {
    const token = createAccessToken({ id: 1, role: 'Admin' });
    const createResponse = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ supplierId: 1, items: [] }),
    });
    assert.equal(createResponse.status, 400);

    const detailResponse = await fetch(`${baseUrl}/api/v1/purchases/not-an-id`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(detailResponse.status, 400);
  });

  it('validates medicine search filters', async () => {
    const token = createAccessToken({ id: 1, role: 'Admin' });
    const invalidResponse = await fetch(`${baseUrl}/api/v1/medicines?active=maybe`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(invalidResponse.status, 400);

    const searchResponse = await fetch(`${baseUrl}/api/v1/medicines?search=tablet`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(searchResponse.status, 200);
  });

  it('validates supplier search filters', async () => {
    const token = createAccessToken({ id: 1, role: 'Admin' });
    const response = await fetch(`${baseUrl}/api/v1/suppliers?search=${'x'.repeat(151)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 400);
  });

  it('searches suppliers by contact information', async () => {
    const token = createAccessToken({ id: 1, role: 'Admin' });
    const runId = `supplier-search-${crypto.randomUUID()}`;
    let supplierId: number | undefined;
    try {
      const createResponse = await fetch(`${baseUrl}/api/v1/suppliers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name: `${runId}-name`, contactInfo: `${runId}-contact` }),
      });
      assert.equal(createResponse.status, 201);
      supplierId = ((await createResponse.json()) as { data: { id: number } }).data.id;

      const response = await fetch(`${baseUrl}/api/v1/suppliers?search=${runId}-contact`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(response.status, 200);
      const result = (await response.json()) as { data: Array<{ id: number }> };
      assert.equal(result.data.some((supplier) => supplier.id === supplierId), true);
    } finally {
      if (supplierId) await prisma.supplier.delete({ where: { id: supplierId } });
    }
  });

  it('enforces session invalidation after an account lifecycle change', async () => {
    const user = await createUserForRole('Staff');
    const token = createAccessToken({ id: user.id, role: 'Staff', sessionVersion: user.sessionVersion });
    try {
      await prisma.user.update({
        where: { id: user.id },
        data: { sessionVersion: { increment: 1 } },
      });
      const response = await fetch(`${baseUrl}/api/v1/medicines`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(response.status, 401);
    } finally {
      await prisma.user.delete({ where: { id: user.id } });
    }
  });

  it('atomically receives purchases and rejects duplicate, insufficient, and expired stock operations', async () => {
    const token = createAccessToken({ id: 1, role: 'Admin' });
    const runId = `purchase-${crypto.randomUUID()}`;
    const category = await prisma.category.create({ data: { name: `${runId}-category` } });
    const supplier = await prisma.supplier.create({ data: { name: `${runId}-supplier` } });
    const medicine = await prisma.medicine.create({
      data: {
        genericName: `${runId}-medicine`,
        brandName: `${runId}-brand`,
        categoryId: category.id,
        reorderLevel: 1,
        unit: 'Tablet',
      },
    });
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
    let purchaseId: number | undefined;
    let duplicatePurchaseId: number | undefined;
    let receivedBatchId: number | undefined;
    let expiredBatchId: number | undefined;

    try {
      const purchaseBody = {
        supplierId: supplier.id,
        items: [{
          medicineId: medicine.id,
          batchNumber: `${runId}-batch`,
          mfgDate: '2025-01-01',
          expiryDate: '2030-01-01',
          quantity: 3,
          purchasePrice: 1,
          sellingPrice: 2,
        }],
      };
      const createResponse = await fetch(`${baseUrl}/api/v1/purchases`, {
        method: 'POST',
        headers,
        body: JSON.stringify(purchaseBody),
      });
      assert.equal(createResponse.status, 201);
      purchaseId = ((await createResponse.json()) as { data: { id: number } }).data.id;

      const receiveResponse = await fetch(`${baseUrl}/api/v1/purchases/${purchaseId}/receive`, {
        method: 'POST',
        headers,
      });
      assert.equal(receiveResponse.status, 200);
      receivedBatchId = (await prisma.batch.findFirstOrThrow({
        where: { medicineId: medicine.id, batchNumber: `${runId}-batch` },
      })).id;

      const duplicateCreateResponse = await fetch(`${baseUrl}/api/v1/purchases`, {
        method: 'POST',
        headers,
        body: JSON.stringify(purchaseBody),
      });
      assert.equal(duplicateCreateResponse.status, 201);
      duplicatePurchaseId = ((await duplicateCreateResponse.json()) as { data: { id: number } }).data.id;
      const duplicateReceiveResponse = await fetch(`${baseUrl}/api/v1/purchases/${duplicatePurchaseId}/receive`, {
        method: 'POST',
        headers,
      });
      assert.equal(duplicateReceiveResponse.status, 409);
      assert.equal(await prisma.batch.count({ where: { medicineId: medicine.id } }), 1);

      const insufficientResponse = await fetch(`${baseUrl}/api/v1/inventory/transactions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ batchId: receivedBatchId, type: 'OUT', quantity: 4 }),
      });
      assert.equal(insufficientResponse.status, 409);
      assert.equal((await prisma.batch.findUniqueOrThrow({ where: { id: receivedBatchId } })).quantity, 3);

      const expiredResponse = await fetch(`${baseUrl}/api/v1/batches`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          medicineId: medicine.id,
          supplierId: supplier.id,
          batchNumber: `${runId}-expired`,
          mfgDate: '2020-01-01',
          expiryDate: '2021-01-01',
          quantity: 2,
          purchasePrice: 1,
          sellingPrice: 2,
        }),
      });
      assert.equal(expiredResponse.status, 201);
      expiredBatchId = ((await expiredResponse.json()) as { data: { id: number } }).data.id;
      const expiredIssueResponse = await fetch(`${baseUrl}/api/v1/inventory/transactions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ batchId: expiredBatchId, type: 'OUT', quantity: 1 }),
      });
      assert.equal(expiredIssueResponse.status, 409);
      assert.equal((await prisma.batch.findUniqueOrThrow({ where: { id: expiredBatchId } })).quantity, 2);
    } finally {
      await prisma.auditLog.deleteMany({ where: { userId: 1, entityId: { in: [purchaseId, duplicatePurchaseId, receivedBatchId, expiredBatchId].filter((id): id is number => id !== undefined) } } });
      await prisma.stockTransaction.deleteMany({ where: { batchId: { in: [receivedBatchId, expiredBatchId].filter((id): id is number => id !== undefined) } } });
      await prisma.batch.deleteMany({ where: { medicineId: medicine.id } });
      await prisma.purchase.deleteMany({ where: { id: { in: [purchaseId, duplicatePurchaseId].filter((id): id is number => id !== undefined) } } });
      await prisma.medicine.delete({ where: { id: medicine.id } });
      await prisma.supplier.delete({ where: { id: supplier.id } });
      await prisma.category.delete({ where: { id: category.id } });
    }
  });

  it('supports placing a purchase order without batch details and capturing them upon delivery', async () => {
    const token = createAccessToken({ id: 1, role: 'Admin' });
    const runId = `two-stage-po-${crypto.randomUUID()}`;
    const category = await prisma.category.create({ data: { name: `${runId}-category` } });
    const supplier = await prisma.supplier.create({
      data: { name: `${runId}-supplier`, email: `${runId}@supplier.example` },
    });
    const medicine = await prisma.medicine.create({
      data: {
        genericName: `${runId}-medicine`,
        brandName: `${runId}-brand`,
        categoryId: category.id,
        reorderLevel: 2,
        unit: 'Pack',
      },
    });
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
    let draftOrderId: number | undefined;
    let orderedId: number | undefined;
    let deliveredBatchId: number | undefined;

    try {
      // 1. Draft order with medicine + quantity only, then transition DRAFT -> ORDERED via /send
      const draftResponse = await fetch(`${baseUrl}/api/v1/purchases`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          supplierId: supplier.id,
          status: 'DRAFT',
          notes: 'Initial weekly PO',
          items: [{ medicineId: medicine.id, quantity: 6 }],
        }),
      });
      assert.equal(draftResponse.status, 201);
      const draftBody = (await draftResponse.json()) as {
        data: { id: number; status: string; items: Array<{ id: number; batchNumber: string | null }> };
      };
      draftOrderId = draftBody.data.id;
      assert.equal(draftBody.data.status, 'DRAFT');
      assert.equal(draftBody.data.items[0].batchNumber, null);

      const sendResponse = await fetch(`${baseUrl}/api/v1/purchases/${draftOrderId}/send`, {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });
      assert.equal(sendResponse.status, 200);
      const sentBody = (await sendResponse.json()) as {
        data: { status: string; orderedAt: string | null };
        meta: { recipientEmail: string | null };
      };
      assert.equal(sentBody.data.status, 'ORDERED');
      assert.ok(sentBody.data.orderedAt);
      assert.equal(sentBody.meta.recipientEmail, `${runId}@supplier.example`);

      // 2. Receiving an order that lacks batch details without supplying items returns 400
      const emptyReceiveResponse = await fetch(`${baseUrl}/api/v1/purchases/${draftOrderId}/receive`, {
        method: 'POST',
        headers,
      });
      assert.equal(emptyReceiveResponse.status, 400);

      // 3. Direct ORDERED purchase creation + delivery acceptance with batch details
      const orderResponse = await fetch(`${baseUrl}/api/v1/purchases`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          supplierId: supplier.id,
          status: 'ORDERED',
          items: [{ medicineId: medicine.id, quantity: 10 }],
        }),
      });
      assert.equal(orderResponse.status, 201);
      const orderBody = (await orderResponse.json()) as {
        data: { id: number; status: string; items: Array<{ id: number }> };
      };
      orderedId = orderBody.data.id;
      assert.equal(orderBody.data.status, 'ORDERED');

      const receiveResponse = await fetch(`${baseUrl}/api/v1/purchases/${orderedId}/receive`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          notes: 'Invoice #INV-2026',
          items: [{
            purchaseItemId: orderBody.data.items[0].id,
            batchNumber: `${runId}-DELIVERED-LOT`,
            mfgDate: '2026-01-01',
            expiryDate: '2029-01-01',
            quantity: 8,
            purchasePrice: 3.5,
            sellingPrice: 5.25,
          }],
        }),
      });
      assert.equal(receiveResponse.status, 200);
      const receivedBody = (await receiveResponse.json()) as {
        data: { status: string; notes: string; items: Array<{ quantity: number; batchNumber: string }> };
      };
      assert.equal(receivedBody.data.status, 'RECEIVED');
      assert.match(receivedBody.data.notes, /Invoice #INV-2026/);
      assert.equal(receivedBody.data.items[0].quantity, 8);
      assert.equal(receivedBody.data.items[0].batchNumber, `${runId}-DELIVERED-LOT`);

      const batch = await prisma.batch.findFirstOrThrow({
        where: { medicineId: medicine.id, batchNumber: `${runId}-DELIVERED-LOT` },
      });
      deliveredBatchId = batch.id;
      assert.equal(batch.quantity, 8);
    } finally {
      await prisma.auditLog.deleteMany({
        where: {
          userId: 1,
          entityId: { in: [draftOrderId, orderedId, deliveredBatchId].filter((id): id is number => id !== undefined) },
        },
      });
      if (deliveredBatchId !== undefined) {
        await prisma.stockTransaction.deleteMany({ where: { batchId: deliveredBatchId } });
      }
      await prisma.batch.deleteMany({ where: { medicineId: medicine.id } });
      await prisma.purchase.deleteMany({
        where: { id: { in: [draftOrderId, orderedId].filter((id): id is number => id !== undefined) } },
      });
      await prisma.medicine.delete({ where: { id: medicine.id } });
      await prisma.supplier.delete({ where: { id: supplier.id } });
      await prisma.category.delete({ where: { id: category.id } });
    }
  });

  it('denies Staff medicine writes', async () => {
    const staff = await createUserForRole('Staff');
    try {
      const response = await fetch(`${baseUrl}/api/v1/medicines`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${createAccessToken({ id: staff.id, role: 'Admin' })}`,
        },
        body: JSON.stringify({ genericName: 'Test', brandName: 'Test', categoryId: 1, unit: 'Tablet', reorderLevel: 1 }),
      });
      assert.equal(response.status, 403);
    } finally {
      await prisma.user.delete({ where: { id: staff.id } });
    }
  });

  it('restricts audit visibility to management roles', async () => {
    const adminResponse = await fetch(`${baseUrl}/api/v1/audit-logs`, {
      headers: { Authorization: `Bearer ${createAccessToken({ id: 1, role: 'Admin' })}` },
    });
    assert.equal(adminResponse.status, 200);

    const staff = await createUserForRole('Staff');
    try {
      const staffResponse = await fetch(`${baseUrl}/api/v1/audit-logs`, {
        headers: { Authorization: `Bearer ${createAccessToken({ id: staff.id, role: 'Admin' })}` },
      });
      assert.equal(staffResponse.status, 403);
    } finally {
      await prisma.user.delete({ where: { id: staff.id } });
    }
  });

  it('changes a user password and invalidates the previous session', async () => {
    const role = await prisma.role.findUnique({ where: { name: 'Admin' } });
    assert.ok(role);
    const email = `password-test-${crypto.randomUUID()}@pharmasense.local`;
    const oldPassword = 'old-password-for-test';
    const newPassword = 'new-password-for-test';
    const user = await prisma.user.create({
      data: {
        name: 'Password Change Test User',
        email,
        passwordHash: await bcrypt.hash(oldPassword, 12),
        roleId: role.id,
      },
    });
    const token = createAccessToken({ id: user.id, role: role.name });

    try {
      const response = await fetch(`${baseUrl}/api/v1/auth/change-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ currentPassword: oldPassword, newPassword }),
      });
      assert.equal(response.status, 200);

      const staleSessionResponse = await fetch(`${baseUrl}/api/v1/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(staleSessionResponse.status, 401);

      const loginResponse = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: newPassword }),
      });
      assert.equal(loginResponse.status, 200);
    } finally {
      await prisma.auditLog.deleteMany({ where: { entity: 'User', entityId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
    }
  });

  it('updates the current user profile and rejects duplicate email addresses', async () => {
    const role = await prisma.role.findUnique({ where: { name: 'Admin' } });
    assert.ok(role);
    const email = `profile-test-${crypto.randomUUID()}@pharmasense.local`;
    const duplicateEmail = 'admin@pharmasense.local';
    const user = await prisma.user.create({
      data: {
        name: 'Profile Test User',
        email,
        passwordHash: 'test-only-unused-password-hash',
        roleId: role.id,
      },
    });
    const token = createAccessToken({ id: user.id, role: role.name });

    try {
      const updateResponse = await fetch(`${baseUrl}/api/v1/auth/me`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name: 'Updated Profile User', email: `updated-${email}` }),
      });
      assert.equal(updateResponse.status, 200);
      const updated = (await updateResponse.json()) as {
        data: { name: string; email: string; role: string };
      };
      assert.equal(updated.data.name, 'Updated Profile User');
      assert.equal(updated.data.email, `updated-${email}`);
      assert.equal(updated.data.role, 'Admin');

      const duplicateResponse = await fetch(`${baseUrl}/api/v1/auth/me`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ email: duplicateEmail }),
      });
      assert.equal(duplicateResponse.status, 409);
    } finally {
      await prisma.auditLog.deleteMany({ where: { entity: 'User', entityId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
    }
  });

  it('emails onboarding credentials with a single-use password reset link when creating a user', async () => {
    const admin = await createUserForRole('Admin');
    const staffRole = await prisma.role.findUnique({ where: { name: 'Staff' } });
    assert.ok(staffRole);
    const adminToken = createAccessToken({ id: admin.id, role: 'Admin', sessionVersion: admin.sessionVersion });

    const targetEmail = `onboard-${crypto.randomUUID()}@pharmasense.local`;
    const temporaryPassword = `TempPass-${crypto.randomUUID()}`;
    const replacementPassword = `NewPermPass-${crypto.randomUUID()}`;

    const previousCorex = process.env.CorexAPI;
    const previousFetch = globalThis.fetch;
    process.env.CorexAPI = 'test-corex-integration-key';

    let sentEmailPayload: Record<string, string> | null = null;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const targetUrl = String(input);
      if (targetUrl.includes('sendcorex.com')) {
        sentEmailPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, string>;
        return new Response(JSON.stringify({ messageId: 'corex-int-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return previousFetch(input, init);
    }) as typeof fetch;

    let createdUserId: number | null = null;
    try {
      const createResponse = await previousFetch(`${baseUrl}/api/v1/users`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          name: 'Onboarded Pharmacist',
          email: targetEmail,
          password: temporaryPassword,
          roleId: staffRole.id,
        }),
      });
      assert.equal(createResponse.status, 201);
      const createBody = (await createResponse.json()) as {
        success: boolean;
        data: { id: number; email: string; role: { name: string } };
        meta?: { emailDelivery?: { sent: boolean } };
      };
      createdUserId = createBody.data.id;
      assert.equal(createBody.meta?.emailDelivery?.sent, true);

      assert.ok(sentEmailPayload);
      const emailRecord = sentEmailPayload as Record<string, string>;
      assert.equal(emailRecord.to, targetEmail);
      assert.equal(emailRecord.from, 'noreply@pharmasense.tech');
      assert.ok(emailRecord.body.includes('Staff'));
      assert.ok(emailRecord.body.includes(temporaryPassword));

      const resetMatch = emailRecord.body.match(/resetToken=([A-Za-z0-9._-]+)/);
      assert.ok(resetMatch && resetMatch[1], 'Expected resetToken link in welcome email');
      const resetToken = decodeURIComponent(resetMatch[1]);

      const resetResponse = await previousFetch(`${baseUrl}/api/v1/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: resetToken, newPassword: replacementPassword }),
      });
      assert.equal(resetResponse.status, 200);

      // Reset link is strictly single-use
      const replayReset = await previousFetch(`${baseUrl}/api/v1/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: resetToken, newPassword: `${replacementPassword}-2` }),
      });
      assert.equal(replayReset.status, 401);

      // Temporary password no longer works; new password signs in cleanly
      const oldLogin = await previousFetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: targetEmail, password: temporaryPassword }),
      });
      assert.equal(oldLogin.status, 401);

      const newLogin = await previousFetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: targetEmail, password: replacementPassword }),
      });
      assert.equal(newLogin.status, 200);

      // Admin can also trigger a standalone reset link
      sentEmailPayload = null;
      const sendResetLinkResponse = await previousFetch(`${baseUrl}/api/v1/users/${createdUserId}/send-reset-link`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(sendResetLinkResponse.status, 200);
      assert.ok(sentEmailPayload);
    } finally {
      globalThis.fetch = previousFetch;
      if (previousCorex === undefined) delete process.env.CorexAPI;
      else process.env.CorexAPI = previousCorex;
      if (createdUserId !== null) {
        await prisma.auditLog.deleteMany({ where: { entity: 'User', entityId: createdUserId } });
        await prisma.user.delete({ where: { id: createdUserId } });
      }
      await prisma.auditLog.deleteMany({ where: { userId: admin.id } });
      await prisma.user.delete({ where: { id: admin.id } });
    }
  });

  it('POST /api/v1/admin/seed-demo is Admin-only, respects DISABLE_DEMO_SEED, and idempotently seeds demo data & RBAC accounts', async () => {
    const admin = await createUserForRole('Admin');
    const staff = await createUserForRole('Staff');
    const adminToken = createAccessToken({ id: admin.id, role: 'Admin' });
    const staffToken = createAccessToken({ id: staff.id, role: 'Staff' });
    const previousDisable = process.env.DISABLE_DEMO_SEED;
    const createdDemoEmails: string[] = [];

    try {
      const forbiddenResponse = await fetch(`${baseUrl}/api/v1/admin/seed-demo`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${staffToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirm: true, includeRoleAccounts: true }),
      });
      assert.equal(forbiddenResponse.status, 403);

      process.env.DISABLE_DEMO_SEED = 'true';
      const disabledResponse = await fetch(`${baseUrl}/api/v1/admin/seed-demo`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirm: true, includeRoleAccounts: true }),
      });
      assert.equal(disabledResponse.status, 403);
      const disabledPayload = (await disabledResponse.json()) as { error: { code: string } };
      assert.equal(disabledPayload.error.code, 'DEMO_SEED_DISABLED');
      delete process.env.DISABLE_DEMO_SEED;

      const unconfirmedResponse = await fetch(`${baseUrl}/api/v1/admin/seed-demo`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ includeRoleAccounts: true }),
      });
      assert.equal(unconfirmedResponse.status, 400);

      const firstSeedResponse = await fetch(`${baseUrl}/api/v1/admin/seed-demo`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirm: true, includeRoleAccounts: true }),
      });
      assert.equal(firstSeedResponse.status, 200);
      const firstSeedPayload = (await firstSeedResponse.json()) as {
        success: boolean;
        data: {
          medicinesSeeded: number;
          batchesSeeded: number;
          demoAccounts: {
            email: string;
            role: string;
            status: 'created' | 'already_exists';
            temporaryPassword: string | null;
          }[];
        };
      };
      assert.equal(firstSeedPayload.success, true);
      assert.ok(firstSeedPayload.data.medicinesSeeded >= 26);
      assert.ok(firstSeedPayload.data.batchesSeeded >= 50);
      assert.equal(firstSeedPayload.data.demoAccounts.length, 4);
      for (const account of firstSeedPayload.data.demoAccounts) {
        if (account.status === 'created') {
          createdDemoEmails.push(account.email);
          assert.ok(account.temporaryPassword && account.temporaryPassword.length >= 12);
        }
      }

      const secondSeedResponse = await fetch(`${baseUrl}/api/v1/admin/seed-demo`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirm: true, includeRoleAccounts: true }),
      });
      assert.equal(secondSeedResponse.status, 200);
      const secondSeedPayload = (await secondSeedResponse.json()) as {
        data: {
          demoAccounts: {
            email: string;
            status: 'created' | 'already_exists';
            temporaryPassword: string | null;
          }[];
        };
      };
      assert.equal(
        secondSeedPayload.data.demoAccounts.every((account) => account.status === 'already_exists' && account.temporaryPassword === null),
        true,
      );

      const auditEntry = await prisma.auditLog.findFirst({
        where: { userId: admin.id, action: 'DEMO_DATA_SEEDED' },
      });
      assert.ok(auditEntry);
    } finally {
      if (previousDisable === undefined) delete process.env.DISABLE_DEMO_SEED;
      else process.env.DISABLE_DEMO_SEED = previousDisable;
      if (createdDemoEmails.length > 0) {
        await prisma.user.deleteMany({ where: { email: { in: createdDemoEmails } } });
      }
      await prisma.auditLog.deleteMany({ where: { userId: { in: [admin.id, staff.id] } } });
      await prisma.user.deleteMany({ where: { id: { in: [admin.id, staff.id] } } });
    }
  });

  it('POST /api/v1/medicines/scan-lookup matches inventory barcodes, parses QR/GS1 fields, and queries OpenAPI_KEY', async () => {
    const staff = await createUserForRole('Staff');
    const staffToken = createAccessToken({ id: staff.id, role: 'Staff' });
    const previousFetch = globalThis.fetch;
    const previousOpenApi = process.env.OpenAPI_KEY;
    const category = await prisma.category.upsert({
      where: { name: 'Scan Lookup Test Category' },
      update: {},
      create: { name: 'Scan Lookup Test Category' },
    });
    const barcode = `SCAN-TEST-${crypto.randomUUID().slice(0, 8)}`;
    const medicine = await prisma.medicine.create({
      data: {
        genericName: 'Amoxicillin',
        brandName: 'Amoxil',
        manufacturer: 'GSK',
        dosageForm: '500 mg capsule',
        barcode,
        unit: 'capsule',
        reorderLevel: 20,
        categoryId: category.id,
      },
    });

    try {
      process.env.OpenAPI_KEY = 'sk-test-scan-lookup-key';
      let capturedOpenAiAuth = '';
      globalThis.fetch = async (url, init) => {
        const target = typeof url === 'string' ? url : url.toString();
        if (target.startsWith('https://api.openai.com/')) {
          const headers = (init?.headers ?? {}) as Record<string, string>;
          capturedOpenAiAuth = headers.Authorization ?? '';
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      identified: true,
                      confidence: 'high',
                      genericName: 'Amoxicillin',
                      brandName: 'Amoxil',
                      manufacturer: 'GSK',
                      dosageForm: '500 mg capsule',
                      unit: 'capsule',
                      suggestedCategory: 'Scan Lookup Test Category',
                      therapeuticClass: 'Penicillin antibiotic',
                      activeIngredients: ['Amoxicillin 500 mg'],
                      indications: ['Bacterial respiratory and ear infections'],
                      usageNotes: 'Complete the full prescribed course.',
                      warnings: ['Check for penicillin allergy before dispensing.'],
                      storageConditions: 'Store below 25°C in a dry place.',
                      identificationBasis: `Matched local catalog medicine barcode ${barcode}.`,
                      disclaimer: 'Reference information for inventory support only; verify physical packaging label before dispensing.',
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return previousFetch(url, init);
      };

      const invalidResponse = await previousFetch(`${baseUrl}/api/v1/medicines/scan-lookup`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${staffToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: '   ' }),
      });
      assert.equal(invalidResponse.status, 400);

      const lookupResponse = await previousFetch(`${baseUrl}/api/v1/medicines/scan-lookup`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${staffToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: barcode }),
      });
      assert.equal(lookupResponse.status, 200);
      const lookupPayload = (await lookupResponse.json()) as {
        success: boolean;
        data: {
          inventoryMatch: { id: number; genericName: string } | null;
          aiLookup: { status: string; details: { therapeuticClass: string } | null };
        };
      };
      assert.equal(lookupPayload.success, true);
      assert.equal(lookupPayload.data.inventoryMatch?.id, medicine.id);
      assert.equal(lookupPayload.data.inventoryMatch?.genericName, 'Amoxicillin');
      assert.equal(lookupPayload.data.aiLookup.status, 'ok');
      assert.equal(lookupPayload.data.aiLookup.details?.therapeuticClass, 'Penicillin antibiotic');
      assert.equal(capturedOpenAiAuth, 'Bearer sk-test-scan-lookup-key');
    } finally {
      globalThis.fetch = previousFetch;
      if (previousOpenApi === undefined) delete process.env.OpenAPI_KEY;
      else process.env.OpenAPI_KEY = previousOpenApi;
      await prisma.medicine.delete({ where: { id: medicine.id } });
      await prisma.category.deleteMany({ where: { id: category.id } });
      await prisma.auditLog.deleteMany({ where: { userId: staff.id } });
      await prisma.user.delete({ where: { id: staff.id } });
    }
  });

  it('supports user preferences, authenticated 2FA management, session revocation, and Admin workspace settings', async () => {
    const admin = await createUserForRole('Admin');
    const staff = await createUserForRole('Staff');
    const password = `SettingsPass-${crypto.randomUUID()}`;
    const passwordHash = await bcrypt.hash(password, 4);
    await prisma.user.update({ where: { id: admin.id }, data: { passwordHash } });
    await prisma.user.update({ where: { id: staff.id }, data: { passwordHash } });

    const adminToken = createAccessToken({ id: admin.id, role: 'Admin', sessionVersion: admin.sessionVersion });
    const staffToken = createAccessToken({ id: staff.id, role: 'Staff', sessionVersion: staff.sessionVersion });
    const previousWorkspace = await prisma.workspaceSetting.findUnique({ where: { id: 1 } });
    const previousRequireMfa = process.env.REQUIRE_PRIVILEGED_MFA;

    try {
      // 1. User preferences persist via PATCH /api/v1/auth/me and appear on GET /api/v1/auth/me
      const prefRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({
          preferences: {
            defaultSection: 'section-alerts',
            tableDensity: 'compact',
            defaultMedicineUnit: 'Capsule',
            defaultReorderLevel: 25,
            autoLookupOnScan: false,
          },
        }),
      });
      assert.equal(prefRes.status, 200);

      const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
        headers: { Authorization: `Bearer ${staffToken}` },
      });
      assert.equal(meRes.status, 200);
      const meBody = (await meRes.json()) as {
        data: {
          mfaEnabled: boolean;
          recoveryCodesRemaining: number;
          preferences: {
            defaultSection: string;
            tableDensity: string;
            defaultMedicineUnit: string;
            defaultReorderLevel: number;
            autoLookupOnScan: boolean;
          };
        };
      };
      assert.equal(meBody.data.mfaEnabled, false);
      assert.equal(meBody.data.preferences.defaultSection, 'section-alerts');
      assert.equal(meBody.data.preferences.tableDensity, 'compact');
      assert.equal(meBody.data.preferences.defaultMedicineUnit, 'Capsule');
      assert.equal(meBody.data.preferences.defaultReorderLevel, 25);
      assert.equal(meBody.data.preferences.autoLookupOnScan, false);

      // 2. Authenticated self-service 2FA enroll, recovery code regeneration, and disable
      const startRes = await fetch(`${baseUrl}/api/v1/auth/mfa/enroll/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` },
      });
      assert.equal(startRes.status, 200);
      const startBody = (await startRes.json()) as { data: { secret: string; otpauthUrl: string } };
      assert.match(startBody.data.otpauthUrl, /^otpauth:\/\/totp\//u);

      const confirmRes = await fetch(`${baseUrl}/api/v1/auth/mfa/enroll/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({ code: totpForStep(startBody.data.secret, totpStepAt()) }),
      });
      assert.equal(confirmRes.status, 200);
      const confirmBody = (await confirmRes.json()) as {
        data: { mfaEnabled: boolean; recoveryCodes: string[]; recoveryCodesRemaining: number };
      };
      assert.equal(confirmBody.data.mfaEnabled, true);
      assert.equal(confirmBody.data.recoveryCodes.length, 10);
      assert.equal(confirmBody.data.recoveryCodesRemaining, 10);

      const regenRes = await fetch(`${baseUrl}/api/v1/auth/mfa/recovery-codes/regenerate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({ currentPassword: password }),
      });
      assert.equal(regenRes.status, 200);
      const regenBody = (await regenRes.json()) as { data: { recoveryCodes: string[] } };
      assert.equal(regenBody.data.recoveryCodes.length, 10);
      assert.notDeepEqual(regenBody.data.recoveryCodes, confirmBody.data.recoveryCodes);

      // Enforced policy blocks disabling 2FA
      process.env.REQUIRE_PRIVILEGED_MFA = 'true';
      const blockedDisableRes = await fetch(`${baseUrl}/api/v1/auth/mfa/disable`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({ currentPassword: password }),
      });
      assert.equal(blockedDisableRes.status, 409);

      // Optional policy allows disabling 2FA
      process.env.REQUIRE_PRIVILEGED_MFA = 'false';
      const disableRes = await fetch(`${baseUrl}/api/v1/auth/mfa/disable`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({ currentPassword: password }),
      });
      assert.equal(disableRes.status, 200);
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: staff.id } })).mfaEnabled, false);

      // 3. Revoke all other sessions invalidates old token and returns a working replacement token
      const revokeRes = await fetch(`${baseUrl}/api/v1/auth/sessions/revoke-all`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` },
      });
      assert.equal(revokeRes.status, 200);
      const revokeBody = (await revokeRes.json()) as { data: { token: string; revokedOtherSessions: boolean } };
      assert.equal(revokeBody.data.revokedOtherSessions, true);

      const oldTokenCheck = await fetch(`${baseUrl}/api/v1/auth/me`, {
        headers: { Authorization: `Bearer ${staffToken}` },
      });
      assert.equal(oldTokenCheck.status, 401);

      const newTokenCheck = await fetch(`${baseUrl}/api/v1/auth/me`, {
        headers: { Authorization: `Bearer ${revokeBody.data.token}` },
      });
      assert.equal(newTokenCheck.status, 200);

      // 4. Workspace settings read by all authenticated users, writable only by Admin
      const staffForbidden = await fetch(`${baseUrl}/api/v1/settings/workspace`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${revokeBody.data.token}` },
        body: JSON.stringify({ expiryWarningDays: 45 }),
      });
      assert.equal(staffForbidden.status, 403);

      const adminUpdate = await fetch(`${baseUrl}/api/v1/settings/workspace`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          pharmacyName: 'Central Dispensary',
          expiryWarningDays: 45,
          forecastWindowDays: 14,
          forecastHorizonDays: 10,
          replenishmentWindowDays: 45,
          replenishmentTargetDays: 21,
        }),
      });
      assert.equal(adminUpdate.status, 200);

      const getSettings = await fetch(`${baseUrl}/api/v1/settings`, {
        headers: { Authorization: `Bearer ${revokeBody.data.token}` },
      });
      assert.equal(getSettings.status, 200);
      const settingsPayload = (await getSettings.json()) as {
        data: {
          workspace: {
            pharmacyName: string;
            expiryWarningDays: number;
            forecastWindowDays: number;
            forecastHorizonDays: number;
            replenishmentWindowDays: number;
            replenishmentTargetDays: number;
          };
        };
      };
      assert.equal(settingsPayload.data.workspace.pharmacyName, 'Central Dispensary');
      assert.equal(settingsPayload.data.workspace.expiryWarningDays, 45);
      assert.equal(settingsPayload.data.workspace.forecastWindowDays, 14);
      assert.equal(settingsPayload.data.workspace.forecastHorizonDays, 10);
      assert.equal(settingsPayload.data.workspace.replenishmentWindowDays, 45);
      assert.equal(settingsPayload.data.workspace.replenishmentTargetDays, 21);

      // Alerts endpoint picks up workspace expiryWarningDays and ignores arbitrary query overrides
      const alertsRes = await fetch(`${baseUrl}/api/v1/alerts?expiryWarningDays=180`, {
        headers: { Authorization: `Bearer ${revokeBody.data.token}` },
      });
      assert.equal(alertsRes.status, 200);
      const alertsPayload = (await alertsRes.json()) as { meta: { expiryWarningDays: number } };
      assert.equal(alertsPayload.meta.expiryWarningDays, 45);
    } finally {
      if (previousRequireMfa === undefined) delete process.env.REQUIRE_PRIVILEGED_MFA;
      else process.env.REQUIRE_PRIVILEGED_MFA = previousRequireMfa;
      if (previousWorkspace) {
        await prisma.workspaceSetting.upsert({
          where: { id: 1 },
          create: previousWorkspace,
          update: {
            pharmacyName: previousWorkspace.pharmacyName,
            expiryWarningDays: previousWorkspace.expiryWarningDays,
            forecastWindowDays: previousWorkspace.forecastWindowDays,
            forecastHorizonDays: previousWorkspace.forecastHorizonDays,
            replenishmentWindowDays: previousWorkspace.replenishmentWindowDays,
            replenishmentTargetDays: previousWorkspace.replenishmentTargetDays,
            updatedById: previousWorkspace.updatedById,
          },
        });
      } else {
        await prisma.workspaceSetting.deleteMany({ where: { id: 1 } });
      }
      await prisma.auditLog.deleteMany({ where: { userId: { in: [admin.id, staff.id] } } });
      await prisma.user.deleteMany({ where: { id: { in: [admin.id, staff.id] } } });
    }
  });

  it('enforces full 5-role RBAC matrix and invalidates sessions on role changes', async () => {
    const roles = ['Admin', 'Pharmacist', 'Inventory Manager', 'Staff', 'Management'] as const;
    const users = await Promise.all(roles.map((roleName) => createUserForRole(roleName)));
    const tokens = new Map<string, string>(
      users.map((user, idx) => [
        roles[idx],
        createAccessToken({ id: user.id, role: roles[idx], sessionVersion: user.sessionVersion }),
      ]),
    );
    const adminToken = tokens.get('Admin')!;
    const staffUser = users[roles.indexOf('Staff')];
    const staffToken = tokens.get('Staff')!;
    const pharmacistRole = await prisma.role.findUniqueOrThrow({ where: { name: 'Pharmacist' } });

    try {
      const checks: Array<{
        method: string;
        path: string;
        body?: unknown;
        allowed: readonly string[];
      }> = [
        { method: 'POST', path: '/api/v1/medicines', body: {}, allowed: ['Admin', 'Pharmacist', 'Inventory Manager'] },
        { method: 'POST', path: '/api/v1/categories', body: {}, allowed: ['Admin', 'Pharmacist', 'Inventory Manager'] },
        { method: 'POST', path: '/api/v1/suppliers', body: {}, allowed: ['Admin', 'Inventory Manager'] },
        { method: 'POST', path: '/api/v1/batches', body: {}, allowed: ['Admin', 'Pharmacist', 'Inventory Manager'] },
        { method: 'POST', path: '/api/v1/purchases', body: {}, allowed: ['Admin', 'Pharmacist', 'Inventory Manager'] },
        { method: 'POST', path: '/api/v1/inventory/transactions', body: {}, allowed: ['Admin', 'Pharmacist', 'Inventory Manager', 'Staff'] },
        { method: 'PATCH', path: '/api/v1/alerts/999999/acknowledge', allowed: ['Admin', 'Pharmacist', 'Inventory Manager', 'Staff'] },
        { method: 'POST', path: '/api/v1/reports/replenishment/decision', body: {}, allowed: ['Admin', 'Pharmacist', 'Inventory Manager'] },
        { method: 'GET', path: '/api/v1/audit-logs', allowed: ['Admin', 'Inventory Manager'] },
        { method: 'GET', path: '/api/v1/users', allowed: ['Admin'] },
        { method: 'GET', path: '/api/v1/reports/admin-statistics', allowed: ['Admin'] },
        { method: 'POST', path: '/api/v1/reports/forecast-ml/retrain', body: {}, allowed: ['Admin'] },
        { method: 'POST', path: '/api/v1/admin/seed-demo', body: {}, allowed: ['Admin'] },
        { method: 'PATCH', path: '/api/v1/settings/workspace', body: {}, allowed: ['Admin'] },
      ];

      for (const check of checks) {
        for (const roleName of roles) {
          const response = await fetch(`${baseUrl}${check.path}`, {
            method: check.method,
            headers: {
              Authorization: `Bearer ${tokens.get(roleName)}`,
              ...(check.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            },
            ...(check.body !== undefined ? { body: JSON.stringify(check.body) } : {}),
          });
          if (check.allowed.includes(roleName)) {
            assert.notEqual(
              response.status,
              403,
              `Expected ${roleName} to be allowed for ${check.method} ${check.path}, got 403`,
            );
          } else {
            assert.equal(
              response.status,
              403,
              `Expected ${roleName} to get 403 for ${check.method} ${check.path}, got ${response.status}`,
            );
          }
        }
      }

      // Changing a user's role immediately invalidates their existing session token
      const promoteRes = await fetch(`${baseUrl}/api/v1/users/${staffUser.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ roleId: pharmacistRole.id }),
      });
      assert.equal(promoteRes.status, 200);

      const staleStaffCheck = await fetch(`${baseUrl}/api/v1/auth/me`, {
        headers: { Authorization: `Bearer ${staffToken}` },
      });
      assert.equal(staleStaffCheck.status, 401);
    } finally {
      await prisma.auditLog.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
      await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    }
  });

  it('sends lifecycle and security notification emails and enforces safe user deletion', async () => {
    const adminPassword = 'AdminNotifyPass!1234';
    const userPassword = 'UserNotifyPass!1234';
    const adminPasswordHash = await bcrypt.hash(adminPassword, 10);
    const userPasswordHash = await bcrypt.hash(userPassword, 10);
    const [adminRole, staffRole, pharmacistRole] = await Promise.all([
      prisma.role.findUniqueOrThrow({ where: { name: 'Admin' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'Staff' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'Pharmacist' } }),
    ]);

    const admin = await prisma.user.create({
      data: {
        name: 'Notification Admin',
        email: `notify-admin-${crypto.randomUUID()}@pharmasense.local`,
        passwordHash: adminPasswordHash,
        roleId: adminRole.id,
      },
    });
    const disposableUser = await prisma.user.create({
      data: {
        name: 'Notification Target',
        email: `notify-user-${crypto.randomUUID()}@pharmasense.local`,
        passwordHash: userPasswordHash,
        roleId: staffRole.id,
        mfaEnabled: true,
      },
    });
    const historyUser = await prisma.user.create({
      data: {
        name: 'User With Audit History',
        email: `history-user-${crypto.randomUUID()}@pharmasense.local`,
        passwordHash: userPasswordHash,
        roleId: staffRole.id,
      },
    });

    const adminToken = createAccessToken({
      id: admin.id,
      role: 'Admin',
      sessionVersion: admin.sessionVersion,
    });
    const historyToken = createAccessToken({
      id: historyUser.id,
      role: 'Staff',
      sessionVersion: historyUser.sessionVersion,
    });

    const previousCorex = process.env.CorexAPI;
    const originalFetch = globalThis.fetch;
    process.env.CorexAPI = 'corex-integration-test-key';
    const sentEmails: Array<{ to: string; subject: string; body: string }> = [];

    globalThis.fetch = (async (input, init) => {
      if (String(input) === 'https://mail.sendcorex.com/v3.0/send') {
        const payload = JSON.parse(String(init?.body ?? '{}')) as {
          to: string;
          subject: string;
          body: string;
        };
        sentEmails.push(payload);
        return new Response(JSON.stringify({ messageId: `msg-${sentEmails.length}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const updatedEmail = `notify-updated-${crypto.randomUUID()}@pharmasense.local`;
    const originalEmail = disposableUser.email;

    try {
      // 1. User changes password -> security alert sent (and records audit history for historyUser)
      const changePwRes = await originalFetch(`${baseUrl}/api/v1/auth/change-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${historyToken}`,
        },
        body: JSON.stringify({
          currentPassword: userPassword,
          newPassword: 'UserNotifyPass!5678',
        }),
      });
      assert.equal(changePwRes.status, 200);
      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.ok(
        sentEmails.some(
          (mail) =>
            mail.to === historyUser.email &&
            mail.subject === 'PharmaSense security alert: Password Changed',
        ),
        'Expected security alert email on password change',
      );

      // 2. Admin changes role + email -> role change email & alert to previous email
      const patchRoleRes = await originalFetch(`${baseUrl}/api/v1/users/${disposableUser.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ roleId: pharmacistRole.id, email: updatedEmail }),
      });
      assert.equal(patchRoleRes.status, 200);
      const patchRoleBody = (await patchRoleRes.json()) as {
        meta?: { notifications?: Array<{ event: string; delivery: { sent: boolean } }> };
      };
      assert.ok(
        patchRoleBody.meta?.notifications?.some((n) => n.event === 'role_changed' && n.delivery.sent),
      );
      assert.ok(
        patchRoleBody.meta?.notifications?.some((n) => n.event === 'email_changed' && n.delivery.sent),
      );
      assert.ok(
        sentEmails.some(
          (mail) =>
            mail.to === updatedEmail &&
            mail.subject === 'Your PharmaSense role was changed to Pharmacist',
        ),
      );
      assert.ok(
        sentEmails.some(
          (mail) =>
            mail.to === originalEmail &&
            mail.subject === 'PharmaSense security alert: Sign-in Email Address Changed',
        ),
      );

      // 3. Admin resets MFA -> MFA reset email sent
      const resetMfaRes = await originalFetch(`${baseUrl}/api/v1/users/${disposableUser.id}/reset-mfa`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ currentPassword: adminPassword }),
      });
      assert.equal(resetMfaRes.status, 200);
      assert.ok(
        sentEmails.some(
          (mail) =>
            mail.to === updatedEmail &&
            mail.subject === 'Two-factor authentication reset on your PharmaSense account',
        ),
      );

      // 4. Admin deactivates user -> deactivation email sent
      const deactivateRes = await originalFetch(`${baseUrl}/api/v1/users/${disposableUser.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ active: false }),
      });
      assert.equal(deactivateRes.status, 200);
      assert.ok(
        sentEmails.some(
          (mail) =>
            mail.to === updatedEmail &&
            mail.subject === 'Your PharmaSense account has been deactivated',
        ),
      );

      // 5. Deleting a user with history is blocked with 409 USER_HAS_HISTORY
      const deleteHistoryRes = await originalFetch(`${baseUrl}/api/v1/users/${historyUser.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(deleteHistoryRes.status, 409);
      const deleteHistoryBody = (await deleteHistoryRes.json()) as {
        error?: { code?: string };
      };
      assert.equal(deleteHistoryBody.error?.code, 'USER_HAS_HISTORY');

      // 6. Deleting unused user succeeds, sends account deleted email, and logs USER_DELETED
      const deleteUnusedRes = await originalFetch(`${baseUrl}/api/v1/users/${disposableUser.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(deleteUnusedRes.status, 200);
      const deleteUnusedBody = (await deleteUnusedRes.json()) as {
        data?: { deleted?: boolean; id?: number };
        meta?: { emailDelivery?: { sent?: boolean } };
      };
      assert.equal(deleteUnusedBody.data?.deleted, true);
      assert.equal(deleteUnusedBody.data?.id, disposableUser.id);
      assert.equal(deleteUnusedBody.meta?.emailDelivery?.sent, true);
      assert.ok(
        sentEmails.some(
          (mail) =>
            mail.to === updatedEmail &&
            mail.subject === 'Your PharmaSense account has been deleted',
        ),
      );
      const deletedAudit = await prisma.auditLog.findFirst({
        where: { userId: admin.id, action: 'USER_DELETED', entityId: disposableUser.id },
      });
      assert.ok(deletedAudit, 'Expected USER_DELETED audit log entry');
    } finally {
      globalThis.fetch = originalFetch;
      if (previousCorex === undefined) delete process.env.CorexAPI;
      else process.env.CorexAPI = previousCorex;
      await prisma.auditLog.deleteMany({
        where: { userId: { in: [admin.id, disposableUser.id, historyUser.id] } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: [admin.id, disposableUser.id, historyUser.id] } },
      });
    }
  });
});
