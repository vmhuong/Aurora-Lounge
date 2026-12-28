import crypto from "crypto";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { normalizePhone } from "@/lib/format";
import { getRedis } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const OTP_SECRET =
  process.env.OTP_SECRET ||
  process.env.SMTP_PASS ||
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||
  "aurora-otp-fallback-secret";

function signPayload(data: string): string {
  return crypto.createHash("sha256").update(`${OTP_SECRET}|${data}`).digest("hex");
}

export async function POST(req: Request) {
  try {
    // 1. Bắt buộc xác thực Firebase ID Token & Email đã xác minh
    const authHeader = req.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!idToken) {
      return NextResponse.json({ error: "Vui lòng đăng nhập lại." }, { status: 401 });
    }

    const { adminAuth, adminDb: db } = await getAdminServices();
    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch {
      return NextResponse.json({ error: "Phiên đăng nhập đã hết hạn." }, { status: 401 });
    }
    if (!decoded.email_verified) {
      return NextResponse.json(
        { error: "Bạn cần xác minh địa chỉ email trước khi liên kết hoặc đổi SĐT." },
        { status: 403 }
      );
    }

    const email = String(decoded.email || "").trim().toLowerCase();
    const body = await req.json();
    const phone = normalizePhone(body?.phone);
    const otp = String(body?.otp || "").trim();
    const token = String(body?.token || "").trim();
    const mode = body?.mode === "change" ? "change" : "link";

    if (!email || !phone || !/^\d{6}$/.test(otp)) {
      return NextResponse.json(
        { error: "Vui lòng nhập đầy đủ mã OTP gồm 6 chữ số." },
        { status: 400 }
      );
    }

    // 2. Xác thực OTP (ưu tiên Upstash Redis single-use, tối đa 5 lần sai; fallback HMAC)
    let otpValid = false;
    const redis = getRedis();
    if (redis) {
      try {
        const key = `aurora:otp:${decoded.uid}`;
        const raw = await redis.get<string | { otp: string; phone: string; mode: string; attempts: number }>(key);
        if (raw) {
          const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
          if (Number(parsed.attempts || 0) >= 5) {
            await redis.del(key);
            return NextResponse.json(
              { error: "Bạn đã nhập sai OTP quá 5 lần. Vui lòng gửi lại mã mới." },
              { status: 429 }
            );
          }
          if (parsed.phone === phone && String(parsed.otp) === otp) {
            otpValid = true;
            await redis.del(key);
          } else {
            await redis.set(
              key,
              JSON.stringify({ ...parsed, attempts: Number(parsed.attempts || 0) + 1 }),
              { ex: 600 }
            );
            return NextResponse.json(
              { error: "Mã OTP không chính xác. Vui lòng kiểm tra lại hộp thư." },
              { status: 400 }
            );
          }
        }
      } catch (rErr) {
        console.warn("Redis OTP verify fallback:", rErr);
      }
    }

    if (!otpValid && token) {
      const decodedTok = Buffer.from(token, "base64url").toString("utf8");
      const [expStr, sig] = decodedTok.split(".");
      const expiresAt = Number(expStr);
      if (!expiresAt || !sig || Date.now() > expiresAt) {
        return NextResponse.json(
          { error: "Mã OTP đã hết hạn (quá 10 phút). Vui lòng gửi lại mã mới." },
          { status: 400 }
        );
      }
      const expectedSig = signPayload(`${decoded.uid}|${email}|${phone}|${otp}|${expiresAt}|${mode}`);
      const sigBuf = Buffer.from(sig, "utf8");
      const expBuf = Buffer.from(expectedSig, "utf8");
      otpValid = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
    }

    if (!otpValid) {
      return NextResponse.json(
        { error: "Mã OTP không chính xác hoặc đã hết hạn." },
        { status: 400 }
      );
    }

    // 3. Kiểm tra lại giới hạn đổi 1 lần & chống trùng SĐT trước khi ghi
    const userRef = db.collection("users").doc(decoded.uid);
    const userSnap = await userRef.get();
    const uData = userSnap.exists ? userSnap.data() || {} : {};
    const existingPhone = typeof uData.linked_phone === "string" ? normalizePhone(uData.linked_phone) : "";
    const changeCount = Number(uData.phone_change_count || 0);
    const isChange = Boolean(existingPhone);

    if (isChange && changeCount >= 1) {
      return NextResponse.json(
        {
          error:
            "Bạn đã dùng hết 1 lượt tự đổi SĐT. Lần tiếp theo vui lòng tới cửa hàng Aurora để nhân viên hỗ trợ.",
        },
        { status: 403 }
      );
    }

    const dupSnap = await db
      .collection("users")
      .where("linked_phone", "==", phone)
      .limit(2)
      .get();
    if (dupSnap.docs.some((d) => d.id !== decoded.uid)) {
      return NextResponse.json(
        { error: "Số điện thoại này đã được liên kết với một tài khoản khác." },
        { status: 409 }
      );
    }

    const existingCustCheck = await db.collection("customers").doc(phone).get();
    if (existingCustCheck.exists) {
      const cData = existingCustCheck.data() || {};
      const cEmail = String(cData.linked_email || "").trim().toLowerCase();
      const cUid = String(cData.linked_uid || "").trim();
      if ((cUid && cUid !== decoded.uid) || (cEmail && cEmail !== email)) {
        return NextResponse.json(
          { error: `Số điện thoại ${phone} đã được liên kết với một email khác. Không thể liên kết đè.` },
          { status: 409 }
        );
      }
    }

    // 4. Đồng bộ đầy đủ hồ sơ customers/{phone} (tạo mới nếu khách chưa từng mua tại quầy)
    // Nếu có hồ sơ cũ (auto-ID) cùng SĐT thì hợp nhất sang doc ID chuẩn customers/{phone} để không tạo 2 dòng trùng
    let points = typeof uData.points_balance === "number" ? uData.points_balance : 0;
    const custRef = db.collection("customers").doc(phone);
    const custSnap = await custRef.get();
    let legacyDocToMerge: FirebaseFirestore.QueryDocumentSnapshot | null = null;
    if (!custSnap.exists) {
      const legacySnap = await db.collection("customers").where("phone", "==", phone).limit(1).get();
      if (!legacySnap.empty && legacySnap.docs[0].id !== phone) {
        legacyDocToMerge = legacySnap.docs[0];
      }
    }
    const emailPrefix = email.includes("@") ? email.split("@")[0] : "";
    const authName = String(decoded.name || "").trim();
    const docName = String(uData.displayName || "").trim();
    const displayName =
      authName && authName.toLowerCase() !== emailPrefix
        ? authName
        : docName && docName.toLowerCase() !== emailPrefix
        ? docName
        : authName || docName || emailPrefix || "Khách hàng";
    if (custSnap.exists || legacyDocToMerge) {
      const cData = (custSnap.exists ? custSnap.data() : legacyDocToMerge?.data()) || {};
      if (typeof cData.points === "number") points = cData.points;
      else if (typeof cData.points_balance === "number") points = cData.points_balance;
      const custPatch: Record<string, unknown> = {
        ...(legacyDocToMerge ? cData : {}),
        phone,
        linked_uid: decoded.uid,
        linked_email: email,
        updated_at: FieldValue.serverTimestamp(),
      };
      if (!cData.name) custPatch.name = displayName;
      if (!cData.created_at) custPatch.created_at = FieldValue.serverTimestamp();
      if (typeof uData.birthday === "string" && uData.birthday && !cData.birthday) {
        custPatch.birthday = uData.birthday;
      }
      await custRef.set(custPatch, { merge: true });
      if (legacyDocToMerge) {
        await legacyDocToMerge.ref.delete().catch(() => {});
      }
    } else {
      await custRef.set(
        {
          name: displayName,
          phone,
          linked_uid: decoded.uid,
          linked_email: email,
          birthday: typeof uData.birthday === "string" ? uData.birthday : "",
          points: 0,
          total_spend: 0,
          tier: "member",
          created_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }

    // 4b. Gỡ liên kết email/uid khỏi hồ sơ customers/{existingPhone} cũ (giữ nguyên điểm & lịch sử SĐT cũ)
    if (isChange && existingPhone && existingPhone !== phone) {
      try {
        const oldCustRef = db.collection("customers").doc(existingPhone);
        const oldCustSnap = await oldCustRef.get();
        if (oldCustSnap.exists) {
          const oldData = oldCustSnap.data() || {};
          const oldUid = String(oldData.linked_uid || "");
          const oldEmail = String(oldData.linked_email || "").trim().toLowerCase();
          if (oldUid === decoded.uid || oldEmail === email) {
            await oldCustRef.set(
              {
                linked_uid: FieldValue.delete(),
                linked_email: FieldValue.delete(),
                updated_at: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );
          }
        }
      } catch (unlinkErr) {
        console.warn("[verify-email-otp] Failed to unlink old customer phone:", unlinkErr);
      }
    }

    // 5. Tự động liên kết / đổi SĐT ngay lập tức (không cần Admin duyệt)
    const patch: Record<string, unknown> = {
      linked_phone: phone,
      points_balance: points,
      linked_phone_verified_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    };
    if (isChange) {
      patch.previous_linked_phone = existingPhone;
      patch.phone_change_count = changeCount + 1;
      patch.phone_changed_at = FieldValue.serverTimestamp();
    }
    await userRef.set(patch, { merge: true });

    await db.collection("audit_logs").add({
      action: isChange ? "PHONE_CHANGE" : "PHONE_LINK",
      category: "SYSTEM",
      details: isChange
        ? `Khách tự đổi SĐT liên kết: ${existingPhone} → ${phone} (${email})`
        : `Khách tự liên kết SĐT: ${phone} (${email})`,
      actor_name: String(decoded.name || email),
      actor_username: email,
      actor_role: "customer",
      platform: "web2",
      metadata: {
        status: "verified",
        ...(isChange ? { reason: "Đổi SĐT lần 1/1 qua OTP Email" } : {}),
      },
      created_at: FieldValue.serverTimestamp(),
      timestamp_ms: Date.now(),
    });

    return NextResponse.json({
      ok: true,
      verified: true,
      linkedPhone: phone,
      points,
      changed: isChange,
      phoneChangeCount: isChange ? changeCount + 1 : changeCount,
    });
  } catch (err) {
    console.error("verify-email-otp error:", err);
    return NextResponse.json({ error: "Lỗi xác thực mã OTP." }, { status: 500 });
  }
}
