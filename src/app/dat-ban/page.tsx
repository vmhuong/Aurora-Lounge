import type { Metadata } from "next";
import { BookingStudio } from "@/components/BookingStudio";
import type { ZoneKey } from "@/lib/types";

export const metadata: Metadata = {
  title: "Đặt bàn trực quan 3D",
  description:
    "Chọn đúng góc ngồi trên mặt bằng 3D 3 tầng (Tầng 1, Tầng 2, Sân thượng). Không cần đăng nhập, giãn cách tự động 3 tiếng.",
};

export default async function BookingPage({
  searchParams,
}: {
  searchParams: Promise<{
    zone?: string;
    spot?: string;
    date?: string;
    time?: string;
    event?: string;
  }>;
}) {
  const params = await searchParams;
  const rawZone = (params.zone || "A").toUpperCase();
  const initialZone: ZoneKey =
    rawZone === "B" || rawZone === "C" ? rawZone : "A";
  const initialDate =
    params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : "";
  const initialTime =
    params.time && /^\d{2}:\d{2}$/.test(params.time) ? params.time : "";
  const initialEventTitle = params.event ? String(params.event).slice(0, 120) : "";

  return (
    <section className="max-w-[1360px] mx-auto px-6 md:px-10 pt-28 pb-16">
      <BookingStudio
        initialZone={initialZone}
        initialSpotId={params.spot || ""}
        initialDate={initialDate}
        initialTime={initialTime}
        initialEventTitle={initialEventTitle}
      />
    </section>
  );
}
