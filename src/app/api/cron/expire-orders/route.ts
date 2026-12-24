import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { normalizePhone } from "@/lib/format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PENDING_EXPIRE_MS = 30 * 60 * 1000;

function normKey(s: unknown): string {
  return String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
}

async function isAuthorized(req: Request): Promise<boolean> {
  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  // 1. Vercel Cron / external cron-job.org secret
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (cronSecret && token && token === cronSecret) return true;

  // 2. Manual trigger by authenticated Staff / Manager / Admin
  if (token) {
    try {
      const { adminAuth } = await getAdminServices();
      const decoded = await adminAuth.verifyIdToken(token);
      if (decoded.staff === true || decoded.manager === true || decoded.admin === true) {
        return true;
      }
    } catch {
      return false;
    }
  }

  // Allow Vercel internal cron header when CRON_SECRET is not configured yet
  if (!cronSecret && req.headers.get("x-vercel-cron") === "1") return true;

  return false;
}

async function runExpirePendingOrders() {
  const { adminDb: db } = await getAdminServices();
  const cutoffMs = Date.now() - PENDING_EXPIRE_MS;

  const snap = await db
    .collection("merch_orders")
    .where("status", "==", "pending_payment")
    .limit(100)
    .get();

  let scanned = 0;
  let cancelled = 0;
  const cancelledCodes: string[] = [];

  for (const docSnap of snap.docs) {
    scanned++;
    const data = docSnap.data() || {};
    const createdAt = data.created_at;
    const tsMs =
      createdAt && typeof createdAt.toMillis === "function"
        ? createdAt.toMillis()
        : createdAt && typeof createdAt.seconds === "number"
        ? createdAt.seconds * 1000
        : 0;

    if (!tsMs || tsMs > cutoffMs) continue;

    try {
      const didCancel = await db.runTransaction(async (tx) => {
        const freshOrderSnap = await tx.get(docSnap.ref);
        if (!freshOrderSnap.exists) return false;
        const freshOrder = freshOrderSnap.data() || {};
        if (freshOrder.status !== "pending_payment") return false;

        // Read voucher, product, user & customer docs BEFORE any writes inside the transaction (Firestore requirement)
        const usedVoucherCode = String(freshOrder.voucher_code || "").trim().toUpperCase();
        const vRef = usedVoucherCode ? db.collection("voucher_codes").doc(usedVoucherCode) : null;
        const vSnap = vRef ? await tx.get(vRef) : null;

        const ptsUsed = Math.max(0, Number(freshOrder.points_used) || 0);
        const shouldRefundPoints =
          ptsUsed > 0 && freshOrder.points_deducted === true && !freshOrder.points_refunded && Boolean(freshOrder.uid);
        const userRef = shouldRefundPoints ? db.collection("users").doc(String(freshOrder.uid)) : null;
        const userSnap = userRef ? await tx.get(userRef) : null;
        const linkedPhone = userSnap?.exists
          ? normalizePhone(userSnap.data()?.linked_phone as string | undefined)
          : "";
        const customerRef =
          shouldRefundPoints && linkedPhone.length >= 9
            ? db.collection("customers").doc(linkedPhone)
            : null;
        const customerSnap = customerRef ? await tx.get(customerRef) : null;

        // Read all product docs BEFORE any writes inside the transaction
        const shouldRefundStock = Boolean(freshOrder.stock_reserved && !freshOrder.stock_refunded);
        const grouped = new Map<string, Array<{ variant: string; qty: number }>>();
        if (shouldRefundStock) {
          const items = Array.isArray(freshOrder.items) ? freshOrder.items : [];
          for (const item of items) {
            if (!item || !item.id) continue;
            const qty = Math.max(0, Number(item.qty) || 0);
            if (qty === 0) continue;
            if (!grouped.has(item.id)) grouped.set(item.id, []);
            grouped.get(item.id)!.push({ variant: String(item.variant || "").trim(), qty });
          }
        }
        const productEntries = Array.from(grouped.entries());
        const productSnaps = shouldRefundStock
          ? await Promise.all(
              productEntries.map(([prodId]) => tx.get(db.collection("merch_products").doc(prodId)))
            )
          : [];

        // Restore variant/combo & total stock atomically if reserved & not yet refunded
        if (shouldRefundStock) {
          productEntries.forEach(([, lines], idx) => {
            const pSnap = productSnaps[idx];
            if (!pSnap.exists) return;
            const pData = pSnap.data() || {};
            let totalAdd = 0;

            const combos = Array.isArray(pData.variant_combos)
              ? pData.variant_combos.map((c: Record<string, unknown>) => ({ ...c }))
              : null;
            const groups = Array.isArray(pData.option_groups)
              ? pData.option_groups.map((g: Record<string, unknown>) => ({
                  ...g,
                  values: Array.isArray(g.values)
                    ? (g.values as Array<Record<string, unknown>>).map((v) => ({ ...v }))
                    : [],
                }))
              : null;

            for (const line of lines) {
              totalAdd += line.qty;
              const vNorm = normKey(line.variant);
              if (!vNorm) continue;
              if (combos && combos.length > 0) {
                const matchCombo = combos.find((c) => normKey(c.key) === vNorm);
                if (matchCombo && matchCombo.stock !== undefined && matchCombo.stock !== "") {
                  matchCombo.stock = (Number(matchCombo.stock) || 0) + line.qty;
                  continue;
                }
              }
              if (groups && groups.length > 0) {
                const parts = vNorm.split("·").map((s) => s.trim()).filter(Boolean);
                for (const g of groups) {
                  const matchVal = g.values.find(
                    (v) => parts.includes(normKey(v.label)) || normKey(v.label) === vNorm
                  );
                  if (matchVal && matchVal.stock !== undefined && matchVal.stock !== "") {
                    matchVal.stock = (Number(matchVal.stock) || 0) + line.qty;
                  }
                }
              }
            }

            const patch: Record<string, unknown> = {
              stock: (Number(pData.stock) || 0) + totalAdd,
              updated_at: FieldValue.serverTimestamp(),
            };
            if (combos && combos.length > 0) patch.variant_combos = combos;
            if (groups && groups.length > 0) patch.option_groups = groups;
            tx.update(pSnap.ref, patch);
          });
        }

        // Hoàn lại mã voucher (nếu đơn có áp voucher sinh nhật / voucher riêng)
        if (vRef && vSnap && vSnap.exists) {
          const vd = vSnap.data() || {};
          if (vd.status === "applied" || vd.status === "used") {
            tx.update(vRef, {
              status: "available",
              used_by_order: FieldValue.delete(),
              used_by_uid: FieldValue.delete(),
              used_by_email: FieldValue.delete(),
              used_at: FieldValue.delete(),
              applied_table: FieldValue.delete(),
              updated_at: FieldValue.serverTimestamp(),
            });
          }
        }

        const code = String(freshOrder.order_code || docSnap.id);

        // Hoàn lại điểm đã trừ khi tạo đơn (nếu có)
        if (shouldRefundPoints && userRef) {
          const currPts =
            customerSnap && customerSnap.exists
              ? Math.max(0, Number(customerSnap.data()?.points ?? 0))
              : Math.max(0, Number(userSnap?.data()?.points_balance ?? 0));
          const nextPts = currPts + ptsUsed;

          tx.set(
            userRef,
            { points_balance: nextPts, updated_at: FieldValue.serverTimestamp() },
            { merge: true }
          );
          if (customerRef && customerSnap && customerSnap.exists) {
            tx.update(customerRef, {
              points: nextPts,
              last_active: FieldValue.serverTimestamp(),
            });
          }
          tx.set(db.collection("loyalty_transactions").doc(), {
            customer_id: linkedPhone || String(freshOrder.uid),
            customer_name: String(freshOrder.customer_name || ""),
            customer_phone: linkedPhone || String(freshOrder.customer_phone || ""),
            uid: String(freshOrder.uid),
            type: "merch_refund",
            order_code: code,
            table_name: `Hoàn điểm quá hạn đơn #${code}`,
            bill_total: 0,
            net_paid: 0,
            points_used: 0,
            points_earned: ptsUsed,
            points_balance: nextPts,
            created_at: FieldValue.serverTimestamp(),
          });
        }

        tx.update(docSnap.ref, {
          status: "cancelled",
          stock_refunded: freshOrder.stock_reserved ? true : Boolean(freshOrder.stock_refunded),
          points_refunded: shouldRefundPoints ? true : Boolean(freshOrder.points_refunded),
          cancel_reason: "Tự động hủy quá 30 phút chưa thanh toán (Cron)",
          auto_cancelled_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });

        const auditRef = db.collection("audit_logs").doc();
        tx.set(auditRef, {
          action: "MERCH_ORDER_AUTO_CANCEL",
          category: "MERCH",
          details: `Tự động hủy đơn Mer ${code} do quá hạn 30 phút chưa thanh toán & hoàn tồn kho (Cron)`,
          actor_name: "Hệ thống tự động",
          actor_username: "cron",
          actor_role: "system",
          platform: "system",
          metadata: { order_code: code, amount: Number(freshOrder.total || 0), status: "cancelled" },
          created_at: FieldValue.serverTimestamp(),
          timestamp_ms: Date.now(),
        });

        return true;
      });

      if (didCancel) {
        cancelled++;
        cancelledCodes.push(String(data.order_code || docSnap.id));
      }
    } catch (err) {
      console.error("cron expire-orders failed for", docSnap.id, err);
    }
  }

  return { ok: true, scanned, cancelled, cancelledCodes };
}

export async function GET(req: Request) {
  if (!(await isAuthorized(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const result = await runExpirePendingOrders();
  return NextResponse.json(result);
}

export async function POST(req: Request) {
  if (!(await isAuthorized(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const result = await runExpirePendingOrders();
  return NextResponse.json(result);
}
