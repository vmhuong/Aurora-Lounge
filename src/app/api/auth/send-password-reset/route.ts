import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";
import { sendAuroraMail, wrapAuroraEmailHtml } from "@/lib/mailer";
import { getClientIp, getRateLimiter } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const rl = getRateLimiter("password-reset", 5, "15 m");
    if (rl) {
      const { success } = await rl.limit(getClientIp(req));
      if (!success) {
        return NextResponse.json(
          { error: "Bạn gửi yêu cầu quá nhanh. Vui lòng thử lại sau vài phút." },
          { status: 429 }
        );
      }
    }

    const body = await req.json();
    const email = String(body?.email || "").trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Địa chỉ email không hợp lệ." }, { status: 400 });
    }

    // Per-email anti-spam limit: max 2 reset emails per 15 minutes per mailbox
    const emailRl = getRateLimiter("password-reset-email", 2, "15 m");
    if (emailRl) {
      const { success } = await emailRl.limit(email);
      if (!success) {
        return NextResponse.json(
          { error: "Email này vừa nhận liên kết đặt lại mật khẩu. Vui lòng kiểm tra hộp thư (kể cả Spam) hoặc thử lại sau 15 phút." },
          { status: 429 }
        );
      }
    }

    const { adminAuth } = await getAdminServices();
    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://aurora-lounge.vercel.app").replace(/\/+$/, "");

    let firebaseResetLink = "";
    try {
      firebaseResetLink = await adminAuth.generatePasswordResetLink(email, {
        url: `${siteUrl}/tai-khoan`,
      });
    } catch (err: unknown) {
      const code =
        typeof err === "object" && err !== null && "code" in err
          ? String((err as { code?: string }).code || "")
          : "";
      // Prevent email enumeration: return generic success if account doesn't exist
      if (code.includes("user-not-found")) {
        return NextResponse.json({ ok: true });
      }
      throw err;
    }

    // Extract oobCode from Firebase's generated link and build our custom Aurora /auth/action URL
    const parsed = new URL(firebaseResetLink);
    const oobCode = parsed.searchParams.get("oobCode") || "";
    if (!oobCode) {
      return NextResponse.json({ error: "Không thể tạo liên kết đặt lại mật khẩu." }, { status: 500 });
    }

    const customResetUrl = `${siteUrl}/auth/action?mode=resetPassword&oobCode=${encodeURIComponent(oobCode)}`;

    const sent = await sendAuroraMail({
      to: email,
      subject: "Đặt lại mật khẩu tài khoản — Aurora Coffee & Lounge",
      html: wrapAuroraEmailHtml({
        title: "Yêu cầu đặt lại mật khẩu",
        intro: `Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản ${email}. Bấm nút bên dưới để tạo mật khẩu mới (liên kết có hiệu lực trong 1 giờ).`,
        bodyHtml: `<div style="padding:14px 16px;background:#ffffff;border:1px solid #e4dfd5;border-radius:12px;font-size:13px;color:#4a524c;line-height:1.6;">
          Nếu bạn <strong>không</strong> thực hiện yêu cầu này, bạn có thể bỏ qua email này — mật khẩu hiện tại của bạn vẫn an toàn.
        </div>`,
        ctaLabel: "Đặt lại mật khẩu mới →",
        ctaUrl: customResetUrl,
      }),
    });

    if (!sent) {
      return NextResponse.json({ ok: false, fallbackClient: true }, { status: 503 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("send-password-reset error:", err);
    return NextResponse.json(
      { error: "Không thể gửi email đặt lại mật khẩu lúc này. Vui lòng thử lại." },
      { status: 500 }
    );
  }
}
