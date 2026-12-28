import crypto from "crypto";
import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";
import { escapeHtml, sendAuroraMail } from "@/lib/mailer";
import { getClientIp, getRateLimiter, getRedis } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const OTP_SECRET =
  process.env.OTP_SECRET ||
  process.env.SMTP_PASS ||
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||
  "aurora-register-otp-fallback";

function signOtpPayload(data: string): string {
  return crypto.createHash("sha256").update(`${OTP_SECRET}|reg|${data}`).digest("hex");
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const name = String(body?.name || "").trim().slice(0, 100);
    const email = String(body?.email || "").trim().toLowerCase();
    const password = String(body?.password || "");

    if (!name || name.length < 2) {
      return NextResponse.json({ error: "Vui lòng nhập họ tên hợp lệ." }, { status: 400 });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Địa chỉ email không hợp lệ." }, { status: 400 });
    }
    if (password.length < 6) {
      return NextResponse.json({ error: "Mật khẩu phải có ít nhất 6 ký tự." }, { status: 400 });
    }

    const limiter = getRateLimiter("register-email-otp", 5, "10 m");
    if (limiter) {
      const { success } = await limiter.limit(`${getClientIp(req)}:${email}`);
      if (!success) {
        return NextResponse.json(
          { error: "Bạn đã yêu cầu mã OTP quá nhiều lần. Vui lòng đợi 10 phút rồi thử lại." },
          { status: 429 }
        );
      }
    }

    const { adminAuth, adminDb } = await getAdminServices();
    try {
      const existing = await adminAuth.getUserByEmail(email);
      if (existing) {
        return NextResponse.json(
          { error: "Email này đã được đăng ký. Vui lòng đăng nhập hoặc dùng Quên mật khẩu." },
          { status: 409 }
        );
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || "";
      if (code !== "auth/user-not-found") {
        throw err;
      }
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const nonce = crypto.randomBytes(12).toString("hex");
    const expiresAt = Date.now() + 10 * 60 * 1000;
    const payload = `${email}|${otp}|${expiresAt}|${nonce}`;
    const sig = signOtpPayload(payload);
    const otpToken = Buffer.from(JSON.stringify({ email, expiresAt, nonce, sig })).toString("base64url");

    const redis = getRedis();
    if (redis) {
      await redis.set(`reg_otp:${nonce}`, sig, { ex: 600 });
    } else {
      await adminDb.collection("register_otps").doc(nonce).set({
        email,
        sig,
        expires_at: expiresAt,
        used: false,
      });
    }

    const mailRes = await sendAuroraMail({
      to: email,
      subject: `[Aurora Lounge] Mã OTP xác thực đăng ký: ${otp}`,
      html: `
        <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;background:#f6f4ef;border-radius:16px;color:#16211c;">
          <h2 style="margin:0 0 8px;">Aurora Coffee &amp; Lounge</h2>
          <p style="font-size:14px;color:#5e625c;">Xin chào <strong>${escapeHtml(name)}</strong>,</p>
          <p style="font-size:14px;color:#5e625c;">Nhập mã OTP dưới đây để xác minh email và hoàn tất tạo tài khoản thành viên Aurora:</p>
          <div style="margin:20px 0;padding:18px;background:#16211c;color:#efece6;border-radius:12px;text-align:center;font-size:32px;font-weight:bold;letter-spacing:8px;">
            ${otp}
          </div>
          <p style="font-size:12px;color:#5e625c;">Mã có hiệu lực trong <strong>10 phút</strong> và chỉ dùng 1 lần. Nếu không phải bạn thao tác, vui lòng bỏ qua email này.</p>
        </div>
      `,
    });

    if (!mailRes) {
      return NextResponse.json(
        { error: "Không thể gửi email OTP lúc này. Vui lòng thử lại sau ít phút." },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, otpToken });
  } catch (err) {
    console.error("register-otp error:", err);
    return NextResponse.json(
      { error: "Không thể gửi mã xác thực lúc này. Vui lòng thử lại." },
      { status: 500 }
    );
  }
}
