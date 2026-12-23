import { collection, doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { db } from "./firebase";

export interface StockItem {
  id: string;
  name: string;
  qty: number;
  variant?: string;
}

interface VariantStockRow {
  key?: string;
  label?: string;
  stock?: number;
  price?: number;
  [k: string]: unknown;
}

interface ProductStockPlan {
  productId: string;
  productName: string;
  totalQty: number;
  byVariant: Map<string, number>;
}

/** Group requested quantities by product id AND by variant label so multiple variants never overwrite each other. */
function buildStockPlans(items: StockItem[]): ProductStockPlan[] {
  const map = new Map<string, ProductStockPlan>();
  for (const item of items) {
    const qty = Math.max(0, Number(item.qty) || 0);
    if (!item.id || qty <= 0) continue;
    const variant = String(item.variant || "Tiêu chuẩn").trim();
    let plan = map.get(item.id);
    if (!plan) {
      plan = {
        productId: item.id,
        productName: item.name,
        totalQty: 0,
        byVariant: new Map<string, number>(),
      };
      map.set(item.id, plan);
    }
    plan.totalQty += qty;
    plan.byVariant.set(variant, (plan.byVariant.get(variant) || 0) + qty);
  }
  return Array.from(map.values());
}

/**
 * Compute updated `stock`, `variant_combos`, and `variant_options` for a product.
 * Direction: -1 to deduct (order create), +1 to refund (order cancel/expire).
 */
function computeProductStockUpdate(
  data: Record<string, unknown>,
  plan: ProductStockPlan,
  direction: -1 | 1
): { payload: Record<string, unknown>; error?: string } {
  const baseStock = Number(data.stock ?? 0);
  const hasCombos = Array.isArray(data.variant_combos) && data.variant_combos.length > 0;
  const hasOptions = Array.isArray(data.variant_options) && data.variant_options.length > 0;

  if (hasCombos) {
    const combos = (data.variant_combos as VariantStockRow[]).map((c) => ({ ...c }));
    let touched = false;
    for (const [variant, qty] of plan.byVariant.entries()) {
      const idx = combos.findIndex((c) => String(c.key || "").trim() === variant);
      if (idx === -1) continue;
      if (combos[idx].stock === undefined || combos[idx].stock === null || combos[idx].stock === ("" as unknown)) {
        continue;
      }
      const avail = Number(combos[idx].stock) || 0;
      if (direction === -1 && qty > avail) {
        return {
          payload: {},
          error:
            avail <= 0
              ? `"${plan.productName}" (${variant}) vừa hết hàng. Vui lòng chọn biến thể khác hoặc xóa khỏi giỏ.`
              : `"${plan.productName}" (${variant}) hiện chỉ còn ${avail} sản phẩm (bạn đang đặt ${qty}).`,
        };
      }
      combos[idx].stock = Math.max(0, avail + direction * qty);
      touched = true;
    }

    if (touched) {
      const totalFromCombos = combos.reduce((sum, c) => sum + Math.max(0, Number(c.stock) || 0), 0);
      return {
        payload: {
          variant_combos: combos,
          stock: totalFromCombos,
          updated_at: serverTimestamp(),
        },
      };
    }
  }

  if (hasOptions) {
    const options = (data.variant_options as VariantStockRow[]).map((o) => ({ ...o }));
    let touched = false;
    for (const [variant, qty] of plan.byVariant.entries()) {
      const idx = options.findIndex((o) => String(o.label || "").trim() === variant);
      if (idx === -1) continue;
      if (options[idx].stock === undefined || options[idx].stock === null || options[idx].stock === ("" as unknown)) {
        continue;
      }
      const avail = Number(options[idx].stock) || 0;
      if (direction === -1 && qty > avail) {
        return {
          payload: {},
          error:
            avail <= 0
              ? `"${plan.productName}" (${variant}) vừa hết hàng. Vui lòng chọn phiên bản khác hoặc xóa khỏi giỏ.`
              : `"${plan.productName}" (${variant}) hiện chỉ còn ${avail} sản phẩm (bạn đang đặt ${qty}).`,
        };
      }
      options[idx].stock = Math.max(0, avail + direction * qty);
      touched = true;
    }

    if (touched) {
      const totalFromOptions = options.reduce((sum, o) => sum + Math.max(0, Number(o.stock) || 0), 0);
      return {
        payload: {
          variant_options: options,
          stock: totalFromOptions,
          updated_at: serverTimestamp(),
        },
      };
    }
  }

  // Fallback: top-level total stock only
  if (direction === -1 && plan.totalQty > baseStock) {
    return {
      payload: {},
      error:
        baseStock <= 0
          ? `"${plan.productName}" vừa hết hàng (có khách khác vừa đặt sản phẩm cuối cùng). Vui lòng xóa khỏi giỏ để tiếp tục.`
          : `"${plan.productName}" hiện chỉ còn ${baseStock} sản phẩm trong kho (bạn đang đặt tổng cộng ${plan.totalQty}).`,
    };
  }
  return {
    payload: {
      stock: Math.max(0, baseStock + direction * plan.totalQty),
      updated_at: serverTimestamp(),
    },
  };
}

/**
 * Atomically check & deduct stock (both per-variant/combo AND total stock)
 * AND create the merch_orders document in ONE transaction.
 */
export async function createMerchOrderWithStock(
  items: StockItem[],
  orderData: Record<string, unknown>
): Promise<string> {
  if (!db) throw new Error("Hệ thống đang bảo trì tạm thời.");
  const firestore = db;
  const plans = buildStockPlans(items);
  const newOrderRef = doc(collection(firestore, "merch_orders"));

  await runTransaction(firestore, async (tx) => {
    const snapshots = await Promise.all(
      plans.map((p) => tx.get(doc(firestore, "merch_products", p.productId)))
    );

    const pendingUpdates: { id: string; payload: Record<string, unknown> }[] = [];
    for (let i = 0; i < plans.length; i++) {
      const snap = snapshots[i];
      if (!snap.exists()) continue;
      const result = computeProductStockUpdate(
        (snap.data() || {}) as Record<string, unknown>,
        plans[i],
        -1
      );
      if (result.error) throw new Error(result.error);
      pendingUpdates.push({ id: plans[i].productId, payload: result.payload });
    }

    for (const u of pendingUpdates) {
      tx.update(doc(firestore, "merch_products", u.id), u.payload);
    }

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
 * Atomically deduct stock for every item (per-variant/combo + total stock).
 */
export async function reserveOrderStock(items: StockItem[]): Promise<void> {
  if (!db) throw new Error("Hệ thống đang bảo trì tạm thời.");
  const firestore = db;
  const plans = buildStockPlans(items);

  await runTransaction(firestore, async (tx) => {
    const snapshots = await Promise.all(
      plans.map((p) => tx.get(doc(firestore, "merch_products", p.productId)))
    );

    const pendingUpdates: { id: string; payload: Record<string, unknown> }[] = [];
    for (let i = 0; i < plans.length; i++) {
      const snap = snapshots[i];
      if (!snap.exists()) continue;
      const result = computeProductStockUpdate(
        (snap.data() || {}) as Record<string, unknown>,
        plans[i],
        -1
      );
      if (result.error) throw new Error(result.error);
      pendingUpdates.push({ id: plans[i].productId, payload: result.payload });
    }

    for (const u of pendingUpdates) {
      tx.update(doc(firestore, "merch_products", u.id), u.payload);
    }
  });
}

/**
 * Atomically refund stock (both per-variant/combo AND total stock) when cancelling
 * or auto-expiring a pending_payment order.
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
      const plans = buildStockPlans(items);
      const prodSnaps = await Promise.all(
        plans.map((p) => tx.get(doc(firestore, "merch_products", p.productId)))
      );

      for (let i = 0; i < plans.length; i++) {
        const ps = prodSnaps[i];
        if (!ps.exists()) continue;
        const result = computeProductStockUpdate(
          (ps.data() || {}) as Record<string, unknown>,
          plans[i],
          +1
        );
        if (Object.keys(result.payload).length > 0) {
          tx.update(doc(firestore, "merch_products", plans[i].productId), result.payload);
        }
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
