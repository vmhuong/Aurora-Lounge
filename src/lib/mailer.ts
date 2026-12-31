import nodemailer from "nodemailer";
import { escapeHtml } from "./merch-loyalty";

export { escapeHtml };

export async function sendAuroraMail(params: {
  to: string;
  subject: string;
  html: string;
}): Promise<boolean> {
  const to = String(params.to || "").trim().toLowerCase();
  if (!to || !to.includes("@")) return false;

  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.replace(/\s+/g, "");
  if (!smtpUser || !smtpPass) {
    return false;
  }

  try {
    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: smtpUser, pass: smtpPass },
    });
    await transporter.sendMail({
      from: `"Aurora Coffee & Lounge" <${smtpUser}>`,
      to,
      subject: params.subject,
      html: params.html,
    });
    return true;
  } catch (err) {
    console.warn("sendAuroraMail failed:", err);
    return false;
  }
}

export function wrapAuroraEmailHtml(params: {
  title: string;
  intro: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
}): string {
  const ctaBlock =
    params.ctaLabel && params.ctaUrl
      ? `<div style="margin-top:20px;">
          <a href="${escapeHtml(params.ctaUrl)}" style="display:inline-block;padding:12px 24px;background:#b85a3a;color:#ffffff;text-decoration:none;border-radius:999px;font-weight:700;font-size:13px;">
            ${escapeHtml(params.ctaLabel)}
          </a>
        </div>`
      : "";

  return `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:540px;margin:0 auto;padding:24px;background:#f6f4ef;border-radius:16px;color:#16211c;">
      <div style="font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:#b85a3a;font-weight:700;margin-bottom:6px;">
        AURORA COFFEE &amp; LOUNGE
      </div>
      <h2 style="margin:0 0 8px;font-size:20px;line-height:1.3;">${escapeHtml(params.title)}</h2>
      <p style="font-size:14px;color:#4a524c;margin:0 0 18px;line-height:1.55;">${escapeHtml(params.intro)}</p>
      ${params.bodyHtml}
      ${ctaBlock}
      <p style="font-size:11px;color:#6c726d;margin-top:22px;padding-top:14px;border-top:1px solid #e4dfd5;">
        Cần hỗ trợ nhanh? Gọi hotline <strong>0363 292 271</strong> · Aurora Coffee &amp; Lounge, Số 123 Đường Ven Hồ, Hà Nội.
      </p>
    </div>
  `;
}
