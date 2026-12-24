import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { formatVND, MAX_POINTS_RATIO, normalizePhone, SHIPPING_FEE } from "@/lib/format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface OrderItemInput {
  id: string;
  slug?: string;
  name: string;
  price: number;
  img?: string;
  variant?: string;
  qty: number;
}

function normKey(s: unknown): string {
  return String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function toMillis(val: unknown): number {
  if (!val) return 0;
  if (typeof (val as { toMillis?: () => number }).toMillis === "function") {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof (val as { seconds?: number }).seconds === "number") {
    return (val as { seconds: number }).seconds * 1000;
  }
  return 0;
}

export async function POST(req: Request) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!idToken) {
      return NextResponse.json({ error: "Vui lòng đăng nhập lại để đặt hàng." }, { status: 401 });
    }

    const { adminAuth, adminDb: db } = await getAdminServices();
    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch {
      return NextResponse.json({ error: "Phiên đăng nhập đã hết hạn." }, { status: 401 });
    }

    const body = await req.json();
    const rawItems = Array.isArray(body?.items) ? (body.items as OrderItemInput[]) : [];
    const cleanItems = rawItems
      .filter((it) => it && it.id && Number(it.qty) > 0)
      .map((it) => ({
        id: String(it.id),
        slug: String(it.slug || ""),
        name: String(it.name || "Sản phẩm"),
        price: Math.max(0, Number(it.price) || 0),
        img: String(it.img || ""),
        variant: String(it.variant || "Tiêu chuẩn").trim(),
        qty: Math.max(1, Math.min(99, Math.floor(Number(it.qty) || 1))),
      }));

    if (cleanItems.length === 0) {
      return NextResponse.json({ error: "Giỏ hàng trống." }, { status: 400 });
    }

    const orderCode = String(body?.order_code || "").trim();
    const transferMemo = String(body?.transfer_memo || "").trim();
    const customerName = String(body?.customer_name || "").trim().slice(0, 120);
    const customerPhone = normalizePhone(body?.customer_phone);
    const customerEmail = String(body?.customer_email || decoded.email || "").trim().toLowerCase();
    const deliveryMethod = body?.delivery_method === "pickup" ? "pickup" : "ship";
    const shippingAddress = deliveryMethod === "ship" ? String(body?.shipping_address || "").trim().slice(0, 300) : "";
    const pickupSlot = deliveryMethod === "pickup" ? String(body?.pickup_slot || "").trim().slice(0, 80) : "";
    const note = String(body?.note || "").trim().slice(0, 500);
    const requestedVoucherCode = String(body?.voucher_code || "").trim().toUpperCase().replace(/[-\s]+/g, "");
    const rawPointsUsed = Math.max(0, Math.floor(Number(body?.points_used) || 0));

    if (!orderCode || !customerName || customerPhone.length < 9) {
      return NextResponse.json({ error: "Thông tin đặt hàng không hợp lệ." }, { status: 400 });
    }

    const subtotal = cleanItems.reduce((sum, it) => sum + it.price * it.qty, 0);
    const shippingFee = deliveryMethod === "ship" && subtotal > 0 ? SHIPPING_FEE : 0;

    // Group items by product ID for single read/write per product
    const grouped = new Map<string, Array<{ variant: string; qty: number; name: string }>>();
    for (const it of cleanItems) {
      if (!grouped.has(it.id)) grouped.set(it.id, []);
      grouped.get(it.id)!.push({ variant: it.variant, qty: it.qty, name: it.name });
    }
    const productEntries = Array.from(grouped.entries());

    const orderRef = db.collection("merch_orders").doc();

    // Atomic transaction: ALL reads first, then validate stock + lock voucher + write order
    await db.runTransaction(async (tx) => {
      // 1. Read all product docs
      const productSnaps = await Promise.all(
        productEntries.map(([prodId]) => tx.get(db.collection("merch_products").doc(prodId)))
      );

      // 2. Read voucher doc (if applied) — checks compact code doc ID first
      let voucherRef: FirebaseFirestore.DocumentReference | null = null;
      let voucherSnap: FirebaseFirestore.DocumentSnapshot | null = null;
      if (requestedVoucherCode) {
        voucherRef = db.collection("voucher_codes").doc(requestedVoucherCode);
        voucherSnap = await tx.get(voucherRef);
        // Legacy fallback if original doc ID still has dashes
        if (!voucherSnap.exists) {
          const qSnap = await tx.get(
            db.collection("voucher_codes").where("code", "==", requestedVoucherCode).limit(1)
          );
          if (!qSnap.empty) {
            voucherRef = qSnap.docs[0].ref;
            voucherSnap = qSnap.docs[0];
          }
        }
      }

      // 3. Read user doc for points cap check
      const userSnap = await tx.get(db.collection("users").doc(decoded.uid));
      const uData = userSnap.exists ? userSnap.data() || {} : {};

      // 4. Validate & prepare voucher discount + ATOMIC LOCK
      let voucherDiscount = 0;
      let lockedVoucherCode = "";
      if (requestedVoucherCode) {
        if (!voucherSnap || !voucherSnap.exists || !voucherRef) {
          throw Object.assign(new Error("Mã voucher không tồn tại trong hệ thống."), { status: 404 });
        }
        const v = voucherSnap.data() || {};
        if (v.status !== "available") {
          throw Object.assign(
            new Error("Mã voucher này vừa được sử dụng cho một đơn hàng khác hoặc tạm khóa."),
            { status: 409 }
          );
        }
        const scope = String(v.scope || "store").toLowerCase();
        if (scope !== "merch" && scope !== "both") {
          throw Object.assign(
            new Error("Mã voucher này chỉ áp dụng tại quán, không dùng cho đơn Mer Online."),
            { status: 400 }
          );
        }
        const now = Date.now();
        const validFromMs = toMillis(v.valid_from);
        const validToMs = toMillis(v.valid_to);
        if (validFromMs > 0 && now < validFromMs) {
          throw Object.assign(new Error("Mã voucher chưa đến ngày bắt đầu áp dụng."), { status: 400 });
        }
        if (validToMs > 0 && now > validToMs) {
          throw Object.assign(new Error("Mã voucher đã hết hạn."), { status: 400 });
        }
        if (v.owner_only === true && (v.target_uid || v.target_email)) {
          const matchUid = v.target_uid && decoded.uid === String(v.target_uid);
          const matchEmail =
            v.target_email && String(decoded.email || "").toLowerCase() === String(v.target_email).toLowerCase();
          if (!matchUid && !matchEmail) {
            throw Object.assign(new Error("Mã voucher này chỉ dành cho tài khoản chính chủ."), { status: 403 });
          }
        }
        const minBill = Number(v.min_bill) || 0;
        if (subtotal < minBill) {
          throw Object.assign(
            new Error(`Đơn hàng tối thiểu ${formatVND(minBill)} để áp dụng mã này.`),
            { status: 400 }
          );
        }
        const vType = String(v.type || "fixed");
        const vVal = Number(v.value) || 0;
        const maxD = Number(v.max_discount) || 0;
        voucherDiscount =
          vType === "percent"
            ? maxD > 0
              ? Math.min(Math.round((subtotal * vVal) / 100), maxD)
              : Math.round((subtotal * vVal) / 100)
            : Math.min(subtotal, Math.max(0, vVal));
        lockedVoucherCode = voucherRef.id;
      }

      // 5. Validate & prepare stock deductions
      const productUpdates: Array<{ ref: FirebaseFirestore.DocumentReference; patch: Record<string, unknown> }> = [];
      for (let i = 0; i < productEntries.length; i++) {
        const [, lines] = productEntries[i];
        const pSnap = productSnaps[i];
        if (!pSnap.exists) {
          throw Object.assign(new Error(`Sản phẩm "${lines[0].name}" không còn tồn tại.`), { status: 404 });
        }
        const pData = pSnap.data() || {};
        let totalDeduct = 0;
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
          totalDeduct += line.qty;
          const vNorm = normKey(line.variant);
          if (!vNorm || vNorm === "tiêu chuẩn") continue;
          if (combos && combos.length > 0) {
            const matchCombo = combos.find((c) => normKey(c.key) === vNorm);
            if (matchCombo && matchCombo.stock !== undefined && matchCombo.stock !== "") {
              const avail = Number(matchCombo.stock) || 0;
              if (avail < line.qty) {
                throw Object.assign(
                  new Error(`"${line.name} (${line.variant})" chỉ còn ${avail} sản phẩm trong kho.`),
                  { status: 409 }
                );
              }
              matchCombo.stock = avail - line.qty;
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
                const avail = Number(matchVal.stock) || 0;
                if (avail < line.qty) {
                  throw Object.assign(
                    new Error(`"${line.name} (${matchVal.label})" chỉ còn ${avail} sản phẩm trong kho.`),
                    { status: 409 }
                  );
                }
                matchVal.stock = avail - line.qty;
              }
            }
          }
        }

        const currStock = Number(pData.stock || 0);
        if (currStock < totalDeduct) {
          throw Object.assign(
            new Error(`"${lines[0].name}" chỉ còn ${currStock} sản phẩm trong kho.`),
            { status: 409 }
          );
        }
        const patch: Record<string, unknown> = {
          stock: currStock - totalDeduct,
          updated_at: FieldValue.serverTimestamp(),
        };
        if (combos && combos.length > 0) patch.variant_combos = combos;
        if (groups && groups.length > 0) patch.option_groups = groups;
        productUpdates.push({ ref: pSnap.ref, patch });
      }

      // 6. All writes executed atomically
      const afterVoucher = Math.max(0, subtotal - voucherDiscount);
      const availPoints = Math.max(0, Number(uData.points_balance || 0));
      const maxPoints = Math.min(availPoints, Math.floor(afterVoucher * MAX_POINTS_RATIO));
      const finalPointsUsed = Math.min(rawPointsUsed, maxPoints);
      const finalTotal = Math.max(0, afterVoucher - finalPointsUsed) + shippingFee;

      for (const upd of productUpdates) {
        tx.update(upd.ref, upd.patch);
      }

      if (lockedVoucherCode && voucherRef) {
        tx.update(voucherRef, {
          status: "used",
          used_by_order: orderCode,
          used_by_uid: decoded.uid,
          used_by_email: customerEmail,
          used_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
      }

      tx.set(orderRef, {
        uid: decoded.uid,
        order_code: orderCode,
        transfer_memo: transferMemo,
        customer_name: customerName,
        customer_phone: customerPhone,
        customer_email: customerEmail,
        delivery_method: deliveryMethod,
        shipping_address: shippingAddress,
        pickup_slot: pickupSlot,
        note,
        items: cleanItems,
        payment_method: "vietqr",
        status: "pending_payment",
        subtotal,
        voucher_code: lockedVoucherCode,
        voucher_discount: voucherDiscount,
        shipping_fee: shippingFee,
        points_used: finalPointsUsed,
        total: finalTotal,
        stock_reserved: true,
        stock_refunded: false,
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });
    });

    return NextResponse.json({ ok: true, id: orderRef.id, orderCode });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status || 500;
    const message = err instanceof Error ? err.message : "Không thể tạo đơn hàng lúc này.";
    return NextResponse.json({ error: message }, { status });
  }
}
