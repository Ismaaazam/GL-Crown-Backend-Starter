// ─────────────────────────────────────────────────────────────────────────────
// templates.js: email content (HTML + plain-text version of each email)
// ─────────────────────────────────────────────────────────────────────────────
// Inline styles and tables only: that is what email clients (Outlook, Gmail) render.
// Every value coming from the database is HTML-escaped.
// ─────────────────────────────────────────────────────────────────────────────

const escapeHtml = (value = "") =>
  String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const APP_NAME = "GL Crown";

const layout = ({ heading, body }) => `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:0;background:#f5f6f8;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#0f1b2d;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f6f8;padding:32px 12px;">
      <tr><td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e3e6eb;">
          <tr><td style="background:#0f1b2d;padding:22px 32px;color:#ffffff;font-size:18px;font-weight:700;letter-spacing:0.3px;">
            <span style="color:#d4a72c;">&#9813;</span> ${APP_NAME}
          </td></tr>
          <tr><td style="padding:32px;">
            <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;">${heading}</h1>
            ${body}
          </td></tr>
        </table>
        <p style="margin:20px 0 0;font-size:12px;color:#7a8596;">This is an automated message from ${APP_NAME}. Please don't reply.</p>
      </td></tr>
    </table>
  </body>
</html>`;

const p = (html) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;">${html}</p>`;
const muted = (html) => `<p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#5b6676;">${html}</p>`;

// ── Password reset link ─────────────────────────────────────────────────────
export const passwordResetEmail = ({ firstName, link, expiresInMinutes }) => {
  const name = escapeHtml(firstName || "there");
  const safeLink = escapeHtml(link);
  return {
    subject: `Reset your ${APP_NAME} password`,
    html: layout({
      heading: "Reset your password",
      body: [
        p(`Hi ${name},`),
        p(`We received a request to reset the password for your ${APP_NAME} account. Click the button below to choose a new one.`),
        `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;"><tr><td style="border-radius:10px;background:#0f1b2d;">
          <a href="${safeLink}" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;">Reset password</a>
        </td></tr></table>`,
        p(`This link expires in <strong>${expiresInMinutes} minutes</strong> and can be used once. Requesting another link cancels this one.`),
        muted(`If you didn't ask to reset your password, you can ignore this email. Your password won't change.`),
        muted(`Button not working? Copy this link into your browser:<br><a href="${safeLink}" style="color:#9a7414;word-break:break-all;">${safeLink}</a>`),
      ].join(""),
    }),
    text: [
      `Hi ${firstName || "there"},`,
      "",
      `We received a request to reset the password for your ${APP_NAME} account.`,
      `Open this link to choose a new password (expires in ${expiresInMinutes} minutes, works once):`,
      link,
      "",
      "If you didn't ask to reset your password, you can ignore this email. Your password won't change.",
    ].join("\n"),
  };
};

// ── Password changed confirmation ───────────────────────────────────────────
export const passwordChangedEmail = ({ firstName, changedAt, ipAddress }) => {
  const name = escapeHtml(firstName || "there");
  const when = changedAt.toUTCString();
  const from = ipAddress ? ` from IP address ${escapeHtml(ipAddress)}` : "";
  return {
    subject: `Your ${APP_NAME} password was changed`,
    html: layout({
      heading: "Your password was changed",
      body: [
        p(`Hi ${name},`),
        p(`The password for your ${APP_NAME} account was reset on <strong>${escapeHtml(when)}</strong>${from}. For your security, you've been signed out of every device.`),
        muted(`If this was you, there's nothing else to do.`),
        muted(`<strong style="color:#b42318;">If this wasn't you</strong>, contact your administrator right away so your account can be secured.`),
      ].join(""),
    }),
    text: [
      `Hi ${firstName || "there"},`,
      "",
      `The password for your ${APP_NAME} account was reset on ${when}${ipAddress ? ` from IP address ${ipAddress}` : ""}.`,
      "For your security, you've been signed out of every device.",
      "",
      "If this wasn't you, contact your administrator right away.",
    ].join("\n"),
  };
};
