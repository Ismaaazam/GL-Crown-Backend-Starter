// ─────────────────────────────────────────────────────────────────────────────
// mailer.js: sends every email of the app (SMTP via nodemailer)
// ─────────────────────────────────────────────────────────────────────────────
// SMTP works with any provider, picked only through .env:
//   Brevo     SMTP_HOST=smtp-relay.brevo.com  SMTP_PORT=587
//   SendGrid  SMTP_HOST=smtp.sendgrid.net     SMTP_PORT=587  SMTP_USER=apikey
//   Gmail     SMTP_HOST=smtp.gmail.com        SMTP_PORT=465  SMTP_SECURE=true (app password)
//
// No SMTP_HOST set (local development): the email is NOT sent. Its text, including
// any link, is printed to the server console instead so the flow can be tested.
// In production without SMTP_HOST only a warning is logged, never the content.
// ─────────────────────────────────────────────────────────────────────────────

import nodemailer from "nodemailer";

let transporter = null;

export const isEmailConfigured = () => Boolean(process.env.SMTP_HOST);

const getTransporter = () => {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: process.env.SMTP_SECURE === "true", // true for port 465, false for 587 (STARTTLS)
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  }
  return transporter;
};

export const sendEmail = async ({ to, subject, html, text }) => {
  if (!isEmailConfigured()) {
    if (process.env.NODE_ENV === "production") {
      console.warn(`[EMAIL] SMTP is not configured: "${subject}" was not sent`);
    } else {
      console.log(`\n[DEV EMAIL: not sent, SMTP_HOST is empty]\nTo: ${to}\nSubject: ${subject}\n\n${text}\n`);
    }
    return;
  }
  await getTransporter().sendMail({
    from: process.env.MAIL_FROM || process.env.SMTP_USER,
    to,
    subject,
    html,
    text,
  });
};
