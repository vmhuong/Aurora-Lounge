export const OCCUPIED_TABLE_STATUSES = new Set([
  "dining",
  "waiting",
  "cooking",
  "served",
]);

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const THREE_HOURS_MS = 3 * 60 * 60 * 1000;
const OVERTIME_BUFFER_MS = 60 * 60 * 1000;

export function getTodayVNDateStr(nowMs = Date.now()): string {
  const vn = new Date(nowMs + VN_OFFSET_MS);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, "0");
  const d = String(vn.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseVNDateTimeMs(dateStr: string, timeHHMM: string): number {
  const cleanDate = String(dateStr || "").trim();
  const cleanTime = String(timeHHMM || "").trim().slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate) || !/^\d{2}:\d{2}$/.test(cleanTime)) {
    return NaN;
  }
  return new Date(`${cleanDate}T${cleanTime}:00+07:00`).getTime();
}

export function formatVNHHMM(ms: number): string {
  const vn = new Date(ms + VN_OFFSET_MS);
  const hh = String(vn.getUTCHours()).padStart(2, "0");
  const mm = String(vn.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function getDiningTableUnlockMs(
  diningStartedMs: number | null | undefined,
  nowMs = Date.now()
): number {
  const startMs =
    typeof diningStartedMs === "number" && diningStartedMs > 0
      ? diningStartedMs
      : nowMs;
  return Math.max(startMs + THREE_HOURS_MS, nowMs + OVERTIME_BUFFER_MS);
}

export function checkDiningTableBlocked(
  tableStatus: string | undefined | null,
  diningStartedMs: number | null | undefined,
  bookingDate: string,
  bookingTime: string,
  nowMs = Date.now()
): { blocked: boolean; unlockMs: number; unlockHHMM: string } {
  const cleanStatus = String(tableStatus || "").trim().toLowerCase();
  if (!OCCUPIED_TABLE_STATUSES.has(cleanStatus)) {
    return { blocked: false, unlockMs: 0, unlockHHMM: "" };
  }
  if (bookingDate !== getTodayVNDateStr(nowMs)) {
    return { blocked: false, unlockMs: 0, unlockHHMM: "" };
  }
  const reqMs = parseVNDateTimeMs(bookingDate, bookingTime);
  if (Number.isNaN(reqMs)) {
    return { blocked: false, unlockMs: 0, unlockHHMM: "" };
  }
  const unlockMs = getDiningTableUnlockMs(diningStartedMs, nowMs);
  return {
    blocked: reqMs < unlockMs,
    unlockMs,
    unlockHHMM: formatVNHHMM(unlockMs),
  };
}

export function checkTableBookingLocked(
  bookingLocked: unknown,
  bookingLockUntilDate: unknown,
  bookingDate: string
): boolean {
  if (!bookingLocked) return false;
  const untilDate = String(bookingLockUntilDate || "").trim();
  if (!untilDate) return true; // Locked indefinitely until manually unlocked
  const cleanDate = String(bookingDate || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return true;
  return cleanDate <= untilDate;
}

export function extractTimestampMs(val: unknown): number | null {
  if (!val) return null;
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "object" && val !== null) {
    const v = val as {
      toMillis?: () => number;
      toDate?: () => Date;
      seconds?: number;
      _seconds?: number;
    };
    if (typeof v.toMillis === "function") return v.toMillis();
    if (typeof v.toDate === "function") return v.toDate().getTime();
    if (typeof v.seconds === "number") return v.seconds * 1000;
    if (typeof v._seconds === "number") return v._seconds * 1000;
  }
  if (typeof val === "string") {
    const parsed = new Date(val).getTime();
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}
