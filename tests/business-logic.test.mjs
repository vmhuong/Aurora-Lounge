import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Mirror pure business helpers for fast regression testing with zero external deps
function normalizePhone(raw) {
  return String(raw ?? "").replace(/\D/g, "").replace(/^84/, "0");
}

function calcVoucherDiscount(subtotal, voucher) {
  if (!voucher) return 0;
  if (voucher.type === "percent") {
    const raw = Math.round((subtotal * Number(voucher.value || 0)) / 100);
    return voucher.maxDiscount > 0 ? Math.min(raw, voucher.maxDiscount) : raw;
  }
  return Math.min(subtotal, Math.max(0, Number(voucher.value || 0)));
}

function calcOrderTotal({ subtotal, voucher, pointsToUse, userPoints, delivery }) {
  const discount = calcVoucherDiscount(subtotal, voucher);
  const afterVoucher = Math.max(0, subtotal - discount);
  const maxPoints = Math.min(Math.max(0, userPoints || 0), Math.floor(afterVoucher * 0.2));
  const usedPoints = Math.min(Math.max(0, pointsToUse || 0), maxPoints);
  const shippingFee = delivery === "ship" && subtotal > 0 ? 30000 : 0;
  return {
    discount,
    usedPoints,
    shippingFee,
    total: Math.max(0, afterVoucher - usedPoints) + shippingFee,
    estEarnPoints: Math.round(Math.max(0, afterVoucher - usedPoints) * 0.05),
  };
}

function getTierForSpent(spent) {
  const s = Number(spent) || 0;
  if (s >= 20000000) return "diamond";
  if (s >= 10000000) return "gold";
  if (s >= 3000000) return "silver";
  return "bronze";
}

function extractMerchCode(content) {
  const upper = String(content || "").toUpperCase().replace(/[^A-Z0-9]/g, " ");
  const m = upper.match(/\bMER\s*(?:MER)?\s*(\d{4,6})\b/);
  return m ? `MER-${m[1]}` : "";
}

function isBookingGapConflict(reqTime, existingTime, minGapMin = 180) {
  const toMin = (hhmm) => {
    const [h, m] = String(hhmm).split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  return Math.abs(toMin(reqTime) - toMin(existingTime)) < minGapMin;
}

describe("AuroraRTR Core Business Logic", () => {
  it("normalizes Vietnamese phone numbers consistently", () => {
    assert.equal(normalizePhone("+84 363 292 271"), "0363292271");
    assert.equal(normalizePhone("0363-292-271"), "0363292271");
    assert.equal(normalizePhone(""), "");
  });

  it("caps percentage voucher discounts by maxDiscount", () => {
    assert.equal(
      calcVoucherDiscount(500000, { type: "percent", value: 20, maxDiscount: 50000 }),
      50000
    );
    assert.equal(
      calcVoucherDiscount(200000, { type: "percent", value: 10, maxDiscount: 50000 }),
      20000
    );
    assert.equal(
      calcVoucherDiscount(100000, { type: "fixed", value: 150000, maxDiscount: 0 }),
      100000
    );
  });

  it("clamps loyalty point redemption to 20% of post-voucher subtotal", () => {
    const r = calcOrderTotal({
      subtotal: 500000,
      voucher: { type: "fixed", value: 100000, maxDiscount: 0 },
      pointsToUse: 999999,
      userPoints: 500000,
      delivery: "ship",
    });
    assert.equal(r.discount, 100000);
    assert.equal(r.usedPoints, 80000); // 20% of 400k
    assert.equal(r.shippingFee, 30000);
    assert.equal(r.total, 350000);
    assert.equal(r.estEarnPoints, 16000); // 5% of 320k
  });

  it("calculates member tier strictly from cumulative spend", () => {
    assert.equal(getTierForSpent(0), "bronze");
    assert.equal(getTierForSpent(2999999), "bronze");
    assert.equal(getTierForSpent(3000000), "silver");
    assert.equal(getTierForSpent(10000000), "gold");
    assert.equal(getTierForSpent(20000000), "diamond");
  });

  it("extracts SePay transfer memo codes cleanly", () => {
    assert.equal(extractMerchCode("NGUYEN VAN A MER12345 thanh toan"), "MER-12345");
    assert.equal(extractMerchCode("Chuyen khoan MER-9876"), "MER-9876");
    assert.equal(extractMerchCode("Ban A1 thanh toan"), "");
  });

  it("enforces 3-hour minimum gap between table bookings", () => {
    assert.equal(isBookingGapConflict("19:00", "17:00"), true);
    assert.equal(isBookingGapConflict("19:00", "16:01"), true);
    assert.equal(isBookingGapConflict("19:00", "16:00"), false);
    assert.equal(isBookingGapConflict("19:00", "22:30"), false);
  });

  it("blocks dining tables for 3h from open and slides +1h if still dining past 3h", () => {
    const THREE_H = 3 * 60 * 60 * 1000;
    const ONE_H = 60 * 60 * 1000;
    const calcUnlock = (startedMs, nowMs) => Math.max(startedMs + THREE_H, nowMs + ONE_H);

    // Opened at 14:00, checked at 15:00 -> unlock at 17:00
    const t1400 = new Date("2026-12-28T14:00:00+07:00").getTime();
    const t1500 = new Date("2026-12-28T15:00:00+07:00").getTime();
    const t1600 = new Date("2026-12-28T16:00:00+07:00").getTime();
    const t1700 = new Date("2026-12-28T17:00:00+07:00").getTime();
    assert.equal(calcUnlock(t1400, t1500), t1700);
    assert.equal(t1600 < calcUnlock(t1400, t1500), true);
    assert.equal(t1700 < calcUnlock(t1400, t1500), false);

    // Still dining at 17:35 (>3h) -> slides to 18:35
    const t1735 = new Date("2026-12-28T17:35:00+07:00").getTime();
    const t1745 = new Date("2026-12-28T17:45:00+07:00").getTime();
    const t1835 = new Date("2026-12-28T18:35:00+07:00").getTime();
    assert.equal(calcUnlock(t1400, t1735), t1835);
    assert.equal(t1745 < calcUnlock(t1400, t1735), true);
    assert.equal(t1835 < calcUnlock(t1400, t1735), false);
  });
});
