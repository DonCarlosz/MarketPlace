import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { renderBroadcastEmail } from './broadcastEmailTemplate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.join(__dirname, '../../.env') });

const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';
const BREVO_TIMEOUT_MS = 10000;
const RESEND_API_URL = 'https://api.resend.com/emails';
const RESEND_TIMEOUT_MS = 10000;
const DEFAULT_RESEND_FROM = 'oBuy <noreply@obuy.com.ng>';
const BREVO_VERIFIED_SENDER = 'denrichy111@gmail.com';

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const sendOtpEmail = async ({ toEmail, toName = 'Member', otp, purpose = 'signup' }) => {
  const RESEND_API_KEY = (process.env.RESEND_API_KEY || '').trim();
  const BREVO_API_KEY = (process.env.BREVO_API_KEY || '').trim();
  if (!RESEND_API_KEY && !BREVO_API_KEY) {
    throw new Error('Email delivery service is not configured (RESEND_API_KEY and BREVO_API_KEY missing).');
  }
  const SENDER_EMAIL = process.env.BREVO_SENDER_EMAIL || BREVO_VERIFIED_SENDER;
  const SENDER_NAME = process.env.BREVO_SENDER_NAME || 'oBuy';
  const isForgotPassword = purpose === 'forgot_password';

  const cleanName = String(toName || 'Member').replace(/[\r\n]+/g, ' ').trim().slice(0, 60) || 'Member';
  const cleanOtp = String(otp || '').trim();

  const subject = isForgotPassword
    ? `oBuy password reset code: ${cleanOtp}`
    : `Your oBuy verification code: ${cleanOtp}`;

  const heading = isForgotPassword ? 'Password Reset Code' : 'Email Verification';
  const intro = isForgotPassword
    ? 'Use the 6-digit code below to reset your oBuy password:'
    : 'Welcome to oBuy! Use the 6-digit code below to confirm your email and activate your account:';

  const textContent = `
oBuy Verification

Hello ${cleanName},

${intro}

Verification Code: ${cleanOtp}

This code expires in 10 minutes. Enter it in the app to complete your verification.

If you did not request this code, you can safely ignore this email.

oBuy - Safe, direct neighborhood buying & selling
`.trim();

  const brandIconUrl = escapeHtml(
    process.env.BRAND_ICON_URL || 'https://api.obuy.com.ng/brand-icon.png'
  );

  const htmlContent = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>${escapeHtml(subject)}</title>
    </head>
    <body style="margin: 0; padding: 24px 0; background-color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
      <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 500px; margin: 0 auto; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden;">
        <tr>
          <td style="padding: 28px 28px 16px 28px; text-align: center; border-bottom: 1px solid #f1f5f9;">
            <img
              src="${brandIconUrl}"
              alt="oBuy"
              width="48"
              height="48"
              style="display: block; width: 48px; height: 48px; border-radius: 12px; margin: 0 auto 10px auto; background-color: #f97316;"
            />
            <h1 style="margin: 0; font-size: 18px; font-weight: 800; color: #0f172a; letter-spacing: -0.02em;">oBuy</h1>
          </td>
        </tr>
        <tr>
          <td style="padding: 28px;">
            <h2 style="margin: 0 0 8px 0; font-size: 16px; font-weight: 600; color: #1e293b;">${escapeHtml(heading)}</h2>
            <p style="margin: 0 0 16px 0; font-size: 14px; color: #334155;">Hello <strong>${escapeHtml(cleanName)}</strong>,</p>
            <p style="margin: 0 0 20px 0; font-size: 14px; line-height: 1.5; color: #475569;">${escapeHtml(intro)}</p>

            <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 18px; text-align: center; margin: 0 0 20px 0;">
              <span style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', monospace; font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #ea580c; display: inline-block; padding-left: 8px;">${escapeHtml(cleanOtp)}</span>
              <p style="margin: 8px 0 0 0; font-size: 12px; color: #64748b;">Expires in 10 minutes</p>
            </div>

            <p style="margin: 0; font-size: 12px; color: #94a3b8; line-height: 1.5;">
              If you did not request this verification, you can safely disregard this message.
            </p>
          </td>
        </tr>
        <tr>
          <td style="padding: 16px 28px; background-color: #f8fafc; border-top: 1px solid #f1f5f9; text-align: center;">
            <p style="margin: 0; font-size: 11px; color: #94a3b8;">oBuy &bull; Safe, direct neighborhood commerce</p>
          </td>
        </tr>
      </table>
    </body>
    </html>
  `.trim();

  // Primary: Resend (verified obuy.com.ng domain). Falls back to Brevo on any failure.
  if (RESEND_API_KEY) {
    try {
      const resendResult = await sendViaResend({
        apiKey: RESEND_API_KEY,
        from: (process.env.RESEND_FROM_EMAIL || '').trim() || DEFAULT_RESEND_FROM,
        toEmail,
        toName: cleanName,
        subject,
        textContent,
        htmlContent,
        replyTo: process.env.RESEND_REPLY_TO || undefined,
      });
      console.log(`[Resend Email] OTP sent to ${toEmail} successfully (Id: ${resendResult.messageId})`);
      return resendResult;
    } catch (err) {
      if (!BREVO_API_KEY) {
        console.error('[Resend Email] Failed and Brevo fallback is not configured:', err?.message || err);
        throw err;
      }
      console.warn(`[Resend Email] Failed (${err?.message || err}); falling back to Brevo...`);
    }
  }

  if (!BREVO_API_KEY) {
    throw new Error('Email delivery service is not configured (BREVO_API_KEY missing).');
  }

  return sendViaBrevo({
    apiKey: BREVO_API_KEY,
    senderEmail: SENDER_EMAIL,
    senderName: SENDER_NAME,
    toEmail,
    toName: cleanName,
    subject,
    textContent,
    htmlContent,
  });
};

async function sendViaResend({ apiKey, from, toEmail, toName, subject, textContent, htmlContent, replyTo, idempotencyKey }) {
  const payload = {
    from,
    to: [toEmail],
    subject,
    text: textContent,
    html: htmlContent,
  };
  if (replyTo) payload.reply_to = replyTo;

  const response = await fetch(RESEND_API_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.message || `Resend API error (Status ${response.status})`);
  }
  return { success: true, messageId: data.id };
}

async function sendViaBrevo({ apiKey, senderEmail, senderName, toEmail, toName, subject, textContent, htmlContent }) {
  const payload = {
    sender: { name: senderName, email: senderEmail },
    to: [{ email: toEmail, name: toName }],
    replyTo: { email: senderEmail, name: senderName },
    subject,
    textContent,
    htmlContent,
  };

  const post = () =>
    fetch(BREVO_API_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(BREVO_TIMEOUT_MS),
      headers: {
        accept: 'application/json',
        'api-key': apiKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

  const response = await post();
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const isSenderIssue =
      (response.status === 400 || response.status === 403) &&
      /sender|domain|not valid|unverified/i.test(String(data?.message || data?.code || ''));
    if (isSenderIssue && senderEmail !== BREVO_VERIFIED_SENDER) {
      console.warn(`[Brevo Email] Sender ${senderEmail} rejected, falling back to verified sender...`);
      payload.sender.email = BREVO_VERIFIED_SENDER;
      payload.replyTo.email = BREVO_VERIFIED_SENDER;
      const fallbackRes = await post();
      const fallbackData = await fallbackRes.json().catch(() => ({}));
      if (fallbackRes.ok) {
        console.log(`[Brevo Email] OTP sent to ${toEmail} successfully via fallback (MessageId: ${fallbackData.messageId})`);
        return { success: true, messageId: fallbackData.messageId };
      }
    }
    const errorMsg = data.message || `Brevo API error (Status ${response.status})`;
    console.error('Failed to send OTP email via Brevo:', data);
    throw new Error(errorMsg);
  }

  console.log(`[Brevo Email] OTP sent to ${toEmail} successfully (MessageId: ${data.messageId})`);
  return { success: true, messageId: data.messageId };
}

export const isBroadcastEmailConfigured = () =>
  Boolean((process.env.RESEND_API_KEY || '').trim() || (process.env.BREVO_API_KEY || '').trim());

// Sends one individual broadcast email. Recipients are never combined in a single message.
export const sendBroadcastEmail = async ({ toEmail, toName = 'Member', title, body, url = '', buttonLabel = '', idempotencyKey }) => {
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const brevoKey = (process.env.BREVO_API_KEY || '').trim();
  if (!resendKey && !brevoKey) throw new Error('Email delivery service is not configured.');

  const { html, text } = renderBroadcastEmail({ title, body, url, buttonLabel });
  const cleanName = String(toName || 'Member').replace(/[\r\n]+/g, ' ').trim().slice(0, 60) || 'Member';

  if (resendKey) {
    try {
      const result = await sendViaResend({
        apiKey: resendKey,
        from: (process.env.RESEND_FROM_EMAIL || '').trim() || DEFAULT_RESEND_FROM,
        toEmail,
        toName: cleanName,
        subject: title,
        textContent: text,
        htmlContent: html,
        replyTo: process.env.RESEND_REPLY_TO || undefined,
        idempotencyKey,
      });
      return { ...result, provider: 'resend' };
    } catch (err) {
      if (!brevoKey) throw err;
      console.warn('[Broadcast Email] Resend failed; falling back to Brevo.');
    }
  }

  const result = await sendViaBrevo({
    apiKey: brevoKey,
    senderEmail: process.env.BREVO_SENDER_EMAIL || BREVO_VERIFIED_SENDER,
    senderName: process.env.BREVO_SENDER_NAME || 'oBuy',
    toEmail,
    toName: cleanName,
    subject: title,
    textContent: text,
    htmlContent: html,
  });
  return { ...result, provider: 'brevo' };
};
