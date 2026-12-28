"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Calendar,
  CheckCircle2,
  Clock,
  Lock,
  MapPin,
  Phone,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useFloorplans } from "@/lib/useFloorplans";
import {
  formatEventDate,
  HOTLINE_DISPLAY,
  HOTLINE_NUMBER,
  normalizePhone,
} from "@/lib/format";
import {
  checkDiningTableBlocked,
  checkTableBookingLocked,
  extractTimestampMs,
  OCCUPIED_TABLE_STATUSES,
  parseVNDateTimeMs,
} from "@/lib/booking-availability";
import type { TableSpot, ZoneKey } from "@/lib/types";
import { useApp } from "./AppProvider";

interface LiveBookingSlot {
  tableId: string;
  time: string;
  status: string;
}

function toLocalDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Default booking slot = current time + 30 minutes, rounded UP to the nearest 15-minute mark.
 * Respects store hours (07:00–23:00): before 07:00 -> 07:00 today; after 22:30 -> 09:00 tomorrow.
 */
function getDefaultBookingDateTime(now = new Date()): { date: string; time: string } {
  const target = new Date(now.getTime() + 30 * 60 * 1000);
  const roundedMins = Math.ceil(target.getMinutes() / 15) * 15;
  target.setMinutes(roundedMins, 0, 0);

  const hh = target.getHours();
  const mm = target.getMinutes();
  const totalMins = hh * 60 + mm;

  // Before opening (07:00) -> clamp to 07:00 same day
  if (totalMins < 7 * 60) {
    return { date: toLocalDateStr(target), time: "07:00" };
  }
  // Past last booking slot (22:30) or crossed midnight -> roll to 09:00 next day
  if (totalMins > 22 * 60 + 30 || toLocalDateStr(target) !== toLocalDateStr(now)) {
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    return { date: toLocalDateStr(tomorrow), time: "09:00" };
  }

  return {
    date: toLocalDateStr(target),
    time: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`,
  };
}

export function BookingStudioFromParams() {
  const searchParams = useSearchParams();
  const rawZone = (searchParams.get("zone") || "A").toUpperCase();
  const initialZone: ZoneKey =
    rawZone === "B" || rawZone === "C" ? rawZone : "A";
  const spotParam = searchParams.get("spot") || "";
  const dateParam = searchParams.get("date") || "";
  const timeParam = searchParams.get("time") || "";
  const eventParam = searchParams.get("event") || "";
  const initialDate = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : "";
  const initialTime = /^\d{2}:\d{2}$/.test(timeParam) ? timeParam : "";
  const initialEventTitle = eventParam ? eventParam.slice(0, 120) : "";

  return (
    <BookingStudio
      initialZone={initialZone}
      initialSpotId={spotParam}
      initialDate={initialDate}
      initialTime={initialTime}
      initialEventTitle={initialEventTitle}
    />
  );
}

export function BookingStudio({
  initialZone = "A",
  initialSpotId = "",
  initialDate = "",
  initialTime = "",
  initialEventTitle = "",
}: {
  initialZone?: ZoneKey;
  initialSpotId?: string;
  initialDate?: string;
  initialTime?: string;
  initialEventTitle?: string;
}) {
  const { showToast, user } = useApp();
  const zones = useFloorplans();
  const [zoneKey, setZoneKey] = useState<ZoneKey>(initialZone);
  const [selectedTables, setSelectedTables] = useState<TableSpot[]>(() => {
    if (!initialSpotId) return [];
    const found = zones[initialZone].spots.find((s) => s.id === initialSpotId);
    return found ? [found] : [];
  });
  const hasInitialDate = Boolean(initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate));
  const hasInitialTime = Boolean(initialTime && /^\d{2}:\d{2}$/.test(initialTime));
  const [date, setDate] = useState(() =>
    hasInitialDate ? initialDate : getDefaultBookingDateTime().date
  );
  const [time, setTime] = useState(() =>
    hasInitialTime ? initialTime : getDefaultBookingDateTime().time
  );

  const [nowTick, setNowTick] = useState(() => Date.now());

  // Sync default date/time on client mount & keep live clock fresh every 30s
  useEffect(() => {
    setNowTick(Date.now());
    const timer = setInterval(() => setNowTick(Date.now()), 30_000);
    if (!(hasInitialDate && hasInitialTime)) {
      const def = getDefaultBookingDateTime();
      if (!hasInitialDate) setDate(def.date);
      if (!hasInitialTime) setTime(def.time);
    }
    return () => clearInterval(timer);
  }, [hasInitialDate, hasInitialTime]);
  const [eventBanner, setEventBanner] = useState(initialEventTitle);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [guests, setGuests] = useState(2);
  const [occasions, setOccasions] = useState<string[]>([]);
  const [note, setNote] = useState(() =>
    initialEventTitle ? `Tham gia sự kiện: ${initialEventTitle}` : ""
  );
  const [honeypot, setHoneypot] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [liveSlots, setLiveSlots] = useState<LiveBookingSlot[]>([]);
  const [liveTables, setLiveTables] = useState<
    Record<
      string,
      {
        status: string;
        diningStartedMs: number | null;
        bookingLocked: boolean;
        bookingLockUntilDate: string;
      }
    >
  >({});
  const [closedDates, setClosedDates] = useState<{ date: string; message: string }[]>([]);
  const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";

  // Load Cloudflare Turnstile widget when site key is configured
  useEffect(() => {
    if (!turnstileSiteKey) return;
    const containerId = "aurora-turnstile-widget";
    const renderWidget = () => {
      const w = window as unknown as {
        turnstile?: {
          render: (
            el: string,
            opts: { sitekey: string; callback: (token: string) => void; "expired-callback": () => void }
          ) => void;
        };
      };
      if (w.turnstile && document.getElementById(containerId)) {
        const el = document.getElementById(containerId);
        if (el) el.innerHTML = "";
        w.turnstile.render(`#${containerId}`, {
          sitekey: turnstileSiteKey,
          callback: (token: string) => setTurnstileToken(token),
          "expired-callback": () => setTurnstileToken(""),
        });
      }
    };
    if (!document.getElementById("cf-turnstile-script")) {
      const script = document.createElement("script");
      script.id = "cf-turnstile-script";
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.defer = true;
      script.onload = renderWidget;
      document.head.appendChild(script);
    } else {
      renderWidget();
    }
  }, [turnstileSiteKey]);
  const [result, setResult] = useState<{
    code: string;
    tables: string[];
    zoneName: string;
    date: string;
    time: string;
    guests: number;
    customerName: string;
    occ: string;
  } | null>(null);

  // Auto-fill name & phone when user is logged in (still editable for booking on behalf of others)
  useEffect(() => {
    if (!user) return;
    setName((prev) => prev || user.name || "");
    setPhone((prev) => prev || user.linkedPhone || "");
  }, [user]);

  // Realtime subscribe to PII-free public booking_slots for the chosen date
  useEffect(() => {
    if (!db || !date) return;
    const q = query(collection(db, "booking_slots"), where("booking_date", "==", date));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const active: LiveBookingSlot[] = [];
        snap.docs.forEach((docSnap) => {
          const d = docSnap.data();
          const status = String(d.status || "");
          if (
            status === "pending_confirm" ||
            status === "reserved" ||
            status === "checked_in"
          ) {
            const tableId = String(d.table_id || "").trim().toUpperCase();
            const rawTime = String(d.booking_time || d.reserved_time || "").trim();
            const isoMatch = rawTime.match(/^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2})/);
            const rMatch = String(d.reserved_at || "").trim().match(/^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2})/);
            const bTime = isoMatch
              ? isoMatch[1]
              : rawTime.match(/^(\d{2}:\d{2})/)
              ? rawTime.slice(0, 5)
              : rMatch
              ? rMatch[1]
              : "";
            if (tableId && bTime.includes(":")) {
              active.push({ tableId, time: bTime, status });
            }
          }
        });
        setLiveSlots(active);
      },
      (err) => console.warn("booking_slots onSnapshot error:", err)
    );
    return () => unsub();
  }, [date]);

  // Realtime subscribe to live POS table statuses & booking locks (`tables` collection)
  useEffect(() => {
    if (!db) return;
    const unsub = onSnapshot(
      collection(db, "tables"),
      (snap) => {
        const next: Record<
          string,
          {
            status: string;
            diningStartedMs: number | null;
            bookingLocked: boolean;
            bookingLockUntilDate: string;
          }
        > = {};
        snap.docs.forEach((docSnap) => {
          const d = docSnap.data();
          const st = String(d.status || "").trim().toLowerCase();
          const isOccupied = OCCUPIED_TABLE_STATUSES.has(st);
          const isLocked = Boolean(d.booking_locked);
          if (isOccupied || isLocked) {
            const cleanId = String(d.tableId || docSnap.id || "").trim().toUpperCase();
            if (cleanId) {
              next[cleanId] = {
                status: st,
                diningStartedMs:
                  extractTimestampMs(d.dining_started_at) ??
                  extractTimestampMs(d.updated_at),
                bookingLocked: isLocked,
                bookingLockUntilDate: String(d.booking_lock_until_date || "").trim(),
              };
            }
          }
        });
        setLiveTables(next);
      },
      (err) => console.warn("tables onSnapshot error:", err)
    );
    return () => unsub();
  }, []);

  // Realtime subscribe to closed dates & custom message (settings/booking_config)
  useEffect(() => {
    if (!db) return;
    const unsub = onSnapshot(
      doc(db, "settings", "booking_config"),
      (snap) => {
        if (snap.exists() && Array.isArray(snap.data()?.closed_dates)) {
          setClosedDates(
            snap.data()
              .closed_dates.filter((x: { date?: string }) => x && x.date)
              .map((x: { date: string; message?: string }) => ({
                date: String(x.date).trim(),
                message: String(x.message || "").trim(),
              }))
          );
        } else {
          setClosedDates([]);
        }
      },
      (err) => console.warn("booking_config onSnapshot error:", err)
    );
    return () => unsub();
  }, []);

  const closedInfo = closedDates.find((c) => c.date === date) || null;
  const closedMessage =
    closedInfo?.message ||
    "Aurora tạm đóng cửa / ngừng nhận đặt bàn trong ngày này. Mong bạn chọn ngày khác nhé!";

  const nowDateObj = new Date(nowTick);
  const todayDateStr = toLocalDateStr(nowDateObj);
  const minTodayTime = `${String(nowDateObj.getHours()).padStart(2, "0")}:${String(
    nowDateObj.getMinutes()
  ).padStart(2, "0")}`;
  const reqDateTimeMs = parseVNDateTimeMs(date, time);
  const isPastBooking = !Number.isNaN(reqDateTimeMs) && reqDateTimeMs < nowTick - 60_000;
  const isPastEvent = Boolean(eventBanner && isPastBooking);

  const resetToNearestSlot = () => {
    const def = getDefaultBookingDateTime(new Date());
    setDate(def.date);
    setTime(def.time);
    setSelectedTables([]);
    if (isPastEvent) {
      setEventBanner("");
      if (note.startsWith("Tham gia sự kiện:")) setNote("");
    }
  };

  const zone = zones[zoneKey];
  const [h, m] = time.split(":").map(Number);
  const reqMins = (h || 0) * 60 + (m || 0);

  const getSpotAvailability = (
    spotId: string
  ): {
    status: "available" | "reserved" | "pending_confirm" | "dining" | "locked";
    unlockHHMM?: string;
  } => {
    const cleanId = spotId.toUpperCase();
    const liveTable = liveTables[cleanId];
    if (liveTable) {
      if (
        checkTableBookingLocked(
          liveTable.bookingLocked,
          liveTable.bookingLockUntilDate,
          date
        )
      ) {
        return { status: "locked" };
      }
      const diningCheck = checkDiningTableBlocked(
        liveTable.status,
        liveTable.diningStartedMs,
        date,
        time
      );
      if (diningCheck.blocked) {
        return { status: "dining", unlockHHMM: diningCheck.unlockHHMM };
      }
    }
    for (const slot of liveSlots) {
      if (slot.tableId !== cleanId) continue;
      const [rh, rm] = slot.time.split(":").map(Number);
      if (Math.abs(reqMins - ((rh || 0) * 60 + (rm || 0))) < 180) {
        return {
          status: slot.status === "pending_confirm" ? "pending_confirm" : "reserved",
        };
      }
    }
    return { status: "available" };
  };

  const handleSpotClick = (sp: TableSpot) => {
    const exists = selectedTables.some((x) => x.id === sp.id);
    if (exists) {
      setSelectedTables((prev) => prev.filter((x) => x.id !== sp.id));
      return;
    }
    if (selectedTables.length >= 2) {
      showToast(
        `Đặt từ 3 bàn trở lên vui lòng gọi hotline ${HOTLINE_DISPLAY} để được hỗ trợ ghép bàn đẹp nhất!`
      );
      return;
    }
    setSelectedTables((prev) => [...prev, sp]);
  };

  const toggleOccasion = (val: string) => {
    setOccasions((prev) =>
      prev.includes(val) ? prev.filter((x) => x !== val) : [...prev, val]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (honeypot) return;
    if (closedInfo) {
      showToast(closedMessage);
      return;
    }
    if (isPastBooking) {
      showToast(
        isPastEvent
          ? `Sự kiện "${eventBanner}" đã diễn ra. Vui lòng chọn khung giờ khác!`
          : "Không thể đặt bàn vào ngày/giờ trong quá khứ. Vui lòng chọn khung giờ từ hiện tại trở đi!"
      );
      return;
    }
    for (const sp of selectedTables) {
      const avail = getSpotAvailability(sp.id);
      if (avail.status === "locked") {
        showToast(
          `Bàn ${sp.id} hiện đang tạm ngưng nhận đặt trực tuyến. Vui lòng chọn bàn khác!`
        );
        return;
      }
      if (avail.status === "dining") {
        showToast(
          `Bàn ${sp.id} đang có khách phục vụ (dự kiến trống từ ${avail.unlockHHMM}). Vui lòng chọn bàn hoặc giờ khác!`
        );
        return;
      }
      if (avail.status !== "available") {
        showToast(`Bàn ${sp.id} đang có lịch khác trong vòng 3 tiếng!`);
        return;
      }
    }

    const cleanPhone = normalizePhone(phone);
    if (cleanPhone.length < 9) {
      showToast("Vui lòng nhập số điện thoại hợp lệ.");
      return;
    }

    // Anti-spam Layer 2: 3-minute cooldown per device
    try {
      const lastTs = Number(localStorage.getItem("aurora_last_booking_ts") || "0");
      if (lastTs > 0 && Date.now() - lastTs < 3 * 60 * 1000) {
        const remainSec = Math.ceil((3 * 60 * 1000 - (Date.now() - lastTs)) / 1000);
        showToast(`Bạn vừa gửi đặt bàn. Vui lòng đợi ${remainSec} giây rồi thử lại.`);
        return;
      }
    } catch {
      // ignore storage errors
    }

    // Anti-spam Layer 5: Require Turnstile token when key is configured
    if (turnstileSiteKey && !turnstileToken) {
      showToast("Vui lòng hoàn thành xác minh chống spam trước khi gửi.");
      return;
    }

    setSubmitting(true);
    const chosenIds = selectedTables.map((sp) => sp.id);

    try {
      const resp = await fetch("/api/create-booking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          table_id: chosenIds[0] || "",
          table_ids: chosenIds,
          zone: zoneKey,
          customer_name: name.trim(),
          customer_phone: cleanPhone,
          customer_email: user?.email || "",
          guests: Number(guests) || 2,
          booking_date: date,
          booking_time: time,
          occasions,
          note: note.trim(),
          user_uid: user?.uid || "",
          turnstile_token: turnstileToken,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        showToast(data.error || "Không thể gửi đặt bàn. Vui lòng thử lại.");
        if (resp.status === 409) setSelectedTables([]);
        return;
      }
      const code = String(data.booking_code || "BK-0000");
      try {
        localStorage.setItem("aurora_last_booking_ts", String(Date.now()));
      } catch {
        // ignore storage errors
      }
      setResult({
        code,
        tables: chosenIds,
        zoneName: zone.name,
        date,
        time,
        guests: Number(guests) || 2,
        customerName: name.trim(),
        occ: occasions.join(", "),
      });
      setSelectedTables([]);
      setTurnstileToken("");
    } catch (err) {
      console.error("Booking error:", err);
      showToast("Không thể gửi đặt bàn. Vui lòng thử lại.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div id="booking-studio" className="space-y-6">
      {eventBanner && (
        <div className="rounded-sm bg-forest text-stonebg px-4 py-3.5 border border-ochre/40 flex flex-wrap items-center justify-between gap-3 text-xs shadow-md">
          <div className="flex items-start sm:items-center gap-2.5">
            <Calendar className="w-4 h-4 text-ochre shrink-0 mt-0.5 sm:mt-0" />
            <div className="leading-relaxed">
              Đang giữ chỗ cho sự kiện{" "}
              <strong className="text-ochre">{eventBanner}</strong> · Đã chọn sẵn{" "}
              <strong>{zones[zoneKey].tabLabel}</strong> ·{" "}
              <strong>{formatEventDate(date)}</strong> lúc{" "}
              <strong>{time}</strong>. Bạn chỉ cần bấm chấm trắng chọn bàn trống (tối đa 2 bàn)!
            </div>
          </div>
          <button
            type="button"
            onClick={() => setEventBanner("")}
            className="p-1 text-stonebg/60 hover:text-stonebg cursor-pointer shrink-0"
            aria-label="Đóng thông báo sự kiện"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-8 items-start">
      <div className="lg:col-span-8 space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-widest text-terra">
              Đặt bàn trực quan · Cập nhật trực tiếp · Giãn cách 3 giờ
            </p>
            <h1 className="font-grotesk font-semibold text-4xl md:text-5xl tracking-tight mt-1">
              Chọn vị trí của bạn
            </h1>
          </div>
          <div className="flex gap-1 bg-forest/5 p-1 rounded-sm">
            {(["A", "B", "C"] as ZoneKey[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setZoneKey(k);
                  setSelectedTables([]);
                }}
                className={`h-9 px-4 rounded-sm text-xs font-semibold cursor-pointer transition ${
                  zoneKey === k ? "bg-forest text-stonebg" : "text-forest/70 hover:text-forest"
                }`}
              >
                {zones[k].tabLabel}
              </button>
            ))}
          </div>
        </div>

        <div className="relative aspect-[4/3] rounded-md overflow-hidden bg-[#222423] shadow-xl">
          <img
            src={zone.img}
            alt={zone.name}
            className={`w-full h-full object-cover transition duration-500 ${closedInfo || isPastEvent ? "scale-[1.02] blur-[3px] brightness-75" : ""}`}
          />
          <div className={`absolute inset-0 pointer-events-none transition duration-500 ${closedInfo || isPastEvent ? "bg-forest/35" : "bg-gradient-to-t from-black/20 via-transparent to-black/5"}`} />
          {isPastEvent ? (
            <div className="absolute inset-0 z-20 flex items-center justify-center p-6">
              <div className="max-w-md w-full bg-white/95 backdrop-blur-md text-forest border border-forest/15 rounded-md px-7 py-8 text-center shadow-2xl space-y-4">
                <div className="w-12 h-12 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center mx-auto">
                  <Clock className="w-5 h-5" />
                </div>
                <div className="space-y-1.5">
                  <p className="text-[10.5px] font-mono uppercase tracking-[0.22em] text-terra">
                    Sự kiện đã kết thúc
                  </p>
                  <h2 className="font-grotesk font-semibold text-xl sm:text-2xl tracking-tight text-forest">
                    Sự kiện này đã diễn ra
                  </h2>
                </div>
                <p className="text-xs sm:text-[13px] text-forest/75 leading-relaxed max-w-sm mx-auto">
                  Sự kiện <strong>{eventBanner}</strong> ({time} · {formatEventDate(date)}) đã kết thúc. Bạn vẫn có thể đặt bàn cho khung giờ sắp tới tại Aurora nhé!
                </p>
                <div className="pt-1 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={resetToNearestSlot}
                    className="h-9 px-5 rounded-sm bg-forest hover:bg-terra text-stonebg text-xs font-semibold cursor-pointer transition"
                  >
                    Đặt bàn khung giờ gần nhất
                  </button>
                  <Link
                    href="/journal"
                    className="h-9 px-4 rounded-sm border border-forest/20 text-forest hover:bg-stonebg text-xs font-semibold inline-flex items-center transition"
                  >
                    Xem sự kiện khác
                  </Link>
                </div>
              </div>
            </div>
          ) : closedInfo ? (
            <div className="absolute inset-0 z-20 flex items-center justify-center p-6">
              <div className="max-w-md w-full bg-white/95 backdrop-blur-md text-forest border border-forest/15 rounded-md px-7 py-8 text-center shadow-2xl space-y-4">
                <div className="w-12 h-12 rounded-full bg-terra/10 text-terra flex items-center justify-center mx-auto">
                  <Lock className="w-5 h-5" />
                </div>
                <div className="space-y-1.5">
                  <p className="text-[10.5px] font-mono uppercase tracking-[0.22em] text-terra">
                    Tạm ngừng nhận đặt bàn
                  </p>
                  <h2 className="font-grotesk font-semibold text-xl sm:text-2xl tracking-tight text-forest">
                    Ngày {formatEventDate(date)}
                  </h2>
                </div>
                <p className="text-xs sm:text-[13px] text-forest/75 leading-relaxed max-w-sm mx-auto">
                  {closedMessage}
                </p>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const el = document.getElementById("booking-date-input");
                      if (el) {
                        el.focus();
                        if ("showPicker" in el && typeof (el as HTMLInputElement).showPicker === "function") {
                          try {
                            (el as HTMLInputElement).showPicker();
                          } catch {
                            // ignore
                          }
                        }
                      }
                    }}
                    className="h-9 px-5 rounded-sm bg-forest hover:bg-terra text-stonebg text-xs font-semibold cursor-pointer transition"
                  >
                    Chọn ngày khác
                  </button>
                </div>
              </div>
            </div>
          ) : (
          <div className="absolute inset-0">
            {zone.spots.map((sp) => {
              const avail = getSpotAvailability(sp.id);
              const st = avail.status;
              const isSel = selectedTables.some((x) => x.id === sp.id);
              const disabled = st !== "available";
              const cls = isSel
                ? "bg-terra text-white border-white hotspot-active"
                : st === "locked"
                ? "bg-stone-500/90 text-white/85 border-white/60 cursor-not-allowed"
                : st === "dining"
                ? "bg-rose-600/90 text-white border-white cursor-not-allowed"
                : st === "pending_confirm"
                ? "bg-amber-500 text-white border-white cursor-not-allowed"
                : st === "reserved"
                ? "bg-forest/85 text-stonebg/65 border-stonebg/40 cursor-not-allowed"
                : "bg-white text-forest border-forest/30 hover:bg-stonebg cursor-pointer";
              const titleText =
                st === "locked"
                  ? `${sp.id} · Tạm ngưng nhận đặt trực tuyến`
                  : st === "dining"
                  ? `${sp.id} · Đang có khách (dự kiến trống từ ${avail.unlockHHMM})`
                  : st === "pending_confirm"
                  ? `${sp.id} · Chờ xác nhận (< 3h)`
                  : st === "reserved"
                  ? `${sp.id} · Đã đặt (< 3h)`
                  : isSel
                  ? `${sp.id} · Bấm lại để bỏ chọn`
                  : `${sp.id} · ${sp.cap} · ${sp.note}`;
              return (
                <button
                  key={sp.id}
                  type="button"
                  disabled={disabled}
                  title={titleText}
                  onClick={() => handleSpotClick(sp)}
                  style={{ left: `${sp.x}%`, top: `${sp.y}%` }}
                  className={`hotspot h-8 min-w-[36px] px-2.5 rounded-full border-2 text-[11px] font-grotesk font-bold shadow-lg ${cls}`}
                >
                  {sp.id}
                </button>
              );
            })}
          </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-forest/70 font-medium">
          <div className="flex flex-wrap items-center gap-4">
            <span className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-white border border-forest/40" /> Trống
            </span>
            <span className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-rose-600/90" /> Đang có khách
            </span>
            <span className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-stone-500/90" /> Tạm khóa
            </span>
            <span className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-amber-500" /> Chờ XN (&lt; 3h)
            </span>
            <span className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-forest/85" /> Đã đặt (&lt; 3h)
            </span>
            <span className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-terra" /> Đang chọn
            </span>
          </div>
          <span>Đồng bộ realtime từ sơ đồ bàn &amp; lịch đặt quán</span>
        </div>
      </div>

      <div className="lg:col-span-4 bg-white/85 backdrop-blur rounded-md p-6 md:p-7 border border-forest/10 shadow-lg space-y-4">
        <div className="pb-4 border-b border-forest/10">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono uppercase tracking-widest text-terra">
              Bàn đang chọn
            </span>
            <span className="text-[10.5px] font-medium text-forest/55">
              Tối đa 2 bàn
            </span>
          </div>
          <div className="font-grotesk font-bold text-2xl mt-0.5">
            {selectedTables.length > 0
              ? selectedTables.map((t) => `Bàn ${t.id}`).join(" + ")
              : "Chưa chọn bàn"}
          </div>
          {selectedTables.length > 0 ? (
            <div className="mt-2 space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {selectedTables.map((sp) => (
                  <span
                    key={sp.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-terra/10 text-terra border border-terra/25 text-[11px] font-semibold"
                  >
                    <span>
                      {sp.id} · {sp.cap}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedTables((prev) => prev.filter((x) => x.id !== sp.id))
                      }
                      className="hover:text-forest cursor-pointer"
                      aria-label={`Bỏ chọn bàn ${sp.id}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="text-xs text-forest/65">{zone.name}</div>
              {selectedTables.length >= 2 && (
                <div className="flex items-center justify-between gap-2 rounded-sm bg-ochre/15 border border-ochre/35 px-3 py-2 text-[11px] text-forest">
                  <span>Cần đặt từ 3 bàn trở lên?</span>
                  <a
                    href={`tel:${HOTLINE_NUMBER}`}
                    className="inline-flex items-center gap-1 font-semibold text-terra hover:underline shrink-0"
                  >
                    <Phone className="w-3 h-3" /> {HOTLINE_DISPLAY}
                  </a>
                </div>
              )}
            </div>
          ) : (
            <div className="text-xs text-forest/65 mt-0.5">
              Bấm chấm trắng trên ảnh (tối đa 2 bàn) hoặc nhờ quán xếp bàn.
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <label className="font-semibold block mb-1">Ngày</label>
            <input
              id="booking-date-input"
              type="date"
              min={todayDateStr}
              value={date}
              onChange={(e) => {
                const nextDate = e.target.value;
                if (nextDate && nextDate < todayDateStr) {
                  showToast("Không thể chọn ngày trong quá khứ!");
                  setDate(todayDateStr);
                } else {
                  setDate(nextDate);
                }
                setSelectedTables([]);
              }}
              className="w-full h-10 px-3 rounded-sm bg-stonebg border border-forest/15"
            />
          </div>
          <div>
            <label className="font-semibold block mb-1">Giờ</label>
            <input
              type="time"
              min={date === todayDateStr ? minTodayTime : undefined}
              value={time}
              onChange={(e) => {
                setTime(e.target.value);
                setSelectedTables([]);
              }}
              className="w-full h-10 px-3 rounded-sm bg-stonebg border border-forest/15"
            />
          </div>
        </div>

        {isPastBooking && (
          <div className="p-3.5 rounded-sm bg-amber-50 border border-amber-300 text-xs text-amber-900 space-y-2">
            <div className="font-semibold flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 shrink-0 text-amber-700" />
              <span>
                {isPastEvent
                  ? "Sự kiện này đã diễn ra"
                  : "Thời gian đã chọn nằm trong quá khứ"}
              </span>
            </div>
            <p className="text-[11.5px] leading-relaxed text-amber-800">
              {isPastEvent
                ? `Sự kiện "${eventBanner}" (${time} · ${formatEventDate(date)}) đã kết thúc.`
                : `Khung giờ ${time} ngày ${formatEventDate(date)} đã qua. Vui lòng chọn từ hiện tại trở đi.`}
            </p>
            <button
              type="button"
              onClick={resetToNearestSlot}
              className="h-8 px-3.5 rounded-sm bg-forest hover:bg-terra text-stonebg text-[11px] font-semibold cursor-pointer transition"
            >
              Đổi sang khung giờ gần nhất
            </button>
          </div>
        )}

        {closedInfo && (
          <div className="p-3.5 rounded-sm bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>Ngày {formatEventDate(date)} đang tạm khóa đặt bàn</span>
            </div>
            <p className="text-[11.5px] leading-relaxed text-rose-700">{closedMessage}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <input
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
            className="hidden"
            aria-hidden="true"
          />

          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Họ và tên *"
            className="w-full h-11 px-4 rounded-sm bg-stonebg border border-forest/15 focus:outline-none focus:ring-2 focus:ring-terra"
          />
          {user && (
            <p className="text-[10.5px] text-forest/55 -mt-1.5">
              Đã điền sẵn từ tài khoản của bạn — có thể sửa nếu bạn đặt bàn hộ.
            </p>
          )}
          <input
            required
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Số điện thoại *"
            className="w-full h-11 px-4 rounded-sm bg-stonebg border border-forest/15 font-mono focus:outline-none focus:ring-2 focus:ring-terra"
          />
          <input
            type="number"
            min={1}
            max={20}
            value={guests}
            onChange={(e) => setGuests(Number(e.target.value))}
            placeholder="Số khách"
            className="w-full h-11 px-4 rounded-sm bg-stonebg border border-forest/15"
          />

          <div className="flex flex-wrap gap-1.5">
            {["Sinh nhật", "Kỷ niệm", "Ghế trẻ em"].map((occ) => (
              <label
                key={occ}
                className="px-3 py-1.5 rounded-sm bg-stonebg border border-forest/15 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={occasions.includes(occ)}
                  onChange={() => toggleOccasion(occ)}
                  className="mr-1 accent-terra"
                />
                {occ}
              </label>
            ))}
          </div>

          <textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ghi chú thêm..."
            className="w-full p-3 rounded-sm bg-stonebg border border-forest/15 resize-none"
          />

          {turnstileSiteKey ? (
            <div id="aurora-turnstile-widget" className="min-h-[65px] flex justify-center" />
          ) : (
            <div className="px-3 py-2 rounded-sm bg-stonebg flex items-center justify-between text-[11px] text-forest/70">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" /> Chống spam 4 lớp (Cooldown 3p · Max 2 đơn)
              </span>
              <span className="text-emerald-700 font-semibold">Đang bật</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || Boolean(closedInfo) || isPastBooking}
            className="btn-sheen w-full h-12 rounded-sm bg-terra hover:bg-terradark text-white font-semibold text-sm cursor-pointer transition disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isPastEvent
              ? "Sự kiện đã diễn ra"
              : isPastBooking
              ? "Thời gian đặt bàn đã qua"
              : closedInfo
              ? "Ngày này đang tạm đóng cửa"
              : submitting
              ? "Đang gửi..."
              : "Gửi yêu cầu xác nhận"}
          </button>
        </form>
      </div>
      </div>

      {result && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-forest/60 backdrop-blur-sm"
          onClick={() => setResult(null)}
        >
          <div
            className="max-w-md w-full bg-white rounded-md shadow-2xl border border-forest/10 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 pt-7 pb-5 text-center space-y-2.5">
              <div className="w-14 h-14 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <h2 className="font-grotesk font-bold text-xl text-forest">
                Đã gửi yêu cầu đặt bàn thành công!
              </h2>
              <p className="text-xs text-forest/65 leading-relaxed max-w-xs mx-auto">
                Nhân viên Aurora sẽ liên hệ xác nhận trong ít phút. Bạn có thể theo dõi trạng thái ngay trong mục Tài khoản.
              </p>
            </div>

            <div className="px-6 pb-5">
              <div className="rounded-sm bg-stonebg border border-forest/10 p-4 space-y-2.5 text-xs text-forest">
                <div className="flex items-start justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 text-forest/60 shrink-0">
                    <MapPin className="w-3.5 h-3.5 text-terra" /> Vị trí
                  </span>
                  <span className="font-semibold text-right">
                    {result.tables.length > 0
                      ? `Bàn ${result.tables.join(", ")}`
                      : "Nhờ quán xếp bàn"}
                    <span className="block text-[11px] font-normal text-forest/60">
                      {result.zoneName}
                    </span>
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 text-forest/60 shrink-0">
                    <Clock className="w-3.5 h-3.5 text-terra" /> Thời gian
                  </span>
                  <span className="font-semibold">
                    {result.time} · {formatEventDate(result.date)}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 text-forest/60 shrink-0">
                    <Users className="w-3.5 h-3.5 text-terra" /> Khách
                  </span>
                  <span className="font-semibold">
                    {result.guests} khách · {result.customerName}
                  </span>
                </div>

                {result.occ && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="inline-flex items-center gap-1.5 text-forest/60 shrink-0">
                      <Sparkles className="w-3.5 h-3.5 text-terra" /> Dịp đặc biệt
                    </span>
                    <span className="font-semibold">{result.occ}</span>
                  </div>
                )}

                <div className="pt-2 border-t border-forest/10 flex items-center justify-between gap-3 text-[11px] text-forest/55">
                  <span>Mã tham chiếu</span>
                  <span className="font-mono font-semibold text-forest/75">
                    {result.code}
                  </span>
                </div>
              </div>
            </div>

            <div className="px-6 pb-6 flex items-center gap-2.5">
              <Link
                href="/tai-khoan"
                onClick={() => setResult(null)}
                className="flex-1 h-10 rounded-sm bg-forest hover:bg-terra text-stonebg text-xs font-semibold flex items-center justify-center transition"
              >
                Xem lịch đặt của tôi
              </Link>
              <button
                type="button"
                onClick={() => setResult(null)}
                className="h-10 px-5 rounded-sm border border-forest/20 text-forest hover:bg-stonebg text-xs font-semibold cursor-pointer transition"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
