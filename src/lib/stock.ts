import { collection, doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { db } from "./firebase";

export interface StockItem {
  id: string;
  name: string;
  qty: number;
  variant?: string;
}

/** Group requested quantities by product id so multiple variants of the same product never overwrite each other. */
function aggregateByProduct(items: StockItem[]): { id: string; name: string; totalQty: number }[] {
  const map = new Map<string, { id: string; name: string; totalQty: number }>();
  for (const item of items) {
    const qty = Math.max(0, Number(item.qty) || 0);
    if (!item.id || qty <= 0) continue;
    const prev = map.get(item.id);
    if (prev) {
      prev.totalQty += qty;
    } else {
      map.set(item.id, { id: item.id, name: item.name, totalQty: qty });
    }
  }
  return Array.from(map.values());
}

/**
 * Atomically check & deduct stock AND create the merch_orders document in ONE transaction.
 * Guarantees zero double-selling on the last item AND zero orphaned stock deductions if order creation fails.
 */
export async function createMerchOrderWithStock(
  items: StockItem[],
  orderData: Record<string, unknown>
): Promise<string> {
  if (!db) throw new Error("Hệ thống đang bảo trì tạm thời.");
  const firestore = db;
  const grouped = aggregateByProduct(items);
  const newOrderRef = doc(collection(firestore, "merch_orders"));

  await runTransaction(firestore, async (tx) => {
    const snapshots = await Promise.all(
      grouped.map((g) => tx.get(doc(firestore, "merch_products", g.id)))
    );

    // 1. Validate ALL products have enough stock first
    for (let i = 0; i < grouped.length; i++) {
      const snap = snapshots[i];
      if (!snap.exists()) continue;
      const avail = Number(snap.data()?.stock ?? 0);
      if (grouped[i].totalQty > avail) {
        if (avail <= 0) {
          throw new Error(
            `"${grouped[i].name}" vừa hết hàng (có khách khác vừa đặt sản phẩm cuối cùng). Vui lòng xóa khỏi giỏ để tiếp tục.`
          );
        }
        throw new Error(
          `"${grouped[i].name}" hiện chỉ còn ${avail} sản phẩm trong kho (bạn đang đặt tổng cộng ${grouped[i].totalQty}).`
        );
      }
    }

    // 2. Deduct aggregated stock for each unique product
    for (let i = 0; i < grouped.length; i++) {
      const snap = snapshots[i];
      if (!snap.exists()) continue;
      const avail = Number(snap.data()?.stock ?? 0);
      tx.update(doc(firestore, "merch_products", grouped[i].id), {
        stock: Math.max(0, avail - grouped[i].totalQty),
        updated_at: serverTimestamp(),
      });
    }

    // 3. Create the order doc inside the exact same atomic transaction
    tx.set(newOrderRef, {
      ...orderData,
      stock_reserved: true,
      stock_refunded: false,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
  });

  return newOrderRef.id;
}

/**
 * Atomically deduct stock for every item (aggregated per product id).
 */
export async function reserveOrderStock(items: StockItem[]): Promise<void> {
  if (!db) throw new Error("Hệ thống đang bảo trì tạm thời.");
  const firestore = db;
  const grouped = aggregateByProduct(items);

  await runTransaction(firestore, async (tx) => {
    const snapshots = await Promise.all(
      grouped.map((g) => tx.get(doc(firestore, "merch_products", g.id)))
    );

    for (let i = 0; i < grouped.length; i++) {
      const snap = snapshots[i];
      if (!snap.exists()) continue;
      const avail = Number(snap.data()?.stock ?? 0);
      if (grouped[i].totalQty > avail) {
        throw new Error(
          `"${grouped[i].name}" hiện chỉ còn ${avail} sản phẩm trong kho (bạn đang đặt ${grouped[i].totalQty}).`
        );
      }
    }

    for (let i = 0; i < grouped.length; i++) {
      const snap = snapshots[i];
      if (!snap.exists()) continue;
      const avail = Number(snap.data()?.stock ?? 0);
      tx.update(doc(firestore, "merch_products", grouped[i].id), {
        stock: Math.max(0, avail - grouped[i].totalQty),
        updated_at: serverTimestamp(),
      });
    }
  });
}

/**
 * Atomically refund stock when cancelling or auto-expiring a pending_payment order.
 * Aggregates qty per product id & uses `stock_refunded` flag inside transaction so it can NEVER double-refund.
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
      const grouped = aggregateByProduct(items);
      const prodSnaps = await Promise.all(
        grouped.map((g) => tx.get(doc(firestore, "merch_products", g.id)))
      );

      for (let i = 0; i < grouped.length; i++) {
        const ps = prodSnaps[i];
        if (!ps.exists()) continue;
        const curr = Number(ps.data()?.stock ?? 0);
        tx.update(doc(firestore, "merch_products", grouped[i].id), {
          stock: curr + grouped[i].totalQty,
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
