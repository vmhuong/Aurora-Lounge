import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { normalizePhone } from "@/lib/format";
import { safeEqualString } from "@/lib/otp-crypto";
import { resolveCustomerInTransaction } from "@/lib/customer-lookup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_NO_SHOW_MINUTES = 30;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

async function isAuthorized(req: Request): Promise<boolean> {
  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  const cronSecret = process.env.CRON_SECRET?.trim();
  if (cronSecret && token && safeEqualString(token, cronSecret)) return true;

  if (token) {
    try {
      const { adminAuth } = await getAdminServices();
      const decoded = await adminAuth.verifyIdToken(token);
      if (decoded.staff === true || decoded.manager === true || decoded.admin === true) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

/** Parse booking date+time in Vietnam timezone (UTC+7) to UTC epoch ms. */
function parseBookingVnEpochMs(bookingDate: unknown, bookingTime: unknown, reservedAt?: unknown): number {
  const rawTime = String(bookingTime || "").trim();
  const rawDate = String(bookingDate || "").trim();
  const rawRes = String(reservedAt || "").trim();

  let datePart = "";
  let timePart = "";

  const isoMatch = rawTime.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
  if (isoMatch) {
    datePart = isoMatch[1];
    timePart = isoMatch[2];
  } else {
    const resMatch = rawRes.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
    if (resMatch) {
      datePart = resMatch[1];
      timePart = resMatch[2];
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate) && /^\d{2}:\d{2}/.test(rawTime)) {
      datePart = rawDate;
      timePart = rawTime.slice(0, 5);
    }
  }

  if (!datePart || !timePart) return 0;
  const [y, m, d] = datePart.split("-").map(Number);
  const [hh, mm] = timePart.split(":").map(Number);
  if (!y || !m || !d) return 0;
  // Convert VN wall-clock time to UTC epoch ms
  return Date.UTC(y, m - 1, d, hh || 0, mm || 0, 0, 0) - VN_OFFSET_MS;
}

async function runExpireBookings() {
  const { adminDb: db } = await getAdminServices();

  // Read admin-configurable no-show timeout from settings/booking_config
  const cfgSnap = await db.collection("settings").doc("booking_config").get();
  const rawMinutes = Number(cfgSnap.exists ? cfgSnap.data()?.no_show_expire_minutes : DEFAULT_NO_SHOW_MINUTES);
  const graceMinutes =
    Number.isFinite(rawMinutes) && rawMinutes >= 5 && rawMinutes <= 240
      ? Math.round(rawMinutes)
      : DEFAULT_NO_SHOW_MINUTES;
  const graceMs = graceMinutes * 60 * 1000;

  const snap = await db
    .collection("bookings")
    .where("status", "in", ["reserved", "pending_confirm"])
    .limit(200)
    .get();

  const nowMs = Date.now();
  let scanned = 0;
  let expired = 0;
  const expiredIds: string[] = [];

  for (const docSnap of snap.docs) {
    scanned++;
    const bk = docSnap.data() || {};
    const bookingMs = parseBookingVnEpochMs(bk.booking_date, bk.booking_time, bk.reserved_at);
    if (!bookingMs || nowMs < bookingMs + graceMs) continue;

    try {
      const tableId = String(bk.table_id || "").trim().replace(/^(BÀN|BAN|TABLE)\s*/i, "").toUpperCase();
      const phone = normalizePhone(bk.customer_phone as string | undefined);

      await db.runTransaction(async (tx) => {
        // Reads before writes
        const freshSnap = await tx.get(docSnap.ref);
        if (!freshSnap.exists) return;
        const fresh = freshSnap.data() || {};
        if (fresh.status !== "reserved" && fresh.status !== "pending_confirm") return;

        const tableRef = tableId ? db.collection("tables").doc(tableId) : null;
        const tableSnap = tableRef ? await tx.get(tableRef) : null;
        const resolvedCust =
          phone.length >= 9 ? await resolveCustomerInTransaction(db, tx, phone) : null;
        const custRef = resolvedCust ? resolvedCust.ref : null;
        const custSnap = resolvedCust ? resolvedCust.snap : null;

        // Writes
        tx.update(docSnap.ref, {
          status: "expired",
          expire_reason: `Tự động hủy quá ${graceMinutes} phút chưa nhận bàn (Cron)`,
          expired_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });

        tx.set(
          db.collection("booking_slots").doc(docSnap.id),
          {
            status: "expired",
            updated_at: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );

        if (tableRef && tableSnap?.exists) {
          const tBooking = tableSnap.data()?.booking as { booking_id?: string } | undefined;
          if (tBooking && tBooking.booking_id === docSnap.id) {
            tx.update(tableRef, {
              booking: FieldValue.delete(),
              updated_at: FieldValue.serverTimestamp(),
            });
          }
        }

        if (custRef && custSnap?.exists && fresh.status === "reserved") {
          tx.update(custRef, {
            no_show_count: FieldValue.increment(1),
            updated_at: FieldValue.serverTimestamp(),
          });
        }

        tx.set(db.collection("audit_logs").doc(), {
          action: "BOOKING_AUTO_EXPIRE",
          category: "SYSTEM",
          details: `Tự động hủy đặt bàn ${tableId ? `Bàn ${tableId}` : "(chưa xếp bàn)"} của ${String(fresh.customer_name || "Khách")} do quá ${graceMinutes} phút chưa đến`,
          actor_name: "Hệ thống tự động",
          actor_username: "cron",
          actor_role: "system",
          platform: "system",
          metadata: {
            booking_id: docSnap.id,
            table: tableId || null,
            grace_minutes: graceMinutes,
            status: "expired",
          },
          created_at: FieldValue.serverTimestamp(),
          timestamp_ms: Date.now(),
        });
      });

      expired++;
      expiredIds.push(docSnap.id);
    } catch (err) {
      console.error("expire-bookings failed for", docSnap.id, err);
    }
  }

  return { ok: true, graceMinutes, scanned, expired, expiredIds };
}

export async function GET(req: Request) {
  if (!(await isAuthorized(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const result = await runExpireBookings();
  return NextResponse.json(result);
}

export async function POST(req: Request) {
  if (!(await isAuthorized(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const result = await runExpireBookings();
  return NextResponse.json(result);
}
