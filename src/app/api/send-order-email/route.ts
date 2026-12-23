import nodemailer from "nodemailer";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const preferredRegion = ["sin1"];

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const email = String(body?.email || "").trim().toLowerCase();
    const name = String(body?.name || "Khách hàng").trim();
    const orderCode = String(body?.orderCode || "").trim();
    const total = Number(body?.total) || 0;
    const transferMemo = String(body?.transferMemo || "").trim();
    const items: { name: string; variant: string; qty: number; price: number }[] =
      Array.isArray(body?.items) ? body.items : [];
    const deliveryMethod = body?.deliveryMethod === "ship" ? "Giao hàng tận nơi" : "Nhận tại quán";
    const siteUrl =
      process.env.NEXT_PUBLIC_SITE_URL || "https://aurora-lounge.vercel.app";
    const trackUrl = `${siteUrl.replace(/\/+$/, "")}/don-hang/${encodeURIComponent(orderCode)}`;

    if (!email || !orderCode) {
      return NextResponse.json({ error: "Thiếu thông tin email hoặc mã đơn." }, { status: 400 });
    }

    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS?.replace(/\s+/g, "");
    if (!smtpUser || !smtpPass) {
      return NextResponse.json({ ok: false, skipped: true });
    }

    const itemRows = items
      .map(
        (i) =>
          `<tr>
            <td style="padding:8px 0;border-bottom:1px solid #e5e1d8;font-size:13px;">${i.name} <span style="color:#5e625c;">(${i.variant})</span></td>
            <td style="padding:8px 0;border-bottom:1px solid #e5e1d8;font-size:13px;text-align:center;">×${i.qty}</td>
            <td style="padding:8px 0;border-bottom:1px solid #e5e1d8;font-size:13px;text-align:right;font-weight:600;">${Number(i.price * i.qty).toLocaleString("vi-VN")}đ</td>
          </tr>`
      )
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
          <h2 style="margin:0 0 6px;">Cảm ơn ${name}!</h2>
          <p style="font-size:14px;color:#5e625c;margin:0 0 18px;">Đơn hàng <strong>#${orderCode}</strong> (${deliveryMethod}) đã được tạo thành công. Vui lòng hoàn tất chuyển khoản VietQR trong vòng <strong>30 phút</strong>.</p>
          <table style="width:100%;border-collapse:collapse;margin-bottom:16px;">
            ${itemRows}
          </table>
          <div style="padding:14px;background:#16211c;color:#efece6;border-radius:12px;margin-bottom:18px;">
            <div style="font-size:12px;opacity:.75;">Tổng thanh toán</div>
            <div style="font-size:24px;font-weight:bold;color:#c89b3c;">${total.toLocaleString("vi-VN")}đ</div>
            <div style="font-size:12px;margin-top:6px;">Nội dung CK: <strong>${transferMemo}</strong></div>
          </div>
          <a href="${trackUrl}" style="display:inline-block;padding:12px 24px;background:#b85a3a;color:#fff;text-decoration:none;border-radius:999px;font-weight:bold;font-size:13px;">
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
