import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { HOTLINE_DISPLAY, HOTLINE_NUMBER, SITE_ADDRESS, SITE_HOURS, SITE_NAME } from "@/lib/format";

export const metadata: Metadata = {
  title: `Chính sách đổi trả & hoàn tiền — ${SITE_NAME}`,
  description:
    "Điều kiện đổi trả, hoàn tiền và hoàn điểm/voucher trong vòng 7 ngày đối với đơn hàng Merchandise Online tại Aurora Coffee & Lounge.",
};

export default function ReturnPolicyPage() {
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
          <span className="text-forest font-medium">Chính sách đổi trả</span>
        </div>

        <p className="text-[11px] font-mono uppercase tracking-[0.22em] text-ochre mb-2">
          Merchandise Online Policy
        </p>
        <h1 className="font-grotesk font-semibold text-3xl md:text-4xl tracking-tight mb-3">
          Chính sách đổi trả &amp; hoàn tiền
        </h1>
        <p className="text-xs text-forest/60 mb-10">
          Cập nhật lần cuối: 31/12/2026 · Áp dụng cho toàn bộ đơn hàng Mer Online và mua mang về tại {SITE_NAME}.
        </p>

        <article className="space-y-8 text-sm leading-relaxed text-forest/85">
          <section className="p-6 rounded-sm bg-white/75 border border-forest/10 space-y-3">
            <h2 className="font-grotesk font-semibold text-lg text-forest">
              1. Thời hạn &amp; điều kiện áp dụng
            </h2>
            <p>
              Khách hàng được hỗ trợ đổi mới hoặc hoàn tiền trong vòng <strong>07 ngày</strong> kể từ ngày nhận hàng (theo trạng thái giao hàng thành công hoặc thời điểm nhận tại quầy) trong các trường hợp:
            </p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>Sản phẩm bị lỗi do nhà sản xuất (nứt vỡ gốm, lỗi đường may, lỗi in ấn, hư hỏng bao bì).</li>
              <li>Giao sai mẫu mã, kích cỡ (size), màu sắc hoặc thiếu số lượng so với đơn đã đặt.</li>
              <li>Hư hỏng phát sinh trong quá trình vận chuyển (cần cung cấp ảnh/video mở kiện hàng).</li>
            </ul>
          </section>

          <section className="p-6 rounded-sm bg-white/75 border border-forest/10 space-y-3">
            <h2 className="font-grotesk font-semibold text-lg text-forest">
              2. Trường hợp không hỗ trợ đổi trả
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>Sản phẩm thực phẩm (cà phê hạt/xay, trà, nến thơm) đã bị bóc seal hoặc đã qua sử dụng (trừ khi phát hiện lỗi chất lượng từ nhà sản xuất).</li>
              <li>Sản phẩm bị hư hại do khách hàng bảo quản sai hướng dẫn, rơi vỡ hoặc giặt ủi không đúng cách.</li>
              <li>Quá thời hạn 07 ngày kể từ ngày nhận hàng thành công.</li>
            </ul>
          </section>

          <section className="p-6 rounded-sm bg-white/75 border border-forest/10 space-y-3">
            <h2 className="font-grotesk font-semibold text-lg text-forest">
              3. Hủy đơn &amp; hoàn tiền / điểm thưởng / voucher
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Đơn chưa chuyển khoản:</strong> Khách hàng có thể tự hủy trực tiếp trong mục <em>Tài khoản</em>; hệ thống tự động hủy đơn quá hạn <strong>30 phút</strong> chưa thanh toán và hoàn lại tồn kho, điểm thưởng và voucher (nếu có).
              </li>
              <li>
                <strong>Đơn đã thanh toán VietQR/SePay:</strong> Khách hàng gửi yêu cầu hủy khi đơn chưa bàn giao vận chuyển. Sau khi quán xác nhận hủy hoặc duyệt hoàn tiền, tiền được hoàn qua chuyển khoản ngân hàng trong <strong>1–3 ngày làm việc</strong>.
              </li>
              <li>
                <strong>Điểm tích lũy &amp; Voucher:</strong> Điểm đã dùng cho đơn bị hủy sẽ được hoàn nguyên vào tài khoản thành viên; điểm đã cộng từ đơn đó sẽ được thu hồi tương ứng. Mã voucher hợp lệ sẽ được mở lại để sử dụng lần sau.
              </li>
            </ul>
          </section>

          <section className="p-6 rounded-sm bg-white/75 border border-forest/10 space-y-3">
            <h2 className="font-grotesk font-semibold text-lg text-forest">
              4. Quy trình &amp; kênh tiếp nhận
            </h2>
            <p>
              Vui lòng chuẩn bị <strong>mã đơn hàng (dạng MER-XXXXXX)</strong> kèm ảnh/video tình trạng sản phẩm và liên hệ:
            </p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                Hotline hỗ trợ:{" "}
                <a href={`tel:${HOTLINE_NUMBER}`} className="font-semibold text-terra hover:underline">
                  {HOTLINE_DISPLAY}
                </a>{" "}
                ({SITE_HOURS}).
              </li>
              <li>Trực tiếp tại quầy {SITE_NAME}: <strong>{SITE_ADDRESS}</strong>.</li>
            </ul>
            <p className="text-xs text-forest/65">
              Với lỗi do {SITE_NAME} hoặc đơn vị vận chuyển, chúng tôi chịu 100% chi phí vận chuyển hai chiều.
            </p>
          </section>
        </article>
      </div>
    </div>
  );
}
