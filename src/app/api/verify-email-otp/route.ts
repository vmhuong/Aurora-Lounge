import crypto from "crypto";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const preferredRegion = ["sin1"];

const OTP_SECRET =
  process.env.OTP_SECRET ||
  process.env.SMTP_PASS ||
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
    const otp = String(body?.otp || "").trim();
    const token = String(body?.token || "").trim();

    if (!email || !phone || !/^\d{6}$/.test(otp) || !token) {
      return NextResponse.json(
        { error: "Vui lòng nhập đầy đủ mã OTP gồm 6 chữ số." },
        { status: 400 }
      );
    }

    const decoded = Buffer.from(token, "base64url").toString("utf8");
    const [expStr, sig] = decoded.split(".");
    const expiresAt = Number(expStr);

    if (!expiresAt || !sig || Date.now() > expiresAt) {
      return NextResponse.json(
        { error: "Mã OTP đã hết hạn (quá 10 phút). Vui lòng gửi lại mã mới." },
        { status: 400 }
      );
    }

    const expectedSig = signPayload(`${email}|${phone}|${otp}|${expiresAt}`);
    const sigBuf = Buffer.from(sig, "utf8");
    const expBuf = Buffer.from(expectedSig, "utf8");
    const valid =
      sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);

    if (!valid) {
      return NextResponse.json(
        { error: "Mã OTP không chính xác. Vui lòng kiểm tra lại hộp thư." },
        { status: 400 }
      );
    }

    return NextResponse.json({ ok: true, verified: true });
  } catch (err) {
    console.error("verify-email-otp error:", err);
    return NextResponse.json({ error: "Lỗi xác thực mã OTP." }, { status: 500 });
  }
}
