import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { HOTLINE_DISPLAY, HOTLINE_NUMBER, SITE_ADDRESS, SITE_HOURS, SITE_NAME } from "@/lib/format";

export const metadata: Metadata = {
  title: `Điều khoản sử dụng — ${SITE_NAME}`,
  description:
    "Quy định đặt bàn trực quan 3D, đặt hàng Mer Online, thanh toán VietQR, tích điểm thành viên, voucher và thuế VAT tại Aurora Coffee & Lounge.",
};

export default function TermsOfUsePage() {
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
          <span className="text-forest font-medium">Điều khoản sử dụng</span>
        </div>

        <p className="text-[11px] font-mono uppercase tracking-[0.22em] text-ochre mb-2">
          Terms of Service
        </p>
        <h1 className="font-grotesk font-semibold text-3xl md:text-4xl tracking-tight mb-3">
          Điều khoản sử dụng
        </h1>
        <p className="text-xs text-forest/60 mb-10">
          Cập nhật lần cuối: 31/12/2026 · Khi sử dụng dịch vụ đặt bàn hoặc mua sắm tại {SITE_NAME}, bạn đồng ý với các điều khoản dưới đây.
        </p>

        <article className="space-y-8 text-sm leading-relaxed text-forest/85">
          <section className="p-6 rounded-sm bg-white/75 border border-forest/10 space-y-3">
            <h2 className="font-grotesk font-semibold text-lg text-forest">
              1. Quy định đặt bàn trực quan 3D
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>Mỗi lượt đặt bàn trực tuyến chọn tối đa 02 bàn; đoàn từ 03 bàn trở lên vui lòng gọi hotline để quán sắp xếp ghép bàn.</li>
              <li>Cùng một bàn yêu cầu khoảng cách tối thiểu <strong>03 tiếng</strong> giữa hai lượt đặt liên tiếp.</li>
              <li>Quán giữ chỗ theo thời gian chờ quy định (mặc định <strong>30 phút</strong> sau giờ hẹn). Nếu quá thời gian này chưa liên hệ hoặc đến nhận bàn, lịch đặt sẽ tự động chuyển sang trạng thái <em>Quá hạn</em>.</li>
              <li>Khách có thể chủ động hủy lịch đặt trong mục <em>Tài khoản</em> hoặc gọi hotline để nhường chỗ cho khách khác.</li>
            </ul>
          </section>

          <section className="p-6 rounded-sm bg-white/75 border border-forest/10 space-y-3">
            <h2 className="font-grotesk font-semibold text-lg text-forest">
              2. Đặt hàng Mer Online &amp; thanh toán VietQR
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>Đơn hàng Mer Online hiện hỗ trợ thanh toán chuyển khoản <strong>VietQR / SePay</strong> với nội dung chuyển khoản tự động (dạng <code>MER XXXXXX</code>).</li>
              <li>Đơn hàng chưa thanh toán được giữ tồn kho trong vòng <strong>30 phút</strong>; quá hạn sẽ tự động hủy để nhả tồn kho cho khách hàng khác.</li>
              <li>Giá bán và tồn kho được xác thực chính thức trên máy chủ tại thời điểm tạo đơn.</li>
            </ul>
          </section>

          <section className="p-6 rounded-sm bg-white/75 border border-forest/10 space-y-3">
            <h2 className="font-grotesk font-semibold text-lg text-forest">
              3. Thành viên, tích điểm &amp; ưu đãi
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Hạng &amp; tỷ lệ tích điểm</strong> tính theo tổng chi tiêu tích lũy: Thành viên (<strong>3%</strong>), Bạc từ 2.000.000đ (<strong>5%</strong>), Vàng từ 5.000.000đ (<strong>7%</strong>), Kim Cương từ 15.000.000đ (<strong>10%</strong>).
              </li>
              <li>Điểm thưởng được dùng thanh toán tối đa <strong>20% giá trị tiền hàng</strong> sau khi trừ ưu đãi (không bao gồm phí vận chuyển) và không quy đổi thành tiền mặt.</li>
              <li>Mỗi tài khoản được tự đổi số điện thoại liên kết <strong>tối đa 01 lần</strong> qua mã OTP email; các lần tiếp theo vui lòng hỗ trợ trực tiếp tại quầy.</li>
              <li>Mã voucher sinh nhật và voucher cá nhân có thể khóa <em>chính chủ</em> (không chuyển nhượng), không áp dụng thối tiền thừa.</li>
              <li>Đặc quyền <strong>Staff Pass (-20%)</strong> dành riêng cho nhân viên đang làm việc, không cộng dồn với voucher, tích điểm hoặc dùng điểm thưởng.</li>
            </ul>
          </section>

          <section className="p-6 rounded-sm bg-white/75 border border-forest/10 space-y-3">
            <h2 className="font-grotesk font-semibold text-lg text-forest">
              4. Thuế giá trị gia tăng (VAT) &amp; đánh giá sản phẩm
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>Tại quán, giá niêm yết áp dụng thuế VAT <strong>8%</strong> cho đồ ăn/thức uống không cồn và <strong>10%</strong> cho đồ uống có cồn (hoặc combo có chứa món có cồn).</li>
              <li>Chỉ đơn hàng Mer Online đã hoàn tất mới được viết đánh giá; mỗi sản phẩm trong 1 đơn hàng được đánh giá <strong>01 lần</strong> và chỉnh sửa <strong>01 lần</strong>.</li>
            </ul>
          </section>

          <section className="p-6 rounded-sm bg-white/75 border border-forest/10 space-y-2">
            <h2 className="font-grotesk font-semibold text-lg text-forest">
              5. Thông tin liên hệ
            </h2>
            <p>
              <strong>{SITE_NAME}</strong> · Địa chỉ: <strong>{SITE_ADDRESS}</strong> · Giờ mở cửa: {SITE_HOURS}.
            </p>
            <p>
              Hotline:{" "}
              <a href={`tel:${HOTLINE_NUMBER}`} className="font-semibold text-terra hover:underline">
                {HOTLINE_DISPLAY}
              </a>
            </p>
          </section>
        </article>
      </div>
    </div>
  );
}
