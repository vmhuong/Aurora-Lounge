import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";
import { getClientIp, getRateLimiter } from "@/lib/redis";
import { escapeTelegramHtml, sendTelegramAlert } from "@/lib/telegram";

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
  return new NextResponse(null, {
    status: 204,
    headers: corsHeaders(req.headers.get("origin")),
  });
}

function fmtVnd(n: unknown): string {
  return `${Math.round(Number(n || 0)).toLocaleString("vi-VN")}đ`;
}

export async function POST(req: Request) {
  const headers = corsHeaders(req.headers.get("origin"));
  try {
    const authHeader = req.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!idToken) {
      return NextResponse.json({ error: "Thiếu xác thực." }, { status: 401, headers });
    }

    const { adminAuth } = await getAdminServices();
    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch {
      return NextResponse.json({ error: "Token không hợp lệ." }, { status: 401, headers });
    }

    const isStaff =
      decoded.staff === true || decoded.manager === true || decoded.admin === true;
    if (!isStaff) {
      return NextResponse.json({ error: "Không có quyền." }, { status: 403, headers });
    }

    const limiter = getRateLimiter("shift-report", 15, "10 m");
    if (limiter) {
      const { success } = await limiter.limit(getClientIp(req));
      if (!success) {
        return NextResponse.json(
          { error: "Gửi báo cáo quá nhanh." },
          { status: 429, headers }
        );
      }
    }

    const body = await req.json();
    const staffName = String(body?.staffName || "Thu ngân").trim().slice(0, 80);
    const closedBy = String(body?.closedBy || staffName).trim().slice(0, 80);
    const deviceSource = String(body?.deviceSource || "web1").trim().toUpperCase();
    const openingCash = Number(body?.openingCash || 0);
    const cashRev = Number(body?.cashRev || 0);
    const transferRev = Number(body?.transferRev || 0);
    const totalRev = cashRev + transferRev;
    const expectedDrawerCash = Number(body?.expectedDrawerCash ?? openingCash + cashRev);
    const actualCash = Number(body?.actualCash || 0);
    const diffCash = Number(body?.diffCash ?? actualCash - expectedDrawerCash);
    const orderCount = Math.max(0, Math.floor(Number(body?.orderCount || 0)));
    const note = String(body?.note || "").trim().slice(0, 250);

    const diffEmoji = diffCash === 0 ? "✅" : diffCash > 0 ? "📈" : "🚨";
    const diffLabel =
      diffCash === 0
        ? "Khớp két (0đ)"
        : `${diffCash > 0 ? "+" : ""}${fmtVnd(diffCash)} (${diffCash > 0 ? "Dư két" : "THIẾU KÉT"})`;

    const msg =
      `🧾 <b>BÁO CÁO CHỐT CA POS (${escapeTelegramHtml(deviceSource)})</b>\n` +
      `• Người mở/đóng: <b>${escapeTelegramHtml(staffName)}</b>` +
      (closedBy !== staffName ? ` → ${escapeTelegramHtml(closedBy)}` : "") +
      `\n` +
      `• Số hóa đơn: <b>${orderCount} đơn</b> · Tổng DT: <b>${fmtVnd(totalRev)}</b>\n` +
      `• Tiền mặt: ${fmtVnd(cashRev)} | Chuyển khoản: ${fmtVnd(transferRev)}\n` +
      `• Đầu két: ${fmtVnd(openingCash)} → Kỳ vọng: <b>${fmtVnd(expectedDrawerCash)}</b>\n` +
      `• Thực đếm: <b>${fmtVnd(actualCash)}</b>\n` +
      `${diffEmoji} Chênh lệch két: <b>${escapeTelegramHtml(diffLabel)}</b>` +
      (note ? `\n• Ghi chú: ${escapeTelegramHtml(note)}` : "");

    const sent = await sendTelegramAlert(msg);
    return NextResponse.json({ ok: true, sent }, { headers });
  } catch (err) {
    console.error("shift-report error:", err);
    return NextResponse.json(
      { error: "Không thể gửi báo cáo chốt ca." },
      { status: 500, headers }
    );
  }
}
