import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { normalizePhone } from "@/lib/format";
import { getClientIp, getRateLimiter } from "@/lib/redis";
import { escapeTelegramHtml, sendTelegramAlert } from "@/lib/telegram";

export const runtime = "nodejs";

const ACTIVE_STATUSES = new Set(["pending_confirm", "reserved", "checked_in"]);
const MIN_GAP_MINUTES = 180; // 3 hours

function extractTimeHHMM(rawTime: unknown, rawReservedAt?: unknown): string {
  const s = String(rawTime || "").trim();
  const isoMatch = s.match(/^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2})/);
  if (isoMatch) return isoMatch[1];
  const shortMatch = s.match(/^(\d{2}:\d{2})/);
  if (shortMatch) return shortMatch[1];
  const r = String(rawReservedAt || "").trim();
  const rMatch = r.match(/^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2})/);
  return rMatch ? rMatch[1] : "";
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const tableId = String(body.table_id || "").trim().toUpperCase();
    const zone = String(body.zone || "A").trim().toUpperCase();
    const date = String(body.booking_date || "").trim();
    const time = String(body.booking_time || "").trim().slice(0, 5);
    const customerName = String(body.customer_name || "").trim().slice(0, 120);
    const cleanPhone = normalizePhone(body.customer_phone);
    const customerEmail = String(body.customer_email || "").trim().toLowerCase().slice(0, 254);
    const guests = Math.min(20, Math.max(1, Number(body.guests) || 2));
    const occasions = Array.isArray(body.occasions)
      ? body.occasions.map((x: unknown) => String(x)).slice(0, 10)
      : [];
    const note = String(body.note || "").trim().slice(0, 500);
    const userUid = String(body.user_uid || "").trim().slice(0, 128);

    if (!customerName || cleanPhone.length < 9) {
      return NextResponse.json(
        { error: "Vui lòng nhập đầy đủ họ tên và số điện thoại hợp lệ." },
        { status: 400 }
      );
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
      return NextResponse.json(
        { error: "Ngày hoặc giờ đặt bàn không hợp lệ." },
        { status: 400 }
      );
    }

    const bookingLimiter = getRateLimiter("create-booking", 10, "10 m");
    if (bookingLimiter) {
      const { success } = await bookingLimiter.limit(getClientIp(req));
      if (!success) {
        return NextResponse.json(
          { error: "Bạn thao tác đặt bàn quá nhanh. Vui lòng thử lại sau ít phút." },
          { status: 429 }
        );
      }
    }

    const { adminDb: db } = await getAdminServices();
    const code = `BK-${Math.floor(1000 + Math.random() * 9000)}`;
    const reqMins = toMinutes(time);
    const newBookingRef = db.collection("bookings").doc();

    await db.runTransaction(async (tx) => {
      // 0. Check closed dates configured in settings/booking_config
      const configRef = db.collection("settings").doc("booking_config");
      const configSnap = await tx.get(configRef);
      if (configSnap.exists) {
        const closedDates = Array.isArray(configSnap.data()?.closed_dates)
          ? configSnap.data()?.closed_dates
          : [];
        const matched = closedDates.find(
          (c: { date?: string; message?: string }) => String(c?.date || "").trim() === date
        );
        if (matched) {
          const msg =
            String(matched.message || "").trim() ||
            "Aurora tạm đóng cửa / ngừng nhận đặt bàn trong ngày này. Mong bạn chọn ngày khác nhé!";
          throw Object.assign(new Error(msg), { status: 403 });
        }
      }

      // 1. Check blocked phone
      const blockedRef = db.collection("blocked_phones").doc(cleanPhone);
      const blockedSnap = await tx.get(blockedRef);
      if (blockedSnap.exists) {
        throw Object.assign(
          new Error("Số điện thoại này tạm thời bị hạn chế đặt bàn online. Vui lòng gọi hotline."),
          { status: 403 }
        );
      }

      // 2. Check max 2 pending_confirm bookings per phone
      const pendingQuery = db
        .collection("bookings")
        .where("customer_phone", "==", cleanPhone)
        .where("status", "==", "pending_confirm");
      const pendingSnap = await tx.get(pendingQuery);
      if (pendingSnap.size >= 2) {
        throw Object.assign(
          new Error("SĐT này đang có 2 yêu cầu chờ xác nhận. Vui lòng đợi quán gọi lại hoặc liên hệ hotline."),
          { status: 429 }
        );
      }

      // 3. Atomic table slot lock + 3h gap check
      if (tableId) {
        const lockRef = db.collection("booking_locks").doc(`${tableId}_${date}`);
        await tx.get(lockRef);

        const sameDateQuery = db
          .collection("bookings")
          .where("booking_date", "==", date)
          .where("table_id", "==", tableId);
        const sameDateSnap = await tx.get(sameDateQuery);

        for (const docSnap of sameDateSnap.docs) {
          const d = docSnap.data();
          const st = String(d.status || "");
          if (!ACTIVE_STATUSES.has(st)) continue;
          const bTime = extractTimeHHMM(d.booking_time, d.reserved_at);
          if (!bTime) continue;
          const diff = Math.abs(reqMins - toMinutes(bTime));
          if (diff < MIN_GAP_MINUTES) {
            const label = st === "pending_confirm" ? "chờ xác nhận" : "đã được đặt";
            throw Object.assign(
              new Error(`Bàn ${tableId} vừa ${label} lúc ${bTime} (giãn cách tối thiểu 3 tiếng). Vui lòng chọn bàn hoặc khung giờ khác!`),
              { status: 409 }
            );
          }
        }

        tx.set(
          lockRef,
          {
            table_id: tableId,
            booking_date: date,
            last_booking_id: newBookingRef.id,
            updated_at: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }

      // 4. Write booking atomically + PII-free public slot in booking_slots
      const safeZone = zone === "B" || zone === "C" ? zone : "A";
      tx.set(newBookingRef, {
        booking_code: code,
        source: "web2",
        user_uid: userUid,
        table_id: tableId,
        zone: safeZone,
        customer_name: customerName,
        customer_phone: cleanPhone,
        customer_email: customerEmail,
        guests,
        guest_count: guests,
        booking_date: date,
        booking_time: time,
        reserved_at: `${date} ${time}`,
        occasions,
        note,
        status: "pending_confirm",
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });

      tx.set(db.collection("booking_slots").doc(newBookingRef.id), {
        table_id: tableId,
        zone: safeZone,
        booking_date: date,
        booking_time: time,
        reserved_at: `${date} ${time}`,
        status: "pending_confirm",
        updated_at: FieldValue.serverTimestamp(),
      });
    });

    sendTelegramAlert(
      `📅 <b>Yêu cầu đặt bàn mới #${escapeTelegramHtml(code)}</b>\n` +
        `• Khách: ${escapeTelegramHtml(customerName)} (${escapeTelegramHtml(cleanPhone)})\n` +
        `• Thời gian: <b>${escapeTelegramHtml(time)} · ${escapeTelegramHtml(date)}</b> (${guests} khách)\n` +
        `• Bàn: ${tableId ? `Bàn ${escapeTelegramHtml(tableId)}` : "Nhờ quán xếp"}`
    ).catch(() => {});

    return NextResponse.json({
      ok: true,
      id: newBookingRef.id,
      booking_code: code,
    });
  } catch (err: unknown) {
    const status =
      typeof err === "object" && err !== null && "status" in err
        ? Number((err as { status?: number }).status) || 500
        : 500;
    const message =
      err instanceof Error ? err.message : "Không thể gửi đặt bàn. Vui lòng thử lại.";
    return NextResponse.json({ error: message }, { status });
  }
}
