import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { getClientIp, getRateLimiter, getRedis } from "@/lib/redis";
import { safeEqualString, signOtpPayload } from "@/lib/otp-crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
      !/^[a-f0-9]{16,48}$/i.test(parsed.nonce) ||
      !parsed.sig ||
      !parsed.expiresAt ||
      Date.now() > Number(parsed.expiresAt)
    ) {
      return NextResponse.json({ error: "Mã OTP đã hết hạn. Vui lòng gửi lại mã mới." }, { status: 400 });
    }

    const expectedSig = signOtpPayload(`reg|${email}|${otp}|${parsed.expiresAt}|${parsed.nonce}`);
    const sigMatches = safeEqualString(expectedSig, parsed.sig);

    const { adminAuth, adminDb } = await getAdminServices();

    // Enforce single-use + max 5 wrong attempts via Redis or atomic Firestore transaction
    const redis = getRedis();
    if (redis) {
      const key = `reg_otp:${parsed.nonce}`;
      const attemptKey = `reg_otp:att:${parsed.nonce}`;
      const raw = await redis.get<string | { sig: string; attempts?: number }>(key);
      if (!raw) {
        return NextResponse.json(
          { error: "Mã OTP đã được sử dụng hoặc hết hạn. Vui lòng gửi lại mã mới." },
          { status: 400 }
        );
      }
      const record =
        typeof raw === "string"
          ? raw.startsWith("{")
            ? (JSON.parse(raw) as { sig: string; attempts?: number })
            : { sig: raw, attempts: 0 }
          : raw;
      if (!sigMatches || !safeEqualString(String(record.sig || ""), expectedSig)) {
        const attempts = await redis.incr(attemptKey);
        if (attempts === 1) {
          await redis.expire(attemptKey, 600);
        }
        if (attempts >= 5) {
          await Promise.all([redis.del(key), redis.del(attemptKey)]);
          return NextResponse.json(
            { error: "Bạn nhập sai OTP quá 5 lần. Vui lòng yêu cầu mã mới." },
            { status: 429 }
          );
        }
        return NextResponse.json(
          { error: "Mã OTP không chính xác. Vui lòng kiểm tra lại." },
          { status: 400 }
        );
      }
      await Promise.all([redis.del(key), redis.del(attemptKey)]);
    } else {
      const docRef = adminDb.collection("register_otps").doc(parsed.nonce);
      const txResult = await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(docRef);
        if (!snap.exists) return { status: 400, error: "Mã OTP đã hết hạn. Vui lòng gửi lại mã mới." };
        const d = snap.data() || {};
        if (d.used === true || Number(d.expires_at || 0) < Date.now()) {
          return { status: 400, error: "Mã OTP đã được sử dụng hoặc hết hạn. Vui lòng gửi lại mã mới." };
        }
        const attempts = Number(d.attempts || 0);
        if (attempts >= 5) {
          tx.update(docRef, { used: true, updated_at: FieldValue.serverTimestamp() });
          return { status: 429, error: "Bạn nhập sai OTP quá 5 lần. Vui lòng yêu cầu mã mới." };
        }
        if (!sigMatches || !safeEqualString(String(d.sig || ""), expectedSig)) {
          tx.update(docRef, { attempts: attempts + 1, updated_at: FieldValue.serverTimestamp() });
          return { status: 400, error: "Mã OTP không chính xác. Vui lòng kiểm tra lại." };
        }
        tx.update(docRef, { used: true, used_at: FieldValue.serverTimestamp() });
        return { status: 200, error: "" };
      });
      if (txResult.status !== 200) {
        return NextResponse.json({ error: txResult.error }, { status: txResult.status });
      }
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
      { error: "Không thể hoàn tất đăng ký lúc này. Vui lòng thử lại." },
      { status: 500 }
    );
  }
}
