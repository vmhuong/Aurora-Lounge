import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const ALLOWED_ORIGINS = new Set([
  "https://qr-ordering-system-1b7d4.web.app",
  "https://qr-ordering-system-1b7d4.firebaseapp.com",
  "https://aurora-lounge.vercel.app",
  "http://localhost:3000",
  "http://localhost:8080",
]);

function corsHeaders(origin: string | null): Record<string, string> {
  const allow = origin && ALLOWED_ORIGINS.has(origin) ? origin : "*";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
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
    const body = (await req.json().catch(() => ({}))) as { paths?: string[] };
    const allowedPrefixes = ["/", "/journal", "/mer"];
    const requested = Array.isArray(body.paths) && body.paths.length > 0
      ? body.paths
      : ["/", "/journal"];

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
    return NextResponse.json({ ok: false }, { status: 500, headers });
  }
}
