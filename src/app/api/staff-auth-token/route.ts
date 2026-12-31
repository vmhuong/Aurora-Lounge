import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";
import { getClientIp, getRateLimiter, getRedis } from "@/lib/redis";
import { getAndVerifyStaffSecret } from "@/lib/staff-secret";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_ORIGINS = new Set([
  "https://qr-ordering-system-1b7d4.web.app",
  "https://qr-ordering-system-1b7d4.firebaseapp.com",
  "https://aurora-lounge.vercel.app",
]);

function isAllowedLocalOrigin(origin: string | null): boolean {
  if (process.env.NODE_ENV === "production") return false;
  return Boolean(origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin));
}

function getCorsHeaders(origin: string | null): Record<string, string> {
  const allowed = !origin || ALLOWED_ORIGINS.has(origin) || isAllowedLocalOrigin(origin);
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

function isWebAdminOrigin(origin: string | null): boolean {
  if (!origin) return false;
  return ALLOWED_ORIGINS.has(origin) || isAllowedLocalOrigin(origin);
}

function buildRoleClaims(rawRole: string, platform: string, username: string, name: string) {
  const r = rawRole.trim().toLowerCase();
  const isAdmin = ["admin", "owner", "superadmin", "quản trị viên", "quan tri vien"].includes(r);
  const isManager = isAdmin || ["manager", "quanly", "quan_ly", "quản lý"].includes(r);
  const isCashier = isManager || ["cashier", "thungan", "thu ngân"].includes(r);
  const isKitchen = ["kitchen", "bep", "bếp"].includes(r);
  const isWaiter = ["waiter", "phucvu", "phục vụ"].includes(r);
  const isCustomerKiosk = ["customer", "kiosk", "customer_kiosk"].includes(r);

  const canonicalRole = isAdmin
    ? "admin"
    : isManager
    ? "manager"
    : isCashier
    ? "cashier"
    : isKitchen
    ? "kitchen"
    : isWaiter
    ? "waiter"
    : isCustomerKiosk
    ? "customer"
    : r || "waiter";

  return {
    canonicalRole,
    claims: {
      role: canonicalRole,
      admin: isAdmin,
      manager: isManager,
      cashier: isCashier,
      kitchen: isKitchen,
      waiter: isWaiter,
      staff: !isCustomerKiosk,
      username,
      name,
      platform: String(platform || "web").toLowerCase(),
    },
  };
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

export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: getCorsHeaders(req.headers.get("origin")) });
}

const OWNER_ADMIN_EMAILS = new Set(["vmhuong05@gmail.com"]);

