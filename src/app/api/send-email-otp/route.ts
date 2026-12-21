import crypto from "crypto";
import { NextResponse } from "next/server";

const OTP_SECRET =
  process.env.OTP_SECRET ||
  process.env.RESEND_API_KEY ||
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||
  "aurora-otp-fallback-secret";

function signPayload(data: string): string {
  return crypto.createHmac("sha256", OTP_SECRET).update(data).digest("hex");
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

    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey) {
      return NextResponse.json(
        {
          configured: false,
          error:
            "Chưa cấu hình RESEND_API_KEY trên Vercel để gửi mã OTP qua email. Hãy thêm biến RESEND_API_KEY (miễn phí tại resend.com) rồi Redeploy.",
        },
        { status: 503 }
      );
    }

    const otp = String(crypto.randomInt(100000, 999999));
    const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes
    const payload = `${email}|${phone}|${otp}|${expiresAt}`;
    const sig = signPayload(payload);
    const token = Buffer.from(`${expiresAt}.${sig}`).toString("base64url");

    const fromEmail =
      process.env.OTP_FROM_EMAIL || "Aurora Coffee & Lounge <onboarding@resend.dev>";

    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [email],
        subject: `Mã OTP xác thực liên kết SĐT: ${otp}`,
        html: `
          <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;background:#f6f4ef;border-radius:16px;color:#16211c;">
            <h2 style="margin:0 0 8px;">Aurora Coffee &amp; Lounge</h2>
            <p style="font-size:14px;color:#5e625c;">Bạn vừa yêu cầu liên kết số điện thoại <strong>${phone}</strong> với tài khoản thành viên.</p>
            <div style="margin:20px 0;padding:18px;background:#16211c;color:#efece6;border-radius:12px;text-align:center;font-size:32px;font-weight:bold;letter-spacing:8px;">
              ${otp}
            </div>
            <p style="font-size:12px;color:#5e625c;">Mã có hiệu lực trong <strong>10 phút</strong>. Nếu không phải bạn thao tác, hãy bỏ qua email này.</p>
          </div>
        `,
      }),
    });

    if (!resendRes.ok) {
      const errText = await resendRes.text();
      console.error("Resend API error:", errText);
      return NextResponse.json(
        { error: "Không thể gửi email OTP lúc này. Vui lòng kiểm tra cấu hình Resend." },
        { status: 502 }
      );
    }

    return NextResponse.json({ ok: true, token, expiresAt });
  } catch (err) {
    console.error("send-email-otp error:", err);
    return NextResponse.json({ error: "Lỗi hệ thống gửi OTP." }, { status: 500 });
  }
}
