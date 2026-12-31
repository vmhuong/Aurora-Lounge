import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { HOTLINE_DISPLAY, HOTLINE_NUMBER, SITE_ADDRESS, SITE_HOURS, SITE_NAME } from "@/lib/format";

export const metadata: Metadata = {
  title: `Chính sách bảo mật thông tin — ${SITE_NAME}`,
  description:
    "Cam kết thu thập, sử dụng, bảo vệ dữ liệu cá nhân, email OTP, số điện thoại thành viên và lịch sử đơn hàng tại Aurora Coffee & Lounge.",
};

export default function PrivacyPolicyPage() {
  return (
    <div className="bg-stonebg text-forest pt-28 pb-16 px-6 md:px-10">
      <div className="max-w-3xl mx-auto">
        <div className="flex flex-wrap items-center gap-3 text-xs text-forest/60 mb-6">
          <Link href="/" className="inline-flex items-center gap-1.5 hover:text-terra transition">
            <ArrowLeft className="w-3.5 h-3.5" /> Trang chủ
          </Link>
          <span>/</span>
          <Link href="/mer" className="hover:text-terra transition">
            Cửa hàng Mer
          </Link>
          <span>/</span>
          <span className="text-forest font-medium">Chính sách bảo mật</span>
        </div>

        <p className="text-[11px] font-mono uppercase tracking-[0.22em] text-ochre mb-2">
          Privacy &amp; Data Protection
        </p>
        <h1 className="font-grotesk font-semibold text-3xl md:text-4xl tracking-tight mb-3">
          Chính sách bảo mật thông tin
        </h1>
        <p className="text-xs text-forest/60 mb-10">
          Cập nhật lần cuối: 31/12/2026 · Áp dụng cho website đặt bàn, cửa hàng Mer Online và hệ thống tích điểm tại {SITE_NAME}.
        </p>

        <article className="space-y-8 text-sm leading-relaxed text-forest/85">
          <section className="p-6 rounded-sm bg-white/75 border border-forest/10 space-y-3">
            <h2 className="font-grotesk font-semibold text-lg text-forest">
              1. Dữ liệu chúng tôi thu thập
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li><strong>Thông tin tài khoản:</strong> Họ tên, địa chỉ email, ảnh đại diện (khi đăng nhập Google hoặc Email/Mật khẩu).</li>
              <li><strong>Thông tin liên kết thành viên:</strong> Số điện thoại đã xác thực OTP, ngày sinh (tùy chọn để nhận ưu đãi sinh nhật), hạng thẻ và lịch sử tích/dùng điểm.</li>
              <li><strong>Thông tin giao dịch:</strong> Địa chỉ giao hàng, ghi chú đơn hàng, mã vận đơn và lịch sử đặt bàn / đặt hàng Mer Online.</li>
            </ul>
            <p className="text-xs text-forest/65">
              {SITE_NAME} <strong>không</strong> lưu trữ số thẻ ngân hàng, mã CVV hay mật khẩu ngân hàng của khách hàng. Mọi thanh toán được thực hiện qua mã VietQR chuyển khoản ngân hàng.
            </p>
          </section>

          <section className="p-6 rounded-sm bg-white/75 border border-forest/10 space-y-3">
            <h2 className="font-grotesk font-semibold text-lg text-forest">
              2. Mục đích sử dụng dữ liệu
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>Xác thực tài khoản, gửi mã OTP bảo mật khi đăng ký hoặc liên kết/đổi số điện thoại thành viên.</li>
              <li>Xác nhận lịch đặt bàn, thông báo trạng thái đơn hàng, mã vận đơn và chăm sóc khách hàng.</li>
              <li>Đồng bộ điểm thưởng, hạng thành viên giữa cửa hàng tại <strong>{SITE_ADDRESS}</strong> và cửa hàng Mer Online.</li>
              <li>Gửi voucher sinh nhật và thông báo ưu đãi chính chủ (chỉ áp dụng cho email đã xác minh).</li>
            </ul>
          </section>

          <section className="p-6 rounded-sm bg-white/75 border border-forest/10 space-y-3">
            <h2 className="font-grotesk font-semibold text-lg text-forest">
              3. Biện pháp bảo vệ &amp; lưu trữ dữ liệu
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>Mọi kết nối đều được mã hóa HTTPS (HSTS) kèm các lớp bảo vệ chống XSS và giả mạo yêu cầu (CSP).</li>
              <li>Dữ liệu xác thực được quản lý qua Firebase Authentication; phân quyền truy cập nghiêm ngặt (chỉ chủ tài khoản hoặc nhân sự được ủy quyền mới đọc được thông tin cá nhân).</li>
              <li>Thông tin khách hàng tại bàn được ẩn danh một phần trên các bảng hiển thị công khai và tách riêng vào phiên nội bộ có kiểm soát quyền.</li>
            </ul>
          </section>

          <section className="p-6 rounded-sm bg-white/75 border border-forest/10 space-y-3">
            <h2 className="font-grotesk font-semibold text-lg text-forest">
              4. Chia sẻ thông tin &amp; quyền của khách hàng
            </h2>
            <p>
              Chúng tôi tuyệt đối không bán hoặc cho thuê dữ liệu cá nhân của khách hàng. Thông tin tên, SĐT và địa chỉ chỉ được chia sẻ tối thiểu cho <strong>đơn vị vận chuyển</strong> khi khách chọn giao hàng tận nơi hoặc cơ quan nhà nước có thẩm quyền theo yêu cầu pháp luật.
            </p>
            <p>
              Khách hàng có quyền xem lại lịch sử dữ liệu trong mục <em>Tài khoản</em>, hoặc yêu cầu chỉnh sửa/xóa dữ liệu cá nhân qua hotline{" "}
              <a href={`tel:${HOTLINE_NUMBER}`} className="font-semibold text-terra hover:underline">
                {HOTLINE_DISPLAY}
              </a>{" "}
              ({SITE_HOURS}) hoặc trực tiếp tại <strong>{SITE_ADDRESS}</strong>.
            </p>
          </section>
        </article>
      </div>
    </div>
  );
}
