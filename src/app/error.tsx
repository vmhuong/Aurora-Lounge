"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, Home, RotateCcw } from "lucide-react";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Aurora runtime error:", error);
  }, [error]);

  return (
    <main className="min-h-[72vh] flex items-center justify-center px-6 py-20 bg-[#f6f1ea]">
      <div className="w-full max-w-lg text-center rounded-3xl bg-white/80 backdrop-blur border border-[#e6ddd1] p-8 sm:p-10 shadow-sm">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-[#161513] text-[#d4a373] flex items-center justify-center mb-5">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <p className="text-[11px] uppercase tracking-[0.22em] text-[#9a7b5c] font-semibold mb-2">
          Có sự cố tạm thời
        </p>
        <h1 className="font-serif text-3xl sm:text-4xl text-[#161513] mb-3">
          Không thể tải trang này
        </h1>
        <p className="text-sm text-[#5c5347] leading-relaxed mb-7">
          Đã xảy ra lỗi ngoài ý muốn khi xử lý yêu cầu của bạn. Vui lòng thử tải lại
          trang hoặc quay về trang chủ Aurora Coffee &amp; Lounge.
        </p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <button
            type="button"
            onClick={reset}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 h-11 px-6 rounded-full bg-[#161513] hover:bg-black text-white text-xs font-semibold tracking-wide transition cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Thử lại ngay
          </button>
          <Link
            href="/"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 h-11 px-6 rounded-full bg-white hover:bg-[#f2ece3] border border-[#ddd3c5] text-[#161513] text-xs font-semibold tracking-wide transition"
          >
            <Home className="w-3.5 h-3.5" />
            Về trang chủ
          </Link>
        </div>
        {error?.digest ? (
          <p className="mt-6 text-[11px] font-mono text-[#9c9183]">
            Mã tham chiếu: {error.digest}
          </p>
        ) : null}
      </div>
    </main>
  );
}
