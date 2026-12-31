import crypto from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { normalizePhone } from "./format";
import { sendAuroraMail, wrapAuroraEmailHtml } from "./mailer";
import { escapeTelegramHtml, sendTelegramAlert } from "./telegram";
import { resolveCustomerInTransaction } from "./customer-lookup";

export type MemberTierId = "member" | "silver" | "gold" | "diamond";

/** Canonical Aurora tier & loyalty earn rate (shared across Web 1, Web 2, Android). */
export function getTierAndRate(totalSpend: number): {
  tier: MemberTierId;
  label: string;
  earnRate: number;
} {
  const spend = Math.max(0, Number(totalSpend) || 0);
  if (spend >= 15_000_000) return { tier: "diamond", label: "Kim Cương", earnRate: 0.1 };
  if (spend >= 5_000_000) return { tier: "gold", label: "Vàng", earnRate: 0.07 };
  if (spend >= 2_000_000) return { tier: "silver", label: "Bạc", earnRate: 0.05 };
  return { tier: "member", label: "Thành viên", earnRate: 0.03 };
}

/** Escape untrusted text before interpolating into HTML email templates. */
export function escapeHtml(input: unknown): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Generate a random 6-digit Merch order code in MER-XXXXXX format. */
export function generateOrderCode(): string {
  const num = crypto.randomInt(100000, 1000000);
  return `MER-${num}`;
}

/** Build VietQR transfer memo from order code (matches SePay regex). */
export function buildTransferMemo(orderCode: string): string {
  const digits = String(orderCode || "").replace(/[^0-9]/g, "");
  return `MER ${digits}`;
}

/** Ensure generated order code does not already exist in merch_orders. */
export async function generateUniqueOrderCode(
  db: FirebaseFirestore.Firestore,
  maxAttempts = 5
): Promise<{ orderCode: string; transferMemo: string }> {
  for (let i = 0; i < maxAttempts; i++) {
    const orderCode = generateOrderCode();
    const existing = await db
      .collection("merch_orders")
      .where("order_code", "==", orderCode)
      .limit(1)
      .get();
    if (existing.empty) {
      return { orderCode, transferMemo: buildTransferMemo(orderCode) };
    }
  }
  const fallback = `MER-${crypto.randomInt(100000, 1000000)}`;
  return { orderCode: fallback, transferMemo: buildTransferMemo(fallback) };
}

export interface ConfirmPaidOptions {
  db: FirebaseFirestore.Firestore;
  orderRef: FirebaseFirestore.DocumentReference;
  paidAmount?: number;
  paymentRef?: string;
  actorName: string;
  actorUsername: string;
  actorRole: "admin" | "system";
  platform: "web_admin" | "system";
  auditAction: string;
  auditDetailPrefix?: string;
  requirePending?: boolean;
}

export interface ConfirmPaidResult {
  matched: boolean;
  alreadyPaid?: boolean;
  orderCode: string;
  paidAmount: number;
  earnedPoints: number;
}

/**
 * Atomic, idempotent transaction to mark a Mer order as `paid`,
 * increment `total_spend` & `points` on `customers/{phone}` and `users/{uid}`,
 * write a `loyalty_transactions` (`merch_earn`) entry, and append `audit_logs`.
 */
