import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { confirmMerchOrderPaidTransaction } from "@/lib/merch-loyalty";
import { escapeTelegramHtml, sendTelegramAlert } from "@/lib/telegram";

function verifyWebhookApiKey(authHeader: string, expectedKey: string): boolean {
  const token = authHeader
    .replace(/^(Apikey|Bearer)\s+/i, "")
    .trim();
  const a = Buffer.from(token);
  const b = Buffer.from(expectedKey);
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function extractMerchCode(content: string): string {
  const upper = String(content || "").toUpperCase().replace(/[^A-Z0-9]/g, " ");
  const m = upper.match(/\bMER\s*(?:MER)?\s*(\d{4,6})\b/);
  return m ? `MER-${m[1]}` : "";
}

export async function POST(req: Request) {
  let lockDb: FirebaseFirestore.Firestore | null = null;
  let safeRefId = "";
  let acquiredTxLock = false;
  try {
    // Fail-closed webhook API key check (required in production)
    const expectedKey =
      process.env.SEPAY_WEBHOOK_API_KEY?.trim() ||
      process.env.SEPAY_WEBHOOK_API_KEY_Web2?.trim();
    const isProd = process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production";
    if (!expectedKey) {
      if (isProd) {
        console.error("sepay-webhook: SEPAY_WEBHOOK_API_KEY is missing in production!");
        return NextResponse.json({ error: "Webhook auth not configured" }, { status: 500 });
      }
    } else {
      const authHeader = req.headers.get("authorization") || "";
      if (!verifyWebhookApiKey(authHeader, expectedKey)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
    }

    const tx = await req.json();
    const content = String(tx?.content || tx?.transaction_content || tx?.description || "");
    const transferAmount = Number(tx?.transferAmount ?? tx?.amount_in ?? tx?.amount ?? 0);
    const rawRef = String(tx?.referenceCode || tx?.reference_number || tx?.id || "").trim();
    const refNo = rawRef || String(Date.now());
    const transferType = String(tx?.transferType || "in").toLowerCase();
    const accountNumber = String(tx?.accountNumber || tx?.account_number || "").replace(/\s+/g, "");

    if (transferType !== "in" || !Number.isFinite(transferAmount) || transferAmount <= 0) {
      return NextResponse.json({ ok: true, ignored: true });
    }

    // Fast path: ignore non-MER transfers (e.g., POS table payments / test pings) before initializing Firestore Admin SDK
    const orderCode = extractMerchCode(content);
    if (!orderCode) {
      return NextResponse.json({
        ok: true,
        matched: false,
        note: "Not a MER order memo; handled by POS table matching.",
      });
    }

    const { adminDb } = await getAdminServices();
    lockDb = adminDb;

    // Optional bank account validation against settings/payment
    try {
      const paySettingsSnap = await adminDb.collection("settings").doc("payment").get();
      if (paySettingsSnap.exists) {
        const ps = paySettingsSnap.data() || {};
        const expectedAcc = String(
          ps.sepay_account || ps.account_number || ps.accountNo || ""
        ).replace(/\s+/g, "");
        if (expectedAcc && accountNumber && expectedAcc !== accountNumber) {
          console.warn("sepay-webhook: account mismatch", { expectedAcc, accountNumber });
          return NextResponse.json({ ok: true, ignored: true, reason: "account_mismatch" });
        }
      }
    } catch {}

    // Atomic Firestore idempotency lock (rolls back in catch on transient errors so SePay retries cleanly!)
    safeRefId = rawRef ? rawRef.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120) : "";
    if (safeRefId) {
      const txDocRef = adminDb.collection("sepay_transactions").doc(safeRefId);
      const isDuplicate = await adminDb.runTransaction(async (fTx) => {
        const snap = await fTx.get(txDocRef);
        if (snap.exists) return true;
        fTx.set(txDocRef, {
          ref: rawRef,
          amount: transferAmount,
          content: content.slice(0, 300),
          account_number: accountNumber || null,
          received_at: FieldValue.serverTimestamp(),
        });
        return false;
      });
      if (isDuplicate) {
        return NextResponse.json({ ok: true, duplicate: true, ref: rawRef });
      }
      acquiredTxLock = true;
    }

    // Look up ALL orders with this orderCode so we detect both pending, underpaid, and late payments
    const snap = await adminDb
      .collection("merch_orders")
      .where("order_code", "==", orderCode)
      .get();

    if (snap.empty) {
      await sendTelegramAlert(
        `⚠️ <b>Nhận CK nhưng không tìm thấy đơn #${escapeTelegramHtml(orderCode)}</b>\n` +
          `• Số tiền: <b>${transferAmount.toLocaleString("vi-VN")}đ</b>\n` +
          `• Nội dung: ${escapeTelegramHtml(content.slice(0, 160))}\n` +
          `• Mã tham chiếu: ${escapeTelegramHtml(refNo)}`
      ).catch(() => {});
      return NextResponse.json({ ok: true, matched: false, orderCode });
    }

    let foundUnderpaid: { orderCode: string; expected: number } | null = null;
    let foundLateCancelled = false;

    for (const docSnap of snap.docs) {
      const candidate = docSnap.data();
      const status = String(candidate.status || "");
      const expectedTotal = Number(candidate.total || 0);

      if (status === "cancelled") {
        foundLateCancelled = true;
        continue;
      }
      if (status !== "pending_payment") continue;

      if (transferAmount < expectedTotal) {
        foundUnderpaid = { orderCode, expected: expectedTotal };
        continue;
      }

      const res = await confirmMerchOrderPaidTransaction({
        db: adminDb,
        orderRef: docSnap.ref,
        paidAmount: transferAmount,
        paymentRef: refNo,
        actorName: "SePay Webhook",
        actorUsername: "sepay",
        actorRole: "system",
        platform: "system",
        auditAction: "MERCH_SEPAY_AUTO_PAID",
        auditDetailPrefix: "SePay tự xác nhận đơn",
        requirePending: true,
      });

      if (res.matched) {
        return NextResponse.json({
          ok: true,
          matched: true,
          orderCode: res.orderCode,
          transferAmount: res.paidAmount,
          earnedPoints: res.earnedPoints,
        });
      }
    }

    if (foundUnderpaid) {
      await adminDb.collection("audit_logs").add({
        action: "MERCH_SEPAY_UNDERPAID",
        category: "PAYMENT",
        details: `Khách CK thiếu tiền đơn #${orderCode}: nhận ${transferAmount.toLocaleString("vi-VN")}đ / cần ${foundUnderpaid.expected.toLocaleString("vi-VN")}đ (Ref: ${refNo})`,
        actor_name: "SePay Webhook",
        actor_username: "sepay",
        actor_role: "system",
        platform: "system",
        created_at: FieldValue.serverTimestamp(),
        timestamp_ms: Date.now(),
      }).catch(() => {});
      await sendTelegramAlert(
        `⚠️ <b>CK thiếu tiền đơn #${escapeTelegramHtml(orderCode)}</b>\n` +
          `• Đã nhận: <b>${transferAmount.toLocaleString("vi-VN")}đ</b>\n` +
          `• Cần thanh toán: <b>${foundUnderpaid.expected.toLocaleString("vi-VN")}đ</b>\n` +
          `• Mã ref: ${escapeTelegramHtml(refNo)}`
      ).catch(() => {});
      return NextResponse.json({ ok: true, matched: false, reason: "insufficient_amount" });
    }

    if (foundLateCancelled) {
      await adminDb.collection("audit_logs").add({
        action: "MERCH_SEPAY_LATE_PAYMENT",
        category: "PAYMENT",
        details: `Nhận CK trễ cho đơn ĐÃ HỦY #${orderCode}: ${transferAmount.toLocaleString("vi-VN")}đ (Ref: ${refNo}) — cần hoàn tiền/xử lý thủ công`,
        actor_name: "SePay Webhook",
        actor_username: "sepay",
        actor_role: "system",
        platform: "system",
        created_at: FieldValue.serverTimestamp(),
        timestamp_ms: Date.now(),
      }).catch(() => {});
      await sendTelegramAlert(
        `🚨 <b>Nhận CK trễ cho đơn ĐÃ HỦY #${escapeTelegramHtml(orderCode)}</b>\n` +
          `• Số tiền: <b>${transferAmount.toLocaleString("vi-VN")}đ</b>\n` +
          `• Mã ref: ${escapeTelegramHtml(refNo)}\n` +
          `• Vui lòng kiểm tra và hoàn tiền / mở lại đơn cho khách!`
      ).catch(() => {});
      return NextResponse.json({ ok: true, matched: false, reason: "late_payment_cancelled" });
    }

    return NextResponse.json({ ok: true, matched: false, orderCode });
  } catch (err) {
    console.error("sepay-webhook error:", err);
    if (acquiredTxLock && lockDb && safeRefId) {
      await lockDb.collection("sepay_transactions").doc(safeRefId).delete().catch(() => {});
    }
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
