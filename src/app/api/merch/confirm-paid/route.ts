import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";
import { confirmMerchOrderPaidTransaction } from "@/lib/merch-loyalty";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_ORIGINS = new Set([
  "https://qr-ordering-system-1b7d4.web.app",
  "https://qr-ordering-system-1b7d4.firebaseapp.com",
  "https://aurora-lounge.vercel.app",
]);

function corsHeaders(origin: string | null): Record<string, string> {
  const isLocal =
    process.env.NODE_ENV !== "production" &&
    Boolean(origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin));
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

export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get("origin")) });
}

export async function POST(req: Request) {
  const headers = corsHeaders(req.headers.get("origin"));
  try {
    const authHeader = req.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!idToken) {
      return NextResponse.json({ error: "Thiếu xác thực đăng nhập." }, { status: 401, headers });
    }

    const { adminAuth, adminDb: db } = await getAdminServices();
    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch {
      return NextResponse.json({ error: "Phiên đăng nhập không hợp lệ." }, { status: 401, headers });
    }

    const roleNorm = String(decoded.role || "").trim().toLowerCase();
    const canConfirm =
      decoded.admin === true || decoded.manager === true || roleNorm === "cashier";
    if (!canConfirm) {
      return NextResponse.json(
        { error: "Chỉ Quản trị viên / Quản lý / Thu ngân mới có quyền xác nhận thanh toán." },
        { status: 403, headers }
      );
    }

    const body = await req.json();
    const orderId = String(body?.orderId || "").trim();
    if (!orderId) {
      return NextResponse.json({ error: "Thiếu orderId." }, { status: 400, headers });
    }

    const res = await confirmMerchOrderPaidTransaction({
      db,
      orderRef: db.collection("merch_orders").doc(orderId),
      paymentRef: String(body?.paymentRef || "manual_admin").trim().slice(0, 64),
      actorName: String(decoded.name || decoded.email || "Admin"),
      actorUsername: String(decoded.email || decoded.uid),
      actorRole: "admin",
      platform: "web_admin",
      auditAction: "MERCH_MANUAL_CONFIRM_PAID",
      auditDetailPrefix: "Admin xác nhận đã CK đơn",
      requirePending: true,
    });

    if (res.alreadyPaid) {
      return NextResponse.json(
        { ok: true, alreadyPaid: true, orderCode: res.orderCode, earnedPoints: res.earnedPoints },
        { headers }
      );
    }
    if (!res.matched) {
      return NextResponse.json(
        { error: "Không thể xác nhận đơn hàng (không tồn tại hoặc không còn ở trạng thái Chờ CK)." },
        { status: 409, headers }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        orderCode: res.orderCode,
        paidAmount: res.paidAmount,
        earnedPoints: res.earnedPoints,
      },
      { headers }
    );
  } catch (err) {
    console.error("confirm-paid error:", err);
    return NextResponse.json({ error: "Không thể xác nhận thanh toán lúc này." }, { status: 500, headers });
  }
}
