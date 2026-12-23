import crypto from "crypto";
import nodemailer from "nodemailer";
import { NextResponse } from "next/server";
import { getClientIp, getRateLimiter } from "@/lib/redis";

export const runtime = "nodejs";

const OTP_SECRET =
  process.env.OTP_SECRET ||
  process.env.SMTP_PASS ||
  process.env.RESEND_API_KEY ||
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||
  "aurora-otp-fallback-secret";

function signPayload(data: string): string {
  return crypto.createHmac("sha256", OTP_SECRET).update(data).digest("hex");
}

function buildOtpHtml(phone: string, otp: string): string {
  return `
    <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;background:#f6f4ef;border-radius:16px;color:#16211c;">
      <h2 style="margin:0 0 8px;">Aurora Coffee &amp; Lounge</h2>
      <p style="font-size:14px;color:#5e625c;">Bạn vừa yêu cầu liên kết số điện thoại <strong>${phone}</strong> với tài khoản thành viên.</p>
      <div style="margin:20px 0;padding:18px;background:#16211c;color:#efece6;border-radius:12px;text-align:center;font-size:32px;font-weight:bold;letter-spacing:8px;">
        ${otp}
      </div>
      <p style="font-size:12px;color:#5e625c;">Mã có hiệu lực trong <strong>10 phút</strong>. Nếu không phải bạn thao tác, hãy bỏ qua email này.</p>
    </div>
  `;
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const email = String(body?.email || "").trim().toLowerCase();
    const phone = String(body?.phone || "").trim().replace(/\s+/g, "");

    if (!email || !email.includes("@")) {
      return NextResponse.json({ error: "Email không hợp lệ." }, { status: 400 });
    }
    if (!phone || phone.length < 9 || phone.length > 15) {
      return NextResponse.json({ error: "Số điện thoại không hợp lệ." }, { status: 400 });
    }

    const otpLimiter = getRateLimiter("email-otp", 5, "10 m");
    if (otpLimiter) {
      const { success } = await otpLimiter.limit(`${getClientIp(req)}:${email}`);
      if (!success) {
        return NextResponse.json(
          { error: "Bạn đã yêu cầu OTP quá nhiều lần. Vui lòng đợi 10 phút rồi thử lại." },
          { status: 429 }
        );
      }
    }

    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS?.replace(/\s+/g, "");
    const resendKey = process.env.RESEND_API_KEY?.trim();

    if (!smtpUser && !resendKey) {
      return NextResponse.json(
        {
          configured: false,
          error:
            "Chưa cấu hình SMTP_USER / SMTP_PASS (Gmail App Password) trên Vercel. Hãy thêm 2 biến này rồi Redeploy.",
        },
        { status: 503 }
      );
    }

    const otp = String(crypto.randomInt(100000, 999999));
    const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes
    const sig = signPayload(`${email}|${phone}|${otp}|${expiresAt}`);
    const token = Buffer.from(`${expiresAt}.${sig}`).toString("base64url");
    const subject = `Mã OTP xác thực liên kết SĐT: ${otp}`;
    const html = buildOtpHtml(phone, otp);

    // Priority 1: Gmail SMTP (gửi được tới mọi email khách hàng, 0đ không cần mua domain)
    if (smtpUser && smtpPass) {
      const transporter = nodemailer.createTransport({
        service: "gmail",
        auth: {
          user: smtpUser,
          pass: smtpPass,
        },
      });
      await transporter.sendMail({
        from: `"Aurora Coffee & Lounge" <${smtpUser}>`,
        to: email,
        subject,
        html,
      });
      return NextResponse.json({ ok: true, token, expiresAt });
    }

    // Priority 2: Fallback Resend API
    if (resendKey) {
      const fromEmail =
        process.env.OTP_FROM_EMAIL || "Aurora Coffee & Lounge <onboarding@resend.dev>";
      const resendRes = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ from: fromEmail, to: [email], subject, html }),
      });

      if (!resendRes.ok) {
        const errText = await resendRes.text();
        console.error("Resend API error:", errText);
        return NextResponse.json(
          { error: "Không thể gửi email OTP qua Resend. Vui lòng kiểm tra cấu hình SMTP Gmail." },
          { status: 502 }
        );
      }
      return NextResponse.json({ ok: true, token, expiresAt });
    }

    return NextResponse.json({ error: "Thiếu mật khẩu SMTP_PASS." }, { status: 503 });
  } catch (err) {
    console.error("send-email-otp error:", err);
    return NextResponse.json(
      { error: "Lỗi gửi email OTP. Hãy kiểm tra lại SMTP_USER / SMTP_PASS." },
      { status: 500 }
    );
  }
}
