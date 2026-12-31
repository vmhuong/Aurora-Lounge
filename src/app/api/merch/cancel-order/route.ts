import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { getRateLimiter } from "@/lib/redis";
import { normalizePhone } from "@/lib/format";
import { escapeHtml, sendAuroraMail, wrapAuroraEmailHtml } from "@/lib/mailer";
import { escapeTelegramHtml, sendTelegramAlert } from "@/lib/telegram";
import { validateAndApplyStockDelta } from "@/lib/merch-stock";
import { getTierAndRate } from "@/lib/merch-loyalty";
import { resolveCustomerInTransaction } from "@/lib/customer-lookup";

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
    let clawedBackPoints = 0;
    let clawbackDeficit = 0;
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
      // Preserve exact casing for legacy mixed-case auto-ID voucher docs, fallback to uppercase
      const rawVoucherCode = String(order.voucher_code || "").trim();
      let vRef: FirebaseFirestore.DocumentReference | null = rawVoucherCode
        ? db.collection("voucher_codes").doc(rawVoucherCode)
        : null;
      let vSnap = vRef ? await tx.get(vRef) : null;
      if (rawVoucherCode && (!vSnap || !vSnap.exists) && rawVoucherCode.toUpperCase() !== rawVoucherCode) {
        const upperRef = db.collection("voucher_codes").doc(rawVoucherCode.toUpperCase());
        const upperSnap = await tx.get(upperRef);
        if (upperSnap.exists) {
          vRef = upperRef;
          vSnap = upperSnap;
        }
      }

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
      const earnedToClawback =
        order.points_awarded === true && order.points_clawed_back !== true
          ? Math.max(0, Number(order.points_earned || 0))
          : 0;
      const shouldClawback =
        order.points_awarded === true && order.points_clawed_back !== true && Boolean(order.uid || order.customer_phone);
      const needUserRead = Boolean((shouldRefundPoints || shouldClawback) && order.uid);
      const userRef = needUserRead ? db.collection("users").doc(String(order.uid)) : null;
      const userSnap = userRef ? await tx.get(userRef) : null;

      const linkedPhone = userSnap?.exists
        ? normalizePhone(userSnap.data()?.linked_phone as string | undefined)
        : !order.uid
        ? normalizePhone(order.customer_phone as string | undefined)
        : "";
      const resolvedCust =
        (shouldRefundPoints || shouldClawback) && linkedPhone.length >= 9
          ? await resolveCustomerInTransaction(db, tx, linkedPhone)
          : null;
      const customerRef = resolvedCust ? resolvedCust.ref : null;
      const customerSnap = resolvedCust ? resolvedCust.snap : null;

      // 3. Execute all writes atomically
      if (shouldRefundStock) {
        productEntries.forEach(([, lines], idx) => {
          const pSnap = productSnaps[idx];
          if (!pSnap.exists) return;
          const pData = pSnap.data() || {};
          const stockRes = validateAndApplyStockDelta(
            pData,
            lines,
            "refund",
            String(pData.name || "sản phẩm")
          );
          if (stockRes.ok && Object.keys(stockRes.patch).length > 0) {
            tx.update(pSnap.ref, {
              ...stockRes.patch,
              updated_at: FieldValue.serverTimestamp(),
            });
          }
        });
        refundedStock = true;
      }

      if (vRef && vSnap && vSnap.exists) {
        const vd = vSnap.data() || {};
        if (
          (vd.status === "applied" || vd.status === "used") &&
          String(vd.used_by_order || "") === orderCode
        ) {
          tx.update(vRef, {
            status: "available",
            used_by_order: FieldValue.delete(),
            used_by_uid: FieldValue.delete(),
            used_by_email: FieldValue.delete(),
            used_at: FieldValue.delete(),
            applied_table: FieldValue.delete(),
            updated_at: FieldValue.serverTimestamp(),
          });
          refundedVoucher = String(vd.code || vSnap.id);
        }
      }

      if (shouldRefundPoints || shouldClawback) {
        const useCustDoc = Boolean(customerRef && customerSnap && customerSnap.exists);
        const currPts = useCustDoc
          ? Math.max(0, Number(customerSnap!.data()?.points ?? 0))
          : Math.max(0, Number(userSnap?.data()?.points_balance ?? 0));
        const currSpend = useCustDoc
          ? Math.max(0, Number(customerSnap!.data()?.total_spend ?? customerSnap!.data()?.totalSpend ?? 0))
          : Math.max(0, Number(userSnap?.data()?.unlinked_spend ?? 0));
        const spendToRevert = shouldClawback
          ? Math.max(0, Number(order.total || 0) - Number(order.shipping_fee || 0))
          : 0;

        const afterRefund = currPts + (shouldRefundPoints ? ptsUsed : 0);
        const rawAfterClawback = afterRefund - earnedToClawback;
        const deficit = rawAfterClawback < 0 ? Math.abs(rawAfterClawback) : 0;
        const nextPts = Math.max(0, rawAfterClawback);
        const nextSpend = Math.max(0, currSpend - spendToRevert);
        const { tier: nextTier } = getTierAndRate(nextSpend);

        if (userRef) {
          const userPatch: Record<string, unknown> = {
            points_balance: nextPts,
            updated_at: FieldValue.serverTimestamp(),
          };
          if (!useCustDoc && shouldClawback) {
            userPatch.unlinked_spend = nextSpend;
          }
          tx.set(userRef, userPatch, { merge: true });
        }
        if (useCustDoc && customerRef) {
          const custPatch: Record<string, unknown> = {
            points: nextPts,
            last_active: FieldValue.serverTimestamp(),
          };
          if (shouldClawback) {
            custPatch.total_spend = nextSpend;
            custPatch.tier = nextTier;
          }
          tx.update(customerRef, custPatch);
        }

        if (shouldRefundPoints) {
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
            points_balance: afterRefund,
            created_at: FieldValue.serverTimestamp(),
          });
          refundedPoints = ptsUsed;
        }
        if (shouldClawback && (earnedToClawback > 0 || spendToRevert > 0)) {
          tx.set(db.collection("loyalty_transactions").doc(), {
            customer_id: linkedPhone || String(order.uid || ""),
            customer_name: String(order.customer_name || ""),
            customer_phone: linkedPhone || String(order.customer_phone || ""),
            uid: order.uid ? String(order.uid) : null,
            type: "merch_clawback",
            order_code: orderCode,
            table_name: `Thu hồi điểm hủy đơn #${orderCode}${deficit > 0 ? ` (thiếu ${deficit}đ)` : ""}`,
            bill_total: -spendToRevert,
            net_paid: -spendToRevert,
            points_used: earnedToClawback,
            points_earned: 0,
            points_balance: nextPts,
            created_at: FieldValue.serverTimestamp(),
          });
          clawedBackPoints = earnedToClawback;
          clawbackDeficit = deficit;
        }
      }

      const reason =
        customReason || (isStaff ? "Admin hủy đơn Mer" : "Khách tự hủy đơn chờ CK");
      finalCancelReason = reason;
      tx.update(orderRef, {
        status: "cancelled",
        stock_refunded: order.stock_reserved ? true : Boolean(order.stock_refunded),
        points_refunded: shouldRefundPoints ? true : Boolean(order.points_refunded),
        points_clawed_back: shouldClawback ? true : Boolean(order.points_clawed_back),
        ...(clawbackDeficit > 0 ? { points_clawback_deficit: clawbackDeficit } : {}),
        cancel_reason: reason,
        cancelled_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });

      tx.set(db.collection("audit_logs").doc(), {
        action: isStaff ? "MERCH_ORDER_CANCEL" : "MERCH_ORDER_CUSTOMER_CANCEL",
        category: "MERCH",
        details: `Hủy đơn Mer #${orderCode} — Lý do: ${reason}${refundedVoucher ? ` · Hoàn mã ${refundedVoucher}` : ""}${refundedPoints > 0 ? ` · Hoàn ${refundedPoints.toLocaleString("vi-VN")} điểm` : ""}${clawedBackPoints > 0 ? ` · Thu hồi ${clawedBackPoints.toLocaleString("vi-VN")} điểm${clawbackDeficit > 0 ? ` (THIẾU ${clawbackDeficit.toLocaleString("vi-VN")} điểm cần khấu trừ tiền hoàn!)` : ""}` : ""}`,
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
          clawed_back_points: clawedBackPoints,
          clawback_deficit: clawbackDeficit,
        },
        created_at: FieldValue.serverTimestamp(),
        timestamp_ms: Date.now(),
      });
    });

    const finalOutcome = outcome as "cancelled" | "cancel_requested";
    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://aurora-lounge.vercel.app").replace(/\/+$/, "");
    if (clawbackDeficit > 0) {
      await sendTelegramAlert(
        `🚨 <b>Cảnh báo thiếu điểm thu hồi khi hủy đơn #${escapeTelegramHtml(orderCode)}</b>\n` +
          `• Khách: ${escapeTelegramHtml(customerName)}\n` +
          `• Điểm cần thu hồi: ${clawedBackPoints.toLocaleString("vi-VN")}đ\n` +
          `• Thiếu hụt (đã tiêu trước đó): <b>${clawbackDeficit.toLocaleString("vi-VN")}đ</b> — vui lòng khấu trừ khi hoàn tiền!`
      );
    }
    if (finalOutcome === "cancel_requested") {
      await sendTelegramAlert(
        `⚠️ <b>Khách yêu cầu hủy đơn đã CK #${escapeTelegramHtml(orderCode)}</b>\n` +
          `• Khách: ${escapeTelegramHtml(customerName)}\n` +
          `• Lý do: ${escapeTelegramHtml(finalCancelReason || "Khách yêu cầu hủy")}`
      );
    } else if (finalOutcome === "cancelled" && customerEmail) {
      const refundParts: string[] = [];
      if (refundedVoucher) refundParts.push(`Mã ưu đãi <strong>${escapeHtml(refundedVoucher)}</strong> đã được hoàn về ví.`);
      if (refundedPoints > 0) refundParts.push(`Đã hoàn lại <strong>${refundedPoints.toLocaleString("vi-VN")} điểm</strong> vào tài khoản.`);
      await sendAuroraMail({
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
      });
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
