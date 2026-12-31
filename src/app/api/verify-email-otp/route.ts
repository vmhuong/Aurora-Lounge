import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { normalizePhone } from "@/lib/format";
import { getClientIp, getRateLimiter, getRedis } from "@/lib/redis";
import { hashOtpCode, safeEqualString } from "@/lib/otp-crypto";
import { findActiveStaffByPhone } from "@/lib/staff-privilege";
import { resolveCustomerInTransaction } from "@/lib/customer-lookup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function POST(req: Request) {
  try {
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

    // Strict rate limit against OTP brute-force
    const rl = getRateLimiter("verify-email-otp", 8, "10 m");
    if (rl) {
      const { success } = await rl.limit(`${decoded.uid}:${getClientIp(req)}`);
      if (!success) {
        return NextResponse.json(
          { error: "Bạn đã thử xác thực OTP quá nhiều lần. Vui lòng đợi 10 phút." },
          { status: 429 }
        );
      }
    }

    const email = String(decoded.email || "").trim().toLowerCase();
    const body = await req.json();
    const phone = normalizePhone(body?.phone);
    const otp = String(body?.otp || "").trim();

    if (!email || !phone || !/^\d{6}$/.test(otp)) {
      return NextResponse.json(
        { error: "Vui lòng nhập đầy đủ mã OTP gồm 6 chữ số." },
        { status: 400 }
      );
    }

    // 1. Authoritative OTP verification (NO stateless HMAC fallthrough after Redis delete!)
    const redis = getRedis();
    if (redis) {
      const key = `aurora:otp:${decoded.uid}`;
      const attemptKey = `aurora:otp:att:${decoded.uid}`;
      const raw = await redis.get<
        string | { otpHash?: string; otp?: string; phone: string; mode: string; attempts?: number; expiresAt?: number }
      >(key);
      if (!raw) {
        return NextResponse.json(
          { error: "Mã OTP đã hết hạn hoặc đã sử dụng. Vui lòng gửi lại mã mới." },
          { status: 400 }
        );
      }
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (parsed.expiresAt && Date.now() > Number(parsed.expiresAt)) {
        await Promise.all([redis.del(key), redis.del(attemptKey)]);
        return NextResponse.json(
          { error: "Mã OTP đã hết hạn. Vui lòng gửi lại mã mới." },
          { status: 400 }
        );
      }
      const expectedHash = hashOtpCode(otp, `${decoded.uid}|${phone}|${parsed.mode || "link"}`);
      const valid =
        parsed.phone === phone &&
        (parsed.otpHash
          ? safeEqualString(String(parsed.otpHash), expectedHash)
          : safeEqualString(String(parsed.otp || ""), otp));
      if (!valid) {
        const attempts = await redis.incr(attemptKey);
        if (attempts === 1) {
          await redis.expire(attemptKey, 600);
        }
        if (attempts >= 5) {
          await Promise.all([redis.del(key), redis.del(attemptKey)]);
          return NextResponse.json(
            { error: "Bạn đã nhập sai OTP quá 5 lần. Vui lòng gửi lại mã mới." },
            { status: 429 }
          );
        }
        return NextResponse.json(
          { error: "Mã OTP không chính xác. Vui lòng kiểm tra lại hộp thư." },
          { status: 400 }
        );
      }
      await Promise.all([redis.del(key), redis.del(attemptKey)]);
    } else {
      const otpRef = db.collection("email_otps").doc(decoded.uid);
      const otpTx = await db.runTransaction(async (tx) => {
        const snap = await tx.get(otpRef);
        if (!snap.exists) {
          return { status: 400, error: "Mã OTP đã hết hạn hoặc chưa được gửi. Vui lòng gửi lại mã mới." };
        }
        const d = snap.data() || {};
        if (d.used === true || Date.now() > Number(d.expires_at_ms || 0)) {
          tx.delete(otpRef);
          return { status: 400, error: "Mã OTP đã hết hạn hoặc đã sử dụng. Vui lòng gửi lại mã mới." };
        }
        const attempts = Number(d.attempts || 0);
        if (attempts >= 5) {
          tx.delete(otpRef);
          return { status: 429, error: "Bạn đã nhập sai OTP quá 5 lần. Vui lòng gửi lại mã mới." };
        }
        const expectedHash = hashOtpCode(otp, `${decoded.uid}|${phone}|${String(d.mode || "link")}`);
        const valid =
          d.phone === phone && safeEqualString(String(d.otp_hash || ""), expectedHash);
        if (!valid) {
          tx.update(otpRef, { attempts: attempts + 1, updated_at: FieldValue.serverTimestamp() });
          return { status: 400, error: "Mã OTP không chính xác. Vui lòng kiểm tra lại hộp thư." };
        }
        tx.delete(otpRef);
        return { status: 200, error: "" };
      });
      if (otpTx.status !== 200) {
        return NextResponse.json({ error: otpTx.error }, { status: otpTx.status });
      }
    }

    // 2. Re-check Staff ownership protection before entering transaction
    const staffMatch = await findActiveStaffByPhone(db, phone);
    if (staffMatch) {
      const staffEmail = String(staffMatch.email || "").trim().toLowerCase();
      if (!staffEmail || staffEmail !== email) {
        return NextResponse.json(
          {
            error:
              "SĐT này thuộc tài khoản nhân viên Aurora. Vui lòng dùng đúng email nhân viên đã đăng ký hoặc liên hệ Admin.",
          },
          { status: 403 }
        );
      }
    }

    // 3. Look up any legacy auto-ID customer doc with same phone before transaction
    const legacySnap = await db
      .collection("customers")
      .where("phone", "==", phone)
      .limit(2)
      .get();
    const legacyDoc = legacySnap.docs.find((d) => d.id !== phone) || null;

    // 4. Duplicate check on users.linked_phone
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

    // 5. Atomic transaction: enforce 1-time change limit, phone_locks uniqueness, customer sync, and unlink old phone
    const userRef = db.collection("users").doc(decoded.uid);
    const custRef = db.collection("customers").doc(phone);
    const phoneLockRef = db.collection("phone_locks").doc(phone);

    let result = {
      points: 0,
      isChange: false,
      phoneChangeCount: 0,
      existingPhone: "",
    };

    await db.runTransaction(async (tx) => {
      const [userSnap, custSnap, lockSnap, legacyFresh] = await Promise.all([
        tx.get(userRef),
        tx.get(custRef),
        tx.get(phoneLockRef),
        legacyDoc ? tx.get(legacyDoc.ref) : Promise.resolve(null),
      ]);

      const uData = userSnap.exists ? userSnap.data() || {} : {};
      const existingPhone =
        typeof uData.linked_phone === "string" ? normalizePhone(uData.linked_phone) : "";
      const changeCount = Number(uData.phone_change_count || 0);
      const isChange = Boolean(existingPhone);

      if (isChange && changeCount >= 1) {
        throw new HttpError(
          403,
          "Bạn đã dùng hết 1 lượt tự đổi SĐT. Lần tiếp theo vui lòng tới cửa hàng Aurora để nhân viên hỗ trợ."
        );
      }

      if (lockSnap.exists && String(lockSnap.data()?.uid || "") !== decoded.uid) {
        throw new HttpError(409, "Số điện thoại này đã được liên kết với một tài khoản khác.");
      }

      const oldLockRef =
        isChange && existingPhone && existingPhone !== phone
          ? db.collection("phone_locks").doc(existingPhone)
          : null;
      const [oldResolved, oldLockSnap] = await Promise.all([
        isChange && existingPhone && existingPhone !== phone
          ? resolveCustomerInTransaction(db, tx, existingPhone)
          : Promise.resolve(null),
        oldLockRef ? tx.get(oldLockRef) : Promise.resolve(null),
      ]);
      const oldCustRef = oldResolved ? oldResolved.ref : null;
      const oldCustSnap = oldResolved ? oldResolved.snap : null;

      const activeCustSnap = custSnap.exists ? custSnap : legacyFresh && legacyFresh.exists ? legacyFresh : null;
      const oldData = oldCustSnap && oldCustSnap.exists ? oldCustSnap.data() || {} : null;
      const oldBelongsToUser = Boolean(
        oldData &&
          (String(oldData.linked_uid || "") === decoded.uid ||
            String(oldData.linked_email || "").trim().toLowerCase() === email)
      );
      const transferOldPts =
        isChange && oldBelongsToUser && oldData
          ? Math.max(0, Number(oldData.points ?? oldData.points_balance ?? 0))
          : 0;
      const transferOldSpend =
        isChange && oldBelongsToUser && oldData
          ? Math.max(0, Number(oldData.total_spend ?? oldData.totalSpend ?? 0))
          : 0;

      // Authoritative balance: transfer from old phone atomically instead of duplicating uData.points_balance!
      let points = isChange ? transferOldPts : Number(uData.points_balance || 0);
      let newSpend = isChange ? transferOldSpend : Number(uData.unlinked_spend || 0);

      if (activeCustSnap) {
        const cData = activeCustSnap.data() || {};
        const cEmail = String(cData.linked_email || "").trim().toLowerCase();
        const cUid = String(cData.linked_uid || "").trim();
        if ((cUid && cUid !== decoded.uid) || (cEmail && cEmail !== email)) {
          throw new HttpError(
            409,
            `Số điện thoại ${phone} đã được liên kết với một email khác. Không thể liên kết đè.`
          );
        }
        const existingPts = Math.max(0, Number(cData.points ?? cData.points_balance ?? 0));
        const existingSpend = Math.max(0, Number(cData.total_spend ?? cData.totalSpend ?? 0));
        if (!cUid && !cEmail && !staffMatch && (existingPts > 0 || existingSpend > 0)) {
          throw new HttpError(
            409,
            "SĐT này đã có điểm tích lũy tại quầy. Vui lòng tạo yêu cầu để Admin duyệt tại cửa hàng."
          );
        }
        points = existingPts + transferOldPts;
        newSpend = existingSpend + transferOldSpend;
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

      if (activeCustSnap) {
        const cData = activeCustSnap.data() || {};
        const isMergingLegacy = !custSnap.exists && Boolean(legacyFresh && legacyFresh.exists);
        const custPatch: Record<string, unknown> = {
          ...(isMergingLegacy ? cData : {}),
          phone,
          linked_uid: decoded.uid,
          linked_email: email,
          points,
          total_spend: newSpend,
          updated_at: FieldValue.serverTimestamp(),
        };
        if (!cData.name) custPatch.name = displayName;
        if (!cData.created_at) custPatch.created_at = FieldValue.serverTimestamp();
        if (typeof uData.birthday === "string" && uData.birthday && !cData.birthday) {
          custPatch.birthday = uData.birthday;
        }
        tx.set(custRef, custPatch, { merge: true });
        if (isMergingLegacy && legacyFresh) {
          tx.delete(legacyFresh.ref);
        }
      } else {
        tx.set(
          custRef,
          {
            name: displayName,
            phone,
            linked_uid: decoded.uid,
            linked_email: email,
            birthday: typeof uData.birthday === "string" ? uData.birthday : "",
            points,
            total_spend: newSpend,
            tier: newSpend >= 15_000_000 ? "diamond" : newSpend >= 5_000_000 ? "gold" : newSpend >= 2_000_000 ? "silver" : "member",
            created_at: FieldValue.serverTimestamp(),
            updated_at: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }

      // Unlink previous customer phone AND zero out transferred balance to prevent 2× duplication!
      if (oldCustRef && oldCustSnap && oldCustSnap.exists && oldBelongsToUser) {
        tx.set(
          oldCustRef,
          {
            linked_uid: FieldValue.delete(),
            linked_email: FieldValue.delete(),
            points: 0,
            points_balance: 0,
            total_spend: 0,
            updated_at: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        if (transferOldPts > 0 || transferOldSpend > 0) {
          tx.set(db.collection("loyalty_transactions").doc(), {
            customer_phone: existingPhone,
            type: "phone_transfer_out",
            points_change: -transferOldPts,
            amount: transferOldSpend,
            note: `Chuyển điểm sang SĐT mới ${phone} (${email})`,
            created_at: FieldValue.serverTimestamp(),
          });
          tx.set(db.collection("loyalty_transactions").doc(), {
            customer_phone: phone,
            type: "phone_transfer_in",
            points_change: transferOldPts,
            amount: transferOldSpend,
            note: `Nhận điểm chuyển từ SĐT cũ ${existingPhone} (${email})`,
            created_at: FieldValue.serverTimestamp(),
          });
        }
      }
      if (oldLockRef && oldLockSnap && oldLockSnap.exists && String(oldLockSnap.data()?.uid || "") === decoded.uid) {
        tx.delete(oldLockRef);
      }

      tx.set(phoneLockRef, {
        uid: decoded.uid,
        email,
        updated_at: FieldValue.serverTimestamp(),
      });

      const userPatch: Record<string, unknown> = {
        linked_phone: phone,
        points_balance: points,
        linked_phone_verified_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      };
      if (isChange) {
        userPatch.previous_linked_phone = existingPhone;
        userPatch.phone_change_count = changeCount + 1;
        userPatch.phone_changed_at = FieldValue.serverTimestamp();
      } else {
        // Prevent double-counting pre-link spend if phone is later unlinked & re-linked
        userPatch.unlinked_spend = 0;
      }
      tx.set(userRef, userPatch, { merge: true });

      tx.set(db.collection("audit_logs").doc(), {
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

      result = {
        points,
        isChange,
        phoneChangeCount: isChange ? changeCount + 1 : changeCount,
        existingPhone,
      };
    });

    return NextResponse.json({
      ok: true,
      verified: true,
      linkedPhone: phone,
      points: result.points,
      changed: result.isChange,
      phoneChangeCount: result.phoneChangeCount,
    });
  } catch (err) {
    if (err instanceof HttpError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("verify-email-otp error:", err);
    return NextResponse.json({ error: "Lỗi xác thực mã OTP." }, { status: 500 });
  }
}
