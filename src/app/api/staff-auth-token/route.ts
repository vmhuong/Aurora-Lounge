import crypto from "crypto";
import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";
import { getClientIp, getRateLimiter } from "@/lib/redis";
import { safeEqualString } from "@/lib/otp-crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PIN_SALT = "AURORA_PIN_SALT_2026_";

const ALLOWED_ORIGINS = new Set([
  "https://qr-ordering-system-1b7d4.web.app",
  "https://qr-ordering-system-1b7d4.firebaseapp.com",
  "https://aurora-lounge.vercel.app",
]);

function getCorsHeaders(origin: string | null): Record<string, string> {
  const isLocal = Boolean(origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin));
  const allowed = !origin || ALLOWED_ORIGINS.has(origin) || isLocal;
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
  if (allowed && origin) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

// Lightweight in-memory brute-force guard (10 failed attempts per 5 minutes per IP/username)
const RATE_WINDOW_MS = 5 * 60 * 1000;
const RATE_MAX_ATTEMPTS = 10;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now > entry.resetAt) return true;
  return entry.count < RATE_MAX_ATTEMPTS;
}

function recordFailedAttempt(key: string) {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
  } else {
    entry.count += 1;
  }
  if (loginAttempts.size > 500) {
    for (const [k, v] of loginAttempts.entries()) {
      if (now > v.resetAt) loginAttempts.delete(k);
    }
  }
}

function clearRateLimit(key: string) {
  loginAttempts.delete(key);
}

function hashStaffPin(pin: string): string {
  return crypto
    .createHash("sha256")
    .update(PIN_SALT + String(pin || "").trim())
    .digest("hex");
}

export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: getCorsHeaders(req.headers.get("origin")) });
}

const OWNER_ADMIN_EMAILS = new Set(["vmhuong05@gmail.com"]);

