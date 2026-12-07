import crypto from 'node:crypto';

export type EmailSendResult =
  | { sent: true; skipped: false; messageId?: string }
  | { sent: false; skipped: true; reason: string }
  | { sent: false; skipped: false; error: string };

export type SendEmailInput = {
  to: string;
  subject: string;
  body: string;
};

export type WelcomeEmailInput = {
  name: string;
  email: string;
  roleName: string;
  temporaryPassword: string;
  loginUrl: string;
  resetPasswordUrl: string;
};

export type PasswordResetEmailInput = {
  name: string;
  email: string;
  loginUrl: string;
  resetPasswordUrl: string;
  temporaryPassword?: string;
};

const DEFAULT_COREX_ENDPOINT = 'https://mail.sendcorex.com/v3.0/send';
const DEFAULT_FROM_ADDRESS = 'noreply@pharmasense.tech';
const DEFAULT_SENDER_NAME = 'PharmaSense';

function getCorexApiKey() {
  return (
    process.env.CorexAPI
    ?? process.env.COREX_API_KEY
    ?? process.env.SENDCOREX_API_KEY
    ?? ''
  ).trim();
}

export function isEmailConfigured() {
  return getCorexApiKey().length > 0;
}

function normalizeOrigin(rawOrigin: string): string | null {
  try {
    return new URL(rawOrigin.includes('://') ? rawOrigin : `https://${rawOrigin}`).origin;
  } catch {
    return null;
  }
}

export function getAllowedFrontendOrigins(): string[] {
  const configured = process.env.FRONTEND_URLS ?? process.env.FRONTEND_URL ?? 'http://localhost:5173';
  return configured
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map(normalizeOrigin)
    .filter((origin): origin is string => origin !== null);
}

export function getFrontendBaseUrl(requestOrigin?: string): string {
  const explicitAppUrl = process.env.APP_URL?.trim();
  if (explicitAppUrl) {
    const normalized = normalizeOrigin(explicitAppUrl);
    if (normalized) return normalized;
  }

  const allowedOrigins = getAllowedFrontendOrigins();
  if (requestOrigin) {
    const normalizedRequestOrigin = normalizeOrigin(requestOrigin);
    if (normalizedRequestOrigin && allowedOrigins.includes(normalizedRequestOrigin)) {
      return normalizedRequestOrigin;
    }
  }

  return allowedOrigins[0] ?? 'http://localhost:5173';
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export async function sendEmail(
  input: SendEmailInput,
  fetchImpl: typeof fetch = fetch,
): Promise<EmailSendResult> {
  const apiKey = getCorexApiKey();
  if (!apiKey) {
    return {
      sent: false,
      skipped: true,
      reason: 'Email service (CorexAPI) is not configured',
    };
  }

  const endpoint = (process.env.COREX_API_URL ?? DEFAULT_COREX_ENDPOINT).trim();
  const from = (process.env.EMAIL_FROM ?? DEFAULT_FROM_ADDRESS).trim();
  const senderName = (process.env.EMAIL_SENDER_NAME ?? DEFAULT_SENDER_NAME).trim();

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({
        to: input.to,
        from,
        senderName,
        subject: input.subject,
        body: input.body,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const text = (await response.text()).trim();
        if (text) detail = `${detail}: ${text.slice(0, 180)}`;
      } catch {
        // Ignore unreadable body
      }
      return {
        sent: false,
        skipped: false,
        error: `SendCorex request failed (${detail})`,
      };
    }

    let messageId: string | undefined;
    try {
      const payload = (await response.json()) as { id?: string; messageId?: string; data?: { id?: string } };
      messageId = payload.messageId ?? payload.id ?? payload.data?.id;
    } catch {
      // Non-JSON 2xx responses are still valid deliveries
    }

    return { sent: true, skipped: false, ...(messageId ? { messageId } : {}) };
  } catch (error) {
    return {
      sent: false,
      skipped: false,
      error: error instanceof Error ? error.message : 'Unable to reach SendCorex API',
    };
  }
}

