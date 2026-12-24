import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";
import { normalizePhone } from "@/lib/format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function toMillis(val: unknown): number {
  if (!val) return 0;
  if (typeof (val as { toMillis?: () => number }).toMillis === "function") {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof (val as { seconds?: number }).seconds === "number") {
    return (val as { seconds: number }).seconds * 1000;
  }
  const d = new Date(String(val));
  return Number.isNaN(d.getTime()) ? 0 : d.getTime();
}

function formatDateVi(ms: number): string {
  if (!ms) return "";
  return new Date(ms).toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getTierFromSpend(spend: number): { label: string; earnRate: number } {
  if (spend >= 15_000_000) return { label: "Kim Cương", earnRate: 10 };
  if (spend >= 5_000_000) return { label: "Vàng", earnRate: 7 };
  if (spend >= 2_000_000) return { label: "Bạc", earnRate: 5 };
  return { label: "Thành viên", earnRate: 3 };
}

export async function GET(req: Request) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!idToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { adminAuth, adminDb: db } = await getAdminServices();
    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userSnap = await db.collection("users").doc(decoded.uid).get();
    const uData = userSnap.exists ? userSnap.data() || {} : {};
    let linkedPhone = normalizePhone(uData.linked_phone);

    // Fallback for legacy accounts linked via phone_link_requests or customers.linked_uid
    if (!linkedPhone) {
      const approvedSnap = await db
        .collection("phone_link_requests")
        .where("uid", "==", decoded.uid)
        .where("status", "==", "approved")
        .limit(1)
        .get();
      if (!approvedSnap.empty) {
        linkedPhone = normalizePhone(approvedSnap.docs[0].data()?.phone);
      }
    }
    if (!linkedPhone) {
      const byUidSnap = await db
        .collection("customers")
        .where("linked_uid", "==", decoded.uid)
        .limit(1)
        .get();
      if (!byUidSnap.empty) {
        const c = byUidSnap.docs[0].data() || {};
        linkedPhone = normalizePhone(c.phone || byUidSnap.docs[0].id);
      }
    }

    if (!linkedPhone) {
      return NextResponse.json({
        ok: true,
        linkedPhone: null,
        points: Number(uData.points_balance || 0),
        totalSpend: 0,
        tier: getTierFromSpend(0),
        history: [],
      });
    }

    // Backfill users/{uid}.linked_phone cleanly if missing (keeps future Firestore rules happy)
    if (!uData.linked_phone && linkedPhone) {
      await db.collection("users").doc(decoded.uid).set({ linked_phone: linkedPhone }, { merge: true });
    }

    // Read customer live summary (by doc ID or phone field) & auto-repair skeleton/prefix-only names
    let cData: Record<string, unknown> | null = null;
    const custDoc = await db.collection("customers").doc(linkedPhone).get();
    if (custDoc.exists) {
      cData = custDoc.data() || null;
      const emailStr = String(cData?.linked_email || uData.email || decoded.email || "").toLowerCase();
      const emailPrefix = emailStr.includes("@") ? emailStr.split("@")[0] : "";
      const rawAuthName = String(decoded.name || "").trim();
      const rawUserDocName = String(uData.displayName || "").trim();
      const bestName =
        rawAuthName && rawAuthName.toLowerCase() !== emailPrefix
          ? rawAuthName
          : rawUserDocName && rawUserDocName.toLowerCase() !== emailPrefix
          ? rawUserDocName
          : rawAuthName || rawUserDocName || emailStr || "Khách hàng";
      const currName = String(cData?.name || "").trim();
      const nameIsPrefix = Boolean(currName && emailPrefix && currName.toLowerCase() === emailPrefix && bestName.toLowerCase() !== emailPrefix);

      if (cData && (!cData.phone || !currName || nameIsPrefix || !cData.linked_email || !cData.linked_uid)) {
        const repairName = nameIsPrefix || !currName ? bestName : currName;
        await custDoc.ref.set(
          {
            name: repairName,
            phone: linkedPhone,
            linked_uid: cData.linked_uid || decoded.uid,
            linked_email: emailStr,
            birthday: cData.birthday || uData.birthday || "",
            points: typeof cData.points === "number" ? cData.points : Number(uData.points_balance || 0),
            total_spend: typeof cData.total_spend === "number" ? cData.total_spend : 0,
            tier: cData.tier || "member",
            created_at: cData.created_at || uData.created_at || new Date(),
            updated_at: new Date(),
          },
          { merge: true }
        );
      }
    } else {
      const qCust = await db.collection("customers").where("phone", "==", linkedPhone).limit(1).get();
      if (!qCust.empty) cData = qCust.docs[0].data() || null;
    }

    const points = Number(cData?.points ?? cData?.points_balance ?? uData.points_balance ?? 0);
    const totalSpend = Number(cData?.total_spend ?? cData?.totalSpend ?? 0);
    const tier = getTierFromSpend(totalSpend);

    // Fetch ALL loyalty_transactions & orders for linkedPhone using Admin SDK
    const [loyaltySnap, ordersSnap] = await Promise.all([
      db.collection("loyalty_transactions").where("customer_phone", "==", linkedPhone).get(),
      db.collection("orders").where("customer_phone", "==", linkedPhone).get(),
    ]);

    const seenOrderIds = new Set<string>();
    const combined: Array<{ tsMs: number; row: Record<string, unknown> }> = [];

    loyaltySnap.docs.forEach((d) => {
      const tx = d.data() || {};
      const rawOrderId = String(tx.order_id || "").trim();
      const isManual =
        rawOrderId === "MANUAL_ADJUST" ||
        rawOrderId === "MANUAL_INIT" ||
        String(tx.table_name || "").toUpperCase() === "ADMIN";
      if (rawOrderId && !isManual) seenOrderIds.add(rawOrderId);
      const cleanTable = String(tx.table_name || "")
        .replace(/^bàn\s+/i, "")
        .trim();
      const tsMs = toMillis(tx.created_at);
      combined.push({
        tsMs,
        row: {
          id: `tx_${d.id}`,
          orderId: !isManual && rawOrderId ? rawOrderId : undefined,
          table_id: isManual ? "" : cleanTable,
          total: Number(tx.bill_total ?? tx.net_paid ?? 0),
          points_earned: Number(tx.points_earned ?? 0) > 0 ? Number(tx.points_earned) : undefined,
          points_used: Number(tx.points_used ?? 0) > 0 ? Number(tx.points_used) : undefined,
          dateLabel: formatDateVi(tsMs),
          itemsSummary: isManual ? String(tx.note || "Điều chỉnh điểm từ cửa hàng") : "Đã thanh toán",
          isManualAdjust: isManual,
        },
      });
    });

    ordersSnap.docs.forEach((d) => {
      if (seenOrderIds.has(d.id)) return;
      const o = d.data() || {};
      const status = String(o.status || "settled").toLowerCase();
      const rawNote = String(o.note || "").toLowerCase();
      if (
        status === "cancelled" ||
        status === "transferred" ||
        status === "merged" ||
        rawNote.includes("chuyển hết món") ||
        rawNote.includes("gộp bàn")
      ) {
        return;
      }
      const isSettled = status === "settled" || status === "paid" || status === "completed";
      const totalAmt = Number(o.total_amount ?? o.total ?? 0);
      // Bỏ qua các đơn rỗng 0đ chưa từng thanh toán (tách/chuyển bàn cũ)
      if (!isSettled && totalAmt === 0) return;

      const tsMs = toMillis(o.created_at || o.updated_at);
      const cleanTable = String(o.table_id || "").replace(/^bàn\s+/i, "").trim();
      combined.push({
        tsMs,
        row: {
          id: `ord_${d.id}`,
          orderId: d.id,
          table_id: cleanTable,
          total: totalAmt,
          dateLabel: formatDateVi(tsMs),
          itemsSummary: isSettled ? "Đã thanh toán" : "Đang phục vụ",
          isManualAdjust: false,
        },
      });
    });

    combined.sort((a, b) => b.tsMs - a.tsMs);

    return NextResponse.json({
      ok: true,
      linkedPhone,
      points,
      totalSpend,
      tier,
      history: combined.map((x) => x.row),
    });
  } catch (err) {
    console.error("member history API error:", err);
    return NextResponse.json({ error: "Không thể tải lịch sử sử dụng." }, { status: 500 });
  }
}
