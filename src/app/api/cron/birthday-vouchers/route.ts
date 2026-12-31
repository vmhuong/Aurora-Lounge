import crypto from "crypto";
import nodemailer from "nodemailer";
import { NextResponse } from "next/server";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { formatVND, normalizePhone } from "@/lib/format";
import { escapeHtml } from "@/lib/merch-loyalty";
import { safeEqualString } from "@/lib/otp-crypto";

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
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
  if (origin && (ALLOWED_ORIGINS.has(origin) || isLocal)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

const CHARS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
function generateCode(prefix: string): string {
  let out = prefix;
  for (let i = 0; i < 8; i++) {
    out += CHARS[crypto.randomInt(0, CHARS.length)];
  }
  return out;
}

function getTierFromSpend(spend: number): { id: "member" | "silver" | "gold" | "diamond"; label: string } {
  if (spend >= 15_000_000) return { id: "diamond", label: "Kim Cương" };
  if (spend >= 5_000_000) return { id: "gold", label: "Vàng" };
  if (spend >= 2_000_000) return { id: "silver", label: "Bạc" };
  return { id: "member", label: "Thành viên" };
}

function getVNParts(date: Date = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const [y, m, d] = fmt.format(date).split("-").map(Number);
  const lastDayOfMonth = new Date(y, m, 0).getDate();
  const nextYear = m === 12 ? y + 1 : y;
  const nextMonth = m === 12 ? 1 : m + 1;
  const lastDayOfNextMonth = new Date(nextYear, nextMonth, 0).getDate();
  return {
    year: y,
    month: m,
    day: d,
    isLastDay: d === lastDayOfMonth,
    nextYear,
    nextMonth,
    nextMonthKey: `${nextYear}-${String(nextMonth).padStart(2, "0")}`,
    validFrom: new Date(`${nextYear}-${String(nextMonth).padStart(2, "0")}-01T00:00:00+07:00`),
    validTo: new Date(
      `${nextYear}-${String(nextMonth).padStart(2, "0")}-${String(lastDayOfNextMonth).padStart(2, "0")}T23:59:59+07:00`
    ),
    nextMonthLabel: `Tháng ${nextMonth}/${nextYear}`,
  };
}

async function isAuthorized(req: Request): Promise<{ ok: boolean; actor: string }> {
  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  const cronSecret = process.env.CRON_SECRET?.trim();
  if (cronSecret && token && safeEqualString(token, cronSecret)) {
    return { ok: true, actor: "cron" };
  }
  if (token) {
    try {
      const { adminAuth } = await getAdminServices();
      const decoded = await adminAuth.verifyIdToken(token);
      if (decoded.admin === true || decoded.manager === true) {
        return { ok: true, actor: String(decoded.email || decoded.uid) };
      }
    } catch {
      return { ok: false, actor: "" };
    }
  }
  return { ok: false, actor: "" };
}

async function sendEmail(to: string, subject: string, html: string) {
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.replace(/\s+/g, "");

  if (!smtpUser || !smtpPass) {
    throw new Error("Thiếu cấu hình SMTP_USER / SMTP_PASS.");
  }

  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user: smtpUser, pass: smtpPass },
  });
  await transporter.sendMail({
    from: `"Aurora Coffee & Lounge" <${smtpUser}>`,
    to,
    subject,
    html,
  });
  return "smtp";
}

function buildBirthdayHtml(params: {
  name: string;
  tierLabel: string;
  code: string;
  amount: number;
  monthLabel: string;
  message: string;
  ownerOnly: boolean;
}) {
  const bodyMsg = params.message.replace(/\{name\}/g, params.name);
  return `
    <div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:28px;background:#f6f1ea;border-radius:18px;color:#161513;">
      <div style="font-size:11px;letter-spacing:0.2em;text-transform:uppercase;color:#9a7b5c;font-weight:700;">Aurora Coffee &amp; Lounge</div>
      <h2 style="margin:8px 0 12px;font-size:24px;">Chúc mừng sinh nhật ${escapeHtml(params.name)}!</h2>
      <p style="font-size:14px;line-height:1.6;color:#4a433a;margin:0 0 18px;">${escapeHtml(bodyMsg)}</p>
      <div style="background:#161513;color:#f6f1ea;border-radius:14px;padding:22px;text-align:center;margin:20px 0;">
        <div style="font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:#d4a373;font-weight:700;">Ưu đãi hạng ${params.tierLabel}</div>
        <div style="font-size:32px;font-weight:700;margin:6px 0;">Giảm ${formatVND(params.amount)}</div>
        <div style="display:inline-block;margin-top:10px;padding:10px 22px;border-radius:10px;background:#f6f1ea;color:#161513;font-family:monospace;font-size:22px;font-weight:700;letter-spacing:2px;">
          ${params.code}
        </div>
        <div style="font-size:12px;color:#d6cab9;margin-top:12px;">Áp dụng trong <strong>${params.monthLabel}</strong> · Không yêu cầu đơn tối thiểu</div>
      </div>
      <ul style="font-size:12px;color:#5c5347;line-height:1.7;padding-left:18px;margin:14px 0 0;">
        <li>Áp dụng cho cả <strong>Tại quán (POS)</strong> và <strong>Đặt hàng Mer Online</strong>.</li>
        <li>${params.ownerOnly ? "Mã dành riêng cho chính chủ tài khoản / SĐT thành viên đã liên kết." : "Có thể chuyển tặng người thân / bạn bè (dùng 1 lần)."}</li>
        <li>Không áp dụng thối tiền thừa nếu đơn hàng thấp hơn mệnh giá voucher.</li>
      </ul>
    </div>
  `;
}

