import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { escapeHtml, sendAuroraMail, wrapAuroraEmailHtml } from "@/lib/mailer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_ORIGINS = new Set([
  "https://qr-ordering-system-1b7d4.web.app",
  "https://qr-ordering-system-1b7d4.firebaseapp.com",
  "https://aurora-lounge.vercel.app",
]);

const ALLOWED_STATUSES = new Set(["packing", "shipping", "completed"]);

const STATUS_LABELS: Record<string, string> = {
  packing: "Đang đóng gói",
  shipping: "Đang giao hàng",
  completed: "Hoàn tất",
};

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
    const canUpdate =
      decoded.admin === true ||
      decoded.manager === true ||
      decoded.cashier === true ||
      roleNorm === "cashier";
    if (!canUpdate) {
      return NextResponse.json(
        { error: "Chỉ Quản trị viên / Quản lý / Thu ngân mới có quyền cập nhật đơn." },
        { status: 403, headers }
      );
    }

    const body = await req.json();
    const orderId = String(body?.orderId || "").trim();
    const nextStatus = String(body?.status || "").trim();
    const shippingCarrier = String(body?.shipping_carrier || "").trim().slice(0, 60);
    const trackingCode = String(body?.tracking_code || "").trim().slice(0, 80);

    if (!orderId || !ALLOWED_STATUSES.has(nextStatus)) {
      return NextResponse.json({ error: "Thiếu orderId hoặc trạng thái không hợp lệ." }, { status: 400, headers });
    }

    const ALLOWED_TRANSITIONS: Record<string, Set<string>> = {
      paid: new Set(["packing", "shipping", "completed"]),
      packing: new Set(["shipping", "completed"]),
      shipping: new Set(["completed"]),
    };

    const orderRef = db.collection("merch_orders").doc(orderId);
    let order: Record<string, unknown> = {};
    let orderCode = orderId;
    let prevStatus = "";

    await db.runTransaction(async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists) {
        throw Object.assign(new Error("Không tìm thấy đơn hàng."), { status: 404 });
      }
      order = orderSnap.data() || {};
      orderCode = String(order.order_code || orderId);
      prevStatus = String(order.status || "");

      const allowed = ALLOWED_TRANSITIONS[prevStatus];
      if (!allowed || !allowed.has(nextStatus)) {
        throw Object.assign(
          new Error(`Không thể chuyển trạng thái đơn từ "${prevStatus}" sang "${nextStatus}".`),
          { status: 409 }
        );
      }

      const patch: Record<string, unknown> = {
        status: nextStatus,
        updated_at: FieldValue.serverTimestamp(),
      };
      if (shippingCarrier) patch.shipping_carrier = shippingCarrier;
      if (trackingCode) patch.tracking_code = trackingCode;
      if (nextStatus === "shipping") patch.shipped_at = FieldValue.serverTimestamp();
      if (nextStatus === "completed") patch.completed_at = FieldValue.serverTimestamp();

      tx.update(orderRef, patch);
    });

    await db.collection("audit_logs").add({
      action: "MERCH_ORDER_STATUS",
      category: "MERCH",
      details: `Đổi trạng thái đơn Mer #${orderCode}: ${STATUS_LABELS[nextStatus] || nextStatus}${trackingCode ? ` · Vận đơn ${shippingCarrier ? `${shippingCarrier} ` : ""}${trackingCode}` : ""}`,
      actor_name: String(decoded.name || decoded.email || "Admin"),
      actor_username: String(decoded.email || decoded.uid),
      actor_role: "admin",
      platform: "web_admin",
      metadata: {
        order_code: orderCode,
        status: nextStatus,
        shipping_carrier: shippingCarrier || null,
        tracking_code: trackingCode || null,
      },
      created_at: FieldValue.serverTimestamp(),
      timestamp_ms: Date.now(),
    });

    // Send customer lifecycle email on `shipping` and `completed`
    const customerEmail = String(order.customer_email || "").trim().toLowerCase();
    const customerName = String(order.customer_name || "Quý khách").trim();
    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://aurora-lounge.vercel.app").replace(/\/+$/, "");
    const trackUrl = `${siteUrl}/don-hang/${encodeURIComponent(orderCode)}`;

    let emailSent = false;
    if (customerEmail && (nextStatus === "shipping" || nextStatus === "completed")) {
      const carrier = shippingCarrier || String(order.shipping_carrier || "");
      const tracking = trackingCode || String(order.tracking_code || "");

      if (nextStatus === "shipping") {
        const trackingBox = tracking
          ? `<div style="padding:14px;background:#16211c;color:#efece6;border-radius:12px;">
              <div style="font-size:11px;opacity:.75;text-transform:uppercase;letter-spacing:.08em;">Thông tin vận đơn</div>
              ${carrier ? `<div style="font-size:13px;margin-top:4px;">Đơn vị giao: <strong>${escapeHtml(carrier)}</strong></div>` : ""}
              <div style="font-size:18px;font-weight:700;color:#c89b3c;margin-top:4px;font-family:monospace;">${escapeHtml(tracking)}</div>
            </div>`
          : `<div style="padding:14px;background:#ffffff;border:1px solid #e4dfd5;border-radius:12px;font-size:13px;">
              Đơn hàng đã được bàn giao cho đơn vị vận chuyển và đang trên đường đến bạn.
            </div>`;

        emailSent = await sendAuroraMail({
          to: customerEmail,
          subject: `Đơn hàng #${orderCode} đang được giao — Aurora Coffee & Lounge`,
          html: wrapAuroraEmailHtml({
            title: `Đơn #${orderCode} đang trên đường đến bạn!`,
            intro: `Xin chào ${customerName}, đơn hàng Merchandise của bạn đã hoàn tất đóng gói và đang được giao đi.`,
            bodyHtml: trackingBox,
            ctaLabel: "Theo dõi đơn hàng →",
            ctaUrl: trackUrl,
          }),
        });
      } else if (nextStatus === "completed") {
        emailSent = await sendAuroraMail({
          to: customerEmail,
          subject: `Đơn hàng #${orderCode} đã hoàn tất — Aurora Coffee & Lounge`,
          html: wrapAuroraEmailHtml({
            title: `Cảm ơn ${customerName} đã mua sắm tại Aurora!`,
            intro: `Đơn hàng #${orderCode} đã hoàn tất. Bạn có thể đánh giá sản phẩm trong mục Tài khoản để giúp Aurora phục vụ tốt hơn nhé.`,
            bodyHtml: `<div style="padding:14px;background:#ffffff;border:1px solid #e4dfd5;border-radius:12px;font-size:13px;">
              Tổng giá trị đơn: <strong>${Number(order.total || 0).toLocaleString("vi-VN")}đ</strong>
            </div>`,
            ctaLabel: "Xem đơn & Đánh giá sản phẩm →",
            ctaUrl: `${siteUrl}/tai-khoan`,
          }),
        });
      }
    }

    return NextResponse.json(
      { ok: true, orderCode, status: nextStatus, emailSent },
      { headers }
    );
  } catch (err) {
    const status = (err as { status?: number })?.status || 500;
    const message = err instanceof Error ? err.message : "Không thể cập nhật trạng thái đơn.";
    if (status === 500) console.error("merch/update-status error:", err);
    return NextResponse.json({ error: message }, { status, headers });
  }
}