export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  const isLocal = Boolean(origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin));
  const CORS_HEADERS = getCorsHeaders(origin);
  if (origin && !ALLOWED_ORIGINS.has(origin) && !isLocal) {
    return NextResponse.json({ error: "Origin không được phép." }, { status: 403, headers: CORS_HEADERS });
  }
  const clientIp =
    (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
    req.headers.get("x-real-ip") ||
    "unknown";
  try {
    const body = await req.json();
    const idToken = typeof body?.idToken === "string" ? body.idToken.trim() : "";
    const inputId = String(body?.username || body?.email || "").trim().toLowerCase();
    const pass = String(body?.password || body?.pin || "").trim();
    const platformReq = String(body?.platform || "web").toLowerCase();
    const rateKey = `${clientIp}:${inputId || "token"}`;
    const redisLimiter = getRateLimiter("staff-login", 10, "5 m");
    if (redisLimiter) {
      const { success } = await redisLimiter.limit(rateKey);
      if (!success) {
        return NextResponse.json(
          { error: "Bạn đã thử quá nhiều lần. Vui lòng đợi 5 phút rồi thử lại." },
          { status: 429, headers: CORS_HEADERS }
        );
      }
    }
    if (inputId) {
      const acctLimiter = getRateLimiter("staff-login-acct", 10, "15 m");
      if (acctLimiter) {
        const { success } = await acctLimiter.limit(inputId);
        if (!success) {
          return NextResponse.json(
            { error: "Tài khoản tạm khóa đăng nhập 15 phút do thử sai nhiều lần." },
            { status: 429, headers: CORS_HEADERS }
          );
        }
      }
    }
    if (!checkRateLimit(rateKey)) {
      return NextResponse.json(
        { error: "Bạn đã thử sai quá nhiều lần. Vui lòng đợi 5 phút rồi thử lại." },
        { status: 429, headers: CORS_HEADERS }
      );
    }

    // Branch A: Exchange a valid Firebase Email/Password ID Token for Staff/Admin Custom Claims
    if (idToken) {
      const { adminAuth, adminDb } = await getAdminServices();
      let decoded;
      try {
        decoded = await adminAuth.verifyIdToken(idToken);
      } catch {
        recordFailedAttempt(rateKey);
        return NextResponse.json(
          { error: "Phiên đăng nhập Firebase không hợp lệ hoặc đã hết hạn." },
          { status: 401, headers: CORS_HEADERS }
        );
      }
      if (decoded.email_verified !== true) {
        recordFailedAttempt(rateKey);
        return NextResponse.json(
          { error: "Email nhân viên chưa được xác minh. Vui lòng xác minh email trước khi đăng nhập quản trị." },
          { status: 403, headers: CORS_HEADERS }
        );
      }
      const email = String(decoded.email || "").trim().toLowerCase();
      if (!email) {
        return NextResponse.json(
          { error: "Tài khoản Firebase không có email hợp lệ." },
          { status: 403, headers: CORS_HEADERS }
        );
      }

      let matchedId = decoded.uid;
      let matchedRole = "";
      let matchedName = decoded.name || email;
      let matchedPlatform = "web";
      let matchedStatus = "active";
      let matchedActive = true;

      // Fast targeted lookup in 'staff' and 'admins' in parallel (instead of full collection scans)
      const [staffByEmailSnap, adminsByEmailSnap] = await Promise.all([
        adminDb.collection("staff").where("email", "==", email).limit(1).get(),
        adminDb.collection("admins").where("email", "==", email).limit(1).get(),
      ]);

      if (!staffByEmailSnap.empty) {
        const docSnap = staffByEmailSnap.docs[0];
        const s = docSnap.data() || {};
        matchedId = docSnap.id;
        matchedRole = String(s.role || "staff").trim().toLowerCase();
        matchedName = String(s.name || s.username || matchedName);
        matchedPlatform = String(s.platform || "web");
        matchedStatus = String(s.status || "active").trim().toLowerCase();
        matchedActive = s.active !== false;
      } else if (!adminsByEmailSnap.empty) {
        const docSnap = adminsByEmailSnap.docs[0];
        const a = docSnap.data() || {};
        matchedId = docSnap.id;
        matchedRole = String(a.role || "admin").trim().toLowerCase();
        matchedName = String(a.name || matchedName);
        matchedStatus = String(a.status || "active").trim().toLowerCase();
        matchedActive = a.active !== false;
      } else if (OWNER_ADMIN_EMAILS.has(email)) {
        matchedRole = "admin";
        matchedName = decoded.name || "Vũ Mạnh Hưởng";
      }

      if (!matchedRole) {
        recordFailedAttempt(rateKey);
        return NextResponse.json(
          { error: "Email này không có quyền truy cập trang quản trị." },
          { status: 403, headers: CORS_HEADERS }
        );
      }

      if (
        !matchedActive ||
        matchedStatus === "inactive" ||
        matchedStatus === "locked" ||
        matchedStatus === "disabled"
      ) {
        return NextResponse.json(
          { error: "Tài khoản đã bị tạm khóa." },
          { status: 403, headers: CORS_HEADERS }
        );
      }

      const isAdminClaim = ["admin", "owner", "superadmin", "quản trị viên", "quan tri vien"].includes(matchedRole);
      const isManagerClaim = ["manager", "quanly", "quan_ly", "quản lý"].includes(matchedRole);
      const customToken = await adminAuth.createCustomToken(decoded.uid, {
        role: isAdminClaim ? "admin" : isManagerClaim ? "manager" : matchedRole,
        admin: isAdminClaim,
        manager: isManagerClaim,
        staff: true,
        username: email,
        name: matchedName,
        platform: matchedPlatform,
      });

      return NextResponse.json(
        {
          ok: true,
          customToken,
          user: {
            id: matchedId,
            email,
            username: email,
            name: matchedName,
            role: isAdminClaim ? "admin" : isManagerClaim ? "manager" : matchedRole,
            platform: matchedPlatform,
          },
        },
        { headers: CORS_HEADERS }
      );
    }

    // Branch B: Staff username/email + password/PIN login
    if (!inputId || !pass) {
      return NextResponse.json(
        { error: "Vui lòng nhập tài khoản và mật khẩu/PIN." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const { adminAuth, adminDb } = await getAdminServices();
    const inputHash = hashStaffPin(pass);

    const [byUserSnap, byEmailSnap] = await Promise.all([
      adminDb.collection("staff").where("username", "==", inputId).limit(5).get(),
      inputId.includes("@")
        ? adminDb.collection("staff").where("email", "==", inputId).limit(5).get()
        : Promise.resolve(null),
    ]);

    const candidateDocs = [
      ...byUserSnap.docs,
      ...(byEmailSnap ? byEmailSnap.docs : []),
    ];

    let matchedId = "";
    let matchedData: FirebaseFirestore.DocumentData | null = null;
    for (const docSnap of candidateDocs) {
      const s = docSnap.data() || {};
      const matchHash = Boolean(s.pin_hash && safeEqualString(String(s.pin_hash), inputHash));
      const matchPlain =
        (s.pin !== undefined && s.pin !== null && String(s.pin) !== "" && safeEqualString(String(s.pin), pass)) ||
        (s.password !== undefined && s.password !== null && String(s.password) !== "" && safeEqualString(String(s.password), pass));
      if (matchHash || matchPlain) {
        matchedId = docSnap.id;
        matchedData = s;
        break;
      }
    }

    if (!matchedData) {
      recordFailedAttempt(rateKey);
      return NextResponse.json(
        { error: "Sai tài khoản hoặc mật khẩu." },
        { status: 401, headers: CORS_HEADERS }
      );
    }
    clearRateLimit(rateKey);

    const staffId = matchedId;
    const s = matchedData;

    const stNorm = String(s.status || "active").trim().toLowerCase();
    if (
      s.active === false ||
      stNorm === "inactive" ||
      stNorm === "locked" ||
      stNorm === "disabled"
    ) {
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
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      {
        error: detail.includes("FIREBASE_SERVICE_ACCOUNT_JSON")
          ? "Thiếu cấu hình xác thực máy chủ."
          : "Lỗi cấp phiên đăng nhập bảo mật. Vui lòng thử lại sau.",
      },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