export async function sendWelcomeUserEmail(
  input: WelcomeEmailInput,
  fetchImpl: typeof fetch = fetch,
): Promise<EmailSendResult> {
  const safeName = escapeHtml(input.name);
  const safeEmail = escapeHtml(input.email);
  const safeRole = escapeHtml(input.roleName);
  const safePassword = escapeHtml(input.temporaryPassword);
  const safeLoginUrl = escapeHtml(input.loginUrl);
  const safeResetUrl = escapeHtml(input.resetPasswordUrl);

  const body = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:24px 28px;background:#0f766e;color:#ffffff;">
          <div style="font-size:12px;letter-spacing:0.12em;text-transform:uppercase;opacity:0.9;">PharmaSense</div>
          <h1 style="margin:6px 0 0;font-size:20px;font-weight:700;">Your Account Credentials</h1>
        </td>
      </tr>
      <tr>
        <td style="padding:24px 28px;font-size:14px;line-height:1.6;">
          <p style="margin:0 0 14px;">Hello <strong>${safeName}</strong>,</p>
          <p style="margin:0 0 18px;">An administrator has created your PharmaSense account. Use the credentials below to sign in, or reset your temporary password immediately using the secure link.</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:20px;">
            <tr>
              <td style="padding:14px 16px;font-size:13px;">
                <div style="margin-bottom:8px;"><strong>Login Portal:</strong> <a href="${safeLoginUrl}" style="color:#0f766e;">${safeLoginUrl}</a></div>
                <div style="margin-bottom:8px;"><strong>Email:</strong> ${safeEmail}</div>
                <div style="margin-bottom:8px;"><strong>Assigned Role:</strong> ${safeRole}</div>
                <div><strong>Temporary Password:</strong> <code style="background:#e2e8f0;padding:2px 6px;border-radius:4px;font-family:monospace;">${safePassword}</code></div>
              </td>
            </tr>
          </table>
          <p style="margin:0 0 20px;">
            <a href="${safeResetUrl}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px;">Reset Temporary Password</a>
          </p>
          <p style="margin:0 0 10px;font-size:12px;color:#475569;">If the button does not work, copy and paste this link into your browser (valid for 24 hours, single-use):</p>
          <p style="margin:0 0 18px;font-size:12px;word-break:break-all;color:#0f766e;">${safeResetUrl}</p>
          <p style="margin:0;font-size:12px;color:#64748b;">For security, please replace your temporary password right away and complete authenticator MFA setup if required by your workspace.</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return sendEmail(
    {
      to: input.email,
      subject: 'Your PharmaSense account credentials and password reset link',
      body,
    },
    fetchImpl,
  );
}

export async function sendPasswordResetEmail(
  input: PasswordResetEmailInput,
  fetchImpl: typeof fetch = fetch,
): Promise<EmailSendResult> {
  const safeName = escapeHtml(input.name);
  const safeEmail = escapeHtml(input.email);
  const safeLoginUrl = escapeHtml(input.loginUrl);
  const safeResetUrl = escapeHtml(input.resetPasswordUrl);
  const tempPasswordRow = input.temporaryPassword
    ? `<div style="margin-top:8px;"><strong>Temporary Password:</strong> <code style="background:#e2e8f0;padding:2px 6px;border-radius:4px;font-family:monospace;">${escapeHtml(input.temporaryPassword)}</code></div>`
    : '';

  const body = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:24px 28px;background:#0f766e;color:#ffffff;">
          <div style="font-size:12px;letter-spacing:0.12em;text-transform:uppercase;opacity:0.9;">PharmaSense</div>
          <h1 style="margin:6px 0 0;font-size:20px;font-weight:700;">Password Reset</h1>
        </td>
      </tr>
      <tr>
        <td style="padding:24px 28px;font-size:14px;line-height:1.6;">
          <p style="margin:0 0 14px;">Hello <strong>${safeName}</strong>,</p>
          <p style="margin:0 0 18px;">Use the link below to set a new password for your PharmaSense account (<strong>${safeEmail}</strong>).</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:20px;">
            <tr>
              <td style="padding:14px 16px;font-size:13px;">
                <div><strong>Login Portal:</strong> <a href="${safeLoginUrl}" style="color:#0f766e;">${safeLoginUrl}</a></div>
                ${tempPasswordRow}
              </td>
            </tr>
          </table>
          <p style="margin:0 0 20px;">
            <a href="${safeResetUrl}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px;">Reset Password</a>
          </p>
          <p style="margin:0 0 10px;font-size:12px;color:#475569;">This link expires in 24 hours and can only be used once. If you did not request this, contact your PharmaSense administrator.</p>
          <p style="margin:0;font-size:12px;word-break:break-all;color:#0f766e;">${safeResetUrl}</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return sendEmail(
    {
      to: input.email,
      subject: 'Reset your PharmaSense password',
      body,
    },
    fetchImpl,
  );
}
