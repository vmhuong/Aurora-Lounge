import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { getRateLimiter } from "@/lib/redis";
import { formatVND, MAX_POINTS_RATIO, normalizePhone, SHIPPING_FEE } from "@/lib/format";
import { generateUniqueOrderCode } from "@/lib/merch-loyalty";
import { escapeTelegramHtml, sendTelegramAlert } from "@/lib/telegram";
import { getStaffRoleLabel, STAFF_DISCOUNT_RATE } from "@/lib/staff-privilege";
import { validateAndApplyStockDelta } from "@/lib/merch-stock";
import { getTodayVNDateStr } from "@/lib/booking-availability";
import { resolveCustomerInTransaction } from "@/lib/customer-lookup";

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

function computeAuthoritativePrice(
  prodId: string,
  pData: Record<string, unknown>,
  variant: string,
  salesByProduct: Map<string, Map<string, number>>
): number {
  const basePrice = Math.max(0, Number(pData.price) || 0);
  const vNorm = normKey(variant);
  let unitPrice = basePrice;

  const hasCombos = Array.isArray(pData.variant_combos) && pData.variant_combos.length > 0;
  const rawGroups = Array.isArray(pData.option_groups)
    ? pData.option_groups
    : Array.isArray(pData.optionGroups)
    ? pData.optionGroups
    : [];
  const validGroups = (rawGroups as Array<Record<string, unknown>>).filter(
    (g) => Array.isArray(g?.values) && g.values.length > 0
  );

  // 1. Exact combination matrix (variant_combos) — fail closed if missing/unmatched
  if (hasCombos) {
    if (!vNorm || vNorm === "tiêu chuẩn") {
      throw Object.assign(
        new Error(`Vui lòng chọn đầy đủ phân loại cho sản phẩm "${String(pData.name || prodId)}".`),
        { status: 400 }
      );
    }
    const matchCombo = (pData.variant_combos as Array<Record<string, unknown>>).find(
      (c) => normKey(c.key) === vNorm
    );
    if (!matchCombo) {
      throw Object.assign(
        new Error(`Phân loại "${variant}" không hợp lệ cho sản phẩm "${String(pData.name || prodId)}".`),
        { status: 400 }
      );
    }
    unitPrice = Number(matchCombo.price) > 0 ? Number(matchCombo.price) : basePrice;
  } else if (validGroups.length >= 2) {
    // 2. Multi-group option_groups — require EVERY group to match
    const parts = vNorm && vNorm !== "tiêu chuẩn"
      ? vNorm.split("·").map((s) => s.trim()).filter(Boolean)
      : [];
    if (parts.length !== validGroups.length) {
      throw Object.assign(
        new Error(`Vui lòng chọn đầy đủ ${validGroups.length} nhóm phân loại cho sản phẩm "${String(pData.name || prodId)}".`),
        { status: 400 }
      );
    }
    let foundGroupPrice = 0;
    const usedPartIdx = new Set<number>();
    for (const g of validGroups) {
      let matchedGroup = false;
      for (const v of g.values as Array<Record<string, unknown>>) {
        const labelNorm = normKey(v.label);
        const idx = parts.findIndex((p, i) => !usedPartIdx.has(i) && p === labelNorm);
        if (idx !== -1) {
          usedPartIdx.add(idx);
          matchedGroup = true;
          if (Number(v.price) > foundGroupPrice) {
            foundGroupPrice = Number(v.price);
          }
          break;
        }
      }
      if (!matchedGroup) {
        throw Object.assign(
          new Error(`Phân loại "${variant}" không khớp cấu hình của "${String(pData.name || prodId)}".`),
          { status: 400 }
        );
      }
    }
    if (foundGroupPrice > 0) {
      unitPrice = foundGroupPrice;
    }
  } else if (vNorm && vNorm !== "tiêu chuẩn") {
    // 3. Flat variant_options / variantOptions
    const rawVarOpts = Array.isArray(pData.variant_options)
      ? pData.variant_options
      : Array.isArray(pData.variantOptions)
      ? pData.variantOptions
      : [];
    const matchOpt = (rawVarOpts as Array<Record<string, unknown>>).find(
      (o) => normKey(o.label) === vNorm
    );
    if (matchOpt && Number(matchOpt.price) > 0) {
      unitPrice = Number(matchOpt.price);
    }

    // 4. Single-group option_groups fallback
    if (unitPrice === basePrice && validGroups.length === 1) {
      let foundGroupPrice = 0;
      for (const v of validGroups[0].values as Array<Record<string, unknown>>) {
        if (normKey(v.label) === vNorm && Number(v.price) > foundGroupPrice) {
          foundGroupPrice = Number(v.price);
        }
      }
      if (foundGroupPrice > 0) {
        unitPrice = foundGroupPrice;
      }
    }
  }

  // 5. Apply lowest active merch_sales price for this product & variant (if any)
  const prodSales = salesByProduct.get(prodId);
  if (prodSales) {
    const exactSale = prodSales.get(vNorm || "tiêu chuẩn");
    const defaultSale = prodSales.get("tiêu chuẩn");
    const bestSale = exactSale ?? (vNorm ? undefined : defaultSale);
    if (typeof bestSale === "number" && bestSale > 0 && bestSale < unitPrice) {
      unitPrice = bestSale;
    }
  }

  return Math.max(0, Math.round(unitPrice));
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

    // Rate limit: max 5 order creations per 10 minutes per user (prevents stock-holding abuse)
    const rl = getRateLimiter("merch-create-order", 5, "10 m");
    if (rl) {
      const { success } = await rl.limit(decoded.uid);
      if (!success) {
        return NextResponse.json(
          { error: "Bạn thao tác đặt hàng quá nhanh. Vui lòng thử lại sau vài phút." },
          { status: 429 }
        );
      }
    }

    const body = await req.json();
    const rawItems = Array.isArray(body?.items) ? (body.items as OrderItemInput[]) : [];
    const cleanItems = rawItems
      .filter((it) => it && it.id && Number(it.qty) > 0)
      .map((it) => ({
        id: String(it.id),
        slug: String(it.slug || ""),
        name: String(it.name || "Sản phẩm"),
        price: 0, // Always recomputed authoritatively from Firestore inside transaction
        img: String(it.img || ""),
        variant: String(it.variant || "Tiêu chuẩn").trim(),
        qty: Math.max(1, Math.min(99, Math.floor(Number(it.qty) || 1))),
      }));

    if (cleanItems.length === 0) {
      return NextResponse.json({ error: "Giỏ hàng trống." }, { status: 400 });
    }

    const customerName = String(body?.customer_name || "").trim().slice(0, 120);
    const customerPhone = normalizePhone(body?.customer_phone);
    // Always tie order email to authenticated account email (prevents email relay abuse)
    const customerEmail = String(decoded.email || "").trim().toLowerCase();
    const deliveryMethod = body?.delivery_method === "pickup" ? "pickup" : "ship";
    const shippingAddress = deliveryMethod === "ship" ? String(body?.shipping_address || "").trim().slice(0, 300) : "";
    const pickupSlot = deliveryMethod === "pickup" ? String(body?.pickup_slot || "").trim().slice(0, 80) : "";
    const note = String(body?.note || "").trim().slice(0, 500);
    const rawVoucherCode = String(body?.voucher_code || "").trim().toUpperCase();
    const requestedVoucherCode = rawVoucherCode.replace(/[-\s]+/g, "");
    const rawPointsUsed = Math.max(0, Math.floor(Number(body?.points_used) || 0));
    const rawIdemKey = req.headers.get("idempotency-key") || body?.idempotency_key || "";
    const cleanIdemKey = String(rawIdemKey)
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, "")
      .slice(0, 80);
    const idemRef =
      cleanIdemKey.length >= 8
        ? db.collection("merch_idempotency").doc(`${decoded.uid}_${cleanIdemKey}`)
        : null;

    if (!customerName || customerPhone.length < 9) {
      return NextResponse.json({ error: "Thông tin đặt hàng không hợp lệ." }, { status: 400 });
    }

    // Fast-path idempotency check before generating a new order code
    if (idemRef) {
      const existingIdem = await idemRef.get();
      if (existingIdem.exists) {
        const d = existingIdem.data() || {};
        return NextResponse.json({
          ok: true,
          idempotentReplay: true,
          id: String(d.order_id || ""),
          orderCode: String(d.order_code || ""),
          transferMemo: String(d.transfer_memo || ""),
          subtotal: Number(d.subtotal || 0),
          voucherDiscount: Number(d.voucher_discount || 0),
          pointsUsed: Number(d.points_used || 0),
          total: Number(d.total || 0),
        });
      }
    }

    // Generate collision-free order code & VietQR transfer memo on the server
    const { orderCode, transferMemo } = await generateUniqueOrderCode(db);

    // Group items by product ID for single read/write per product
    const grouped = new Map<string, Array<{ variant: string; qty: number; name: string }>>();
    for (const it of cleanItems) {
      if (!grouped.has(it.id)) grouped.set(it.id, []);
      grouped.get(it.id)!.push({ variant: it.variant, qty: it.qty, name: it.name });
    }
    const productEntries = Array.from(grouped.entries());

    const orderRef = db.collection("merch_orders").doc();
    const todayStr = getTodayVNDateStr();

    // Atomic transaction: ALL reads first, then validate prices + stock + points + lock voucher + write order
    let finalSubtotal = 0;
    let finalVoucherDiscount = 0;
    let finalStaffDiscount = 0;
    let finalIsStaffOrder = false;
    let finalPointsUsed = 0;
    let finalTotal = 0;
    let replayedOrder: {
      id: string;
      orderCode: string;
      transferMemo: string;
      subtotal: number;
      voucherDiscount: number;
      pointsUsed: number;
      total: number;
    } | null = null;
    const lowStockAlerts: string[] = [];

    await db.runTransaction(async (tx) => {
      // 0. Atomic Idempotency-Key check inside transaction (prevents duplicate orders on concurrent retries)
      if (idemRef) {
        const idemSnap = await tx.get(idemRef);
        if (idemSnap.exists) {
          const d = idemSnap.data() || {};
          replayedOrder = {
            id: String(d.order_id || ""),
            orderCode: String(d.order_code || ""),
            transferMemo: String(d.transfer_memo || ""),
            subtotal: Number(d.subtotal || 0),
            voucherDiscount: Number(d.voucher_discount || 0),
            pointsUsed: Number(d.points_used || 0),
            total: Number(d.total || 0),
          };
          return;
        }
      }

      // 1. Read all product docs + active merch_sales campaigns + low-stock & shipping config
      const [productSnaps, salesSnap, invCfgSnap, shipCfgSnap] = await Promise.all([
        Promise.all(productEntries.map(([prodId]) => tx.get(db.collection("merch_products").doc(prodId)))),
        tx.get(db.collection("merch_sales").where("active", "==", true)),
        tx.get(db.collection("settings").doc("merch_inventory")),
        tx.get(db.collection("settings").doc("merch_shipping")),
      ]);
      const lowStockThreshold = Math.max(
        1,
        Number(invCfgSnap.exists ? invCfgSnap.data()?.low_stock_threshold ?? 10 : 10)
      );
      const freeShipThreshold = Math.max(
        0,
        Number(shipCfgSnap.exists ? shipCfgSnap.data()?.free_ship_threshold ?? 0 : 0)
      );
      const configuredShipFee = Math.max(
        0,
        Number(shipCfgSnap.exists ? shipCfgSnap.data()?.default_shipping_fee ?? SHIPPING_FEE : SHIPPING_FEE)
      );

      // 2. Read voucher doc (if applied) — checks compact code doc ID, then raw hyphenated doc ID, then field query
      let voucherRef: FirebaseFirestore.DocumentReference | null = null;
      let voucherSnap: FirebaseFirestore.DocumentSnapshot | null = null;
      if (requestedVoucherCode) {
        voucherRef = db.collection("voucher_codes").doc(requestedVoucherCode);
        voucherSnap = await tx.get(voucherRef);
        if (!voucherSnap.exists && rawVoucherCode && rawVoucherCode !== requestedVoucherCode) {
          const rawRef = db.collection("voucher_codes").doc(rawVoucherCode);
          const rawSnap = await tx.get(rawRef);
          if (rawSnap.exists) {
            voucherRef = rawRef;
            voucherSnap = rawSnap;
          }
        }
        // Legacy fallback if original doc ID is auto-generated or uses hyphens in code field
        if (!voucherSnap.exists) {
          const candidates = Array.from(new Set([requestedVoucherCode, rawVoucherCode].filter(Boolean)));
          const qSnap = await tx.get(
            db.collection("voucher_codes").where("code", "in", candidates).limit(1)
          );
          if (!qSnap.empty) {
            voucherRef = qSnap.docs[0].ref;
            voucherSnap = qSnap.docs[0];
          }
        }
      }

      // 3. Read user doc + linked customer doc (still before ANY writes!)
      const userRef = db.collection("users").doc(decoded.uid);
      const userSnap = await tx.get(userRef);
      const uData = userSnap.exists ? userSnap.data() || {} : {};
      const linkedPhone = normalizePhone(uData.linked_phone as string | undefined);
      let customerRef: FirebaseFirestore.DocumentReference | null = null;
      let customerSnap: FirebaseFirestore.DocumentSnapshot | null = null;
      let activeStaff: { id: string; name: string; roleLabel: string } | null = null;
      if (linkedPhone && linkedPhone.length >= 9) {
        const [resolvedCust, staffSnap] = await Promise.all([
          resolveCustomerInTransaction(db, tx, linkedPhone),
          tx.get(db.collection("staff").where("phone", "==", linkedPhone).limit(5)),
        ]);
        if (resolvedCust) {
          customerRef = resolvedCust.ref;
          customerSnap = resolvedCust.snap;
        }
        for (const sd of staffSnap.docs) {
          const s = sd.data() || {};
          const st = String(s.status || "active").toLowerCase();
          if (st === "inactive" || st === "disabled" || s.active === false) continue;
          activeStaff = {
            id: sd.id,
            name: String(s.name || s.username || customerName).trim(),
            roleLabel: getStaffRoleLabel(s.role),
          };
          break;
        }
      }

      // 4. Build active sales lookup: product_id -> variant_norm -> lowest sale_price
      const salesByProduct = new Map<string, Map<string, number>>();
      for (const sd of salesSnap.docs) {
        const s = sd.data() || {};
        const start = String(s.start_date || "");
        const end = String(s.end_date || "");
        if (start && todayStr < start) continue;
        if (end && todayStr > end) continue;
        const list = Array.isArray(s.items) ? s.items : [];
        for (const row of list) {
          const r = row as Record<string, unknown>;
          const pid = String(r.product_id || "");
          const vNorm = normKey(r.variant || "Tiêu chuẩn");
          const sp = Number(r.sale_price) || 0;
          if (!pid || sp <= 0) continue;
          if (!salesByProduct.has(pid)) salesByProduct.set(pid, new Map());
          const pMap = salesByProduct.get(pid)!;
          const prev = pMap.get(vNorm);
          if (prev === undefined || sp < prev) {
            pMap.set(vNorm, sp);
          }
        }
      }

      // 5. Recompute authoritative unit price per item & validate stock
      const productDataById = new Map<string, Record<string, unknown>>();
      for (let i = 0; i < productEntries.length; i++) {
        const [prodId, lines] = productEntries[i];
        const pSnap = productSnaps[i];
        if (!pSnap.exists) {
          throw Object.assign(new Error(`Sản phẩm "${lines[0].name}" không còn tồn tại.`), { status: 404 });
        }
        productDataById.set(prodId, pSnap.data() || {});
      }

      for (const it of cleanItems) {
        const pData = productDataById.get(it.id)!;
        const authPrice = computeAuthoritativePrice(it.id, pData, it.variant, salesByProduct);
        if (authPrice <= 0) {
          throw Object.assign(new Error(`Giá sản phẩm "${it.name}" không hợp lệ.`), { status: 400 });
        }
        it.price = authPrice;
        it.name = String(pData.name || it.name);
        if (!it.img && pData.img) it.img = String(pData.img);
      }

      const subtotal = cleanItems.reduce((sum, it) => sum + it.price * it.qty, 0);
      const isFreeShip = freeShipThreshold > 0 && subtotal >= freeShipThreshold;
      const shippingFee = deliveryMethod === "ship" && subtotal > 0 ? (isFreeShip ? 0 : configuredShipFee) : 0;

      // 6. Validate & prepare voucher discount + ATOMIC LOCK (Staff 20% does NOT stack with vouchers)
      let voucherDiscount = 0;
      let lockedVoucherCode = "";
      const staffDiscount = activeStaff ? Math.round(subtotal * STAFF_DISCOUNT_RATE) : 0;
      if (requestedVoucherCode && !activeStaff) {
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
        if (v.owner_only === true) {
          const hasTarget = Boolean(v.target_uid || v.target_email || v.target_phone);
          const matchUid = v.target_uid && decoded.uid === String(v.target_uid);
          const matchEmail =
            v.target_email && String(decoded.email || "").toLowerCase() === String(v.target_email).toLowerCase();
          const matchPhone =
            v.target_phone && linkedPhone && normalizePhone(String(v.target_phone)) === linkedPhone;
          if (!hasTarget || (!matchUid && !matchEmail && !matchPhone)) {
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

      // 7. Validate & prepare stock deductions (handles variant_combos, option_groups, variant_options + base stock)
      const productUpdates: Array<{ ref: FirebaseFirestore.DocumentReference; patch: Record<string, unknown> }> = [];
      for (let i = 0; i < productEntries.length; i++) {
        const [, lines] = productEntries[i];
        const pSnap = productSnaps[i];
        const pData = pSnap.data() || {};
        const prodName = String(pData.name || lines[0].name);
        const stockRes = validateAndApplyStockDelta(pData, lines, "deduct", prodName);
        if (!stockRes.ok) {
          throw Object.assign(new Error(stockRes.error), { status: stockRes.status });
        }
        const nextStock = Number(stockRes.patch.stock ?? pData.stock ?? 0);
        if (nextStock < lowStockThreshold) {
          lowStockAlerts.push(`${prodName} (còn ${nextStock})`);
        }
        productUpdates.push({
          ref: pSnap.ref,
          patch: {
            ...stockRes.patch,
            updated_at: FieldValue.serverTimestamp(),
          },
        });
      }

      // 8. Validate & prepare atomic points deduction (Staff orders do NOT redeem or earn points)
      const afterDiscount = Math.max(0, subtotal - (activeStaff ? staffDiscount : voucherDiscount));
      const customerPoints =
        customerSnap && customerSnap.exists ? Number(customerSnap.data()?.points ?? 0) : null;
      const availPoints = Math.max(
        0,
        customerPoints !== null && Number.isFinite(customerPoints)
          ? customerPoints
          : Number(uData.points_balance || 0)
      );
      const maxPoints = activeStaff ? 0 : Math.min(availPoints, Math.floor(afterDiscount * MAX_POINTS_RATIO));
      const pointsToDeduct = activeStaff ? 0 : Math.min(rawPointsUsed, maxPoints);
      const total = Math.max(0, afterDiscount - pointsToDeduct) + shippingFee;

      finalSubtotal = subtotal;
      finalVoucherDiscount = voucherDiscount;
      finalStaffDiscount = staffDiscount;
      finalIsStaffOrder = Boolean(activeStaff);
      finalPointsUsed = pointsToDeduct;
      finalTotal = total;

      // 9. All writes executed atomically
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

      if (pointsToDeduct > 0) {
        const nextBalance = Math.max(0, availPoints - pointsToDeduct);
        tx.set(
          userRef,
          {
            points_balance: nextBalance,
            updated_at: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        if (customerRef && customerSnap && customerSnap.exists) {
          tx.update(customerRef, {
            points: nextBalance,
            last_active: FieldValue.serverTimestamp(),
          });
        }
        tx.set(db.collection("loyalty_transactions").doc(), {
          customer_id: linkedPhone || decoded.uid,
          customer_name: customerName,
          customer_phone: linkedPhone || customerPhone,
          uid: decoded.uid,
          type: "merch_redeem",
          order_code: orderCode,
          table_name: `Mer Online #${orderCode}`,
          bill_total: subtotal,
          net_paid: Math.max(0, total - shippingFee),
          points_used: pointsToDeduct,
          points_earned: 0,
          points_balance: nextBalance,
          created_at: FieldValue.serverTimestamp(),
        });
      }

      const isZeroTotalOrder = total === 0;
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
        payment_method: isZeroTotalOrder ? "zero_total_voucher" : "vietqr",
        status: isZeroTotalOrder ? "paid" : "pending_payment",
        ...(isZeroTotalOrder
          ? {
              payment_status: "paid",
              payment_ref: "zero_total_voucher",
              paid_amount: 0,
              paid_at: FieldValue.serverTimestamp(),
            }
          : {}),
        subtotal,
        voucher_code: lockedVoucherCode,
        voucher_discount: voucherDiscount,
        is_staff_order: Boolean(activeStaff),
        staff_discount: staffDiscount,
        staff_name: activeStaff ? activeStaff.name : "",
        staff_role: activeStaff ? activeStaff.roleLabel : "",
        shipping_fee: shippingFee,
        points_used: pointsToDeduct,
        points_deducted: pointsToDeduct > 0,
        points_refunded: false,
        points_awarded: isZeroTotalOrder,
        points_earned: 0,
        total,
        stock_reserved: true,
        stock_refunded: false,
        idempotency_key: cleanIdemKey || null,
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });

      if (idemRef) {
        tx.set(idemRef, {
          uid: decoded.uid,
          order_id: orderRef.id,
          order_code: orderCode,
          transfer_memo: transferMemo,
          subtotal,
          voucher_discount: voucherDiscount,
          points_used: pointsToDeduct,
          total,
          created_at: FieldValue.serverTimestamp(),
        });
      }
    });

    if (replayedOrder) {
      return NextResponse.json({
        ok: true,
        idempotentReplay: true,
        ...(replayedOrder as Record<string, unknown>),
      });
    }

    if (lowStockAlerts.length > 0) {
      await sendTelegramAlert(
        `📦 <b>Cảnh báo sắp hết hàng Mer</b> (sau đơn #${escapeTelegramHtml(orderCode)}):\n` +
          lowStockAlerts.map((x) => `• ${escapeTelegramHtml(x)}`).join("\n")
      );
    }

    return NextResponse.json({
      ok: true,
      id: orderRef.id,
      orderCode,
      transferMemo,
      subtotal: finalSubtotal,
      voucherDiscount: finalVoucherDiscount,
      staffDiscount: finalStaffDiscount,
      isStaffOrder: finalIsStaffOrder,
      pointsUsed: finalPointsUsed,
      total: finalTotal,
    });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status || 500;
    const message = err instanceof Error ? err.message : "Không thể tạo đơn hàng lúc này.";
    return NextResponse.json({ error: message }, { status });
  }
}