export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  const CORS_HEADERS = getCorsHeaders(origin);
  if (origin && !ALLOWED_ORIGINS.has(origin) && !isAllowedLocalOrigin(origin)) {
    return NextResponse.json({ error: "Origin không được phép." }, { status: 403, headers: CORS_HEADERS });
  }
  const clientIp = getClientIp(req);
  try {
    const body = await req.json();
    const idToken = typeof body?.idToken === "string" ? body.idToken.trim() : "";
    const inputId = String(body?.username || body?.email || "").trim().toLowerCase();
    const pass = String(body?.password || body?.pin || "").trim();
    const requestIsWeb = isWebAdminOrigin(origin) || String(body?.platform || "").toLowerCase() === "web";
    const rateKey = `${clientIp}:${inputId || "token"}`;

    // Primary per-IP rate limit (does not lock out other users' accounts)
    const ipLimiter = getRateLimiter("staff-login-ip", 20, "5 m");
    if (ipLimiter) {
      const { success } = await ipLimiter.limit(clientIp);
      if (!success) {
        return NextResponse.json(
          { error: "Bạn đã thử quá nhiều lần. Vui lòng đợi 5 phút rồi thử lại." },
          { status: 429, headers: CORS_HEADERS }
        );
      }
    }
    if (!checkRateLimit(rateKey)) {
      return NextResponse.json(
        { error: "Bạn đã thử sai quá nhiều lần. Vui lòng đợi 5 phút rồi thử lại." },
        { status: 429, headers: CORS_HEADERS }
      );
    }

    const redis = getRedis();
    const failRedisKey = `aurora:staff_fail:${clientIp}:${inputId || "token"}`;
    if (redis) {
      const failCount = Number((await redis.get(failRedisKey).catch(() => 0)) || 0);
      if (failCount >= 10) {
        return NextResponse.json(
          { error: "Bạn đã thử sai quá nhiều lần. Vui lòng đợi 15 phút rồi thử lại." },
          { status: 429, headers: CORS_HEADERS }
        );
      }
    }

    const recordFailure = async (acctKey?: string) => {
      recordFailedAttempt(rateKey);
      if (redis) {
        try {
          const c = await redis.incr(failRedisKey);
          if (c === 1) await redis.expire(failRedisKey, 900);
          if (acctKey && acctKey !== inputId) {
            const acctKeyRedis = `aurora:staff_fail:${clientIp}:${acctKey}`;
            const ac = await redis.incr(acctKeyRedis);
            if (ac === 1) await redis.expire(acctKeyRedis, 900);
          }
        } catch {}
      }
    };

    const clearFailure = async () => {
      clearRateLimit(rateKey);
      if (redis) {
        await redis.del(failRedisKey).catch(() => {});
      }
    };

    // Branch A: Exchange a valid Firebase Email/Password ID Token for Staff/Admin Custom Claims
    if (idToken) {
      const { adminAuth, adminDb } = await getAdminServices();
      let decoded;
      try {
        decoded = await adminAuth.verifyIdToken(idToken);
      } catch {
        await recordFailure();
        return NextResponse.json(
          { error: "Phiên đăng nhập Firebase không hợp lệ hoặc đã hết hạn." },
          { status: 401, headers: CORS_HEADERS }
        );
      }
      if (decoded.email_verified !== true) {
        await recordFailure(decoded.email);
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

      const [staffByEmailSnap, adminsByEmailSnap] = await Promise.all([
        adminDb.collection("staff").where("email", "==", email).limit(1).get(),
        adminDb.collection("admins").where("email", "==", email).limit(1).get(),
      ]);

      if (!staffByEmailSnap.empty) {
        const docSnap = staffByEmailSnap.docs[0];
        const s = docSnap.data() || {};
        matchedId = docSnap.id;
        matchedRole = String(s.role || "waiter").trim().toLowerCase();
        matchedName = String(s.name || s.username || matchedName);
        matchedPlatform = String(s.platform || "web").toLowerCase();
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
        await recordFailure(email);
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

      if (requestIsWeb && matchedPlatform === "app") {
        return NextResponse.json(
          { error: "Tài khoản này chỉ dành cho App Android." },
          { status: 403, headers: CORS_HEADERS }
        );
      }

      const { canonicalRole, claims } = buildRoleClaims(matchedRole, matchedPlatform, email, matchedName);
      const customToken = await adminAuth.createCustomToken(decoded.uid, claims);
      await clearFailure();

      return NextResponse.json(
        {
          ok: true,
          customToken,
          user: {
            id: matchedId,
            email,
            username: email,
            name: matchedName,
            role: canonicalRole,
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

    const [byUserSnap, byEmailSnap] = await Promise.all([
      adminDb.collection("staff").where("username", "==", inputId).limit(5).get(),
      inputId.includes("@")
        ? adminDb.collection("staff").where("email", "==", inputId).limit(5).get()
        : Promise.resolve(null),
    ]);

    const seenIds = new Set<string>();
    const candidateDocs = [...byUserSnap.docs, ...(byEmailSnap ? byEmailSnap.docs : [])].filter((d) => {
      if (seenIds.has(d.id)) return false;
      seenIds.add(d.id);
      return true;
    });

    let matchedId = "";
    let matchedData: FirebaseFirestore.DocumentData | null = null;
    for (const docSnap of candidateDocs) {
      const s = docSnap.data() || {};
      const ok = await getAndVerifyStaffSecret(adminDb, docSnap.id, s, pass);
      if (ok) {
        matchedId = docSnap.id;
        matchedData = s;
        break;
      }
    }

    if (!matchedData) {
      await recordFailure(inputId);
      return NextResponse.json(
        { error: "Sai tài khoản hoặc mật khẩu." },
        { status: 401, headers: CORS_HEADERS }
      );
    }
    await clearFailure();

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

    const staffPlatform = String(s.platform || "web").toLowerCase();
    if (requestIsWeb && staffPlatform === "app") {
      return NextResponse.json(
        { error: "Tài khoản này chỉ dành cho App Android." },
        { status: 403, headers: CORS_HEADERS }
      );
    }

    const rawRole = String(s.role || "waiter").trim().toLowerCase();
    const { canonicalRole, claims } = buildRoleClaims(
      rawRole,
      staffPlatform,
      String(s.username || inputId),
      String(s.name || s.username || "Nhân viên")
    );

    const uid = `staff_${staffId}`;
    const customToken = await adminAuth.createCustomToken(uid, claims);

    return NextResponse.json(
      {
        ok: true,
        customToken,
        user: {
          id: staffId,
          username: String(s.username || inputId),
          name: String(s.name || s.username || "Nhân viên"),
          role: canonicalRole,
          platform: staffPlatform,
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
