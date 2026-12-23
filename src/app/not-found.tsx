import Link from "next/link";
import { ArrowLeft, Calendar, Coffee, Phone, ShoppingBag, BookOpen } from "lucide-react";
import { HOTLINE_DISPLAY, HOTLINE_NUMBER } from "@/lib/format";

export default function NotFound() {
  return (
    <section className="min-h-[82vh] max-w-[1160px] mx-auto px-6 md:px-10 pt-32 pb-20 flex flex-col items-center justify-center text-center">
      {/* Subtle 404 Editorial Visual */}
      <div className="relative select-none mb-6">
        <div className="font-grotesk font-bold text-[120px] sm:text-[170px] leading-none tracking-[-0.06em] text-forest/10">
          404
        </div>
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-forest text-stonebg flex items-center justify-center shadow-xl border-4 border-stonebg">
            <Coffee className="w-7 h-7 sm:w-8 sm:h-8 text-ochre" />
          </div>
        </div>
      </div>

      {/* Heading & Copy */}
      <div className="max-w-lg space-y-3">
        <p className="text-[11px] font-mono uppercase tracking-[0.22em] text-terra">
          Không tìm thấy trang
        </p>
        <h1 className="font-grotesk font-semibold text-3xl sm:text-5xl tracking-tight leading-[1.08] text-forest">
          Góc này{" "}
          <span className="font-serif italic font-normal text-terra">
            chưa có bàn
          </span>{" "}
          đâu bạn nhé.
        </h1>
        <p className="text-sm sm:text-[15px] text-forest/70 leading-relaxed pt-1">
          Đường dẫn bạn vừa mở có thể đã thay đổi hoặc không còn tồn tại.
          Mời bạn quay lại trang chủ hoặc ghé các khu vực quen thuộc bên dưới.
        </p>
      </div>

      {/* Primary CTAs */}
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/"
          className="btn-sheen h-11 px-6 rounded-sm bg-forest hover:bg-terra text-stonebg text-xs font-semibold inline-flex items-center gap-2 transition"
        >
          <ArrowLeft className="w-4 h-4" /> Về trang chủ
        </Link>
        <Link
          href="/dat-ban"
          className="h-11 px-6 rounded-sm border border-forest/25 hover:border-forest text-forest text-xs font-semibold inline-flex items-center transition"
        >
          Đặt bàn trực quan
        </Link>
      </div>

      {/* Quick Navigation Cards */}
      <div className="mt-14 w-full grid sm:grid-cols-3 gap-4 text-left">
        <Link
          href="/dat-ban"
          className="group bg-white/80 hover:bg-white rounded-sm p-5 border border-forest/10 card-lift transition"
        >
          <Calendar className="w-5 h-5 text-terra mb-3" />
          <div className="font-grotesk font-semibold text-sm text-forest group-hover:text-terra transition">
            Đặt bàn 3D →
          </div>
          <p className="text-xs text-forest/65 mt-1 leading-relaxed">
            Chọn đúng góc ngồi trên mặt bằng 3 tầng theo thời gian thực.
          </p>
        </Link>

        <Link
          href="/mer"
          className="group bg-white/80 hover:bg-white rounded-sm p-5 border border-forest/10 card-lift transition"
        >
          <ShoppingBag className="w-5 h-5 text-terra mb-3" />
          <div className="font-grotesk font-semibold text-sm text-forest group-hover:text-terra transition">
            Cửa hàng Mer →
          </div>
          <p className="text-xs text-forest/65 mt-1 leading-relaxed">
            Cà phê rang mộc, ly gốm thủ công và phụ kiện từ Aurora.
          </p>
        </Link>

        <Link
          href="/journal"
          className="group bg-white/80 hover:bg-white rounded-sm p-5 border border-forest/10 card-lift transition"
        >
          <BookOpen className="w-5 h-5 text-terra mb-3" />
          <div className="font-grotesk font-semibold text-sm text-forest group-hover:text-terra transition">
            Journal &amp; Sự kiện →
          </div>
          <p className="text-xs text-forest/65 mt-1 leading-relaxed">
            Xem lịch đêm nhạc Acoustic, workshop pha chế và câu chuyện quán.
          </p>
        </Link>
      </div>

      {/* Hotline */}
      <p className="mt-10 text-xs text-forest/55 inline-flex items-center gap-1.5">
        <Phone className="w-3.5 h-3.5 text-terra" />
        Cần hỗ trợ nhanh? Gọi hotline{" "}
        <a
          href={`tel:${HOTLINE_NUMBER}`}
          className="font-semibold text-forest hover:text-terra underline underline-offset-2 transition"
        >
          {HOTLINE_DISPLAY}
        </a>
      </p>
    </section>
  );
}
