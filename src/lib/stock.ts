import { doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { db } from "./firebase";

export interface StockItem {
  id: string;
  name: string;
  qty: number;
}

/**
 * Atomically deduct stock for every item when placing a Merchandise order.
 * Throws a readable Vietnamese error if any product does not have enough stock.
 */
export async function reserveOrderStock(items: StockItem[]): Promise<void> {
  if (!db) throw new Error("Hệ thống đang bảo trì tạm thời.");
  const firestore = db;

  await runTransaction(firestore, async (tx) => {
    const snapshots = await Promise.all(
      items.map((item) => tx.get(doc(firestore, "merch_products", item.id)))
    );

    for (let i = 0; i < items.length; i++) {
      const snap = snapshots[i];
      if (!snap.exists()) continue;
      const avail = Number(snap.data()?.stock ?? 0);
      if (items[i].qty > avail) {
        throw new Error(
          `"${items[i].name}" hiện chỉ còn ${avail} sản phẩm trong kho (bạn đang đặt ${items[i].qty}).`
        );
      }
    }

    for (let i = 0; i < items.length; i++) {
      const snap = snapshots[i];
      if (!snap.exists()) continue;
      const avail = Number(snap.data()?.stock ?? 0);
      tx.update(doc(firestore, "merch_products", items[i].id), {
        stock: Math.max(0, avail - items[i].qty),
        updated_at: serverTimestamp(),
      });
    }
  });
}

/**
 * Atomically refund stock when cancelling or auto-expiring a pending_payment order.
 * Uses `stock_refunded` flag inside transaction so it can NEVER double-refund.
 */
export async function refundOrderStock(orderId: string): Promise<boolean> {
  if (!db || !orderId) return false;
  const firestore = db;
  const orderRef = doc(firestore, "merch_orders", orderId);

  try {
    await runTransaction(firestore, async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) return;
      const data = orderSnap.data();
      if (!data.stock_reserved || data.stock_refunded) return;

      const items: StockItem[] = Array.isArray(data.items) ? data.items : [];
      const prodSnaps = await Promise.all(
        items.map((item) => tx.get(doc(firestore, "merch_products", item.id)))
      );

      for (let i = 0; i < items.length; i++) {
        const ps = prodSnaps[i];
        if (!ps.exists()) continue;
        const curr = Number(ps.data()?.stock ?? 0);
        tx.update(doc(firestore, "merch_products", items[i].id), {
          stock: curr + (Number(items[i].qty) || 0),
          updated_at: serverTimestamp(),
        });
      }

      tx.update(orderRef, {
        stock_refunded: true,
        updated_at: serverTimestamp(),
      });
    });
    return true;
  } catch (err) {
    console.warn("refundOrderStock error:", err);
    return false;
  }
}
