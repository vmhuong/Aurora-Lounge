import Link from "next/link";
import { Phone } from "lucide-react";
import { HOTLINE_DISPLAY, HOTLINE_NUMBER, SITE_ADDRESS, SITE_HOURS } from "@/lib/format";

export function Footer() {
  return (
    <>
      <footer className="bg-forest text-stonebg/75 py-14 px-6 md:px-10 mt-12">
        <div className="max-w-[1360px] mx-auto grid sm:grid-cols-2 md:grid-cols-4 gap-8 text-xs">
          <div>
            <div className="font-grotesk font-bold text-2xl text-stonebg">AURORA</div>
            <p className="mt-2 text-stonebg/55 leading-relaxed">
              Không gian cà phê &amp; lounge thế hệ mới, đặt bàn trực quan bằng sơ đồ 3D và cửa hàng Merchandise chính hãng.
            </p>
          </div>
          <div className="space-y-2">
            <div className="text-[10px] font-mono uppercase tracking-[0.22em] text-ochre mb-2">
              Điều hướng
            </div>
            <p>
              <Link href="/dat-ban" className="hover:text-white transition">
                Đặt bàn trực quan
              </Link>
            </p>
            <p>
              <Link href="/mer" className="hover:text-white transition">
                Cửa hàng Mer
              </Link>
            </p>
            <p>
              <Link href="/journal" className="hover:text-white transition">
                Journal &amp; Sự kiện
              </Link>
            </p>
            <p>
              <Link href="/tai-khoan" className="hover:text-white transition">
                Tài khoản thành viên
              </Link>
            </p>
          </div>
          <div className="space-y-2">
            <div className="text-[10px] font-mono uppercase tracking-[0.22em] text-ochre mb-2">
              Cửa hàng
            </div>
            <p>{SITE_HOURS}</p>
            <p>
              Hotline:{" "}
              <a href={`tel:${HOTLINE_NUMBER}`} className="hover:text-white font-semibold">
                {HOTLINE_DISPLAY}
              </a>
            </p>
            <p>{SITE_ADDRESS}</p>
          </div>
          <div className="space-y-2">
            <div className="text-[10px] font-mono uppercase tracking-[0.22em] text-ochre mb-2">
              Chính sách
            </div>
            <p>
              <Link href="/chinh-sach-doi-tra" className="hover:text-white transition">
                Chính sách đổi trả &amp; hoàn tiền
              </Link>
            </p>
            <p>
              <Link href="/chinh-sach-bao-mat" className="hover:text-white transition">
                Chính sách bảo mật thông tin
              </Link>
            </p>
            <p>
              <Link href="/dieu-khoan-su-dung" className="hover:text-white transition">
                Điều khoản sử dụng
              </Link>
            </p>
          </div>
        </div>
      </footer>

      <div className="fixed bottom-5 right-5 z-30 flex flex-col gap-2">
        <a
          href={`tel:${HOTLINE_NUMBER}`}
          aria-label="Gọi hotline Aurora"
          className="w-11 h-11 rounded-sm glass-bar flex items-center justify-center text-forest hover:bg-terra hover:text-white transition"
        >
          <Phone className="w-4 h-4" />
        </a>
      </div>
    </>
  );
}
