import nodemailer from "nodemailer";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { formatVND } from "@/lib/format";
import { safeEqualString } from "@/lib/otp-crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function toMillis(val: unknown): number {
  if (!val) return 0;
  if (typeof (val as { toMillis?: () => number }).toMillis === "function") {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof (val as { seconds?: number }).seconds === "number") {
    return (val as { seconds: number }).seconds * 1000;
  }
  return 0;
}

async function sendEmail(to: string, subject: string, html: string) {
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.replace(/\s+/g, "");

  if (!smtpUser || !smtpPass) {
    throw new Error("Thiếu cấu hình SMTP_USER / SMTP_PASS.");
  }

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
}

export async function GET(req: Request) {
  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret || !token || !safeEqualString(token, cronSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { adminDb: db } = await getAdminServices();
  const now = Date.now();
  const threeDaysMs = 3 * 24 * 60 * 60 * 1000;

  const snap = await db
    .collection("voucher_codes")
    .where("source", "==", "birthday_auto")
    .where("status", "==", "available")
    .limit(200)
    .get();

  let sentCount = 0;
  let skippedCount = 0;

  for (const docSnap of snap.docs) {
    const v = docSnap.data() || {};
    const validToMs = toMillis(v.valid_to);
    if (!validToMs || validToMs <= now || validToMs - now > threeDaysMs) {
      skippedCount++;
      continue;
    }
    const email = String(v.target_email || "").trim().toLowerCase();
    if (!email) {
      skippedCount++;
      continue;
    }
    const logId = `bday_remind_${docSnap.id}`;
    const logRef = db.collection("crm_send_logs").doc(logId);
    const code = String(v.code || docSnap.id);
    const amount = Number(v.value || 0);
    const expStr = new Date(validToMs).toLocaleDateString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });

    // Atomic claim lock prevents duplicate reminder emails if two cron invocations overlap
    try {
      await logRef.create({
        type: "birthday_reminder",
        recipient_email: email,
        recipient_uid: String(v.target_uid || ""),
        voucher_code: code,
        amount,
        status: "sending",
        sent_by: "cron",
        created_at: FieldValue.serverTimestamp(),
      });
    } catch (lockErr: unknown) {
      const errCode = (lockErr as { code?: number | string })?.code;
      const errMsg = lockErr instanceof Error ? lockErr.message.toLowerCase() : "";
      if (errCode === 6 || errCode === "ALREADY_EXISTS" || errMsg.includes("already exists")) {
        skippedCount++;
        continue;
      }
      throw lockErr;
    }

    try {
      const html = `
        <div style="font-family:sans-serif;max-width:500px;margin:0 auto;padding:26px;background:#f6f1ea;border-radius:18px;color:#161513;">
          <div style="font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:#9a7b5c;font-weight:700;">Aurora Coffee &amp; Lounge</div>
          <h2 style="margin:8px 0 10px;font-size:21px;">Voucher sinh nhật của bạn sắp hết hạn!</h2>
          <p style="font-size:13.5px;line-height:1.6;color:#4a433a;">Đừng bỏ lỡ món quà sinh nhật trị giá <strong>${formatVND(amount)}</strong> — mã ưu đãi chỉ còn hiệu lực đến hết ngày <strong>${expStr}</strong>.</p>
          <div style="background:#161513;color:#f6f1ea;border-radius:12px;padding:18px;text-align:center;margin:18px 0;">
            <div style="font-family:monospace;font-size:22px;font-weight:700;letter-spacing:2px;color:#d4a373;">${code}</div>
            <div style="font-size:11.5px;color:#d6cab9;margin-top:8px;">Áp dụng tại quán (POS) &amp; Mer Online · Không yêu cầu đơn tối thiểu</div>
          </div>
        </div>
      `;
      await sendEmail(email, `Nhắc nhẹ: Voucher sinh nhật ${formatVND(amount)} sắp hết hạn (${expStr})`, html);
      await logRef.update({
        status: "sent",
        sent_at: FieldValue.serverTimestamp(),
      });
      sentCount++;
    } catch (err) {
      console.warn("birthday reminder failed for", code, err);
      await logRef.delete().catch(() => {});
    }
  }

  return NextResponse.json({ ok: true, sentCount, skippedCount });
}
