import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { normalizePhone } from "@/lib/format";
import { getClientIp, getRateLimiter } from "@/lib/redis";
import { escapeTelegramHtml, sendTelegramAlert } from "@/lib/telegram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!idToken) {
      return NextResponse.json({ error: "Vui lòng đăng nhập để hủy đặt bàn." }, { status: 401 });
    }

    const limiter = getRateLimiter("booking-cancel", 10, "10 m");
    if (limiter) {
      const { success } = await limiter.limit(getClientIp(req));
      if (!success) {
        return NextResponse.json(
          { error: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút." },
          { status: 429 }
        );
      }
    }

    const { adminAuth, adminDb: db } = await getAdminServices();
    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch {
      return NextResponse.json({ error: "Phiên đăng nhập đã hết hạn." }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const bookingId = String(body?.bookingId || "").trim();
    const cancelGroup = body?.cancelGroup !== false;
    if (!bookingId) {
      return NextResponse.json({ error: "Thiếu mã đặt bàn cần hủy." }, { status: 400 });
    }

    // Resolve user's linked phone for ownership check
    const userSnap = await db.collection("users").doc(decoded.uid).get();
    const userLinkedPhone = normalizePhone(
      userSnap.exists ? (userSnap.data()?.linked_phone as string | undefined) : ""
    );

    const primaryRef = db.collection("bookings").doc(bookingId);
    const primarySnap = await primaryRef.get();
    if (!primarySnap.exists) {
      return NextResponse.json({ error: "Không tìm thấy lịch đặt bàn." }, { status: 404 });
    }
    const primaryData = primarySnap.data() || {};

    const ownsByUid = String(primaryData.user_uid || "") === decoded.uid;
    const ownsByPhone =
      userLinkedPhone.length >= 9 &&
      normalizePhone(primaryData.customer_phone) === userLinkedPhone;
    const isStaff =
      decoded.staff === true || decoded.manager === true || decoded.admin === true;

    if (!ownsByUid && !ownsByPhone && !isStaff) {
      return NextResponse.json(
        { error: "Bạn không có quyền hủy lịch đặt bàn này." },
        { status: 403 }
      );
    }

    // Find all sibling docs in the same booking_code group (for 2-table bookings)
    const bookingCode = String(primaryData.booking_code || "").trim();
    let targetIds: string[] = [bookingId];
    if (cancelGroup && bookingCode) {
      const siblingSnap = await db
        .collection("bookings")
        .where("booking_code", "==", bookingCode)
        .get();
      const matched = siblingSnap.docs
        .filter((d) => {
          const x = d.data() || {};
          const st = String(x.status || "");
          const primaryUid = String(primaryData.user_uid || "").trim();
          const primaryPhone = normalizePhone(primaryData.customer_phone);
          const sameOwner =
            (Boolean(primaryUid) && String(x.user_uid || "").trim() === primaryUid) ||
            (primaryPhone.length >= 9 && normalizePhone(x.customer_phone) === primaryPhone);
          return sameOwner && (st === "pending_confirm" || st === "reserved");
        })
        .map((d) => d.id);
      if (matched.length > 0) targetIds = Array.from(new Set([bookingId, ...matched]));
    }

    let cancelledTables: string[] = [];
    let cancelledCode = bookingCode || bookingId.slice(0, 6).toUpperCase();
    let cancelledCustomerName = String(primaryData.customer_name || "Khách hàng");
    let cancelledCustomerPhone = normalizePhone(primaryData.customer_phone);
    let cancelledTimeDisplay = String(
      primaryData.reserved_at ||
        (primaryData.booking_date && primaryData.booking_time
          ? `${primaryData.booking_date} ${primaryData.booking_time}`
          : primaryData.booking_time || "")
    );

    await db.runTransaction(async (tx) => {
      const snaps = await Promise.all(
        targetIds.map((id) => tx.get(db.collection("bookings").doc(id)))
      );

      const cancellable: Array<{
        id: string;
        ref: FirebaseFirestore.DocumentReference;
        tableId: string;
      }> = [];

      for (const s of snaps) {
        if (!s.exists) continue;
        const d = s.data() || {};
        const st = String(d.status || "");
        if (st !== "pending_confirm" && st !== "reserved") continue;
        const tId = String(d.table_id || "").trim().toUpperCase();
        cancellable.push({ id: s.id, ref: s.ref, tableId: tId });
      }

      if (cancellable.length === 0) {
        throw Object.assign(
          new Error("Lịch đặt bàn này đã được hủy hoặc hoàn tất trước đó."),
          { status: 409 }
        );
      }

      // Read affected table docs before writing
      const uniqueTableIds = Array.from(
        new Set(cancellable.map((c) => c.tableId).filter(Boolean))
      );
      const tableSnaps = await Promise.all(
        uniqueTableIds.map((tId) => tx.get(db.collection("tables").doc(tId)))
      );
      const cancellableIdSet = new Set(cancellable.map((c) => c.id));

      // Perform writes atomically
      for (const item of cancellable) {
        tx.set(
          item.ref,
          {
            status: "cancelled",
            cancelled_by: isStaff ? "staff" : "customer",
            cancelled_at: FieldValue.serverTimestamp(),
            updated_at: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        tx.set(
          db.collection("booking_slots").doc(item.id),
          {
            status: "cancelled",
            updated_at: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }

      // Clear table.booking summary if pointing to any cancelled booking
      for (let i = 0; i < uniqueTableIds.length; i++) {
        const tSnap = tableSnaps[i];
        if (!tSnap.exists) continue;
        const tb = tSnap.data()?.booking as { booking_id?: string } | undefined;
        if (tb && tb.booking_id && cancellableIdSet.has(String(tb.booking_id))) {
          tx.update(tSnap.ref, {
            booking: FieldValue.delete(),
            updated_at: FieldValue.serverTimestamp(),
          });
        }
      }

      cancelledTables = uniqueTableIds;
    });

    // Write immutable audit trail
    const tableSummary =
      cancelledTables.length > 0 ? `Bàn ${cancelledTables.join(", ")}` : "Chưa xếp bàn";
    try {
      await db.collection("audit_logs").add({
        action: isStaff ? "BOOKING_STAFF_CANCEL" : "BOOKING_CUSTOMER_CANCEL",
        category: "TABLE",
        details: `${isStaff ? "Nhân viên hủy" : "Khách tự hủy"} đặt bàn #${cancelledCode} (${tableSummary} · ${cancelledTimeDisplay})`,
        actor_name: isStaff
          ? String(decoded.name || decoded.email || "Staff")
          : cancelledCustomerName,
        actor_role: isStaff ? String(decoded.role || "staff") : "customer",
        device_source: "web2",
        metadata: {
          booking_id: bookingId,
          booking_code: cancelledCode,
          table: cancelledTables.join(", ") || "Chưa xếp",
          customer_phone: cancelledCustomerPhone,
          cancelled_ids: targetIds,
          status: "cancelled",
        },
        timestamp: FieldValue.serverTimestamp(),
      });
    } catch (auditErr) {
      console.warn("booking cancel audit error:", auditErr);
    }

    await sendTelegramAlert(
      `❌ <b>Khách vừa hủy đặt bàn #${escapeTelegramHtml(cancelledCode)}</b>\n` +
        `• Khách: ${escapeTelegramHtml(cancelledCustomerName)} (${escapeTelegramHtml(cancelledCustomerPhone)})\n` +
        `• Thời gian: <b>${escapeTelegramHtml(cancelledTimeDisplay)}</b>\n` +
        `• Bàn: ${escapeTelegramHtml(tableSummary)} (đã tự động trả trống trên /dat-ban)`
    );

    return NextResponse.json({
      ok: true,
      cancelledIds: targetIds,
      tables: cancelledTables,
    });
  } catch (err: unknown) {
    const status =
      typeof err === "object" && err !== null && "status" in err
        ? Number((err as { status?: number }).status) || 500
        : 500;
    const message =
      err instanceof Error ? err.message : "Không thể hủy đặt bàn lúc này.";
    return NextResponse.json({ error: message }, { status });
  }
}
