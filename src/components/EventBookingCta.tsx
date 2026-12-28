"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { parseVNDateTimeMs } from "@/lib/booking-availability";

function resolveEventStartMs(dateStr?: string, startTime?: string): number {
  const raw = String(dateStr || "").trim();
  if (!raw) return NaN;
  const hhmm = /^\d{2}:\d{2}$/.test(String(startTime || "")) ? String(startTime) : "19:30";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return parseVNDateTimeMs(raw, hhmm);
  }
  const dm = raw.match(/^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{4}))?$/);
  if (dm) {
    const day = dm[1].padStart(2, "0");
    const month = dm[2].padStart(2, "0");
    const year = dm[3] || String(new Date().getFullYear());
    return parseVNDateTimeMs(`${year}-${month}-${day}`, hhmm);
  }
  return NaN;
}

export function EventBookingCta({
  variant,
  isEvent,
  bookingUrl,
  eventDate,
  eventStartTime,
  formattedEventDate,
  eventZone,
  initialIsPast,
}: {
  variant: "inline" | "sidebar";
  isEvent: boolean;
  bookingUrl: string;
  eventDate?: string;
  eventStartTime?: string;
  formattedEventDate?: string;
  eventZone?: string;
  initialIsPast: boolean;
}) {
  const [isPast, setIsPast] = useState(initialIsPast);

  useEffect(() => {
    if (!isEvent) return;
    const ms = resolveEventStartMs(eventDate, eventStartTime);
    if (!Number.isNaN(ms)) {
      setIsPast(ms < Date.now());
    }
  }, [isEvent, eventDate, eventStartTime]);

  if (variant === "inline") {
    if (isEvent && isPast) {
      return (
        <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-forest/10">
          <span className="h-11 px-5 rounded-sm bg-amber-100 border border-amber-300 text-amber-900 text-xs font-semibold inline-flex items-center">
            Sự kiện đã diễn ra
          </span>
          <Link
            href="/dat-ban"
            className="btn-sheen h-11 px-6 rounded-sm bg-forest hover:bg-terra text-stonebg text-xs font-semibold inline-flex items-center transition"
          >
            Đặt bàn khung giờ khác →
          </Link>
          <Link
            href="/mer"
            className="h-11 px-6 rounded-sm border border-forest/20 hover:border-forest text-xs font-semibold inline-flex items-center transition"
          >
            Khám phá cửa hàng Mer
          </Link>
        </div>
      );
    }
    return (
      <div className="flex flex-wrap gap-3 pt-4 border-t border-forest/10">
        <Link
          href={bookingUrl}
          className="btn-sheen h-11 px-6 rounded-sm bg-forest hover:bg-terra text-stonebg text-xs font-semibold inline-flex items-center transition"
        >
          {isEvent ? "Đặt lịch sự kiện ngay →" : "Đặt bàn trực quan →"}
        </Link>
        <Link
          href="/mer"
          className="h-11 px-6 rounded-sm border border-forest/20 hover:border-forest text-xs font-semibold inline-flex items-center transition"
        >
          Khám phá cửa hàng Mer
        </Link>
      </div>
    );
  }

  // sidebar variant
  if (isEvent && isPast) {
    return (
      <div className="space-y-2.5">
        <div className="p-3 rounded-sm bg-amber-500/15 border border-amber-400/40 text-xs text-amber-200 leading-relaxed">
          <strong className="block text-amber-300 mb-0.5">Sự kiện này đã diễn ra</strong>
          Thời gian giữ chỗ ({eventStartTime}
          {formattedEventDate ? ` · ${formattedEventDate}` : ""}) đã kết thúc.
        </div>
        <Link
          href="/dat-ban"
          className="w-full h-10 rounded-sm bg-ochre hover:bg-white text-forest text-xs font-semibold inline-flex items-center justify-center transition"
        >
          Đặt bàn khung giờ khác →
        </Link>
      </div>
    );
  }

  return (
    <>
      <Link
        href={bookingUrl}
        className="w-full h-10 rounded-sm bg-ochre hover:bg-white text-forest text-xs font-semibold inline-flex items-center justify-center transition"
      >
        {isEvent ? "Đặt lịch giữ chỗ ngay →" : "Đặt góc ngồi trước"}
      </Link>
      {isEvent && (
        <p className="text-[11px] text-stonebg/65 text-center leading-snug">
          Tự động chọn sẵn {eventZone || "khu vực sự kiện"}
          {formattedEventDate ? ` · ${formattedEventDate}` : ""} lúc {eventStartTime}
        </p>
      )}
    </>
  );
}
