import crypto from "crypto";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { normalizePhone } from "@/lib/format";
import { getTierAndRate } from "@/lib/merch-loyalty";
import { findActiveStaffByPhone } from "@/lib/staff-privilege";
import { getClientIp, getRateLimiter } from "@/lib/redis";
import { safeEqualString } from "@/lib/otp-crypto";
import { normalizePosTableCode, verifyTableQrToken } from "@/lib/table-secrets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PIN_SALT = "AURORA_PIN_SALT_2026_";

const ALLOWED_ORIGINS = new Set([
  "https://qr-ordering-system-1b7d4.web.app",
  "https://qr-ordering-system-1b7d4.firebaseapp.com",
  "https://aurora-lounge.vercel.app",
]);

function corsHeaders(origin: string | null): Record<string, string> {
  const isLocal = Boolean(
    origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  );
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
  if (origin && (ALLOWED_ORIGINS.has(origin) || isLocal)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function hashStaffPin(pin: string): string {
  return crypto
    .createHash("sha256")
    .update(PIN_SALT + String(pin || "").trim())
    .digest("hex");
}

function maskCustomerName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return fullName;
  const last = parts[parts.length - 1];
  return `${parts[0]} ${parts.slice(1, -1).map((p) => `${p[0]}.`).join(" ")} ${last}`.replace(/\s+/g, " ");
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
    const rl = getRateLimiter("pos-attach-member", 10, "10 m");
    if (rl) {
      const { success } = await rl.limit(ip);
      if (!success) {
        return NextResponse.json(
          { error: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút." },
          { status: 429, headers }
        );
      }
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action || "").trim().toLowerCase();
    const cleanTable = normalizePosTableCode(body.tableId);
    const qrToken = String(body.qrToken || body.token || "").trim();

    if (action === "detach") {
      if (!cleanTable) {
        return NextResponse.json(
          { error: "Thiếu thông tin bàn." },
          { status: 400, headers }
        );
      }
      const { adminAuth, adminDb: db } = await getAdminServices();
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
      const tableSnap = await tableRef.get();
      if (!tableSnap.exists) {
        return NextResponse.json({ error: "Không tìm thấy thông tin bàn." }, { status: 404, headers });
      }
      if (!isVerifiedStaffCaller) {
        const ok = await verifyTableQrToken(db, cleanTable, qrToken);
        if (!ok) {
          return NextResponse.json(
            { error: "Phiên QR bàn không hợp lệ. Vui lòng quét lại mã QR trên bàn." },
            { status: 403, headers }
          );
        }
      }

      await tableRef.set(
        {
          attached_customer: null,
          use_points: false,
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      return NextResponse.json({ ok: true, detached: true }, { headers });
    }

    const phone = normalizePhone(String(body.phone || ""));
    const staffPin = String(body.staffPin || "").trim();

    if (!cleanTable || phone.length < 9 || phone.length > 12) {
      return NextResponse.json(
        { error: "Vui lòng nhập số điện thoại hợp lệ (9–12 chữ số)." },
        { status: 400, headers }
      );
    }

    const { adminAuth, adminDb: db } = await getAdminServices();

    // Check optional Bearer token (Staff or authenticated Web 2 Member)
    const authHeader = req.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    let isVerifiedStaffCaller = false;
    let verifiedMemberPhone = "";
    if (idToken) {
      try {
        const decoded = await adminAuth.verifyIdToken(idToken);
        isVerifiedStaffCaller =
          decoded.staff === true || decoded.manager === true || decoded.admin === true;
        if (!isVerifiedStaffCaller) {
          const uSnap = await db.collection("users").doc(decoded.uid).get();
          verifiedMemberPhone = uSnap.exists
            ? normalizePhone(uSnap.data()?.linked_phone as string | undefined)
            : "";
        }
      } catch {}
    }

    const tableRef = db.collection("tables").doc(cleanTable);
    const tableSnap = await tableRef.get();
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

      // Require at least 1 active order on the table before QR guests can attach a member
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
    const existingAttached = tData.attached_customer as Record<string, unknown> | null | undefined;
    const existingPhone = existingAttached ? normalizePhone(String(existingAttached.phone || "")) : "";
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
        if (pinRl) {
          const { success } = await pinRl.limit(`${ip}:${phone}`);
          if (!success) {
            return NextResponse.json(
              { error: "Bạn nhập sai mã PIN quá nhiều lần. Vui lòng đợi 10 phút." },
              { status: 429, headers }
            );
          }
        }
        const staffDoc = await db.collection("staff").doc(activeStaff.id).get();
        const sd = staffDoc.exists ? staffDoc.data() || {} : {};
        const inputHash = hashStaffPin(staffPin);
        const okHash = Boolean(sd.pin_hash && safeEqualString(String(sd.pin_hash), inputHash));
        const okPlain =
          (sd.pin !== undefined && sd.pin !== null && String(sd.pin) !== "" && safeEqualString(String(sd.pin), staffPin)) ||
          (sd.password !== undefined && sd.password !== null && String(sd.password) !== "" && safeEqualString(String(sd.password), staffPin));
        if (!okHash && !okPlain) {
          return NextResponse.json(
            { requiresStaffPin: true, error: "Mã PIN nhân viên không chính xác." },
            { status: 401, headers }
          );
        }
      }

      await tableRef.set(
        {
          attached_customer: {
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
          },
          use_points: false,
          applied_voucher: null,
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      return NextResponse.json(
        {
          ok: true,
          member: {
            name: activeStaff.name,
            phone: activeStaff.phone,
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

    await tableRef.set(
      {
        attached_customer: {
          id: custDoc.id,
          name: custName,
          phone,
          email: String(c.email || ""),
          tier,
          points,
          total_spend: totalSpend,
        },
        updated_at: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return NextResponse.json(
      {
        ok: true,
        member: {
          name: custName,
          phone,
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
