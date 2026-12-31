import crypto from "crypto";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { normalizePhone } from "@/lib/format";
import { getTierAndRate } from "@/lib/merch-loyalty";
import { findActiveStaffByPhone } from "@/lib/staff-privilege";
import { getClientIp, getRateLimiter } from "@/lib/redis";
import { safeEqualString } from "@/lib/otp-crypto";
import { getAndVerifyStaffSecret } from "@/lib/staff-secret";
import { normalizePosTableCode, verifyTableQrToken } from "@/lib/table-secrets";
import { resolveCustomerDocRef } from "@/lib/customer-lookup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_ORIGINS = new Set([
  "https://qr-ordering-system-1b7d4.web.app",
  "https://qr-ordering-system-1b7d4.firebaseapp.com",
  "https://aurora-lounge.vercel.app",
]);

function isAllowedLocalOrigin(origin: string | null): boolean {
  if (process.env.NODE_ENV === "production") return false;
  return Boolean(origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin));
}

function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
  if (origin && (ALLOWED_ORIGINS.has(origin) || isAllowedLocalOrigin(origin))) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function maskCustomerName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return fullName;
  const last = parts[parts.length - 1];
  return `${parts[0]} ${parts.slice(1, -1).map((p) => `${p[0]}.`).join(" ")} ${last}`.replace(/\s+/g, " ");
}

function maskPhone(phone: string): string {
  const p = String(phone || "").replace(/\s+/g, "");
  if (p.length < 7) return p || "---";
  return `${p.slice(0, 4)}***${p.slice(-3)}`;
}

export async function OPTIONS(req: Request) {
  return new NextResponse(null, {
    status: 204,
    headers: corsHeaders(req.headers.get("origin")),
  });
}

