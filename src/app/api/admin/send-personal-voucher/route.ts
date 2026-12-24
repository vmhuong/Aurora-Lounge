import crypto from "crypto";
import nodemailer from "nodemailer";
import { NextResponse } from "next/server";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { formatVND, normalizePhone } from "@/lib/format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_ORIGINS = new Set([
  "https://qr-ordering-system-1b7d4.web.app",
  "https://qr-ordering-system-1b7d4.firebaseapp.com",
  "https://aurora-lounge.vercel.app",
]);

function corsHeaders(origin: string | null): Record<string, string> {
  const isLocal = Boolean(origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin));
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
  if (origin && (ALLOWED_ORIGINS.has(origin) || isLocal)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

const CHARS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
function generateCode(prefix: string): string {
  let out = prefix;
  for (let i = 0; i < 8; i++) {
    out += CHARS[crypto.randomInt(0, CHARS.length)];
  }
  return out;
}

async function sendEmail(to: string, subject: string, html: string) {
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.replace(/\s+/g, "");
  const resendKey = process.env.RESEND_API_KEY?.trim();

  if (smtpUser && smtpPass) {
    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: smtpUser, pass: smtpPass },
    });
    await transporter.sendMail({
      from: `"Aurora Coffee & Lounge" <${smtpUser}>`,
      to,
      subject,
      html,
    });
    return;
  }

  if (resendKey) {
    const fromEmail =
      process.env.OTP_FROM_EMAIL || "Aurora Coffee & Lounge <onboarding@resend.dev>";
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from: fromEmail, to: [to], subject, html }),
    });
    if (!res.ok) throw new Error(`Resend HTTP ${res.status}`);
    return;
  }

  throw new Error("Thiếu cấu hình SMTP_USER / SMTP_PASS hoặc RESEND_API_KEY.");
}

export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get("origin")) });
}

