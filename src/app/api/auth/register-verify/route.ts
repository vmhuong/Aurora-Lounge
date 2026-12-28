import crypto from "crypto";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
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
    const otp = String(body?.otp || "").trim();
    const otpToken = String(body?.otpToken || "").trim();

    if (!name || !email || password.length < 6 || !/^\d{6}$/.test(otp) || !otpToken) {
      return NextResponse.json(
        { error: "Vui lòng nhập đầy đủ thông tin và mã OTP 6 chữ số." },
        { status: 400 }
      );
    }

    const limiter = getRateLimiter("register-verify-otp", 10, "10 m");
    if (limiter) {
      const { success } = await limiter.limit(`${getClientIp(req)}:${email}`);
      if (!success) {
        return NextResponse.json(
          { error: "Bạn nhập sai OTP quá nhiều lần. Vui lòng yêu cầu mã mới." },
          { status: 429 }
        );
      }
    }

    let parsed: { email?: string; expiresAt?: number; nonce?: string; sig?: string };
    try {
      parsed = JSON.parse(Buffer.from(otpToken, "base64url").toString("utf8"));
    } catch {
      return NextResponse.json({ error: "Phiên OTP không hợp lệ. Vui lòng gửi lại mã mới." }, { status: 400 });
    }

    if (
      parsed.email !== email ||
      !parsed.nonce ||
      !parsed.sig ||
      !parsed.expiresAt ||
      Date.now() > Number(parsed.expiresAt)
    ) {
      return NextResponse.json({ error: "Mã OTP đã hết hạn. Vui lòng gửi lại mã mới." }, { status: 400 });
    }

    const expectedSig = signOtpPayload(`${email}|${otp}|${parsed.expiresAt}|${parsed.nonce}`);
    if (expectedSig !== parsed.sig) {
      return NextResponse.json({ error: "Mã OTP không chính xác. Vui lòng kiểm tra lại." }, { status: 400 });
    }

    const { adminAuth, adminDb } = await getAdminServices();

    // Enforce one-time use via Redis or Firestore
    const redis = getRedis();
    if (redis) {
      const stored = await redis.get<string>(`reg_otp:${parsed.nonce}`);
      if (!stored || stored !== expectedSig) {
        return NextResponse.json(
          { error: "Mã OTP đã được sử dụng hoặc hết hạn. Vui lòng gửi lại mã mới." },
          { status: 400 }
        );
      }
      await redis.del(`reg_otp:${parsed.nonce}`);
    } else {
      const docRef = adminDb.collection("register_otps").doc(parsed.nonce);
      const snap = await docRef.get();
      if (!snap.exists || snap.data()?.used === true || snap.data()?.sig !== expectedSig) {
        return NextResponse.json(
          { error: "Mã OTP đã được sử dụng hoặc hết hạn. Vui lòng gửi lại mã mới." },
          { status: 400 }
        );
      }
      await docRef.update({ used: true, used_at: FieldValue.serverTimestamp() });
    }

    // Create verified Firebase Auth account immediately (emailVerified: true!)
    let createdUser;
    try {
      createdUser = await adminAuth.createUser({
        email,
        password,
        displayName: name,
        emailVerified: true,
      });
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || "";
      if (code === "auth/email-already-exists") {
        return NextResponse.json(
          { error: "Email này đã tồn tại trong hệ thống. Vui lòng đăng nhập." },
          { status: 409 }
        );
      }
      throw err;
    }

    await adminDb.collection("users").doc(createdUser.uid).set(
      {
        uid: createdUser.uid,
        displayName: name,
        email,
        photoURL: "",
        provider: "password",
        wishlist: [],
        cart: [],
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return NextResponse.json({ ok: true, uid: createdUser.uid });
  } catch (err) {
    console.error("register-verify error:", err);
    return NextResponse.json(
      { error: "Không thể hoàn tất tạo tài khoản lúc này. Vui lòng thử lại." },
      { status: 500 }
    );
  }
}
