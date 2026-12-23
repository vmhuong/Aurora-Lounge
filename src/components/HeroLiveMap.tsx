"use client";

import Link from "next/link";
import { useState } from "react";
import { useFloorplans } from "@/lib/useFloorplans";
import type { TableSpot, ZoneKey } from "@/lib/types";

export function HeroLiveMap() {
  const zones = useFloorplans();
  const [zoneKey, setZoneKey] = useState<ZoneKey>("A");
  const [selected, setSelected] = useState<TableSpot | null>(null);
  const zone = zones[zoneKey];

  const handleZoneChange = (k: ZoneKey) => {
    setZoneKey(k);
    setSelected(null);
  };

  const bookingHref = selected
    ? `/dat-ban?zone=${zoneKey}&spot=${selected.id}`
    : `/dat-ban?zone=${zoneKey}`;

  return (
    <div className="relative flex-1 min-h-[440px] rounded-md overflow-hidden bg-[#222423] shadow-2xl group flex items-center justify-center">
      {/* Inner 4:3 stage guarantees hotspot % coordinates match /dat-ban & Admin editor on EVERY screen size */}
      <div className="relative w-full max-h-full aspect-[4/3]">
        <img
          src={zone.img}
          alt={zone.name}
          className="absolute inset-0 w-full h-full object-cover transition duration-700"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-black/10 pointer-events-none" />

        {/* Interactive Table Hotspots */}
        <div className="absolute inset-0">
          {zone.spots.map((sp) => {
            const isSel = selected?.id === sp.id;
            return (
              <button
                key={sp.id}
                type="button"
                onClick={() => setSelected(sp)}
                style={{ left: `${sp.x}%`, top: `${sp.y}%` }}
                className={`hotspot h-8 min-w-[34px] px-2 rounded-full text-[11px] font-grotesk font-bold shadow-xl border-2 border-white cursor-pointer ${
                  isSel ? "bg-terra text-white hotspot-active" : "bg-white/95 text-forest"
                }`}
              >
                {sp.id}
              </button>
            );
          })}
        </div>
      </div>

      {/* Floating Zone Switcher */}
      <div className="absolute top-5 left-5 right-5 flex flex-wrap items-center justify-between gap-2">
        <span className="glass-dark text-stonebg text-[11px] font-mono px-3.5 py-1.5 rounded-full flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          LIVE MAP · Bấm bàn để giữ chỗ
        </span>
        <div className="glass-dark p-1 rounded-full flex gap-1 text-[11px] font-medium">
          {(["A", "B", "C"] as ZoneKey[]).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => handleZoneChange(k)}
              className={`px-3 py-1 rounded-full cursor-pointer transition ${
                zoneKey === k ? "bg-terra text-white" : "text-stonebg/80 hover:text-white"
              }`}
            >
              {zones[k].tabLabel}
            </button>
          ))}
        </div>
      </div>

      {/* Selected Table Preview Bar */}
      <div className="absolute bottom-5 left-5 right-5 glass-bar rounded-sm p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-mono uppercase tracking-widest text-forest/60">
            Đang chọn trên mặt bằng 3D
          </div>
          <div className="font-grotesk font-bold text-base">
            {selected
              ? `Bàn ${selected.id} · ${selected.cap} · ${selected.note}`
              : `${zone.name} — Chạm 1 bàn để chọn`}
          </div>
        </div>
        <Link
          href={bookingHref}
          className="h-10 px-5 rounded-sm bg-terra hover:bg-terradark text-white text-xs font-semibold inline-flex items-center transition"
        >
          Đặt góc này →
        </Link>
      </div>
    </div>
  );
}
