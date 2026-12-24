import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";
import { claimIdempotencyKey } from "@/lib/redis";
import { normalizePhone } from "@/lib/format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function extractMerchCode(content: string): string {
  const upper = String(content || "").toUpperCase().replace(/[^A-Z0-9]/g, " ");
  const m = upper.match(/\bMER\s*(?:MER)?\s*(\d{4,6})\b/);
  return m ? `MER-${m[1]}` : "";
}

function getTierAndRate(totalSpend: number): { tier: string; earnRate: number } {
  if (totalSpend >= 15_000_000) return { tier: "diamond", earnRate: 0.1 };
  if (totalSpend >= 5_000_000) return { tier: "gold", earnRate: 0.07 };
  if (totalSpend >= 2_000_000) return { tier: "silver", earnRate: 0.05 };
  return { tier: "member", earnRate: 0.03 };
}

export async function POST(req: Request) {
  try {
    // Optional webhook API key check (configure SEPAY_WEBHOOK_API_KEY on Vercel)
    const expectedKey = process.env.SEPAY_WEBHOOK_API_KEY?.trim();
    if (expectedKey) {
      const authHeader = req.headers.get("authorization") || "";
      if (!authHeader.includes(expectedKey)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
    }

    const tx = await req.json();
    const content = String(tx?.content || tx?.transaction_content || tx?.description || "");
    const transferAmount = Number(tx?.transferAmount ?? tx?.amount_in ?? tx?.amount ?? 0);
    const refNo = String(tx?.referenceCode || tx?.reference_number || tx?.id || Date.now());
    const transferType = String(tx?.transferType || "in").toLowerCase();

    if (transferType !== "in" || transferAmount <= 0) {
      return NextResponse.json({ ok: true, ignored: true });
    }

    // Chống xử lý trùng webhook nếu SePay gửi lại cùng referenceCode trong 24h
    const rawRef = String(tx?.referenceCode || tx?.reference_number || tx?.id || "").trim();
    if (rawRef) {
      const isFirst = await claimIdempotencyKey(`sepay:${rawRef}`, 86400);
      if (!isFirst) {
        return NextResponse.json({ ok: true, duplicate: true, ref: rawRef });
      }
    }

    const { adminDb } = await getAdminServices();
    const { FieldValue } = await import("firebase-admin/firestore");

    const orderCode = extractMerchCode(content);
    if (!orderCode) {
      return NextResponse.json({
        ok: true,
        matched: false,
        note: "Not a MER order memo; handled by POS table matching.",
      });
    }

    const snap = await adminDb
      .collection("merch_orders")
      .where("order_code", "==", orderCode)
      .where("status", "==", "pending_payment")
      .get();

    if (snap.empty) {
      return NextResponse.json({ ok: true, matched: false, orderCode });
    }

    for (const docSnap of snap.docs) {
      const candidate = docSnap.data();
      if (transferAmount < Number(candidate.total || 0)) continue;

      let earnedPoints = 0;
      let matched = false;

      await adminDb.runTransaction(async (fTx) => {
        // 1. Read order first
        const freshOrderSnap = await fTx.get(docSnap.ref);
        if (!freshOrderSnap.exists) return;
        const order = freshOrderSnap.data() || {};
        if (order.status !== "pending_payment") return;
        if (transferAmount < Number(order.total || 0)) return;

        // 2. Read user & customer BEFORE any writes
        const orderUid = String(order.uid || "").trim();
        const userRef = orderUid ? adminDb.collection("users").doc(orderUid) : null;
        const userSnap = userRef ? await fTx.get(userRef) : null;
        const uData = userSnap?.exists ? userSnap.data() || {} : {};

        const phone =
          normalizePhone(uData.linked_phone as string | undefined) ||
          normalizePhone(order.customer_phone as string | undefined);
        const customerRef =
          phone.length >= 9 ? adminDb.collection("customers").doc(phone) : null;
        const customerSnap = customerRef ? await fTx.get(customerRef) : null;

        // 3. Award loyalty points & increment total_spend if not already awarded
        const shouldAward = !order.points_awarded;
        const netPaid = Math.max(0, Number(order.total || 0) - Number(order.shipping_fee || 0));

        if (shouldAward && netPaid > 0 && (customerRef || userRef)) {
          const cData = customerSnap?.exists ? customerSnap.data() || {} : {};
          const prevSpend = Math.max(0, Number(cData.total_spend ?? cData.totalSpend ?? 0));
          const prevPoints = Math.max(
            0,
            customerSnap?.exists
              ? Number(cData.points ?? 0)
              : Number(uData.points_balance ?? 0)
          );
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
            fTx.set(
              userRef,
              {
                points_balance: newPoints,
                updated_at: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );
          }

          fTx.set(adminDb.collection("loyalty_transactions").doc(), {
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
        fTx.update(docSnap.ref, {
          status: "paid",
          paid_amount: transferAmount,
          payment_ref: refNo,
          points_awarded: shouldAward ? true : Boolean(order.points_awarded),
          points_earned: earnedPoints > 0 ? earnedPoints : Number(order.points_earned || 0),
          paid_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });

        fTx.set(adminDb.collection("audit_logs").doc(), {
          action: "MERCH_SEPAY_AUTO_PAID",
          category: "MERCH",
          target: orderCode,
          details: `SePay tự xác nhận đơn #${orderCode} (+${transferAmount.toLocaleString("vi-VN")}đ, ref ${refNo})${earnedPoints > 0 ? ` · Tích +${earnedPoints.toLocaleString("vi-VN")} điểm` : ""}`,
          actor_name: "SePay Webhook",
          actor_role: "system",
          platform: "system",
          metadata: {
            order_code: orderCode,
            amount: transferAmount,
            points_earned: earnedPoints,
            status: "paid",
          },
          created_at: FieldValue.serverTimestamp(),
          timestamp_ms: Date.now(),
        });

        matched = true;
      });

      if (matched) {
        return NextResponse.json({ ok: true, matched: true, orderCode, transferAmount, earnedPoints });
      }
    }

    return NextResponse.json({ ok: true, matched: false, reason: "insufficient_amount" });
  } catch (err) {
    console.error("sepay-webhook error:", err);
    return NextResponse.json({ error: "Webhook processing error" }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "Aurora SePay Webhook (Merchandise 24/7)",
    usage: "POST JSON from SePay with memo format MER XXXX",
  });
}
