import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { getRateLimiter } from "@/lib/redis";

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
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
    }

    const { adminAuth, adminDb: db } = await getAdminServices();
    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(token);
    } catch {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
    }
    if (decoded.staff !== true && decoded.manager !== true && decoded.admin !== true) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
    }

    const limiter = getRateLimiter("admin-reconcile", 10, "1 m");
    const rl = await limiter.limit(decoded.uid);
    if (!rl.success) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429, headers });
    }

    const pendingCutoffMs = Date.now() - 30 * 60 * 1000;

    // Server-side aggregation queries — safe even with 10,000+ documents
    const [
      ordersCountSnap,
      merchCountSnap,
      validMerchCountSnap,
      customersCountSnap,
      pendingMerchSnap,
      unrefundedCancelledSnap,
      negPointsSnap,
    ] = await Promise.all([
      db.collection("orders").count().get(),
      db.collection("merch_orders").count().get(),
      db
        .collection("merch_orders")
        .where("status", "in", ["paid", "packing", "shipping", "completed"])
        .count()
        .get(),
      db.collection("customers").count().get(),
      db.collection("merch_orders").where("status", "==", "pending_payment").limit(200).get(),
      db
        .collection("merch_orders")
        .where("status", "==", "cancelled")
        .where("stock_reserved", "==", true)
        .where("stock_refunded", "==", false)
        .limit(100)
        .get(),
      db.collection("customers").where("points", "<", 0).limit(50).get(),
    ]);

    const expiredPending = pendingMerchSnap.docs
      .map((d) => {
        const data = d.data() || {};
        const ca = data.created_at;
        const tsMs =
          ca && typeof ca.toMillis === "function"
            ? ca.toMillis()
            : ca && typeof ca.seconds === "number"
            ? ca.seconds * 1000
            : 0;
        return { id: d.id, order_code: data.order_code || d.id, tsMs };
      })
      .filter((o) => o.tsMs > 0 && o.tsMs <= pendingCutoffMs);

    const negPointCustomers = negPointsSnap.docs.map((d) => {
      const c = d.data() || {};
      return {
        id: d.id,
        name: String(c.name || c.phone || d.id),
        points: Number(c.points || 0),
      };
    });

    const summary = {
      ordersTotal: ordersCountSnap.data().count,
      merchTotal: merchCountSnap.data().count,
      merchValid: validMerchCountSnap.data().count,
      customersTotal: customersCountSnap.data().count,
      expiredPendingCount: expiredPending.length,
      expiredPendingCodes: expiredPending.slice(0, 10).map((o) => o.order_code),
      unrefundedCancelledCount: unrefundedCancelledSnap.size,
      negPointCount: negPointCustomers.length,
      negPointCustomers: negPointCustomers.slice(0, 5),
    };

    const totalIssues =
      summary.expiredPendingCount +
      summary.unrefundedCancelledCount +
      summary.negPointCount;

    await db.collection("audit_logs").add({
      action: "DATA_RECONCILE",
      category: "SYSTEM",
      details: `Đối soát server-side: ${summary.ordersTotal} đơn POS, ${summary.merchTotal} đơn Mer, ${summary.customersTotal} KH (${totalIssues} cảnh báo)`,
      actor_name: String(decoded.name || decoded.email || "Nhân viên"),
      actor_username: String(decoded.username || decoded.email || decoded.uid),
      actor_role: String(decoded.role || "staff"),
      platform: "web",
      metadata: { status: totalIssues === 0 ? "ok" : "warning" },
      created_at: FieldValue.serverTimestamp(),
      timestamp_ms: Date.now(),
    });

    return NextResponse.json({ ok: true, summary }, { headers });
  } catch (err) {
    console.error("admin reconcile error:", err);
    return NextResponse.json(
      { error: "Không thể chạy đối soát dữ liệu." },
      { status: 500, headers }
    );
  }
}
