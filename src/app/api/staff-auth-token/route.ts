import crypto from "crypto";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PIN_SALT = "AURORA_PIN_SALT_2026_";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

async function getAdminServices() {
  const { cert, getApps, initializeApp } = await import("firebase-admin/app");
  const { getAuth } = await import("firebase-admin/auth");
  const { getFirestore } = await import("firebase-admin/firestore");

  if (!getApps().length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!raw) {
      throw new Error("Missing FIREBASE_SERVICE_ACCOUNT_JSON environment variable.");
    }
    const serviceAccount = JSON.parse(raw);
    initializeApp({
      credential: cert(serviceAccount),
    });
  }
  return {
    adminAuth: getAuth(),
    adminDb: getFirestore(),
  };
}

function hashStaffPin(pin: string): string {
  return crypto
    .createHash("sha256")
    .update(PIN_SALT + String(pin || "").trim())
    .digest("hex");
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const inputId = String(body?.username || body?.email || "").trim().toLowerCase();
    const pass = String(body?.password || body?.pin || "").trim();
    const platformReq = String(body?.platform || "web").toLowerCase();

    if (!inputId || !pass) {
      return NextResponse.json(
        { error: "Vui lòng nhập tài khoản và mật khẩu/PIN." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const { adminAuth, adminDb } = await getAdminServices();
    const staffSnap = await adminDb.collection("staff").get();
    const inputHash = hashStaffPin(pass);

    let matchedId = "";
    let matchedData: FirebaseFirestore.DocumentData | null = null;
    for (const docSnap of staffSnap.docs) {
      const s = docSnap.data() || {};
      const matchEmail = s.email && String(s.email).toLowerCase() === inputId;
      const matchUser = s.username && String(s.username).toLowerCase() === inputId;
      if (!matchEmail && !matchUser) continue;

      const matchHash = s.pin_hash && s.pin_hash === inputHash;
      const matchPlain =
        String(s.pin ?? "") === pass || String(s.password ?? "") === pass;
      if (matchHash || matchPlain) {
        matchedId = docSnap.id;
        matchedData = s;
        break;
      }
    }

    if (!matchedData) {
      return NextResponse.json(
        { error: "Sai tài khoản hoặc mật khẩu." },
        { status: 401, headers: CORS_HEADERS }
      );
    }

    const staffId = matchedId;
    const s = matchedData;

    if (s.status === "inactive") {
      return NextResponse.json(
        { error: "Tài khoản đã bị tạm khóa." },
        { status: 403, headers: CORS_HEADERS }
      );
    }

    if (platformReq === "web" && s.platform === "app") {
      return NextResponse.json(
        { error: "Tài khoản này chỉ dành cho App Android." },
        { status: 403, headers: CORS_HEADERS }
      );
    }

    const rawRole = String(s.role || "staff").trim().toLowerCase();
    const isAdminClaim = ["admin", "owner", "superadmin", "quản trị viên", "quan tri vien"].includes(rawRole);
    const isManagerClaim = ["manager", "quanly", "quan_ly", "quản lý"].includes(rawRole);

    const uid = `staff_${staffId}`;
    const customToken = await adminAuth.createCustomToken(uid, {
      role: isAdminClaim ? "admin" : isManagerClaim ? "manager" : rawRole,
      admin: isAdminClaim,
      manager: isManagerClaim,
      staff: true,
      username: String(s.username || inputId),
      name: String(s.name || s.username || "Nhân viên"),
      platform: String(s.platform || "web"),
    });

    return NextResponse.json(
      {
        ok: true,
        customToken,
        user: {
          id: staffId,
          username: String(s.username || inputId),
          name: String(s.name || s.username || "Nhân viên"),
          role: rawRole,
          platform: String(s.platform || "web"),
        },
      },
      { headers: CORS_HEADERS }
    );
  } catch (err: unknown) {
    console.error("staff-auth-token error:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error && err.message.includes("FIREBASE_SERVICE_ACCOUNT_JSON")
            ? "Thiếu FIREBASE_SERVICE_ACCOUNT_JSON trên Vercel."
            : "Lỗi cấp phiên đăng nhập bảo mật.",
      },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
