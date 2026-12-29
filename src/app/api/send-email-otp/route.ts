import crypto from "crypto";
import nodemailer from "nodemailer";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { normalizePhone } from "@/lib/format";
import { getClientIp, getRateLimiter, getRedis } from "@/lib/redis";
import { findActiveStaffByPhone } from "@/lib/staff-privilege";
import { hashOtpCode } from "@/lib/otp-crypto";
import { escapeHtml } from "@/lib/merch-loyalty";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function buildOtpHtml(phone: string, otp: string, isChange: boolean): string {
  const actionLabel = isChange ? "đổi số điện thoại liên kết sang" : "liên kết số điện thoại";
  return `
    <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;background:#f6f4ef;border-radius:16px;color:#16211c;">
      <h2 style="margin:0 0 8px;">Aurora Coffee &amp; Lounge</h2>
      <p style="font-size:14px;color:#5e625c;">Bạn vừa yêu cầu ${actionLabel} <strong>${escapeHtml(phone)}</strong> cho tài khoản thành viên Aurora.</p>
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

    // Check duplicate linked_phone in users
    const dupSnap = await db
      .collection("users")
      .where("linked_phone", "==", phone)
      .limit(2)
      .get();
    if (dupSnap.docs.some((d) => d.id !== decoded.uid)) {
      return NextResponse.json(
        { error: "Số điện thoại này đã được liên kết với một tài khoản khác. Vui lòng tới quầy để được hỗ trợ." },
        { status: 409 }
      );
    }

    // SECURITY: Prevent stealing a Staff member's phone (-20% discount) via unrelated email OTP
    const staffMatch = await findActiveStaffByPhone(db, phone);
    if (staffMatch) {
      const staffEmail = String(staffMatch.email || "").trim().toLowerCase();
      if (!staffEmail || staffEmail !== email) {
        return NextResponse.json(
          {
            error:
              "SĐT này thuộc tài khoản nhân viên Aurora. Vui lòng dùng đúng email nhân viên đã đăng ký hoặc liên hệ Admin để xác nhận liên kết.",
          },
          { status: 403 }
        );
      }
    }

    // Check existing customer doc (by doc ID or legacy phone query)
    let custDoc = await db.collection("customers").doc(phone).get();
    if (!custDoc.exists) {
      const legacySnap = await db.collection("customers").where("phone", "==", phone).limit(1).get();
      if (!legacySnap.empty) custDoc = legacySnap.docs[0];
    }
    if (custDoc.exists) {
      const cData = custDoc.data() || {};
      const cEmail = String(cData.linked_email || "").trim().toLowerCase();
      const cUid = String(cData.linked_uid || "").trim();
      if ((cUid && cUid !== decoded.uid) || (cEmail && cEmail !== email)) {
        const masked = cEmail.includes("@")
          ? `${cEmail.slice(0, Math.min(2, cEmail.indexOf("@")))}***@${cEmail.split("@")[1]}`
          : "tài khoản khác";
        return NextResponse.json(
          {
            error: `Số điện thoại ${phone} đã được liên kết với email ${masked}. Không thể liên kết đè sang tài khoản này.`,
          },
          { status: 409 }
        );
      }

      // SECURITY: Offline POS customer with existing points/spend cannot be self-claimed via arbitrary email OTP.
      // Create a 6-digit phone_link_requests record for 1-click Admin/cashier approval at the store.
      const existingPoints = Number(cData.points ?? cData.points_balance ?? 0);
      const existingSpend = Number(cData.total_spend ?? cData.totalSpend ?? 0);
      if (!cUid && !cEmail && !staffMatch && (existingPoints > 0 || existingSpend > 0)) {
        const pendingSnap = await db
          .collection("phone_link_requests")
          .where("uid", "==", decoded.uid)
          .where("status", "==", "pending_link")
          .limit(1)
          .get();
        let verificationCode = "";
        if (!pendingSnap.empty && normalizePhone(pendingSnap.docs[0].data()?.phone) === phone) {
          verificationCode = String(pendingSnap.docs[0].data()?.verification_code || "");
        } else {
          verificationCode = String(crypto.randomInt(100000, 1000000));
          const reqName = String(decoded.name || uData.displayName || email);
          await db.collection("phone_link_requests").add({
            uid: decoded.uid,
            email,
            name: reqName,
            user_name: reqName,
            phone,
            verification_code: verificationCode,
            email_otp_verified: false,
            status: "pending_link",
            created_at: FieldValue.serverTimestamp(),
            updated_at: FieldValue.serverTimestamp(),
          });
        }
        return NextResponse.json(
          {
            requiresStaffApproval: true,
            verificationCode,
            error: `SĐT ${phone} đã có điểm/lịch sử tích lũy tại quầy. Để bảo vệ tài khoản, hệ thống đã tạo mã xác nhận ${verificationCode} — vui lòng đưa mã này cho nhân viên/Admin duyệt tại quán.`,
          },
          { status: 409 }
        );
      }
    }

    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS?.replace(/\s+/g, "");
    if (!smtpUser || !smtpPass) {
      return NextResponse.json(
        { configured: false, error: "Chưa cấu hình SMTP_USER / SMTP_PASS trên Vercel." },
        { status: 503 }
      );
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const expiresAt = Date.now() + 10 * 60 * 1000;
    const isChange = Boolean(existingPhone && mode === "change");
    const otpHash = hashOtpCode(otp, `${decoded.uid}|${phone}|${isChange ? "change" : "link"}`);

    // Authoritative OTP storage: Redis if configured, otherwise Firestore `email_otps/{uid}` (single-use + max 5 attempts)
    const redis = getRedis();
    if (redis) {
      await redis.set(
        `aurora:otp:${decoded.uid}`,
        JSON.stringify({ otpHash, phone, mode: isChange ? "change" : "link", attempts: 0, expiresAt }),
        { ex: 600 }
      );
    } else {
      await db.collection("email_otps").doc(decoded.uid).set({
        otp_hash: otpHash,
        phone,
        mode: isChange ? "change" : "link",
        attempts: 0,
        expires_at_ms: expiresAt,
        used: false,
        updated_at: FieldValue.serverTimestamp(),
      });
    }

    const subject = isChange
      ? `Mã OTP đổi SĐT liên kết: ${otp}`
      : `Mã OTP xác thực liên kết SĐT: ${otp}`;
    const html = buildOtpHtml(phone, otp, isChange);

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

    return NextResponse.json({
      ok: true,
      token: redis ? "redis" : "firestore",
      expiresAt,
      channel: "smtp",
    });
  } catch (err) {
    console.error("send-email-otp error:", err);
    return NextResponse.json(
      { error: "Lỗi gửi email OTP. Hãy kiểm tra lại SMTP_USER / SMTP_PASS." },
      { status: 500 }
    );
  }
}
