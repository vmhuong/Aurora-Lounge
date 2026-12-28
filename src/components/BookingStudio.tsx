"use client";

import { useEffect, useState } from "react";
import { Calendar, Lock, ShieldCheck, X } from "lucide-react";
import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useFloorplans } from "@/lib/useFloorplans";
import { formatEventDate, normalizePhone } from "@/lib/format";
import type { TableSpot, ZoneKey } from "@/lib/types";
import { useApp } from "./AppProvider";

interface LiveBookingSlot {
  tableId: string;
  time: string;
  status: string;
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
  const [selected, setSelected] = useState<TableSpot | null>(() => {
    if (!initialSpotId) return null;
    return zones[initialZone].spots.find((s) => s.id === initialSpotId) || null;
  });
  const [date, setDate] = useState(() =>
    initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate)
      ? initialDate
      : new Date().toISOString().slice(0, 10)
  );
  const [time, setTime] = useState(() =>
    initialTime && /^\d{2}:\d{2}$/.test(initialTime) ? initialTime : "19:00"
  );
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
    table: string;
    time: string;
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

  const zone = zones[zoneKey];
  const [h, m] = time.split(":").map(Number);
  const reqMins = (h || 0) * 60 + (m || 0);

  const getSpotStatus = (spotId: string): "available" | "reserved" | "pending_confirm" => {
    const cleanId = spotId.toUpperCase();
    for (const slot of liveSlots) {
      if (slot.tableId !== cleanId) continue;
      const [rh, rm] = slot.time.split(":").map(Number);
      if (Math.abs(reqMins - ((rh || 0) * 60 + (rm || 0))) < 180) {
        return slot.status === "pending_confirm" ? "pending_confirm" : "reserved";
      }
    }
    return "available";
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
    if (selected && getSpotStatus(selected.id) !== "available") {
      showToast(`Bàn ${selected.id} đang có lịch khác trong vòng 3 tiếng!`);
      return;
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
    const tableLabel = selected ? `Bàn ${selected.id}` : "Nhờ quán xếp bàn";

    try {
      const resp = await fetch("/api/create-booking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          table_id: selected ? selected.id : "",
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
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        showToast(data.error || "Không thể gửi đặt bàn. Vui lòng thử lại.");
        if (resp.status === 409) setSelected(null);
        return;
      }
      const code = String(data.booking_code || "BK-0000");
      try {
        localStorage.setItem("aurora_last_booking_ts", String(Date.now()));
      } catch {
        // ignore storage errors
      }
      setResult({ code, table: tableLabel, time: `${date} ${time}`, occ: occasions.join(", ") });
      showToast(`Đã gửi yêu cầu đặt bàn ${code}!`);
      setSelected(null);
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
              <strong>{time}</strong>. Bạn chỉ cần bấm chấm xanh chọn bàn trống!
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
                  setSelected(null);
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
            className={`w-full h-full object-cover transition duration-500 ${closedInfo ? "scale-[1.02] blur-[3px] brightness-75" : ""}`}
          />
          <div className={`absolute inset-0 pointer-events-none transition duration-500 ${closedInfo ? "bg-forest/35" : "bg-gradient-to-t from-black/20 via-transparent to-black/5"}`} />
          {closedInfo ? (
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
              const st = getSpotStatus(sp.id);
              const isSel = selected?.id === sp.id;
              const disabled = st !== "available";
              const cls = isSel
                ? "bg-terra text-white border-white hotspot-active"
                : st === "pending_confirm"
                ? "bg-amber-500 text-white border-white cursor-not-allowed"
                : st === "reserved"
                ? "bg-forest/85 text-stonebg/65 border-stonebg/40 cursor-not-allowed"
                : "bg-emerald-600 text-white border-white cursor-pointer";
              const titleText =
                st === "pending_confirm"
                  ? `${sp.id} · Chờ xác nhận (< 3h)`
                  : st === "reserved"
                  ? `${sp.id} · Đã đặt (< 3h)`
                  : `${sp.id} · ${sp.cap} · ${sp.note}`;
              return (
                <button
                  key={sp.id}
                  type="button"
                  disabled={disabled}
                  title={titleText}
                  onClick={() => setSelected(sp)}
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
          <div className="flex flex-wrap items-center gap-5">
            <span className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-emerald-600" /> Trống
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
          <span>Đồng bộ realtime từ hệ thống đặt bàn quán</span>
        </div>
      </div>

      <div className="lg:col-span-4 bg-white/85 backdrop-blur rounded-md p-6 md:p-7 border border-forest/10 shadow-lg space-y-4">
        <div className="pb-4 border-b border-forest/10">
          <div className="text-[10px] font-mono uppercase tracking-widest text-terra">
            Bàn đang chọn
          </div>
          <div className="font-grotesk font-bold text-2xl mt-0.5">
            {selected ? `Bàn ${selected.id}` : "Chưa chọn bàn"}
          </div>
          <div className="text-xs text-forest/65 mt-0.5">
            {selected
              ? `${zone.name} · ${selected.cap} · ${selected.note}`
              : "Bấm chấm xanh trên ảnh hoặc nhờ quán xếp bàn."}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <label className="font-semibold block mb-1">Ngày</label>
            <input
              id="booking-date-input"
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setSelected(null);
              }}
              className="w-full h-10 px-3 rounded-sm bg-stonebg border border-forest/15"
            />
          </div>
          <div>
            <label className="font-semibold block mb-1">Giờ</label>
            <input
              type="time"
              value={time}
              onChange={(e) => {
                setTime(e.target.value);
                setSelected(null);
              }}
              className="w-full h-10 px-3 rounded-sm bg-stonebg border border-forest/15"
            />
          </div>
        </div>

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
            disabled={submitting || Boolean(closedInfo)}
            className="btn-sheen w-full h-12 rounded-sm bg-terra hover:bg-terradark text-white font-semibold text-sm cursor-pointer transition disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {closedInfo
              ? "Ngày này đang tạm đóng cửa"
              : submitting
              ? "Đang gửi..."
              : "Gửi yêu cầu xác nhận"}
          </button>
        </form>

        {result && (
          <div className="p-3.5 rounded-sm bg-forest text-stonebg text-xs space-y-1">
            <div className="font-semibold">{result.code} · Chờ quán gọi xác nhận</div>
            <div>
              {result.table} · {result.time}
            </div>
            {result.occ && <div>Dịp: {result.occ}</div>}
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
