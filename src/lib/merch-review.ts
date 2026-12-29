export const MAX_REVIEW_EDITS = 1;
export const MAX_REVIEW_COMMENT_LENGTH = 1000;

export interface OrderItemLike {
  id?: string;
  name: string;
  variant?: string;
  qty?: number;
  img?: string;
}

export interface GroupedReviewProduct {
  productId: string;
  name: string;
  variants: string[];
  variantLabel: string;
  totalQty: number;
  img: string;
}

/**
 * Deterministic short hash (FNV-1a 32-bit hex) to avoid collisions when
 * non-ASCII Vietnamese names are sanitized into Firestore doc IDs.
 */
function shortStableHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Sanitize an identifier segment for deterministic Firestore doc IDs.
 * Appends a short deterministic hash when non-ASCII characters were replaced
 * so two distinct Vietnamese names never collide.
 */
export function sanitizeReviewKeyPart(raw: string): string {
  const trimmed = String(raw || "").trim();
  const hasNonAscii = /[^\x20-\x7E]/.test(trimmed);
  const cleaned = trimmed
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, hasNonAscii ? 78 : 90);
  return hasNonAscii ? `${cleaned}_${shortStableHash(trimmed)}` : cleaned;
}

/**
 * Deterministic Firestore document ID for a (orderId, productId) review pair.
 * Guarantees at most 1 review per product per order.
 */
export function buildReviewDocId(orderId: string, productId: string): string {
  return `${sanitizeReviewKeyPart(orderId)}__${sanitizeReviewKeyPart(productId)}`;
}

/**
 * Group order line items by canonical productId so multiple variants of the
 * same product within one order share 1 review slot, while different products
 * each receive their own independent review slot (1 write + 1 edit each).
 */
export function groupOrderReviewProducts(items: OrderItemLike[]): GroupedReviewProduct[] {
  const map = new Map<string, GroupedReviewProduct>();
  for (const raw of items || []) {
    if (!raw) continue;
    const productId = String(raw.id || raw.name || "").trim();
    if (!productId) continue;
    const name = String(raw.name || productId).trim();
    const variant = String(raw.variant || "").trim();
    const qty = Math.max(1, Number(raw.qty) || 1);
    const img = String(raw.img || "").trim();

    const existing = map.get(productId);
    if (!existing) {
      const variants = variant ? [variant] : [];
      map.set(productId, {
        productId,
        name,
        variants,
        variantLabel: variants.join(", ") || "Tiêu chuẩn",
        totalQty: qty,
        img,
      });
    } else {
      if (variant && !existing.variants.includes(variant)) {
        existing.variants.push(variant);
        existing.variantLabel = existing.variants.join(", ");
      }
      existing.totalQty += qty;
      if (!existing.img && img) existing.img = img;
    }
  }
  return Array.from(map.values());
}

export function canEditReview(editCount: number | undefined | null): boolean {
  return Number(editCount || 0) < MAX_REVIEW_EDITS;
}

export function validateReviewInput(
  rating: unknown,
  comment: unknown
): { ok: true; rating: number; comment: string } | { ok: false; error: string } {
  const numRating = Number(rating);
  if (!Number.isInteger(numRating) || numRating < 1 || numRating > 5) {
    return { ok: false, error: "Số sao đánh giá phải từ 1 đến 5." };
  }
  const cleanComment = String(comment || "").trim();
  if (!cleanComment) {
    return { ok: false, error: "Vui lòng nhập nội dung nhận xét." };
  }
  if (cleanComment.length > MAX_REVIEW_COMMENT_LENGTH) {
    return {
      ok: false,
      error: `Nội dung đánh giá không được vượt quá ${MAX_REVIEW_COMMENT_LENGTH} ký tự.`,
    };
  }
  return { ok: true, rating: numRating, comment: cleanComment };
}
