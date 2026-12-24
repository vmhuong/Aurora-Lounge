import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";
import { claimIdempotencyKey } from "@/lib/redis";
import { confirmMerchOrderPaidTransaction } from "@/lib/merch-loyalty";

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