export async function POST(req: Request) {
  const headers = corsHeaders(req.headers.get("origin"));
  try {
    const ip = getClientIp(req);
    const rl = getRateLimiter("pos-attach-member", 20, "10 m");
    const { success } = await rl.limit(ip);
    if (!success) {
      return NextResponse.json(
        { error: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút." },
        { status: 429, headers }
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action || "").trim().toLowerCase();
    const cleanTable = normalizePosTableCode(body.tableId);
    const qrToken = String(body.qrToken || body.token || "").trim();
    const providedSessionSecret = String(body.sessionSecret || "").trim();

    if (!cleanTable) {
      return NextResponse.json({ error: "Thiếu thông tin bàn." }, { status: 400, headers });
    }

    const { adminAuth, adminDb: db } = await getAdminServices();

    // Check optional Bearer token (Staff or authenticated Web 2 Member)
    const authHeader = req.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    let isVerifiedStaffCaller = false;
    if (idToken) {
      try {
        const decoded = await adminAuth.verifyIdToken(idToken);
        isVerifiedStaffCaller =
          decoded.staff === true || decoded.manager === true || decoded.admin === true;
      } catch {}
    }

    const tableRef = db.collection("tables").doc(cleanTable);
    const sessionRef = db.collection("table_sessions").doc(cleanTable);
    const [tableSnap, sessionSnap] = await Promise.all([tableRef.get(), sessionRef.get()]);
    if (!tableSnap.exists) {
      return NextResponse.json({ error: "Không tìm thấy thông tin bàn." }, { status: 404, headers });
    }

    // Fail-closed QR token check (bypassed only by verified staff caller)
    if (!isVerifiedStaffCaller) {
      const ok = await verifyTableQrToken(db, cleanTable, qrToken);
      if (!ok) {
        return NextResponse.json(
          { error: "Phiên QR bàn không hợp lệ. Vui lòng quét lại mã QR trên bàn." },
          { status: 403, headers }
        );
      }
    }

    const sData = sessionSnap.exists ? sessionSnap.data() || {} : {};
    const storedSecret = typeof sData.session_secret === "string" ? sData.session_secret : "";
    const isSessionOwner = Boolean(
      providedSessionSecret && storedSecret && safeEqualString(providedSessionSecret, storedSecret)
    );

    // Action: STATUS (return fresh live points ONLY to verified staff or matching sessionSecret owner)
    if (action === "status") {
      if (!isVerifiedStaffCaller && !isSessionOwner) {
        return NextResponse.json({ ok: true, member: null }, { headers });
      }
      const ac = (sData.attached_customer as Record<string, unknown> | undefined) || null;
      if (!ac) {
        return NextResponse.json({ ok: true, member: null }, { headers });
      }
      const isStaff = ac.is_staff === true || String(ac.tier || "").toLowerCase() === "staff";
      let freshPoints = isStaff ? 0 : Math.max(0, Number(ac.points ?? ac.points_balance ?? 0));
      let freshTierLabel = String(ac.role_label || ac.tierLabel || "");
      if (!isStaff && ac.phone) {
        const resolvedCust = await resolveCustomerDocRef(db, String(ac.phone));
        const cSnap = resolvedCust?.snap || null;
        if (cSnap && cSnap.exists) {
          const cd = cSnap.data() || {};
          freshPoints = Math.max(0, Number(cd.points ?? cd.points_balance ?? 0));
          freshTierLabel = getTierAndRate(Math.max(0, Number(cd.total_spend ?? cd.totalSpend ?? 0))).label;
        }
      }
      return NextResponse.json(
        {
          ok: true,
          member: {
            name: String(ac.name || (isStaff ? "Nhân viên Aurora" : "Thành viên")),
            phone: maskPhone(String(ac.phone || "")),
            tier: String(ac.tier || (isStaff ? "staff" : "member")),
            tierLabel: freshTierLabel,
            roleLabel: String(ac.role_label || ""),
            is_staff: isStaff,
            points: freshPoints,
          },
        },
        { headers }
      );
    }

    // Action: DETACH (restricted to verified Staff OR exact device holding sessionSecret!)
    if (action === "detach") {
      if (!isVerifiedStaffCaller && !isSessionOwner) {
        return NextResponse.json(
          { error: "Chỉ thiết bị đã gắn thẻ hoặc nhân viên mới có quyền gỡ thẻ khỏi bàn." },
          { status: 403, headers }
        );
      }

      const batch = db.batch();
      batch.set(
        tableRef,
        {
          attached_customer: null,
          use_points: false,
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      if (sessionSnap.exists) {
        batch.delete(sessionRef);
      }
      await batch.commit();
      return NextResponse.json({ ok: true, detached: true }, { headers });
    }

    // Default Action: ATTACH
    const phone = normalizePhone(String(body.phone || ""));
    const staffPin = String(body.staffPin || "").trim();

    if (phone.length < 9 || phone.length > 12) {
      return NextResponse.json(
        { error: "Vui lòng nhập số điện thoại hợp lệ (9–12 chữ số)." },
        { status: 400, headers }
      );
    }

    // Require at least 1 active order on the table before QR guests can attach a member
    if (!isVerifiedStaffCaller) {
      const tableVariants = Array.from(
        new Set([
          cleanTable,
          `Table ${cleanTable}`,
          `table_${cleanTable}`,
          `Bàn ${cleanTable}`,
          `Ban ${cleanTable}`,
        ])
      );
      const ordersSnap = await db
        .collection("orders")
        .where("table_id", "in", tableVariants)
        .get();
      const activeStatuses = new Set(["pending", "cooking", "done", "ready", "served"]);
      const hasActiveOrder = ordersSnap.docs.some((d) =>
        activeStatuses.has(String(d.data()?.status || "").trim().toLowerCase())
      );
      if (!hasActiveOrder) {
        return NextResponse.json(
          { error: "Vui lòng gọi ít nhất 1 món trước khi gắn thẻ thành viên." },
          { status: 400, headers }
        );
      }
    }

    const tData = tableSnap.data() || {};
    const existingPrivate = (sData.attached_customer as Record<string, unknown> | undefined) || null;
    const existingPublic = (tData.attached_customer as Record<string, unknown> | undefined) || null;
    const existingPhone = existingPrivate
      ? normalizePhone(String(existingPrivate.phone || ""))
      : existingPublic
      ? normalizePhone(String(existingPublic.phone || ""))
      : "";
    if (!isVerifiedStaffCaller && existingPhone && existingPhone !== phone) {
      return NextResponse.json(
        {
          error:
            "Bàn này đã được gắn tài khoản thành viên khác. Vui lòng nhờ nhân viên hỗ trợ nếu cần đổi tài khoản.",
        },
        { status: 409, headers }
      );
    }

    // 1. Active Staff privilege (-20%): MUST verify staff Bearer token OR matching staff PIN!
    const activeStaff = await findActiveStaffByPhone(db, phone);
    if (activeStaff) {
      if (!isVerifiedStaffCaller) {
        if (!staffPin) {
          return NextResponse.json(
            {
              requiresStaffPin: true,
              error:
                "SĐT này thuộc tài khoản nhân viên Aurora (-20%). Vui lòng nhập mã PIN nhân viên để xác thực.",
            },
            { status: 401, headers }
          );
        }
        const pinRl = getRateLimiter("pos-staff-pin", 5, "10 m");
        const { success: pinOk } = await pinRl.limit(`${ip}:${phone}`);
        if (!pinOk) {
          return NextResponse.json(
            { error: "Bạn nhập sai mã PIN quá nhiều lần. Vui lòng đợi 10 phút." },
            { status: 429, headers }
          );
        }
        const staffDoc = await db.collection("staff").doc(activeStaff.id).get();
        const sd = staffDoc.exists ? staffDoc.data() || {} : {};
        const verified = await getAndVerifyStaffSecret(db, activeStaff.id, sd, staffPin);
        if (!verified) {
          return NextResponse.json(
            { requiresStaffPin: true, error: "Mã PIN nhân viên không chính xác." },
            { status: 401, headers }
          );
        }
      }

      const sessionSecret = crypto.randomBytes(24).toString("base64url");
      const fullStaffObj = {
        id: activeStaff.id,
        name: activeStaff.name,
        phone: activeStaff.phone,
        role: activeStaff.role,
        role_label: activeStaff.roleLabel,
        is_staff: true,
        staff_discount_rate: activeStaff.discountRate,
        tier: "staff",
        points: 0,
        total_spend: 0,
      };
      const publicStub = {
        id: activeStaff.id,
        name: maskCustomerName(activeStaff.name),
        phone_masked: maskPhone(activeStaff.phone),
        role: activeStaff.role,
        role_label: activeStaff.roleLabel,
        is_staff: true,
        staff_discount_rate: activeStaff.discountRate,
        tier: "staff",
      };

      const batch = db.batch();
      const prevVoucher = tData.applied_voucher as Record<string, unknown> | undefined;
      const prevVoucherId = String(prevVoucher?.id || prevVoucher?.code || "").trim();
      if (prevVoucherId) {
        const vRef = db.collection("voucher_codes").doc(prevVoucherId);
        const vSnap = await vRef.get();
        if (vSnap.exists && String(vSnap.data()?.status || "").toLowerCase() === "applied") {
          batch.update(vRef, {
            status: "available",
            applied_table: FieldValue.delete(),
            applied_at: FieldValue.delete(),
            updated_at: FieldValue.serverTimestamp(),
          });
        }
      }
      batch.set(
        sessionRef,
        {
          attached_customer: fullStaffObj,
          use_points: false,
          session_secret: sessionSecret,
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      batch.set(
        tableRef,
        {
          attached_customer: publicStub,
          use_points: false,
          applied_voucher: null,
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      await batch.commit();

      return NextResponse.json(
        {
          ok: true,
          sessionSecret,
          member: {
            name: activeStaff.name,
            phone: maskPhone(activeStaff.phone),
            tier: "staff",
            tierLabel: `${activeStaff.roleLabel} · Giảm 20%`,
            roleLabel: activeStaff.roleLabel,
            is_staff: true,
            discount_rate: activeStaff.discountRate,
            points: 0,
          },
        },
        { headers }
      );
    }

    // 2. Look up regular customer by doc ID or phone field
    let custDoc = await db.collection("customers").doc(phone).get();
    if (!custDoc.exists) {
      const qSnap = await db.collection("customers").where("phone", "==", phone).limit(1).get();
      if (!qSnap.empty) custDoc = qSnap.docs[0];
    }

    if (!custDoc.exists) {
      return NextResponse.json(
        {
          error:
            "SĐT chưa đăng ký thành viên Aurora. Bạn có thể đăng ký miễn phí tại quầy hoặc trên website Aurora.",
        },
        { status: 404, headers }
      );
    }

    const c = custDoc.data() || {};
    const totalSpend = Math.max(0, Number(c.total_spend ?? c.totalSpend ?? 0));
    const points = Math.max(0, Number(c.points ?? c.points_balance ?? 0));
    const { tier, label: tierLabel } = getTierAndRate(totalSpend);
    const custName = String(c.name || "Thành viên Aurora").trim();
    const maskedName = maskCustomerName(custName);
    const maskedPhone = maskPhone(phone);
    const sessionSecret = crypto.randomBytes(24).toString("base64url");

    const fullCustObj = {
      id: custDoc.id,
      name: custName,
      phone,
      email: String(c.linked_email || c.email || ""),
      linked_email: String(c.linked_email || c.email || ""),
      linked_uid: String(c.linked_uid || ""),
      tier,
      points,
      total_spend: totalSpend,
    };
    const publicStub = {
      id: custDoc.id,
      name: maskedName,
      phone_masked: maskedPhone,
      tier,
    };

    const batch = db.batch();
    batch.set(
      sessionRef,
      {
        attached_customer: fullCustObj,
        session_secret: sessionSecret,
        updated_at: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    batch.set(
      tableRef,
      {
        attached_customer: publicStub,
        updated_at: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    await batch.commit();

    return NextResponse.json(
      {
        ok: true,
        sessionSecret,
        member: {
          name: custName,
          phone: maskedPhone,
          tier,
          tierLabel,
          points,
        },
      },
      { headers }
    );
  } catch (err) {
    console.error("pos/attach-member error:", err);
    return NextResponse.json(
      { error: "Không thể gắn thành viên lúc này. Vui lòng thử lại." },
      { status: 500, headers }
    );
  }
}
