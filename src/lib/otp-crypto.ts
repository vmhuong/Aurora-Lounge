import crypto from "crypto";

/**
 * Resolve server-only HMAC secret for OTP signing/hashing.
 * Never falls back to public client config (NEXT_PUBLIC_*) in production.
 */
export function getOtpSecret(): string {
  const secret =
    process.env.OTP_SECRET?.trim() ||
    process.env.FIREBASE_PRIVATE_KEY?.trim() ||
    "";
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("Missing server OTP_SECRET environment variable.");
  }
  return "aurora-dev-only-otp-secret-do-not-use-in-prod";
}

export function signOtpPayload(payload: string): string {
  return crypto
    .createHmac("sha256", getOtpSecret())
    .update(String(payload || ""))
    .digest("hex");
}

export function hashOtpCode(code: string, salt: string): string {
  return crypto
    .createHmac("sha256", getOtpSecret())
    .update(`${String(salt || "")}:${String(code || "").trim()}`)
    .digest("hex");
}

export function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
