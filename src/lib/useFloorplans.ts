"use client";

import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "./firebase";
import { ZONES } from "./catalog";
import type { FloorZone, ZoneKey } from "./types";

/**
 * Subscribe to live floorplan configuration edited in Admin (settings/floorplans),
 * falling back seamlessly to built-in default ZONES.
 */
export function useFloorplans(): Record<ZoneKey, FloorZone> {
  const [zones, setZones] = useState<Record<ZoneKey, FloorZone>>(ZONES);

  useEffect(() => {
    if (!db) return;
    const unsub = onSnapshot(
      doc(db, "settings", "floorplans"),
      (snap) => {
        if (!snap.exists() || !snap.data()?.zones) {
          setZones(ZONES);
          return;
        }
        const remote = snap.data().zones as Record<string, Partial<FloorZone>>;
        const merged: Record<ZoneKey, FloorZone> = {
          A: { ...ZONES.A },
          B: { ...ZONES.B },
          C: { ...ZONES.C },
        };
        (["A", "B", "C"] as ZoneKey[]).forEach((k) => {
          const rz = remote[k];
          if (!rz) return;
          merged[k] = {
            key: k,
            tabLabel: String(rz.tabLabel || ZONES[k].tabLabel),
            name: String(rz.name || ZONES[k].name),
            img: String(rz.img || ZONES[k].img),
            description: String(rz.description || ZONES[k].description),
            spots: Array.isArray(rz.spots)
              ? rz.spots
                  .map((sp) => ({
                    id: String(sp.id || "").trim().toUpperCase(),
                    x: Number(sp.x) || 50,
                    y: Number(sp.y) || 50,
                    cap: String(sp.cap || "2 khách"),
                    note: String(sp.note || ""),
                    reservedAt: [],
                  }))
                  .filter((sp) => sp.id)
              : ZONES[k].spots,
          };
        });
        setZones(merged);
      },
      (err) => console.warn("useFloorplans onSnapshot error:", err)
    );
    return () => unsub();
  }, []);

  return zones;
}
