import crypto from "node:crypto";
import { FieldValue, type Firestore } from "firebase-admin/firestore";

const LEGACY_PIN_SALT = "AURORA_PIN_SALT_2026_";
const SCRYPT_KEYLEN = 64;

export function hashStaffSecretScrypt(rawSecret: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(rawSecret, salt, SCRYPT_KEYLEN).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function hashLegacyPinSha256(rawSecret: string): string {
  return crypto.createHash("sha256").update(LEGACY_PIN_SALT + rawSecret).digest("hex");
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function verifyStaffSecret(
  rawInput: string,
  stored: {
    scryptHash?: unknown;
    legacyPinHash?: unknown;
    legacyPin?: unknown;
    legacyPassword?: unknown;
  }
): { ok: boolean; needsMigration: boolean } {
  const input = String(rawInput ?? "");
  if (!input) return { ok: false, needsMigration: false };

  const scryptVal = typeof stored.scryptHash === "string" ? stored.scryptHash.trim() : "";
  if (scryptVal.startsWith("scrypt$")) {
    const parts = scryptVal.split("$");
    if (parts.length === 3 && parts[1] && parts[2]) {
      const salt = parts[1];
      const expectedHex = parts[2];
      const derivedHex = crypto.scryptSync(input, salt, SCRYPT_KEYLEN).toString("hex");
      if (timingSafeHexEqual(derivedHex, expectedHex)) {
        return { ok: true, needsMigration: false };
      }
      return { ok: false, needsMigration: false };
    }
  }

  // Legacy SHA-256 salted hash stored on staff/{id} or staff_secrets/{id}
  const legacyHash = typeof stored.legacyPinHash === "string" ? stored.legacyPinHash.trim() : "";
  if (legacyHash) {
    if (legacyHash.startsWith("scrypt$")) {
      return verifyStaffSecret(input, { scryptHash: legacyHash });
    }
    const candidate = hashLegacyPinSha256(input);
    if (timingSafeHexEqual(candidate, legacyHash)) {
      return { ok: true, needsMigration: true };
    }
  }

  // Legacy plaintext fallback for unmigrated staff docs
  if (stored.legacyPin !== undefined && stored.legacyPin !== null && String(stored.legacyPin) !== "") {
    if (timingSafeHexEqual(String(stored.legacyPin), input)) {
      return { ok: true, needsMigration: true };
    }
  }
  if (stored.legacyPassword !== undefined && stored.legacyPassword !== null && String(stored.legacyPassword) !== "") {
    if (timingSafeHexEqual(String(stored.legacyPassword), input)) {
      return { ok: true, needsMigration: true };
    }
  }

  return { ok: false, needsMigration: false };
}

/**
 * Verify a staff member's PIN/password against server-only `staff_secrets/{staffId}`,
 * falling back to legacy fields on `staff/{staffId}`. On successful match of a legacy
 * secret, lazily migrates to per-user salted scrypt inside `staff_secrets/{staffId}`
 * and removes `pin`, `password`, and `pin_hash` from `staff/{staffId}`.
 */
export async function getAndVerifyStaffSecret(
  db: Firestore,
  staffId: string,
  staffData: Record<string, unknown>,
  rawInput: string
): Promise<boolean> {
  const secretRef = db.collection("staff_secrets").doc(staffId);
  const secretSnap = await secretRef.get().catch(() => null);
  const secretData = secretSnap && secretSnap.exists ? (secretSnap.data() || {}) : {};

  const primaryHash = typeof secretData.pin_hash === "string" ? secretData.pin_hash : "";
  const hasSecretDoc = Boolean(primaryHash);

  const res = hasSecretDoc
    ? verifyStaffSecret(rawInput, {
        scryptHash: primaryHash.startsWith("scrypt$") ? primaryHash : undefined,
        legacyPinHash: !primaryHash.startsWith("scrypt$") ? primaryHash : undefined,
      })
    : verifyStaffSecret(rawInput, {
        scryptHash:
          typeof staffData.pin_hash === "string" && staffData.pin_hash.startsWith("scrypt$")
            ? staffData.pin_hash
            : undefined,
        legacyPinHash: staffData.pin_hash,
        legacyPin: staffData.pin,
        legacyPassword: staffData.password,
      });

  if (!res.ok) return false;

  if (res.needsMigration) {
    try {
      const upgraded = hashStaffSecretScrypt(rawInput);
      await secretRef.set(
        {
          pin_hash: upgraded,
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      await db
        .collection("staff")
        .doc(staffId)
        .update({
          pin_hash: FieldValue.delete(),
          pin: FieldValue.delete(),
          password: FieldValue.delete(),
          updated_at: FieldValue.serverTimestamp(),
        })
        .catch(() => {});
    } catch (err) {
      console.warn("staff_secrets migration warning:", staffId, err);
    }
  } else if (
    hasSecretDoc &&
    (staffData.pin_hash !== undefined || staffData.pin !== undefined || staffData.password !== undefined)
  ) {
    // Scrub any leftover duplicate secret fields on public-to-staff `staff/{id}`
    await db
      .collection("staff")
      .doc(staffId)
      .update({
        pin_hash: FieldValue.delete(),
        pin: FieldValue.delete(),
        password: FieldValue.delete(),
      })
      .catch(() => {});
  }

  return true;
}
