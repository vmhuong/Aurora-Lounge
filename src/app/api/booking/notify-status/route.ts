import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";
import { escapeHtml, sendAuroraMail, wrapAuroraEmailHtml } from "@/lib/mailer";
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
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!idToken) {
      return NextResponse.json({ error: "Thiếu xác thực." }, { status: 401, headers });
    }

    const { adminAuth, adminDb: db } = await getAdminServices();
    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch {
      return NextResponse.json({ error: "Token không hợp lệ." }, { status: 401, headers });
    }

    const isStaff = decoded.staff === true || decoded.manager === true || decoded.admin === true;
    if (!isStaff) {
      return NextResponse.json({ error: "Không có quyền." }, { status: 403, headers });
    }

    const limiter = getRateLimiter("booking-notify-status", 30, "1 m");
    const rl = await limiter.limit(decoded.uid);
    if (!rl.success) {
      return NextResponse.json({ error: "Thao tác quá nhanh, vui lòng thử lại sau." }, { status: 429, headers });
    }

    const body = await req.json();
    const bookingId = String(body?.bookingId || "").trim();
    const status = String(body?.status || "").trim();
    if (!bookingId || (status !== "reserved" && status !== "cancelled")) {
      return NextResponse.json({ error: "Thiếu bookingId hoặc status." }, { status: 400, headers });
    }

    const bkSnap = await db.collection("bookings").doc(bookingId).get();
    if (!bkSnap.exists) {
      return NextResponse.json({ error: "Không tìm thấy lịch đặt bàn." }, { status: 404, headers });
    }
    const bk = bkSnap.data() || {};
    if (String(bk.status || "").trim() !== status) {
      return NextResponse.json(
        { error: "Trạng thái đặt bàn trong hệ thống chưa khớp với yêu cầu gửi mail." },
        { status: 409, headers }
      );
    }

    let email = String(bk.customer_email || "").trim().toLowerCase();
    if (!email && bk.user_uid) {
      const uSnap = await db.collection("users").doc(String(bk.user_uid)).get();
      if (uSnap.exists) email = String(uSnap.data()?.email || "").trim().toLowerCase();
    }
    if (!email) {
      return NextResponse.json({ ok: true, emailSent: false, reason: "no_email" }, { headers });
    }

    const name = String(bk.customer_name || "Quý khách").trim();
    const tableGroup = Array.isArray(bk.table_group)
      ? bk.table_group.map((x: unknown) => String(x || "").trim().toUpperCase()).filter(Boolean)
      : [];
    const customTableLabel = String(body?.tableLabel || "").trim();
    const tableId =
      customTableLabel ||
      (tableGroup.length > 1 ? tableGroup.join(", ") : String(bk.table_id || "").trim());
    const dateStr = String(bk.booking_date || "").trim();
    const timeStr = String(bk.booking_time || "").trim();
    const guests = Number(bk.guest_count || bk.guests || 2);
    const code = String(bk.booking_code || bookingId.slice(0, 6).toUpperCase());
    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://aurora-lounge.vercel.app").replace(/\/+$/, "");

    const infoCard = `
      <div style="padding:14px 16px;background:#16211c;color:#efece6;border-radius:12px;font-size:13px;line-height:1.7;">
        <div>Mã đặt bàn: <strong style="color:#c89b3c;font-family:monospace;">#${escapeHtml(code)}</strong></div>
        <div>Thời gian: <strong>${escapeHtml(timeStr)}${dateStr ? ` · ${escapeHtml(dateStr)}` : ""}</strong></div>
        <div>Số khách: <strong>${guests} người</strong>${tableId ? ` · Bàn: <strong>${escapeHtml(tableId)}</strong>` : ""}</div>
      </div>
    `;

    const sent =
      status === "reserved"
        ? await sendAuroraMail({
            to: email,
            subject: `Xác nhận giữ bàn #${code} — Aurora Coffee & Lounge`,
            html: wrapAuroraEmailHtml({
              title: `Lịch đặt bàn #${code} đã được xác nhận!`,
              intro: `Xin chào ${name}, Aurora đã giữ chỗ cho bạn. Vui lòng đến đúng giờ để quán phục vụ chu đáo nhất.`,
              bodyHtml: infoCard,
              ctaLabel: "Xem lịch đặt bàn của tôi →",
              ctaUrl: `${siteUrl}/tai-khoan`,
            }),
          })
        : await sendAuroraMail({
            to: email,
            subject: `Thông báo hủy lịch đặt bàn #${code} — Aurora Coffee & Lounge`,
            html: wrapAuroraEmailHtml({
              title: `Lịch đặt bàn #${code} đã được hủy`,
              intro: `Xin chào ${name}, lịch đặt bàn của bạn tại Aurora đã được hủy. Nếu bạn muốn đổi sang khung giờ khác, hãy đặt lại bất cứ lúc nào nhé.`,
              bodyHtml: infoCard,
              ctaLabel: "Đặt bàn khung giờ khác →",
              ctaUrl: `${siteUrl}/dat-ban`,
            }),
          });

    return NextResponse.json({ ok: true, emailSent: sent }, { headers });
  } catch (err) {
    console.error("booking/notify-status error:", err);
    return NextResponse.json({ error: "Không thể gửi thông báo đặt bàn." }, { status: 500, headers });
  }
}
