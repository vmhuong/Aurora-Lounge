import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";
import { getClientIp, getRateLimiter } from "@/lib/redis";
import {
  getTableSecretToken,
  normalizePosTableCode,
  verifyTableQrToken,
} from "@/lib/table-secrets";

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
    "Access-Control-Allow-Headers": "Content-Type",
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

/**
 * POST /api/pos/verify-table
 * Validates table QR token against staff-only `table_secrets/{tableId}`
 * without exposing `qr_token` on public `tables` documents.
 */
export async function POST(req: Request) {
  const headers = corsHeaders(req.headers.get("origin"));
  try {
    const rl = getRateLimiter("pos-verify-table", 40, "5 m");
    if (rl) {
      const { success } = await rl.limit(getClientIp(req));
      if (!success) {
        return NextResponse.json(
          { valid: false, error: "Bạn thao tác quá nhanh. Vui lòng thử lại sau." },
          { status: 429, headers }
        );
      }
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const cleanTable = normalizePosTableCode(body.tableId);
    const token = String(body.token || body.qrToken || "").trim();

    if (!cleanTable) {
      return NextResponse.json(
        { valid: false, error: "Mã bàn không hợp lệ." },
        { status: 400, headers }
      );
    }

    const { adminDb: db } = await getAdminServices();
    const tableSnap = await db.collection("tables").doc(cleanTable).get();
    if (!tableSnap.exists) {
      return NextResponse.json(
        { valid: false, reason: "not_found", error: "Bàn không tồn tại." },
        { status: 404, headers }
      );
    }

    const valid = await verifyTableQrToken(db, cleanTable, token);
    if (!valid) {
      return NextResponse.json(
        {
          valid: false,
          reason: "invalid_token",
          error: "Mã QR không hợp lệ hoặc đã được làm mới. Vui lòng quét lại mã trên bàn!",
        },
        { status: 403, headers }
      );
    }

    const tData = tableSnap.data() || {};
    const transferredTo = normalizePosTableCode(tData.transferred_to);
    const transferredAtMs =
      tData.transferred_at && typeof tData.transferred_at.toMillis === "function"
        ? tData.transferred_at.toMillis()
        : 0;
    const isFreshTransfer =
      Boolean(transferredTo) &&
      transferredTo !== cleanTable &&
      (!transferredAtMs || Date.now() - transferredAtMs < 6 * 60 * 60 * 1000);

    let transferredToToken = "";
    if (isFreshTransfer) {
      transferredToToken = await getTableSecretToken(db, transferredTo);
    }

    return NextResponse.json(
      {
        valid: true,
        tableId: cleanTable,
        status: String(tData.status || "available"),
        ...(isFreshTransfer
          ? { transferredTo, transferredToToken }
          : {}),
      },
      { headers }
    );
  } catch (err) {
    console.error("pos/verify-table error:", err);
    return NextResponse.json(
      { valid: false, error: "Không thể xác thực mã bàn lúc này." },
      { status: 500, headers }
    );
  }
}