export async function POST(req: Request) {
  const headers = corsHeaders(req.headers.get("origin"));
  try {
    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
    }

    const { adminAuth, adminDb: db } = await getAdminServices();
    const decoded = await adminAuth.verifyIdToken(token);
    if (decoded.admin !== true && decoded.manager !== true && decoded.staff !== true) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
    }

    const body = await req.json();
    const recipientEmail = String(body?.email || "").trim().toLowerCase();
    let recipientName = String(body?.name || "Quý khách").trim().slice(0, 120);
    let recipientPhone = normalizePhone(body?.phone);
    let recipientUid = String(body?.uid || "").trim();

    const type = body?.type === "percent" ? "percent" : "fixed";
    const value = Math.max(0, Number(body?.value) || 0);
    const maxDiscount = Math.max(0, Number(body?.max_discount) || 0);
    const minBill = Math.max(0, Number(body?.min_bill) || 0);
    const scope = ["store", "merch", "both"].includes(body?.scope) ? body.scope : "both";
    const validDays = Math.max(1, Math.min(365, Number(body?.valid_days) || 30));
    const ownerOnly = Boolean(body?.owner_only);
    const subject = String(body?.subject || "Aurora Coffee & Lounge gửi tặng bạn một ưu đãi riêng!").trim().slice(0, 180);
    const rawMessage = String(
      body?.message || "Cảm ơn {name} đã luôn yêu mến và ủng hộ Aurora. Đây là món quà nhỏ dành riêng cho bạn!"
    ).trim().slice(0, 1500);

    if (!recipientEmail || !recipientEmail.includes("@")) {
      return NextResponse.json({ error: "Email người nhận không hợp lệ." }, { status: 400, headers });
    }
    if (value <= 0 || (type === "percent" && value > 100)) {
      return NextResponse.json({ error: "Giá trị giảm giá không hợp lệ." }, { status: 400, headers });
    }

    // Lớp khóa cuối: luôn đối chiếu lại với Firestore theo email để không bao giờ gán nhầm SĐT/UID người khác
    const userByEmail = await db.collection("users").where("email", "==", recipientEmail).limit(1).get();
    if (!userByEmail.empty) {
      const uDoc = userByEmail.docs[0];
      const u = uDoc.data() || {};
      recipientUid = uDoc.id;
      recipientPhone = normalizePhone(u.linked_phone);
      if ((!body?.name || body.name === "Quý khách") && u.displayName) {
        recipientName = String(u.displayName).trim().slice(0, 120);
      }
    } else {
      recipientUid = "";
      recipientPhone = "";
    }

    const code = generateCode("VIP");
    const validFrom = new Date();
    const validTo = new Date(Date.now() + validDays * 24 * 60 * 60 * 1000);
    const scopeLabel =
      scope === "both" ? "Tại quán (POS) & Mer Online" : scope === "merch" ? "Đặt hàng Mer Online" : "Tại quán (POS)";
    const discountLabel = type === "percent" ? `Giảm ${value}%` : `Giảm ${formatVND(value)}`;
    const message = rawMessage.replace(/\{name\}/g, recipientName);
    const expStr = validTo.toLocaleDateString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });

    await db.collection("voucher_codes").doc(code).set({
      code,
      campaign_id: "crm_manual",
      campaign_name: "Quà tặng dành riêng cho bạn",
      source: "crm_manual",
      scope,
      type,
      value,
      max_discount: type === "percent" ? maxDiscount : 0,
      min_bill: minBill,
      owner_only: ownerOnly,
      target_uid: recipientUid,
      target_email: recipientEmail,
      target_phone: recipientPhone,
      custom_message: message,
      valid_from: Timestamp.fromDate(validFrom),
      valid_to: Timestamp.fromDate(validTo),
      status: "available",
      created_by: String(decoded.email || decoded.uid),
      created_at: FieldValue.serverTimestamp(),
    });

    const html = `
      <div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:28px;background:#f6f1ea;border-radius:18px;color:#161513;">
        <div style="font-size:11px;letter-spacing:0.2em;text-transform:uppercase;color:#9a7b5c;font-weight:700;">Aurora Coffee &amp; Lounge</div>
        <h2 style="margin:8px 0 12px;font-size:22px;">Xin chào ${recipientName},</h2>
        <p style="font-size:14px;line-height:1.6;color:#4a433a;white-space:pre-line;margin:0 0 18px;">${message}</p>
        <div style="background:#161513;color:#f6f1ea;border-radius:14px;padding:22px;text-align:center;margin:20px 0;">
          <div style="font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:#d4a373;font-weight:700;">Quà tặng dành riêng cho bạn</div>
          <div style="font-size:30px;font-weight:700;margin:6px 0;">${discountLabel}</div>
          <div style="display:inline-block;margin-top:10px;padding:10px 22px;border-radius:10px;background:#f6f1ea;color:#161513;font-family:monospace;font-size:22px;font-weight:700;letter-spacing:2px;">
            ${code}
          </div>
          <div style="font-size:12px;color:#d6cab9;margin-top:12px;">Hạn dùng đến <strong>${expStr}</strong> · ${minBill > 0 ? `Đơn từ ${formatVND(minBill)}` : "Không yêu cầu đơn tối thiểu"}</div>
        </div>
        <ul style="font-size:12px;color:#5c5347;line-height:1.7;padding-left:18px;margin:14px 0 0;">
          <li>Phạm vi: <strong>${scopeLabel}</strong>.</li>
          <li>${ownerOnly ? "Mã dành riêng cho chính chủ tài khoản / SĐT thành viên đã liên kết." : "Có thể chuyển tặng người thân / bạn bè (dùng 1 lần)."}</li>
          <li>Không áp dụng thối tiền thừa nếu đơn hàng thấp hơn mệnh giá voucher.</li>
        </ul>
      </div>
    `;

    await sendEmail(recipientEmail, subject, html);

    await db.collection("crm_send_logs").add({
      type: "crm_manual",
      recipient_uid: recipientUid,
      recipient_name: recipientName,
      recipient_email: recipientEmail,
      recipient_phone: recipientPhone,
      voucher_code: code,
      amount: type === "fixed" ? value : 0,
      discount_label: discountLabel,
      message,
      status: "sent",
      sent_by: String(decoded.email || decoded.uid),
      sent_at: FieldValue.serverTimestamp(),
    });

    await db.collection("audit_logs").add({
      action: "CRM_VOUCHER_SEND",
      category: "SYSTEM",
      details: `Gửi voucher riêng ${code} (${discountLabel}) tới ${recipientName} (${recipientEmail})`,
      actor_name: String(decoded.name || decoded.email || "Admin"),
      actor_username: String(decoded.email || decoded.uid),
      actor_role: String(decoded.role || "admin"),
      platform: "web",
      metadata: { voucher_code: code, status: "sent" },
      created_at: FieldValue.serverTimestamp(),
      timestamp_ms: Date.now(),
    });

    return NextResponse.json({ ok: true, code, validTo: validTo.toISOString() }, { headers });
  } catch (err) {
    console.error("send-personal-voucher error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Không thể gửi voucher lúc này." },
      { status: 500, headers }
    );
  }
}
