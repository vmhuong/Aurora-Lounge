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

interface LowIngredientInput {
  name?: string;
  stock?: number;
  minStock?: number;
  unit?: string;
}

interface LowDishInput {
  name?: string;
  remainingServings?: number;
  limitingIngredient?: string;
}

interface LockedDishInput {
  name?: string;
  reason?: string;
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

    const limiter = getRateLimiter("inventory-alert", 25, "10 m");
    if (limiter) {
      const { success } = await limiter.limit(getClientIp(req));
      if (!success) {
        return NextResponse.json(
          { ok: false, error: "Quá nhiều cảnh báo trong thời gian ngắn." },
          { status: 429, headers }
        );
      }
    }

    const body = await req.json();
    const lowIngredients: LowIngredientInput[] = Array.isArray(body?.lowIngredients)
      ? body.lowIngredients.slice(0, 20)
      : [];
    const lowDishes: LowDishInput[] = Array.isArray(body?.lowDishes)
      ? body.lowDishes.slice(0, 20)
      : [];
    const autoLockedDishes: LockedDishInput[] = Array.isArray(body?.autoLockedDishes)
      ? body.autoLockedDishes.slice(0, 20)
      : [];

    if (
      lowIngredients.length === 0 &&
      lowDishes.length === 0 &&
      autoLockedDishes.length === 0
    ) {
      return NextResponse.json({ ok: true, sent: false }, { headers });
    }

    const sections: string[] = [];

    if (lowIngredients.length > 0) {
      const lines = lowIngredients.map((item) => {
        const name = escapeTelegramHtml(String(item.name || "").trim());
        const stock = Number(item.stock ?? 0);
        const minStock = Number(item.minStock ?? 0);
        const unit = escapeTelegramHtml(String(item.unit || "").trim());
        const statusTag = stock <= 0 ? "<b>HẾT KHO (0)</b>" : `còn <b>${stock.toLocaleString("vi-VN")} ${unit}</b> (tối thiểu ${minStock.toLocaleString("vi-VN")})`;
        return `• ${name}: ${statusTag}`;
      });
      sections.push(`🚨 <b>Cảnh báo tồn kho nguyên liệu bếp</b>\n${lines.join("\n")}`);
    }

    if (lowDishes.length > 0) {
      const lines = lowDishes.map((d) => {
        const name = escapeTelegramHtml(String(d.name || "").trim());
        const rem = Math.max(0, Math.floor(Number(d.remainingServings ?? 0)));
        const lim = String(d.limitingIngredient || "").trim();
        return `• ${name}: còn khoảng <b>${rem} phần</b>${lim ? ` (thiếu ${escapeTelegramHtml(lim)})` : ""}`;
      });
      sections.push(`⚠️ <b>Món sắp hết trên thực đơn</b>\n${lines.join("\n")}`);
    }

    if (autoLockedDishes.length > 0) {
      const lines = autoLockedDishes.map((d) => {
        const name = escapeTelegramHtml(String(d.name || "").trim());
        const reason = String(d.reason || "").trim();
        return `• ${name}${reason ? ` (${escapeTelegramHtml(reason)})` : ""}`;
      });
      sections.push(`🔒 <b>Món đã tự động khóa do hết nguyên liệu</b>\n${lines.join("\n")}`);
    }

    const sent = await sendTelegramAlert(sections.join("\n\n"));
    return NextResponse.json({ ok: true, sent }, { headers });
  } catch (err: unknown) {
    console.error("inventory-alert error:", err);
    return NextResponse.json(
      { error: "Không thể gửi cảnh báo tồn kho." },
      { status: 500, headers }
    );
  }
}
