import crypto from "crypto";
import nodemailer from "nodemailer";
import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";
import { normalizePhone } from "@/lib/format";
import { getClientIp, getRateLimiter, getRedis } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const OTP_SECRET =
  process.env.OTP_SECRET ||
  process.env.SMTP_PASS ||
  process.env.RESEND_API_KEY ||
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||
  "aurora-otp-fallback-secret";

function signPayload(data: string): string {
  return crypto.createHash("sha256").update(`${OTP_SECRET}|${data}`).digest("hex");
}

function buildOtpHtml(phone: string, otp: string, isChange: boolean): string {
  const actionLabel = isChange ? "đổi số điện thoại liên kết sang" : "liên kết số điện thoại";
  return `
    <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;background:#f6f4ef;border-radius:16px;color:#16211c;">
      <h2 style="margin:0 0 8px;">Aurora Coffee &amp; Lounge</h2>
      <p style="font-size:14px;color:#5e625c;">Bạn vừa yêu cầu ${actionLabel} <strong>${phone}</strong> cho tài khoản thành viên Aurora.</p>
      <div style="margin:20px 0;padding:18px;background:#16211c;color:#efece6;border-radius:12px;text-align:center;font-size:32px;font-weight:bold;letter-spacing:8px;">
        ${otp}
      </div>
      <p style="font-size:12px;color:#5e625c;">Mã có hiệu lực trong <strong>10 phút</strong> (dùng 1 lần). Sau khi nhập đúng, hệ thống sẽ tự động cập nhật ngay.</p>
      ${isChange ? `<p style="font-size:11px;color:#b45309;margin-top:8px;">Lưu ý: Mỗi tài khoản chỉ được tự đổi SĐT <strong>1 lần duy nhất</strong>.</p>` : ""}
    </div>
  `;
}

export async function POST(req: Request) {
  try {
    // 1. Bắt buộc xác thực Firebase ID Token & Email đã xác minh trên server
    const authHeader = req.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!idToken) {
      return NextResponse.json(
        { error: "Vui lòng đăng nhập lại để thực hiện thao tác này." },
        { status: 401 }
      );
    }

    const { adminAuth, adminDb: db } = await getAdminServices();
    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch {
      return NextResponse.json(
        { error: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại." },
        { status: 401 }
      );
    }

    if (!decoded.email_verified) {
      return NextResponse.json(
        { error: "Bạn cần xác minh địa chỉ email trước khi liên kết hoặc đổi số điện thoại." },
        { status: 403 }
      );
    }

    const email = String(decoded.email || "").trim().toLowerCase();
    const body = await req.json();
    const phone = normalizePhone(body?.phone);
    const mode = body?.mode === "change" ? "change" : "link";

    if (!email || !email.includes("@")) {
      return NextResponse.json({ error: "Tài khoản chưa có email hợp lệ." }, { status: 400 });
    }
    if (!phone || phone.length < 9 || phone.length > 12) {
      return NextResponse.json({ error: "Số điện thoại không hợp lệ (9–12 số)." }, { status: 400 });
    }

    // 2. Rate-limit qua Upstash Redis (5 lần / 10 phút / IP+email)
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

    // 3. Kiểm tra trạng thái liên kết hiện tại & giới hạn đổi 1 lần duy nhất
    const userSnap = await db.collection("users").doc(decoded.uid).get();
    const uData = userSnap.exists ? userSnap.data() || {} : {};
    const existingPhone = typeof uData.linked_phone === "string" ? normalizePhone(uData.linked_phone) : "";
    const changeCount = Number(uData.phone_change_count || 0);

    if (existingPhone) {
      if (mode !== "change") {
        return NextResponse.json(
          { error: `Tài khoản đã liên kết SĐT ${existingPhone}. Hãy dùng chức năng Đổi SĐT.` },
          { status: 409 }
        );
      }
      if (changeCount >= 1) {
        return NextResponse.json(
          {
            error:
              "Bạn đã dùng hết 1 lượt tự đổi SĐT. Lần tiếp theo vui lòng tới cửa hàng Aurora để nhân viên hỗ trợ.",
          },
          { status: 403 }
        );
      }
      if (existingPhone === phone) {
        return NextResponse.json(
          { error: "Số điện thoại mới trùng với số đang liên kết." },
          { status: 400 }
        );
      }
    }

    // 4. Chống 2 tài khoản dùng chung 1 SĐT tích điểm
    const dupSnap = await db
      .collection("users")
      .where("linked_phone", "==", phone)
      .limit(2)
      .get();
    const takenByOther = dupSnap.docs.some((d) => d.id !== decoded.uid);
    if (takenByOther) {
      return NextResponse.json(
        { error: "Số điện thoại này đã được liên kết với một tài khoản khác. Vui lòng tới quầy để được hỗ trợ." },
        { status: 409 }
      );
    }

    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS?.replace(/\s+/g, "");
    const resendKey = process.env.RESEND_API_KEY?.trim();

    if (!smtpUser && !resendKey) {
      return NextResponse.json(
        {
          configured: false,
          error: "Chưa cấu hình SMTP_USER / SMTP_PASS hoặc RESEND_API_KEY trên Vercel.",
        },
        { status: 503 }
      );
    }

    const otp = String(crypto.randomInt(100000, 999999));
    const expiresAt = Date.now() + 10 * 60 * 1000;
    const isChange = Boolean(existingPhone && mode === "change");
    const sig = signPayload(`${decoded.uid}|${email}|${phone}|${otp}|${expiresAt}|${isChange ? "change" : "link"}`);
    const token = Buffer.from(`${expiresAt}.${sig}`).toString("base64url");

    // Lưu OTP vào Upstash Redis (single-use, TTL 10 phút, tối đa 5 lần nhập sai)
    const redis = getRedis();
    if (redis) {
      try {
        await redis.set(
          `aurora:otp:${decoded.uid}`,
          JSON.stringify({ otp, phone, mode: isChange ? "change" : "link", attempts: 0 }),
          { ex: 600 }
        );
      } catch (rErr) {
        console.warn("Redis OTP store fallback:", rErr);
      }
    }

    const subject = isChange
      ? `Mã OTP đổi SĐT liên kết: ${otp}`
      : `Mã OTP xác thực liên kết SĐT: ${otp}`;
    const html = buildOtpHtml(phone, otp, isChange);

    // Priority 1: Gmail SMTP (gửi được tới TẤT CẢ mọi email khách hàng, 0đ không cần mua domain)
    if (smtpUser && smtpPass) {
      const transporter = nodemailer.createTransport({
        service: "gmail",
        auth: { user: smtpUser, pass: smtpPass },
      });
      await transporter.sendMail({
        from: `"Aurora Coffee & Lounge" <${smtpUser}>`,
        to: email,
        subject,
        html,
      });
      return NextResponse.json({ ok: true, token, expiresAt, channel: "smtp" });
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
      return NextResponse.json({ ok: true, token, expiresAt, channel: "resend" });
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
