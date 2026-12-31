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

    const email = String(decoded.email || "").trim().toLowerCase();
    const userSnap = await db.collection("users").doc(decoded.uid).get();
    const linkedPhone = userSnap.exists ? normalizePhone(userSnap.data()?.linked_phone) : "";

    const queries = [db.collection("voucher_codes").where("target_uid", "==", decoded.uid).get()];
    if (email) {
      queries.push(db.collection("voucher_codes").where("target_email", "==", email).get());
    }
    if (linkedPhone) {
      queries.push(db.collection("voucher_codes").where("target_phone", "==", linkedPhone).get());
    }

    const snaps = await Promise.all(queries);
    const merged = new Map<string, Record<string, unknown>>();
    const now = Date.now();

    snaps.forEach((snap) => {
      snap.forEach((docSnap) => {
        if (merged.has(docSnap.id)) return;
        const v = docSnap.data() || {};
        const validFromMs = toMillis(v.valid_from);
        const validToMs = toMillis(v.valid_to);
        const rawStatus = String(v.status || "available");
        if (rawStatus === "disabled") return;
        const isExpired = validToMs > 0 && now > validToMs && rawStatus !== "used";
        const isUpcoming = validFromMs > 0 && now < validFromMs && rawStatus === "available";
        const computedStatus =
          rawStatus === "used" ? "used" : isExpired ? "expired" : isUpcoming ? "upcoming" : "available";

        merged.set(docSnap.id, {
          id: docSnap.id,
          code: String(v.code || docSnap.id),
          campaign_name: String(v.campaign_name || "Ưu đãi Aurora"),
          source: String(v.source || "manual"),
          scope: String(v.scope || "both"),
          type: String(v.type || "fixed"),
          value: Number(v.value || 0),
          max_discount: Number(v.max_discount || 0),
          min_bill: Number(v.min_bill || 0),
          owner_only: Boolean(v.owner_only),
          custom_message: String(v.custom_message || ""),
          valid_from_ms: validFromMs,
          valid_to_ms: validToMs,
          status: computedStatus,
        });
      });
    });

    const order: Record<string, number> = { available: 0, upcoming: 1, used: 2, expired: 3 };
    const list = Array.from(merged.values()).sort((a, b) => {
      const sa = order[String(a.status)] ?? 9;
      const sb = order[String(b.status)] ?? 9;
      if (sa !== sb) return sa - sb;
      return Number(b.valid_to_ms || 0) - Number(a.valid_to_ms || 0);
    });

    return NextResponse.json({ ok: true, vouchers: list });
  } catch (err) {
    console.error("member vouchers API error:", err);
    return NextResponse.json({ error: "Không thể tải ví voucher." }, { status: 500 });
  }
}
