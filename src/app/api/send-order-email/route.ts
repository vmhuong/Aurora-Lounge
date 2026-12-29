import nodemailer from "nodemailer";
import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";
import { getRateLimiter } from "@/lib/redis";
import { escapeHtml } from "@/lib/merch-loyalty";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    // 1. Require authenticated user ID token
    const authHeader = req.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!idToken) {
      return NextResponse.json({ error: "Thiếu xác thực đăng nhập." }, { status: 401 });
    }

    const { adminAuth, adminDb: db } = await getAdminServices();
    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch {
      return NextResponse.json({ error: "Phiên đăng nhập không hợp lệ." }, { status: 401 });
    }

    // 2. Rate limit: max 5 order emails per 10 minutes per user
    const rl = getRateLimiter("send-order-email", 5, "10 m");
    if (rl) {
      const { success } = await rl.limit(decoded.uid);
      if (!success) {
        return NextResponse.json({ error: "Gửi email quá nhanh, vui lòng thử lại sau." }, { status: 429 });
      }
    }

    // 3. Look up authoritative order doc and verify ownership
    const body = await req.json();
    const orderId = String(body?.orderId || "").trim();
    const orderCodeInput = String(body?.orderCode || "").trim();

    let orderData: Record<string, unknown> | null = null;
    if (orderId) {
      const snap = await db.collection("merch_orders").doc(orderId).get();
      if (snap.exists) orderData = snap.data() || {};
    } else if (orderCodeInput) {
      const qSnap = await db
        .collection("merch_orders")
        .where("order_code", "==", orderCodeInput)
        .limit(1)
        .get();
      if (!qSnap.empty) orderData = qSnap.docs[0].data() || {};
    }

    if (!orderData) {
      return NextResponse.json({ error: "Không tìm thấy đơn hàng." }, { status: 404 });
    }
    if (String(orderData.uid || "") !== decoded.uid) {
      return NextResponse.json({ error: "Bạn không có quyền gửi email cho đơn hàng này." }, { status: 403 });
    }
    if (String(orderData.status || "") !== "pending_payment") {
      return NextResponse.json(
        { error: "Chỉ gửi lại email nhắc thanh toán cho đơn đang chờ chuyển khoản." },
        { status: 400 }
      );
    }

    const email = String(decoded.email || "").trim().toLowerCase();
    const name = String(orderData.customer_name || "Khách hàng").trim();
    const orderCode = String(orderData.order_code || orderId || "").trim();
    const total = Number(orderData.total) || 0;
    const transferMemo = String(orderData.transfer_memo || "").trim();
    const items = Array.isArray(orderData.items)
      ? (orderData.items as Array<{ name?: string; variant?: string; qty?: number; price?: number }>)
      : [];
    const deliveryMethod = orderData.delivery_method === "ship" ? "Giao hàng tận nơi" : "Nhận tại quán";

    if (!email || !orderCode) {
      return NextResponse.json({ error: "Thiếu thông tin email hoặc mã đơn." }, { status: 400 });
    }

    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS?.replace(/\s+/g, "");
    if (!smtpUser || !smtpPass) {
      return NextResponse.json({ ok: false, skipped: true });
    }

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://aurora-lounge.vercel.app";
    const trackUrl = `${siteUrl.replace(/\/+$/, "")}/don-hang/${encodeURIComponent(orderCode)}`;

    const safeName = escapeHtml(name);
    const safeOrderCode = escapeHtml(orderCode);
    const safeMemo = escapeHtml(transferMemo);
    const safeDelivery = escapeHtml(deliveryMethod);

    const itemRows = items
      .map((i) => {
        const qty = Math.max(1, Number(i.qty) || 1);
        const price = Math.max(0, Number(i.price) || 0);
        return `<tr>
          <td style="padding:8px 0;border-bottom:1px solid #e5e1d8;font-size:13px;">${escapeHtml(i.name || "Sản phẩm")} <span style="color:#5e625c;">(${escapeHtml(i.variant || "Tiêu chuẩn")})</span></td>
          <td style="padding:8px 0;border-bottom:1px solid #e5e1d8;font-size:13px;text-align:center;">×${qty}</td>
          <td style="padding:8px 0;border-bottom:1px solid #e5e1d8;font-size:13px;text-align:right;font-weight:600;">${(price * qty).toLocaleString("vi-VN")}đ</td>
        </tr>`;
      })
      .join("");

    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: smtpUser, pass: smtpPass },
    });

    await transporter.sendMail({
      from: `"Aurora Coffee & Lounge" <${smtpUser}>`,
      to: email,
      subject: `Xác nhận đơn hàng #${orderCode} — Aurora Coffee & Lounge`,
      html: `
        <div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:24px;background:#f6f4ef;border-radius:16px;color:#16211c;">
          <h2 style="margin:0 0 6px;">Cảm ơn ${safeName}!</h2>
          <p style="font-size:14px;color:#5e625c;margin:0 0 18px;">Đơn hàng <strong>#${safeOrderCode}</strong> (${safeDelivery}) đã được tạo thành công. Vui lòng hoàn tất chuyển khoản VietQR trong vòng <strong>30 phút</strong>.</p>
          <table style="width:100%;border-collapse:collapse;margin-bottom:16px;">
            ${itemRows}
          </table>
          <div style="padding:14px;background:#16211c;color:#efece6;border-radius:12px;margin-bottom:18px;">
            <div style="font-size:12px;opacity:.75;">Tổng thanh toán</div>
            <div style="font-size:24px;font-weight:bold;color:#c89b3c;">${total.toLocaleString("vi-VN")}đ</div>
            <div style="font-size:12px;margin-top:6px;">Nội dung CK: <strong>${safeMemo}</strong></div>
          </div>
          <a href="${escapeHtml(trackUrl)}" style="display:inline-block;padding:12px 24px;background:#b85a3a;color:#fff;text-decoration:none;border-radius:999px;font-weight:bold;font-size:13px;">
            Xem mã VietQR &amp; Theo dõi đơn hàng →
          </a>
          <p style="font-size:11px;color:#5e625c;margin-top:18px;">Nếu cần hỗ trợ, vui lòng gọi hotline 0363 292 271.</p>
        </div>
      `,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("send-order-email error:", err);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
