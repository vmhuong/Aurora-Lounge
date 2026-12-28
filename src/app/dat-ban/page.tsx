import { Suspense } from "react";
import type { Metadata } from "next";
import { BookingStudio, BookingStudioFromParams } from "@/components/BookingStudio";

export const metadata: Metadata = {
  title: "Đặt bàn trực quan 3D",
  description:
    "Chọn đúng góc ngồi trên mặt bằng 3D 3 tầng (Tầng 1, Tầng 2, Sân thượng). Không cần đăng nhập, giãn cách tự động 3 tiếng.",
};

export default function BookingPage() {
  return (
    <section className="max-w-[1360px] mx-auto px-6 md:px-10 pt-28 pb-16">
      <Suspense fallback={<BookingStudio />}>
        <BookingStudioFromParams />
      </Suspense>
    </section>
  );
}
