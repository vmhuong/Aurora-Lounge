import crypto from "crypto";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { HOTLINE_DISPLAY, normalizePhone } from "@/lib/format";
import {
  checkDiningTableBlocked,
  checkTableBookingLocked,
  extractTimestampMs,
  parseVNDateTimeMs,
} from "@/lib/booking-availability";
import { getClientIp, getRateLimiter } from "@/lib/redis";
import { escapeTelegramHtml, sendTelegramAlert } from "@/lib/telegram";

export const runtime = "nodejs";

const ACTIVE_STATUSES = new Set(["pending_confirm", "reserved", "checked_in"]);
const MIN_GAP_MINUTES = 180; // 3 hours
const MAX_TABLES_PER_BOOKING = 2;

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
    const rawTableIds: string[] = Array.isArray(body.table_ids)
      ? body.table_ids.map((x: unknown) => String(x || "").trim().toUpperCase()).filter(Boolean)
      : body.table_id
      ? [String(body.table_id).trim().toUpperCase()].filter(Boolean)
      : [];
    const tableIds = Array.from(new Set(rawTableIds));

    if (tableIds.length > MAX_TABLES_PER_BOOKING) {
      return NextResponse.json(
        {
          error: `Đặt từ 3 bàn trở lên vui lòng gọi hotline ${HOTLINE_DISPLAY} để được hỗ trợ ghép bàn đẹp nhất!`,
        },
        { status: 400 }
      );
    }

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
    // SECURITY: NEVER trust client-supplied body.user_uid — derive strictly from verified Bearer token
    let userUid = "";
    const authHeader = req.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (idToken) {
      try {
        const { adminAuth } = await getAdminServices();
        const decoded = await adminAuth.verifyIdToken(idToken);
        userUid = decoded.uid;
      } catch {
        userUid = "";
      }
    }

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
    // Validate calendar date round-trip (reject impossible dates like 2026-02-31)
    const [yy, mm, dd] = date.split("-").map(Number);
    const checkDate = new Date(Date.UTC(yy, mm - 1, dd));
    if (
      checkDate.getUTCFullYear() !== yy ||
      checkDate.getUTCMonth() + 1 !== mm ||
      checkDate.getUTCDate() !== dd
    ) {
      return NextResponse.json(
        { error: "Ngày đặt bàn không tồn tại trên lịch. Vui lòng kiểm tra lại." },
        { status: 400 }
      );
    }
    const reqDateTimeMs = parseVNDateTimeMs(date, time);
    if (Number.isNaN(reqDateTimeMs) || reqDateTimeMs < Date.now() - 5 * 60 * 1000) {
      return NextResponse.json(
        { error: "Không thể đặt bàn vào ngày hoặc giờ trong quá khứ. Vui lòng chọn thời gian khác!" },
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

    // Optional Cloudflare Turnstile verification (active automatically when TURNSTILE_SECRET_KEY is configured)
    const turnstileSecret = String(process.env.TURNSTILE_SECRET_KEY || "").trim();
    if (turnstileSecret) {
      const turnstileToken = String(body.turnstile_token || "").trim();
      if (!turnstileToken) {
        return NextResponse.json(
          { error: "Vui lòng hoàn thành xác minh chống spam trước khi đặt bàn." },
          { status: 400 }
        );
      }
      try {
        const cfResp = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            secret: turnstileSecret,
            response: turnstileToken,
            remoteip: getClientIp(req),
          }),
        });
        const cfData = (await cfResp.json().catch(() => ({}))) as { success?: boolean };
        if (!cfData.success) {
          return NextResponse.json(
            { error: "Xác minh chống spam không hợp lệ hoặc đã hết hạn. Vui lòng thử lại." },
            { status: 400 }
          );
        }
      } catch (cfErr) {
        console.warn("Turnstile verification network error:", cfErr);
        return NextResponse.json(
          { error: "Dịch vụ xác minh chống spam tạm thời gián đoạn. Vui lòng thử lại sau." },
          { status: 503 }
        );
      }
    }

    const { adminDb: db } = await getAdminServices();
    const code = `BK-${crypto.randomInt(100000, 1000000)}`;
    const reqMins = toMinutes(time);
    const targetTables = tableIds.length > 0 ? tableIds : [""];
    const bookingRefs = targetTables.map(() => db.collection("bookings").doc());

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

      // 2. Check max 2 pending_confirm booking requests per phone (grouped by booking_code)
      const pendingQuery = db
        .collection("bookings")
        .where("customer_phone", "==", cleanPhone)
        .where("status", "==", "pending_confirm");
      const pendingSnap = await tx.get(pendingQuery);
      const pendingCodes = new Set(
        pendingSnap.docs.map((d) => String(d.data()?.booking_code || d.id))
      );
      if (pendingCodes.size >= 2) {
        throw Object.assign(
          new Error("SĐT này đang có 2 yêu cầu chờ xác nhận. Vui lòng đợi quán gọi lại hoặc liên hệ hotline."),
          { status: 429 }
        );
      }

      // 3. Atomic table slot lock + live dining check + 3h gap check for ALL selected tables (reads before writes)
      const lockRefs: { tId: string; ref: FirebaseFirestore.DocumentReference }[] = [];
      const nowMs = Date.now();
      for (const tId of tableIds) {
        const lockRef = db.collection("booking_locks").doc(`${tId}_${date}`);
        await tx.get(lockRef);
        lockRefs.push({ tId, ref: lockRef });

        // 3a. Live POS table existence, lock & dining status check
        const tableSnap = await tx.get(db.collection("tables").doc(tId));
        if (!tableSnap.exists) {
          throw Object.assign(
            new Error(`Bàn ${tId} không tồn tại trong hệ thống. Vui lòng chọn bàn hợp lệ!`),
            { status: 400 }
          );
        }
        {
          const tData = tableSnap.data() || {};
          if (
            checkTableBookingLocked(
              tData.booking_locked,
              tData.booking_lock_until_date,
              date
            )
          ) {
            throw Object.assign(
              new Error(
                `Bàn ${tId} hiện đang tạm ngưng nhận đặt trực tuyến. Vui lòng chọn bàn khác hoặc gọi hotline ${HOTLINE_DISPLAY}!`
              ),
              { status: 409 }
            );
          }
          const startedMs =
            extractTimestampMs(tData.dining_started_at) ??
            extractTimestampMs(tData.updated_at);
          const diningCheck = checkDiningTableBlocked(
            String(tData.status || ""),
            startedMs,
            date,
            time,
            nowMs
          );
          if (diningCheck.blocked) {
            throw Object.assign(
              new Error(
                `Bàn ${tId} hiện đang có khách phục vụ (dự kiến trống từ ${diningCheck.unlockHHMM}). Vui lòng chọn bàn hoặc khung giờ khác!`
              ),
              { status: 409 }
            );
          }
        }

        const sameDateQuery = db
          .collection("bookings")
          .where("booking_date", "==", date)
          .where("table_id", "==", tId);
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
              new Error(`Bàn ${tId} vừa ${label} lúc ${bTime} (giãn cách tối thiểu 3 tiếng). Vui lòng chọn bàn hoặc khung giờ khác!`),
              { status: 409 }
            );
          }
        }
      }

      // 4. Write locks, bookings, and PII-free public slots atomically
      const safeZone = zone === "B" || zone === "C" ? zone : "A";
      lockRefs.forEach(({ tId, ref }, idx) => {
        tx.set(
          ref,
          {
            table_id: tId,
            booking_date: date,
            last_booking_id: bookingRefs[idx].id,
            updated_at: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      });

      targetTables.forEach((tId, idx) => {
        const ref = bookingRefs[idx];
        tx.set(ref, {
          booking_code: code,
          source: "web2",
          user_uid: userUid,
          table_id: tId,
          table_group: tableIds,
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

        tx.set(db.collection("booking_slots").doc(ref.id), {
          table_id: tId,
          zone: safeZone,
          booking_date: date,
          booking_time: time,
          reserved_at: `${date} ${time}`,
          status: "pending_confirm",
          updated_at: FieldValue.serverTimestamp(),
        });
      });
    });

    const tableSummary =
      tableIds.length > 0
        ? `Bàn ${tableIds.map(escapeTelegramHtml).join(", ")}`
        : "Nhờ quán xếp";

    await sendTelegramAlert(
      `📅 <b>Yêu cầu đặt bàn mới #${escapeTelegramHtml(code)}</b>\n` +
        `• Khách: ${escapeTelegramHtml(customerName)} (${escapeTelegramHtml(cleanPhone)})\n` +
        `• Thời gian: <b>${escapeTelegramHtml(time)} · ${escapeTelegramHtml(date)}</b> (${guests} khách)\n` +
        `• Bàn: ${tableSummary}`
    );

    return NextResponse.json({
      ok: true,
      id: bookingRefs[0].id,
      ids: bookingRefs.map((r) => r.id),
      booking_code: code,
      table_ids: tableIds,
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
