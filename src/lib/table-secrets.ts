import { safeEqualString } from "@/lib/otp-crypto";

export function normalizePosTableCode(raw: unknown): string {
  return String(raw || "")
    .trim()
    .replace(/^(BÀN|BAN|TABLE|table_)\s*/i, "")
    .trim()
    .toUpperCase();
}

/**
 * Retrieve authoritative QR secret token for a table.
 * Prefers staff-only `table_secrets/{tableId}.qr_token`, falling back to
 * legacy `tables/{tableId}.qr_token` during migration for zero downtime.
 */
export async function getTableSecretToken(
  db: FirebaseFirestore.Firestore,
  tableId: string
): Promise<string> {
  const cleanId = normalizePosTableCode(tableId);
  if (!cleanId) return "";
  try {
    const secretSnap = await db.collection("table_secrets").doc(cleanId).get();
    if (secretSnap.exists) {
      const tok = String(secretSnap.data()?.qr_token || "").trim();
      if (tok) return tok;
    }
  } catch {}
  try {
    const tableSnap = await db.collection("tables").doc(cleanId).get();
    if (tableSnap.exists) {
      return String(tableSnap.data()?.qr_token || "").trim();
    }
  } catch {}
  return "";
}

/**
 * Fail-closed QR token verification using timing-safe comparison.
 * Returns false if either expected or provided token is empty.
 */
export async function verifyTableQrToken(
  db: FirebaseFirestore.Firestore,
  tableId: string,
  providedToken: string
): Promise<boolean> {
  const provided = String(providedToken || "").trim();
  if (!provided) return false;
  const expected = await getTableSecretToken(db, tableId);
  if (!expected) return false;
  return safeEqualString(expected, provided);
}
