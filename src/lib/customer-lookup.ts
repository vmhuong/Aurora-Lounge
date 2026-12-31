function normalizePhoneLocal(raw: unknown): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("84") && digits.length >= 11) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

export interface ResolvedCustomerDoc {
  ref: FirebaseFirestore.DocumentReference;
  snap: FirebaseFirestore.DocumentSnapshot;
  isLegacyAutoId: boolean;
}

/**
 * Resolve a customer document by canonical ID (`customers/{phone}`), falling back
 * to `where("phone", "==", phone)` for legacy auto-ID docs created by Web 1 POS.
 */
export async function resolveCustomerDocRef(
  db: FirebaseFirestore.Firestore,
  phone: unknown
): Promise<ResolvedCustomerDoc | null> {
  const norm = normalizePhoneLocal(phone);
  if (norm.length < 9) return null;

  const directRef = db.collection("customers").doc(norm);
  const directSnap = await directRef.get();
  if (directSnap.exists) {
    return { ref: directRef, snap: directSnap, isLegacyAutoId: false };
  }

  const qSnap = await db
    .collection("customers")
    .where("phone", "==", norm)
    .limit(1)
    .get();
  if (!qSnap.empty) {
    return { ref: qSnap.docs[0].ref, snap: qSnap.docs[0], isLegacyAutoId: true };
  }

  return { ref: directRef, snap: directSnap, isLegacyAutoId: false };
}

/**
 * Transaction-safe variant of `resolveCustomerDocRef` (reads strictly through `tx`).
 */
export async function resolveCustomerInTransaction(
  db: FirebaseFirestore.Firestore,
  tx: FirebaseFirestore.Transaction,
  phone: unknown
): Promise<ResolvedCustomerDoc | null> {
  const norm = normalizePhoneLocal(phone);
  if (norm.length < 9) return null;

  const directRef = db.collection("customers").doc(norm);
  const directSnap = await tx.get(directRef);
  if (directSnap.exists) {
    return { ref: directRef, snap: directSnap, isLegacyAutoId: false };
  }

  const qSnap = await tx.get(
    db.collection("customers").where("phone", "==", norm).limit(1)
  );
  if (!qSnap.empty) {
    return { ref: qSnap.docs[0].ref, snap: qSnap.docs[0], isLegacyAutoId: true };
  }

  return { ref: directRef, snap: directSnap, isLegacyAutoId: false };
}
