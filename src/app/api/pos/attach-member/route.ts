import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { normalizePhone } from "@/lib/format";
import { getTierAndRate } from "@/lib/merch-loyalty";
import { findActiveStaffByPhone } from "@/lib/staff-privilege";
import { getClientIp, getRateLimiter } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_ORIGINS = new Set([
  "https://qr-ordering-system-1b7d4.web.app",
  "https://qr-ordering-system-1b7d4.firebaseapp.com",
  "https://aurora-lounge.vercel.app",
]);

function corsHeaders(origin: string | null): Record<string, string> {
  const isLocal = Boolean(origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin));
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
  if (origin && (ALLOWED_ORIGINS.has(origin) || isLocal)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get("origin")) });
}

export async function POST(req: Request) {
  const headers = corsHeaders(req.headers.get("origin"));
  try {
    const rl = getRateLimiter("pos-attach-member", 10, "10 m");
    if (rl) {
      const { success } = await rl.limit(getClientIp(req));
      if (!success) {
        return NextResponse.json(
          { error: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút." },
          { status: 429, headers }
        );
      }
    }

    const body = await req.json();
    const cleanTable = String(body?.tableId || "")
      .trim()
      .replace(/^(BÀN|BAN|TABLE|table_)\s*/i, "")
      .toUpperCase();
    const qrToken = String(body?.qrToken || "").trim();
    const phone = normalizePhone(body?.phone);

    if (!cleanTable || phone.length < 9 || phone.length > 12) {
      return NextResponse.json(
        { error: "Vui lòng nhập số điện thoại hợp lệ (9–12 chữ số)." },
        { status: 400, headers }
      );
    }

    const { adminDb: db } = await getAdminServices();
    const tableRef = db.collection("tables").doc(cleanTable);
    const tableSnap = await tableRef.get();
    if (!tableSnap.exists) {
      return NextResponse.json({ error: "Không tìm thấy thông tin bàn." }, { status: 404, headers });
    }

    const tData = tableSnap.data() || {};
    const expectedToken = String(tData.qr_token || "").trim();
    if (expectedToken && expectedToken !== qrToken) {
      return NextResponse.json(
        { error: "Phiên QR bàn không hợp lệ. Vui lòng quét lại mã QR trên bàn." },
        { status: 403, headers }
      );
    }

    // 1. Check active staff privilege FIRST (Staff Card: -20%, no points)
    const activeStaff = await findActiveStaffByPhone(db, phone);
    if (activeStaff) {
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
        { error: "SĐT chưa đăng ký thành viên Aurora. Bạn có thể đăng ký miễn phí tại quầy hoặc trên website Aurora." },
        { status: 404, headers }
      );
    }

    const c = custDoc.data() || {};
    const totalSpend = Math.max(0, Number(c.total_spend ?? c.totalSpend ?? 0));
    const points = Math.max(0, Number(c.points ?? 0));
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