export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get("origin")) });
}

async function handleBirthdayRun(req: Request) {
  const headers = corsHeaders(req.headers.get("origin"));
  const authResult = await isAuthorized(req);
  if (!authResult.ok) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  const url = new URL(req.url);
  const dryRun = url.searchParams.get("dryRun") === "true";
  const force = url.searchParams.get("force") === "true";
  const vn = getVNParts();

  if (!dryRun && !force && !vn.isLastDay) {
    return NextResponse.json(
      {
        ok: true,
        skipped: true,
        reason: `Hôm nay (${vn.day}/${vn.month}/${vn.year} giờ VN) không phải ngày cuối tháng.`,
      },
      { headers }
    );
  }

  const { adminAuth, adminDb: db } = await getAdminServices();

  const cfgSnap = await db.collection("settings").doc("birthday_voucher").get();
  const cfg = cfgSnap.exists ? cfgSnap.data() || {} : {};
  const enabled = cfg.enabled !== false;
  if (!enabled && !dryRun && !force) {
    return NextResponse.json({ ok: true, skipped: true, reason: "Tính năng voucher sinh nhật đang tạm tắt." }, { headers });
  }

  const tierAmounts = {
    member: Number(cfg.tiers?.member ?? 100000),
    silver: Number(cfg.tiers?.silver ?? 200000),
    gold: Number(cfg.tiers?.gold ?? 300000),
    diamond: Number(cfg.tiers?.diamond ?? 500000),
  };
  const scope = String(cfg.scope || "both");
  const minBill = Math.max(0, Number(cfg.min_bill || 0));
  const ownerOnly = cfg.owner_only !== false;
  const subject = String(
    cfg.email_subject || `Chúc mừng sinh nhật! Tặng bạn voucher ưu đãi ${vn.nextMonthLabel} từ Aurora`
  );
  const defaultMessage = String(
    cfg.email_message ||
      "Cảm ơn {name} đã đồng hành cùng Aurora Coffee & Lounge. Nhân dịp sinh nhật sắp tới, Aurora gửi tặng bạn món quà nhỏ — chúc bạn một tuổi mới thật rực rỡ và ấm áp!"
  );

  const usersSnap = await db.collection("users").get();
  const customersSnap = await db.collection("customers").get();
  const spendByPhone = new Map<string, number>();
  customersSnap.forEach((d) => {
    const c = d.data() || {};
    const ph = normalizePhone(c.phone || d.id);
    if (ph) spendByPhone.set(ph, Number(c.total_spend || c.totalSpend || 0));
  });

  const recipients: Array<Record<string, unknown>> = [];
  let sentCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  for (const docSnap of usersSnap.docs) {
    const u = docSnap.data() || {};
    const bd = String(u.birthday || "").trim();
    const bdMatch = bd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!bdMatch) continue;
    const bdMonth = Number(bdMatch[2]);
    if (bdMonth !== vn.nextMonth) continue;

    // Bỏ qua khách đăng ký tài khoản ngay trong chính tháng sinh nhật đó
    const createdAt = u.created_at;
    const createdDate =
      createdAt && typeof createdAt.toDate === "function"
        ? createdAt.toDate()
        : createdAt && typeof createdAt.seconds === "number"
        ? new Date(createdAt.seconds * 1000)
        : null;
    if (createdDate) {
      const cParts = getVNParts(createdDate);
      if (cParts.month === bdMonth && cParts.year === vn.nextYear) {
        skippedCount++;
        recipients.push({
          uid: docSnap.id,
          name: u.displayName || u.email || "Khách",
          email: u.email || "",
          birthday: bd,
          status: "skipped_new_account",
        });
        continue;
      }
    }

    // Kiểm tra email đã xác minh qua Firebase Auth
    let email = String(u.email || "").trim().toLowerCase();
    let emailVerified = false;
    try {
      const authUser = await adminAuth.getUser(docSnap.id);
      email = String(authUser.email || email).trim().toLowerCase();
      emailVerified = Boolean(authUser.emailVerified);
    } catch {
      continue;
    }

    if (!email || !emailVerified) {
      skippedCount++;
      recipients.push({
        uid: docSnap.id,
        name: u.displayName || email,
        email,
        birthday: bd,
        status: "skipped_unverified_email",
      });
      continue;
    }

    const logId = `birthday_${docSnap.id}_${vn.nextMonthKey}`;
    const existingLog = await db.collection("crm_send_logs").doc(logId).get();
    if (existingLog.exists) {
      skippedCount++;
      recipients.push({
        uid: docSnap.id,
        name: u.displayName || email,
        email,
        birthday: bd,
        status: "already_sent",
        voucher_code: existingLog.data()?.voucher_code || "",
      });
      continue;
    }

    const linkedPhone = normalizePhone(u.linked_phone);
    const totalSpend = linkedPhone ? spendByPhone.get(linkedPhone) || 0 : 0;
    const tier = getTierFromSpend(totalSpend);
    const amount = tierAmounts[tier.id];
    const name = String(u.displayName || email.split("@")[0] || "Bạn");

    if (dryRun) {
      recipients.push({
        uid: docSnap.id,
        name,
        email,
        phone: linkedPhone,
        birthday: bd,
        tier: tier.label,
        amount,
        status: "ready",
      });
      continue;
    }

    const code = generateCode("HPBD");
    const logRef = db.collection("crm_send_logs").doc(logId);
    const voucherRef = db.collection("voucher_codes").doc(code);
    // Atomically reserve send lock & create voucher (prevents duplicate issuance on concurrent cron + manual trigger)
    const claimed = await db.runTransaction(async (tx) => {
      const lSnap = await tx.get(logRef);
      if (lSnap.exists && lSnap.data()?.status !== "failed") {
        return false;
      }
      tx.set(logRef, {
        type: "birthday_auto",
        month_key: vn.nextMonthKey,
        recipient_uid: docSnap.id,
        recipient_name: name,
        recipient_email: email,
        recipient_phone: linkedPhone,
        tier: tier.label,
        voucher_code: code,
        amount,
        message: defaultMessage,
        status: "sending",
        sent_by: authResult.actor,
        sent_at: FieldValue.serverTimestamp(),
      });
      tx.set(voucherRef, {
        code,
        campaign_id: `birthday_${vn.nextMonthKey}`,
        campaign_name: `Sinh nhật ${vn.nextMonthLabel}`,
        source: "birthday_auto",
        scope,
        type: "fixed",
        value: amount,
        max_discount: 0,
        min_bill: minBill,
        owner_only: ownerOnly,
        target_uid: docSnap.id,
        target_email: email,
        target_phone: linkedPhone,
        valid_from: Timestamp.fromDate(vn.validFrom),
        valid_to: Timestamp.fromDate(vn.validTo),
        status: "available",
        created_at: FieldValue.serverTimestamp(),
      });
      return true;
    });
    if (!claimed) {
      skippedCount++;
      recipients.push({ uid: docSnap.id, name, email, birthday: bd, status: "already_sent" });
      continue;
    }

    try {
      const html = buildBirthdayHtml({
        name,
        tierLabel: tier.label,
        code,
        amount,
        monthLabel: vn.nextMonthLabel,
        message: defaultMessage,
        ownerOnly,
      });
      await sendEmail(email, subject, html);

      await logRef.update({ status: "sent", sent_at: FieldValue.serverTimestamp() });
      sentCount++;
      recipients.push({ uid: docSnap.id, name, email, tier: tier.label, amount, voucher_code: code, status: "sent" });
    } catch (err) {
      failedCount++;
      const errMsg = err instanceof Error ? err.message : String(err);
      // Void orphaned voucher so failed SMTP never leaves an unemailed live code
      await voucherRef.update({ status: "disabled", disabled_reason: "smtp_failed" }).catch(() => {});
      await logRef.set(
        {
          type: "birthday_auto",
          month_key: vn.nextMonthKey,
          recipient_uid: docSnap.id,
          recipient_name: name,
          recipient_email: email,
          voucher_code: code,
          amount,
          status: "failed",
          error: errMsg.slice(0, 200),
          sent_by: authResult.actor,
          sent_at: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      recipients.push({ uid: docSnap.id, name, email, status: "failed", error: errMsg });
    }
  }

  if (!dryRun) {
    await db.collection("audit_logs").add({
      action: "BIRTHDAY_VOUCHER_BATCH",
      category: "SYSTEM",
      details: `Gửi voucher sinh nhật ${vn.nextMonthLabel}: ${sentCount} thành công, ${skippedCount} bỏ qua, ${failedCount} lỗi`,
      actor_name: authResult.actor === "cron" ? "Hệ thống tự động" : authResult.actor,
      actor_username: authResult.actor,
      actor_role: authResult.actor === "cron" ? "system" : "admin",
      platform: authResult.actor === "cron" ? "system" : "web",
      metadata: { status: failedCount > 0 ? "warning" : "sent" },
      created_at: FieldValue.serverTimestamp(),
      timestamp_ms: Date.now(),
    });
  }

  return NextResponse.json(
    {
      ok: true,
      dryRun,
      nextMonth: vn.nextMonthKey,
      nextMonthLabel: vn.nextMonthLabel,
      sentCount,
      skippedCount,
      failedCount,
      recipients,
    },
    { headers }
  );
}

export async function GET(req: Request) {
  return handleBirthdayRun(req);
}

export async function POST(req: Request) {
  return handleBirthdayRun(req);
}