export async function confirmMerchOrderPaidTransaction(
  opts: ConfirmPaidOptions
): Promise<ConfirmPaidResult> {
  const {
    db,
    orderRef,
    paymentRef = "",
    actorName,
    actorUsername,
    actorRole,
    platform,
    auditAction,
    auditDetailPrefix = "Xác nhận thanh toán đơn",
    requirePending = true,
  } = opts;

  let result: ConfirmPaidResult = {
    matched: false,
    orderCode: orderRef.id,
    paidAmount: 0,
    earnedPoints: 0,
  };
  let notifyEmail = "";
  let notifyName = "Quý khách";

  await db.runTransaction(async (fTx) => {
    // 1. Read order first
    const freshOrderSnap = await fTx.get(orderRef);
    if (!freshOrderSnap.exists) return;
    const order = freshOrderSnap.data() || {};
    const orderCode = String(order.order_code || orderRef.id);
    const orderTotal = Math.max(0, Number(order.total || 0));
    const hasPaidOverride = opts.paidAmount !== undefined;
    if (hasPaidOverride && (!Number.isFinite(opts.paidAmount) || Number(opts.paidAmount) < orderTotal)) {
      return;
    }
    const effectivePaid =
      hasPaidOverride && typeof opts.paidAmount === "number" && opts.paidAmount > 0
        ? opts.paidAmount
        : orderTotal;

    if (order.status === "paid" || order.status === "completed") {
      result = {
        matched: false,
        alreadyPaid: true,
        orderCode,
        paidAmount: Number(order.paid_amount || orderTotal),
        earnedPoints: Number(order.points_earned || 0),
      };
      return;
    }

    if (requirePending && order.status !== "pending_payment") return;
    if (order.status === "cancelled") return;

    // 2. Read user & customer BEFORE any writes
    // SECURITY: When orderUid is present, ONLY trust verified uData.linked_phone — NEVER
    // fall back to untrusted order.customer_phone (prevents cloning another customer's points).
    const orderUid = String(order.uid || "").trim();
    const userRef = orderUid ? db.collection("users").doc(orderUid) : null;
    const userSnap = userRef ? await fTx.get(userRef) : null;
    const uData = userSnap?.exists ? userSnap.data() || {} : {};

    const phone = orderUid
      ? normalizePhone(uData.linked_phone as string | undefined)
      : normalizePhone(order.customer_phone as string | undefined);
    const resolvedCust =
      phone.length >= 9 ? await resolveCustomerInTransaction(db, fTx, phone) : null;
    const customerRef = resolvedCust ? resolvedCust.ref : null;
    const customerSnap = resolvedCust ? resolvedCust.snap : null;

    // 3. Award loyalty points & increment total_spend if not already awarded (Staff orders do NOT earn points)
    const shouldAward = !order.points_awarded && order.is_staff_order !== true;
    const netPaid = Math.max(0, orderTotal - Number(order.shipping_fee || 0));
    let earnedPoints = 0;

    if (shouldAward && netPaid > 0 && (customerRef || userRef)) {
      const cData = customerSnap?.exists ? customerSnap.data() || {} : {};
      const useCustomerDoc = Boolean(customerRef);
      const prevSpend = useCustomerDoc
        ? Math.max(0, Number(cData.total_spend ?? cData.totalSpend ?? 0))
        : Math.max(0, Number(uData.unlinked_spend ?? 0));
      const prevPoints = useCustomerDoc
        ? Math.max(
            0,
            customerSnap?.exists
              ? Number(cData.points ?? 0)
              : Number(uData.points_balance ?? 0)
          )
        : Math.max(0, Number(uData.points_balance ?? 0));
      const { earnRate } = getTierAndRate(prevSpend);
      earnedPoints = Math.round(netPaid * earnRate);
      const newSpend = prevSpend + netPaid;
      const newPoints = prevPoints + earnedPoints;
      const { tier: newTier } = getTierAndRate(newSpend);

      if (customerRef && customerSnap?.exists) {
        fTx.update(customerRef, {
          points: newPoints,
          total_spend: newSpend,
          tier: newTier,
          last_active: FieldValue.serverTimestamp(),
        });
      } else if (customerRef && phone.length >= 9) {
        fTx.set(
          customerRef,
          {
            phone,
            name: String(order.customer_name || uData.displayName || "Khách hàng"),
            email: String(order.customer_email || uData.email || ""),
            points: newPoints,
            total_spend: newSpend,
            tier: newTier,
            created_at: FieldValue.serverTimestamp(),
            last_active: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }

      if (userRef) {
        const userPatch: Record<string, unknown> = {
          points_balance: newPoints,
          updated_at: FieldValue.serverTimestamp(),
        };
        if (!useCustomerDoc) {
          userPatch.unlinked_spend = newSpend;
        }
        fTx.set(userRef, userPatch, { merge: true });
      }

      fTx.set(db.collection("loyalty_transactions").doc(), {
        customer_id: phone || orderUid,
        customer_name: String(order.customer_name || uData.displayName || "Khách hàng"),
        customer_phone: phone,
        uid: orderUid || null,
        type: "merch_earn",
        order_code: orderCode,
        table_name: `Mer Online #${orderCode}`,
        bill_total: Number(order.subtotal || netPaid),
        net_paid: netPaid,
        points_used: Number(order.points_used || 0),
        points_earned: earnedPoints,
        points_balance: newPoints,
        created_at: FieldValue.serverTimestamp(),
      });
    }

    // 4. Mark order paid
    fTx.update(orderRef, {
      status: "paid",
      paid_amount: effectivePaid,
      payment_ref: paymentRef || String(order.payment_ref || "manual_admin"),
      points_awarded: shouldAward ? true : Boolean(order.points_awarded),
      points_earned: earnedPoints > 0 ? earnedPoints : Number(order.points_earned || 0),
      paid_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    });

    fTx.set(db.collection("audit_logs").doc(), {
      action: auditAction,
      category: "MERCH",
      target: orderCode,
      details: `${auditDetailPrefix} #${orderCode} (+${effectivePaid.toLocaleString("vi-VN")}đ${paymentRef ? `, ref ${paymentRef}` : ""})${earnedPoints > 0 ? ` · Tích +${earnedPoints.toLocaleString("vi-VN")} điểm` : ""}`,
      actor_name: actorName,
      actor_username: actorUsername,
      actor_role: actorRole,
      platform,
      metadata: {
        order_code: orderCode,
        amount: effectivePaid,
        points_earned: earnedPoints,
        status: "paid",
      },
      created_at: FieldValue.serverTimestamp(),
      timestamp_ms: Date.now(),
    });

    result = {
      matched: true,
      orderCode,
      paidAmount: effectivePaid,
      earnedPoints,
    };
    notifyEmail = String(order.customer_email || uData.email || "").trim().toLowerCase();
    notifyName = String(order.customer_name || uData.displayName || "Quý khách").trim();
  });

  if (result.matched) {
    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://aurora-lounge.vercel.app").replace(/\/+$/, "");
    const trackUrl = `${siteUrl}/don-hang/${encodeURIComponent(result.orderCode)}`;
    const tasks: Promise<unknown>[] = [];
    if (notifyEmail) {
      tasks.push(
        sendAuroraMail({
          to: notifyEmail,
          subject: `Đã nhận thanh toán đơn #${result.orderCode} — Aurora Coffee & Lounge`,
          html: wrapAuroraEmailHtml({
            title: `Thanh toán đơn #${result.orderCode} thành công!`,
            intro: `Xin chào ${notifyName}, Aurora đã xác nhận thanh toán cho đơn hàng của bạn và đang chuẩn bị đóng gói.`,
            bodyHtml: `<div style="padding:14px 16px;background:#16211c;color:#efece6;border-radius:12px;font-size:13px;line-height:1.7;">
              <div>Số tiền đã nhận: <strong style="color:#c89b3c;">${result.paidAmount.toLocaleString("vi-VN")}đ</strong></div>
              ${result.earnedPoints > 0 ? `<div>Điểm thưởng vừa tích: <strong style="color:#86efac;">+${result.earnedPoints.toLocaleString("vi-VN")} điểm</strong></div>` : ""}
            </div>`,
            ctaLabel: "Theo dõi trạng thái đơn →",
            ctaUrl: trackUrl,
          }),
        })
      );
    }
    tasks.push(
      sendTelegramAlert(
        `💰 <b>Đơn Mer #${escapeTelegramHtml(result.orderCode)} đã thanh toán</b>\n` +
          `• Khách: ${escapeTelegramHtml(notifyName)}\n` +
          `• Số tiền: <b>${result.paidAmount.toLocaleString("vi-VN")}đ</b>` +
          (result.earnedPoints > 0 ? `\n• Tích điểm: +${result.earnedPoints.toLocaleString("vi-VN")}` : "")
      )
    );
    await Promise.allSettled(tasks);
  }

  return result;
}
