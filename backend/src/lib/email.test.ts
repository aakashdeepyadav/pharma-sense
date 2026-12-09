import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  escapeHtml,
  extractEmailAddress,
  getFrontendBaseUrl,
  sendAccountDeletedEmail,
  sendAccountRoleChangedEmail,
  sendAccountStatusChangedEmail,
  sendEmail,
  sendMfaResetByAdminEmail,
  sendPurchaseOrderEmail,
  sendSecurityAlertEmail,
  sendWelcomeUserEmail,
} from './email';

describe('SendCorex email utility', () => {
  it('skips delivery gracefully when CorexAPI is not configured', async () => {
    const previous = process.env.CorexAPI;
    const previousAlias = process.env.COREX_API_KEY;
    const previousSendCorex = process.env.SENDCOREX_API_KEY;
    delete process.env.CorexAPI;
    delete process.env.COREX_API_KEY;
    delete process.env.SENDCOREX_API_KEY;

    try {
      const result = await sendEmail({
        to: 'user@pharmasense.tech',
        subject: 'Test',
        body: '<p>Hello</p>',
      });
      assert.equal(result.sent, false);
      assert.equal(result.skipped, true);
    } finally {
      if (previous !== undefined) process.env.CorexAPI = previous;
      if (previousAlias !== undefined) process.env.COREX_API_KEY = previousAlias;
      if (previousSendCorex !== undefined) process.env.SENDCOREX_API_KEY = previousSendCorex;
    }
  });

  it('posts to SendCorex with Bearer CorexAPI, Idempotency-Key, and noreply@pharmasense.tech', async () => {
    const previous = process.env.CorexAPI;
    process.env.CorexAPI = 'corex-test-secret-key';

    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, string> = {};

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, string>;
      return new Response(JSON.stringify({ messageId: 'msg-123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    try {
      const result = await sendWelcomeUserEmail(
        {
          name: 'Dr. <Jane> & Co',
          email: 'jane@pharmasense.tech',
          roleName: 'Pharmacist',
          temporaryPassword: 'Temp<Pass>1234!',
          loginUrl: 'https://app.pharmasense.tech',
          resetPasswordUrl: 'https://app.pharmasense.tech/?resetToken=abc123',
        },
        mockFetch,
      );

      assert.deepEqual(result, { sent: true, skipped: false, messageId: 'msg-123' });
      assert.equal(capturedUrl, 'https://mail.sendcorex.com/v3.0/send');
      assert.equal(capturedHeaders.Authorization, 'Bearer corex-test-secret-key');
      assert.equal(capturedHeaders['Content-Type'], 'application/json');
      assert.ok(capturedHeaders['Idempotency-Key']);
      assert.equal(capturedBody.to, 'jane@pharmasense.tech');
      assert.equal(capturedBody.from, 'noreply@pharmasense.tech');
      assert.equal(capturedBody.senderName, 'PharmaSense');
      assert.ok(capturedBody.body.includes('Dr. &lt;Jane&gt; &amp; Co'));
      assert.ok(capturedBody.body.includes('Pharmacist'));
      assert.ok(capturedBody.body.includes('Temp&lt;Pass&gt;1234!'));
      assert.ok(capturedBody.body.includes('https://app.pharmasense.tech/?resetToken=abc123'));
    } finally {
      if (previous === undefined) delete process.env.CorexAPI;
      else process.env.CorexAPI = previous;
    }
  });

  it('reports delivery errors safely without throwing on HTTP failures', async () => {
    const previous = process.env.CorexAPI;
    process.env.CorexAPI = 'bad-key';

    const mockFetch: typeof fetch = async () =>
      new Response('INVALID_API_KEY', { status: 401 });

    try {
      const result = await sendEmail(
        { to: 'user@pharmasense.tech', subject: 'Test', body: '<p>Hi</p>' },
        mockFetch,
      );
      assert.equal(result.sent, false);
      assert.equal(result.skipped, false);
      if (!result.sent && !result.skipped) {
        assert.match(result.error, /401/);
      }
    } finally {
      if (previous === undefined) delete process.env.CorexAPI;
      else process.env.CorexAPI = previous;
    }
  });

  it('escapes HTML entities and resolves allowed frontend origins safely', () => {
    assert.equal(escapeHtml(`<script>"a'&`), '&lt;script&gt;&quot;a&#39;&amp;');

    const previousUrls = process.env.FRONTEND_URLS;
    const previousAppUrl = process.env.APP_URL;
    delete process.env.APP_URL;
    process.env.FRONTEND_URLS = 'https://app.pharmasense.tech,https://www.pharmasense.tech';

    try {
      assert.equal(
        getFrontendBaseUrl('https://www.pharmasense.tech'),
        'https://www.pharmasense.tech',
      );
      assert.equal(
        getFrontendBaseUrl('https://evil.example.com'),
        'https://app.pharmasense.tech',
      );
    } finally {
      if (previousUrls === undefined) delete process.env.FRONTEND_URLS;
      else process.env.FRONTEND_URLS = previousUrls;
      if (previousAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousAppUrl;
    }
  });

  it('formats role-change, status-change, deletion, MFA reset, and security alert emails safely', async () => {
    const previous = process.env.CorexAPI;
    process.env.CorexAPI = 'corex-test-secret-key';

    const sentPayloads: Array<{ to: string; subject: string; body: string }> = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      sentPayloads.push(JSON.parse(String(init?.body ?? '{}')) as { to: string; subject: string; body: string });
      return new Response(JSON.stringify({ messageId: `msg-${sentPayloads.length}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    try {
      await sendAccountRoleChangedEmail(
        {
          name: 'Alex <Tech>',
          email: 'alex@pharmasense.tech',
          previousRole: 'Staff',
          newRole: 'Pharmacist',
          loginUrl: 'https://app.pharmasense.tech',
        },
        mockFetch,
      );
      await sendAccountStatusChangedEmail(
        {
          name: 'Alex',
          email: 'alex@pharmasense.tech',
          active: false,
          loginUrl: 'https://app.pharmasense.tech',
        },
        mockFetch,
      );
      await sendAccountStatusChangedEmail(
        {
          name: 'Alex',
          email: 'alex@pharmasense.tech',
          active: true,
          loginUrl: 'https://app.pharmasense.tech',
        },
        mockFetch,
      );
      await sendAccountDeletedEmail(
        {
          name: 'Alex & Co',
          email: 'alex@pharmasense.tech',
        },
        mockFetch,
      );
      await sendMfaResetByAdminEmail(
        {
          name: 'Alex',
          email: 'alex@pharmasense.tech',
          loginUrl: 'https://app.pharmasense.tech',
        },
        mockFetch,
      );
      await sendSecurityAlertEmail(
        {
          name: 'Alex',
          email: 'old@pharmasense.tech',
          eventTitle: 'Password Changed',
          summary: 'Your password was updated successfully.',
          loginUrl: 'https://app.pharmasense.tech',
        },
        mockFetch,
      );

      assert.equal(sentPayloads.length, 6);
      assert.equal(sentPayloads[0].subject, 'Your PharmaSense role was changed to Pharmacist');
      assert.ok(sentPayloads[0].body.includes('Alex &lt;Tech&gt;'));
      assert.ok(sentPayloads[0].body.includes('Staff'));
      assert.ok(sentPayloads[0].body.includes('Pharmacist'));

      assert.equal(sentPayloads[1].subject, 'Your PharmaSense account has been deactivated');
      assert.ok(sentPayloads[1].body.includes('deactivated'));

      assert.equal(sentPayloads[2].subject, 'Your PharmaSense account has been reactivated');
      assert.ok(sentPayloads[2].body.includes('reactivated'));

      assert.equal(sentPayloads[3].subject, 'Your PharmaSense account has been deleted');
      assert.ok(sentPayloads[3].body.includes('Alex &amp; Co'));

      assert.equal(sentPayloads[4].subject, 'Two-factor authentication reset on your PharmaSense account');
      assert.ok(sentPayloads[4].body.includes('two-factor authentication'));

      assert.equal(sentPayloads[5].to, 'old@pharmasense.tech');
      assert.equal(sentPayloads[5].subject, 'PharmaSense security alert: Password Changed');
      assert.ok(sentPayloads[5].body.includes('Your password was updated successfully.'));
    } finally {
      if (previous === undefined) delete process.env.CorexAPI;
      else process.env.CorexAPI = previous;
    }
  });

  it('extracts supplier email addresses and formats purchase order emails', async () => {
    assert.equal(
      extractEmailAddress({ email: 'Orders@Supplier.COM', contactInfo: 'ignored@x.com' }),
      'orders@supplier.com',
    );
    assert.equal(
      extractEmailAddress({ email: null, contactInfo: 'Desk: +1-555-0100, sales@medsupply.org' }),
      'sales@medsupply.org',
    );
    assert.equal(extractEmailAddress({ email: null, contactInfo: 'Phone only' }), null);

    const previous = process.env.CorexAPI;
    process.env.CorexAPI = 'corex-test-secret-key';
    let capturedBody: Record<string, string> = {};
    const mockFetch: typeof fetch = async (_input, init) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, string>;
      return new Response(JSON.stringify({ messageId: 'po-msg-1' }), { status: 200 });
    };

    try {
      const result = await sendPurchaseOrderEmail(
        {
          purchaseId: 42,
          pharmacyName: 'PharmaSense <Main>',
          supplierName: 'MedSupply & Co',
          supplierEmail: 'orders@medsupply.org',
          orderedByName: 'Alex Pharmacist',
          notes: 'Deliver before 10am',
          items: [
            { medicineName: 'Amoxicillin', brandName: 'Amoxil', unit: 'Box', quantity: 25 },
          ],
        },
        mockFetch,
      );
      assert.deepEqual(result, { sent: true, skipped: false, messageId: 'po-msg-1' });
      assert.equal(capturedBody.to, 'orders@medsupply.org');
      assert.equal(capturedBody.subject, 'PharmaSense <Main> — Purchase Order #42');
      assert.ok(capturedBody.body.includes('Purchase Order #42'));
      assert.ok(capturedBody.body.includes('Amoxicillin (Amoxil)'));
      assert.ok(capturedBody.body.includes('25 Box'));
      assert.ok(capturedBody.body.includes('Deliver before 10am'));
    } finally {
      if (previous === undefined) delete process.env.CorexAPI;
      else process.env.CorexAPI = previous;
    }
  });
});
