import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";

export const runtime = "nodejs";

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

export async function POST(req: Request) {
  const headers = corsHeaders(req.headers.get("origin"));
  try {
    // Require valid Firebase Staff / Manager / Admin ID Token
    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!token) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401, headers });
    }
    const { adminAuth } = await getAdminServices();
    const decoded = await adminAuth.verifyIdToken(token);
    const isAuthorizedStaff =
      decoded.staff === true ||
      decoded.manager === true ||
      decoded.admin === true ||
      decoded.role === "admin" ||
      decoded.role === "manager" ||
      decoded.role === "superadmin";
    if (!isAuthorizedStaff) {
      return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403, headers });
    }

    const body = (await req.json().catch(() => ({}))) as { paths?: string[] };
    const allowedPrefixes = ["/", "/journal", "/mer"];
    const requested =
      Array.isArray(body.paths) && body.paths.length > 0 ? body.paths : ["/", "/journal"];

    const revalidated: string[] = [];
    for (const raw of requested.slice(0, 10)) {
      const p = String(raw || "").trim();
      if (allowedPrefixes.some((prefix) => p === prefix || p.startsWith(`${prefix}/`))) {
        revalidatePath(p);
        revalidated.push(p);
      }
    }

    return NextResponse.json({ ok: true, revalidated }, { headers });
  } catch (err) {
    console.error("revalidate error:", err);
    return NextResponse.json({ ok: false }, { status: 401, headers });
  }
}
