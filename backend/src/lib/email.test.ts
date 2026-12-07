import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  escapeHtml,
  getFrontendBaseUrl,
  sendEmail,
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
});
