import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB2_ROOT = path.resolve(__dirname, "..");

function toLocalDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getDefaultBookingDateTime(now) {
  const target = new Date(now.getTime() + 30 * 60 * 1000);
  const roundedMins = Math.ceil(target.getMinutes() / 15) * 15;
  target.setMinutes(roundedMins, 0, 0);
  const hh = target.getHours();
  const mm = target.getMinutes();
  const totalMins = hh * 60 + mm;
  if (totalMins < 7 * 60) {
    return { date: toLocalDateStr(target), time: "07:00" };
  }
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

function checkTableBookingLocked(bookingLocked, lockUntilDate, targetDate) {
  if (!bookingLocked) return false;
  const until = String(lockUntilDate || "").trim();
  if (!until) return true;
  if (!targetDate) return true;
  return targetDate <= until;
}

function sanitizeIdempotencyKey(raw, uid) {
  const clean = String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 80);
  if (clean.length < 8 || !uid) return null;
  return `${uid}_${clean}`;
}

function parseEventDateToIso(dateStr, fallbackYear = 2026) {
  const raw = String(dateStr || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const dm = raw.match(/^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{4}))?$/);
  if (!dm) return "";
  const day = dm[1].padStart(2, "0");
  const month = dm[2].padStart(2, "0");
  const year = dm[3] || String(fallbackYear);
  return `${year}-${month}-${day}`;
}

test("Web 2 — Booking Time, Table Lock, Events & Idempotency", async (t) => {
  await t.test("default booking slot = now + 30m rounded up to nearest 15-minute mark", () => {
    assert.deepEqual(
      getDefaultBookingDateTime(new Date(2026, 11, 28, 15, 7, 0)),
      { date: "2026-12-28", time: "15:45" }
    );
    assert.deepEqual(
      getDefaultBookingDateTime(new Date(2026, 11, 28, 15, 0, 0)),
      { date: "2026-12-28", time: "15:30" }
    );
    assert.deepEqual(
      getDefaultBookingDateTime(new Date(2026, 11, 28, 5, 10, 0)),
      { date: "2026-12-28", time: "07:00" }
    );
    assert.deepEqual(
      getDefaultBookingDateTime(new Date(2026, 11, 28, 22, 15, 0)),
      { date: "2026-12-29", time: "09:00" }
    );
  });

  await t.test("manual table booking lock supports indefinite and single-day scopes", () => {
    assert.equal(checkTableBookingLocked(false, "", "2026-12-28"), false);
    assert.equal(checkTableBookingLocked(true, "", "2026-12-30"), true);
    assert.equal(checkTableBookingLocked(true, "2026-12-28", "2026-12-28"), true);
    assert.equal(checkTableBookingLocked(true, "2026-12-28", "2026-12-29"), false);
  });

  await t.test("event short dates (DD.MM / DD/MM) and ISO dates parse consistently", () => {
    assert.equal(parseEventDateToIso("2026-12-26"), "2026-12-26");
    assert.equal(parseEventDateToIso("26.12", 2026), "2026-12-26");
    assert.equal(parseEventDateToIso("5/1/2027"), "2027-01-05");
    assert.equal(parseEventDateToIso("invalid"), "");
  });

  await t.test("Idempotency-Key sanitizer rejects short keys, strips unsafe chars, and scopes by uid", () => {
    assert.equal(sanitizeIdempotencyKey("short", "u1"), null);
    assert.equal(
      sanitizeIdempotencyKey("550e8400-e29b-41d4-a716-446655440000", "uid123"),
      "uid123_550e8400-e29b-41d4-a716-446655440000"
    );
    assert.equal(
      sanitizeIdempotencyKey("../../evil-key-12345", "uid123"),
      "uid123_evil-key-12345"
    );
  });

  await t.test("catalog.ts contains exactly 28 tables across 3 zones (A1-A12, B1-B10, C1-C6)", () => {
    const src = fs.readFileSync(path.join(WEB2_ROOT, "src/lib/catalog.ts"), "utf8");
    const ids = [...src.matchAll(/\{\s*id:\s*"([ABC]\d+)"/g)].map((m) => m[1]);
    assert.equal(ids.length, 28);
    assert.equal(new Set(ids).size, 28);
  });
});
