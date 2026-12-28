import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { getRateLimiter } from "@/lib/redis";
import { normalizePhone } from "@/lib/format";
import { escapeHtml, sendAuroraMail, wrapAuroraEmailHtml } from "@/lib/mailer";
import { escapeTelegramHtml, sendTelegramAlert } from "@/lib/telegram";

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
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
  if (origin && (ALLOWED_ORIGINS.has(origin) || isLocal)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function normKey(s: unknown): string {
  return String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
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

    const isStaff = decoded.staff === true || decoded.manager === true || decoded.admin === true;
    if (!isStaff) {
      const rl = getRateLimiter("merch-cancel-order", 10, "10 m");
      if (rl) {
        const { success } = await rl.limit(decoded.uid);
        if (!success) {
          return NextResponse.json(
            { error: "Bạn thao tác hủy đơn quá nhanh. Vui lòng thử lại sau ít phút." },
            { status: 429, headers }
          );
        }
      }
    }
    const body = await req.json();
    const orderId = String(body?.orderId || "").trim();
    const customReason = String(body?.reason || "").trim().slice(0, 200);
    if (!orderId) {
      return NextResponse.json({ error: "Thiếu orderId." }, { status: 400, headers });
    }

    const orderRef = db.collection("merch_orders").doc(orderId);
    let outcome: "cancelled" | "cancel_requested" = "cancelled";
    let refundedStock = false;
    let refundedVoucher = "";
    let refundedPoints = 0;
    let orderCode = orderId;
    let customerEmail = "";
    let customerName = "Quý khách";
    let finalCancelReason = customReason;

    await db.runTransaction(async (tx) => {
      // 1. Read order first
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists) {
        throw Object.assign(new Error("Không tìm thấy đơn hàng."), { status: 404 });
      }
      const order = orderSnap.data() || {};
      orderCode = String(order.order_code || orderId);
      customerEmail = String(order.customer_email || "").trim().toLowerCase();
      customerName = String(order.customer_name || "Quý khách").trim();

      // Authorization check: staff OR order owner
      const isOwner = Boolean(order.uid && order.uid === decoded.uid);
      if (!isStaff && !isOwner) {
        throw Object.assign(new Error("Bạn không có quyền hủy đơn hàng này."), { status: 403 });
      }

      const currStatus = String(order.status || "");
      if (currStatus === "cancelled") {
        throw Object.assign(new Error("Đơn hàng đã được hủy trước đó."), { status: 409 });
      }
      if (currStatus === "completed") {
        throw Object.assign(new Error("Đơn hàng đã hoàn tất, không thể hủy."), { status: 400 });
      }

      // Customer cancelling a paid order only submits a cancel request
      if (!isStaff && currStatus !== "pending_payment") {
        if (currStatus === "paid") {
          tx.update(orderRef, {
            status: "cancel_requested",
            cancel_reason: customReason || "Khách yêu cầu hủy đơn đã CK",
            updated_at: FieldValue.serverTimestamp(),
          });
          outcome = "cancel_requested";
          return;
        }
        throw Object.assign(
          new Error("Đơn hàng đang được xử lý, vui lòng liên hệ quán để được hỗ trợ hủy."),
          { status: 400 }
        );
      }

      // 2. ALL remaining reads BEFORE any writes (Firestore requirement)
      const usedVoucherCode = String(order.voucher_code || "").trim().toUpperCase();
      const vRef = usedVoucherCode ? db.collection("voucher_codes").doc(usedVoucherCode) : null;
      const vSnap = vRef ? await tx.get(vRef) : null;

      const shouldRefundStock = Boolean(order.stock_reserved && !order.stock_refunded);
      const grouped = new Map<string, Array<{ variant: string; qty: number }>>();
      if (shouldRefundStock && Array.isArray(order.items)) {
        for (const item of order.items) {
          if (!item || !item.id) continue;
          const qty = Math.max(0, Number(item.qty) || 0);
          if (qty === 0) continue;
          if (!grouped.has(item.id)) grouped.set(item.id, []);
          grouped.get(item.id)!.push({ variant: String(item.variant || "").trim(), qty });
        }
      }
      const productEntries = Array.from(grouped.entries());
      const productSnaps = await Promise.all(
        productEntries.map(([prodId]) => tx.get(db.collection("merch_products").doc(prodId)))
      );

      const ptsUsed = Math.max(0, Number(order.points_used) || 0);
      const shouldRefundPoints =
        ptsUsed > 0 && order.points_deducted === true && !order.points_refunded && Boolean(order.uid);
      const userRef = shouldRefundPoints ? db.collection("users").doc(String(order.uid)) : null;
      const userSnap = userRef ? await tx.get(userRef) : null;

      const linkedPhone = userSnap?.exists
        ? normalizePhone(userSnap.data()?.linked_phone as string | undefined)
        : "";
      const customerRef =
        shouldRefundPoints && linkedPhone.length >= 9
          ? db.collection("customers").doc(linkedPhone)
          : null;
      const customerSnap = customerRef ? await tx.get(customerRef) : null;

      // 3. Execute all writes atomically
      if (shouldRefundStock) {
        productEntries.forEach(([, lines], idx) => {
          const pSnap = productSnaps[idx];
          if (!pSnap.exists) return;
          const pData = pSnap.data() || {};
          let totalAdd = 0;

          const combos = Array.isArray(pData.variant_combos)
            ? pData.variant_combos.map((c: Record<string, unknown>) => ({ ...c }))
            : null;
          const groups = Array.isArray(pData.option_groups)
            ? pData.option_groups.map((g: Record<string, unknown>) => ({
                ...g,
                values: Array.isArray(g.values)
                  ? (g.values as Array<Record<string, unknown>>).map((v) => ({ ...v }))
                  : [],
              }))
            : null;

          for (const line of lines) {
            totalAdd += line.qty;
            const vNorm = normKey(line.variant);
            if (!vNorm) continue;
            if (combos && combos.length > 0) {
              const matchCombo = combos.find((c) => normKey(c.key) === vNorm);
              if (matchCombo && matchCombo.stock !== undefined && matchCombo.stock !== "") {
                matchCombo.stock = (Number(matchCombo.stock) || 0) + line.qty;
                continue;
              }
            }
            if (groups && groups.length > 0) {
              const parts = vNorm.split("·").map((s) => s.trim()).filter(Boolean);
              for (const g of groups) {
                const matchVal = g.values.find(
                  (v) => parts.includes(normKey(v.label)) || normKey(v.label) === vNorm
                );
                if (matchVal && matchVal.stock !== undefined && matchVal.stock !== "") {
                  matchVal.stock = (Number(matchVal.stock) || 0) + line.qty;
                }
              }
            }
          }

          const patch: Record<string, unknown> = {
            stock: (Number(pData.stock) || 0) + totalAdd,
            updated_at: FieldValue.serverTimestamp(),
          };
          if (combos && combos.length > 0) patch.variant_combos = combos;
          if (groups && groups.length > 0) patch.option_groups = groups;
          tx.update(pSnap.ref, patch);
        });
        refundedStock = true;
      }

      if (vRef && vSnap && vSnap.exists) {
        const vd = vSnap.data() || {};
        if (vd.status === "applied" || vd.status === "used") {
          tx.update(vRef, {
            status: "available",
            used_by_order: FieldValue.delete(),
            used_by_uid: FieldValue.delete(),
            used_by_email: FieldValue.delete(),
            used_at: FieldValue.delete(),
            applied_table: FieldValue.delete(),
            updated_at: FieldValue.serverTimestamp(),
          });
          refundedVoucher = usedVoucherCode;
        }
      }

      if (shouldRefundPoints && userRef) {
        const currPts =
          customerSnap && customerSnap.exists
            ? Math.max(0, Number(customerSnap.data()?.points ?? 0))
            : Math.max(0, Number(userSnap?.data()?.points_balance ?? 0));
        const nextPts = currPts + ptsUsed;

        tx.set(
          userRef,
          { points_balance: nextPts, updated_at: FieldValue.serverTimestamp() },
          { merge: true }
        );
        if (customerRef && customerSnap && customerSnap.exists) {
          tx.update(customerRef, {
            points: nextPts,
            last_active: FieldValue.serverTimestamp(),
          });
        }
        tx.set(db.collection("loyalty_transactions").doc(), {
          customer_id: linkedPhone || String(order.uid),
          customer_name: String(order.customer_name || ""),
          customer_phone: linkedPhone || String(order.customer_phone || ""),
          uid: String(order.uid),
          type: "merch_refund",
          order_code: orderCode,
          table_name: `Hoàn điểm hủy đơn #${orderCode}`,
          bill_total: 0,
          net_paid: 0,
          points_used: 0,
          points_earned: ptsUsed,
          points_balance: nextPts,
          created_at: FieldValue.serverTimestamp(),
        });
        refundedPoints = ptsUsed;
      }

      const reason =
        customReason || (isStaff ? "Admin hủy đơn Mer" : "Khách tự hủy đơn chờ CK");
      finalCancelReason = reason;
      tx.update(orderRef, {
        status: "cancelled",
        stock_refunded: order.stock_reserved ? true : Boolean(order.stock_refunded),
        points_refunded: shouldRefundPoints ? true : Boolean(order.points_refunded),
        cancel_reason: reason,
        cancelled_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });

      tx.set(db.collection("audit_logs").doc(), {
        action: isStaff ? "MERCH_ORDER_CANCEL" : "MERCH_ORDER_CUSTOMER_CANCEL",
        category: "MERCH",
        details: `Hủy đơn Mer #${orderCode} — Lý do: ${reason}${refundedVoucher ? ` · Hoàn mã ${refundedVoucher}` : ""}${refundedPoints > 0 ? ` · Hoàn ${refundedPoints.toLocaleString("vi-VN")} điểm` : ""}`,
        actor_name: isStaff ? String(decoded.name || decoded.email || "Admin") : String(order.customer_name || decoded.email || "Khách hàng"),
        actor_username: String(decoded.email || decoded.uid),
        actor_role: isStaff ? "admin" : "customer",
        platform: isStaff ? "web_admin" : "web_customer",
        metadata: {
          order_code: orderCode,
          amount: Number(order.total || 0),
          status: "cancelled",
          refunded_stock: refundedStock,
          refunded_voucher: refundedVoucher || null,
          refunded_points: refundedPoints,
        },
        created_at: FieldValue.serverTimestamp(),
        timestamp_ms: Date.now(),
      });
    });

    const finalOutcome = outcome as "cancelled" | "cancel_requested";
    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://aurora-lounge.vercel.app").replace(/\/+$/, "");
    if (finalOutcome === "cancel_requested") {
      sendTelegramAlert(
        `⚠️ <b>Khách yêu cầu hủy đơn đã CK #${escapeTelegramHtml(orderCode)}</b>\n` +
          `• Khách: ${escapeTelegramHtml(customerName)}\n` +
          `• Lý do: ${escapeTelegramHtml(finalCancelReason || "Khách yêu cầu hủy")}`
      ).catch(() => {});
    } else if (finalOutcome === "cancelled" && customerEmail) {
      const refundParts: string[] = [];
      if (refundedVoucher) refundParts.push(`Mã ưu đãi <strong>${escapeHtml(refundedVoucher)}</strong> đã được hoàn về ví.`);
      if (refundedPoints > 0) refundParts.push(`Đã hoàn lại <strong>${refundedPoints.toLocaleString("vi-VN")} điểm</strong> vào tài khoản.`);
      sendAuroraMail({
        to: customerEmail,
        subject: `Đơn hàng #${orderCode} đã được hủy — Aurora Coffee & Lounge`,
        html: wrapAuroraEmailHtml({
          title: `Đơn hàng #${orderCode} đã hủy`,
          intro: `Xin chào ${customerName}, đơn hàng của bạn đã được hủy thành công.`,
          bodyHtml: `<div style="padding:14px 16px;background:#ffffff;border:1px solid #e4dfd5;border-radius:12px;font-size:13px;line-height:1.6;">
            <div>Lý do: <strong>${escapeHtml(finalCancelReason || "Theo yêu cầu")}</strong></div>
            ${refundParts.length ? `<div style="margin-top:8px;color:#166534;">${refundParts.join("<br/>")}</div>` : ""}
          </div>`,
          ctaLabel: "Quay lại cửa hàng Mer →",
          ctaUrl: `${siteUrl}/mer`,
        }),
      }).catch(() => {});
    }

    return NextResponse.json(
      {
        ok: true,
        orderCode,
        status: outcome,
        refundedStock,
        refundedVoucher,
        refundedPoints,
      },
      { headers }
    );
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status || 500;
    const message = err instanceof Error ? err.message : "Không thể hủy đơn hàng lúc này.";
    return NextResponse.json({ error: message }, { status, headers });
  }
}
