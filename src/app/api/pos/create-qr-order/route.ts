import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { getClientIp, getRateLimiter } from "@/lib/redis";
import { normalizePosTableCode, verifyTableQrToken } from "@/lib/table-secrets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_ORIGINS = new Set([
  "https://qr-ordering-system-1b7d4.web.app",
  "https://qr-ordering-system-1b7d4.firebaseapp.com",
  "https://aurora-lounge.vercel.app",
]);

function corsHeaders(origin: string | null): Record<string, string> {
  const isLocal = Boolean(
    origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  );
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
  if (origin && (ALLOWED_ORIGINS.has(origin) || isLocal)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function getSafeMillis(val: unknown): number {
  if (!val) return 0;
  if (typeof (val as { toMillis?: () => number }).toMillis === "function") {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof (val as { seconds?: number }).seconds === "number") {
    return (val as { seconds: number }).seconds * 1000;
  }
  if (typeof val === "number") return val;
  if (typeof val === "string") {
    const p = Date.parse(val);
    return Number.isNaN(p) ? 0 : p;
  }
  return 0;
}

function computeOptionExtraFromDish(
  dish: Record<string, unknown>,
  rawSelectedOptions: unknown,
  rawComboSelection: unknown
): { optionsPrice: number; safeSelectedOptions: Array<Record<string, unknown>>; safeComboSelection: Array<Record<string, unknown>> } {
  let optionsPrice = 0;
  const safeSelectedOptions: Array<Record<string, unknown>> = [];
  const safeComboSelection: Array<Record<string, unknown>> = [];

  // Map authoritative option prices from dish.options (supports array of groups or flat options)
  const optionPriceMap = new Map<string, number>();
  if (Array.isArray(dish.options)) {
    for (const entry of dish.options as Array<Record<string, unknown>>) {
      if (!entry) continue;
      if (Array.isArray(entry.values)) {
        for (const v of entry.values as Array<Record<string, unknown>>) {
          const label = String(v?.label || v?.name || "").trim().toLowerCase();
          if (label) {
            optionPriceMap.set(label, Math.max(0, Number(v?.price ?? v?.extra_price ?? 0) || 0));
          }
        }
      } else {
        const label = String(entry.label || entry.name || "").trim().toLowerCase();
        if (label) {
          optionPriceMap.set(label, Math.max(0, Number(entry.price ?? entry.extra_price ?? 0) || 0));
        }
      }
    }
  }
  if (Array.isArray(dish.option_groups)) {
    for (const g of dish.option_groups as Array<Record<string, unknown>>) {
      if (!Array.isArray(g?.values)) continue;
      for (const v of g.values as Array<Record<string, unknown>>) {
        const label = String(v?.label || v?.name || "").trim().toLowerCase();
        if (label) {
          optionPriceMap.set(label, Math.max(0, Number(v?.price ?? v?.extra_price ?? 0) || 0));
        }
      }
    }
  }
  if (Array.isArray(dish.combo_groups)) {
    for (const g of dish.combo_groups as Array<Record<string, unknown>>) {
      if (!Array.isArray(g?.items)) continue;
      for (const ci of g.items as Array<Record<string, unknown>>) {
        const label = String(ci?.name || ci?.label || ci?.dish_name || "").trim().toLowerCase();
        if (label) {
          optionPriceMap.set(
            label,
            Math.max(0, Number(ci?.extra_price ?? ci?.surcharge ?? ci?.price_delta ?? 0) || 0)
          );
        }
      }
    }
  }

  if (Array.isArray(rawSelectedOptions)) {
    for (const opt of rawSelectedOptions.slice(0, 30)) {
      if (!opt || typeof opt !== "object") continue;
      const o = opt as Record<string, unknown>;
      const label = String(o.label || o.name || "").trim();
      const key = label.toLowerCase();
      const authPrice = optionPriceMap.has(key) ? optionPriceMap.get(key)! : 0;
      optionsPrice += authPrice;
      safeSelectedOptions.push({
        group: String(o.group || "").slice(0, 80),
        label: label.slice(0, 120),
        label_en: String(o.label_en || "").slice(0, 120),
        price: authPrice,
      });
    }
  }

  if (Array.isArray(rawComboSelection)) {
    for (const cs of rawComboSelection.slice(0, 30)) {
      if (!cs || typeof cs !== "object") continue;
      const c = cs as Record<string, unknown>;
      const name = String(c.name || c.dish_name || c.label || "").trim();
      const key = name.toLowerCase();
      const authExtra = optionPriceMap.has(key) ? optionPriceMap.get(key)! : 0;
      optionsPrice += authExtra;
      safeComboSelection.push({
        group: String(c.group || "").slice(0, 80),
        dish_id: String(c.dish_id || c.id || "").slice(0, 80),
        name: name.slice(0, 120),
        extra_price: authExtra,
      });
    }
  }

  return { optionsPrice, safeSelectedOptions, safeComboSelection };
}

export async function OPTIONS(req: Request) {
  return new NextResponse(null, {
    status: 204,
    headers: corsHeaders(req.headers.get("origin")),
  });
}

/**
 * POST /api/pos/create-qr-order
 * Server-authoritative guest QR order creation.
 * Validates QR token against `table_secrets`, recomputes EVERY dish/option/combo price
 * and VAT rate directly from Firestore `dishes`, and commits order + order_items + table atomically.
 */
export async function POST(req: Request) {
  const headers = corsHeaders(req.headers.get("origin"));
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const cleanTable = normalizePosTableCode(body.tableId);
    const token = String(body.token || body.qrToken || "").trim();
    const rawItems = Array.isArray(body.items) ? body.items : [];
    const sessionId = String(body.sessionId || "").trim().slice(0, 80);

    if (!cleanTable) {
      return NextResponse.json({ error: "Mã bàn không hợp lệ." }, { status: 400, headers });
    }
    if (rawItems.length === 0 || rawItems.length > 50) {
      return NextResponse.json({ error: "Giỏ hàng không hợp lệ." }, { status: 400, headers });
    }

    const rl = getRateLimiter("pos-create-qr-order", 15, "5 m");
    if (rl) {
      const { success } = await rl.limit(`${getClientIp(req)}:${cleanTable}`);
      if (!success) {
        return NextResponse.json(
          { error: "Bạn gửi đơn quá nhanh. Vui lòng đợi vài giây rồi thử lại." },
          { status: 429, headers }
        );
      }
    }

    const { adminDb: db } = await getAdminServices();

    // 1. Fail-closed QR token validation
    const tokenOk = await verifyTableQrToken(db, cleanTable, token);
    if (!tokenOk) {
      return NextResponse.json(
        { error: "Phiên QR bàn không hợp lệ. Vui lòng quét lại mã QR trên bàn." },
        { status: 403, headers }
      );
    }

    const tableRef = db.collection("tables").doc(cleanTable);
    const tableSnap = await tableRef.get();
    if (!tableSnap.exists) {
      return NextResponse.json({ error: "Không tìm thấy bàn." }, { status: 404, headers });
    }

    // 2. Load authoritative dishes + combo child dishes from Firestore (reject unknown parent dish IDs!)
    const idSet = new Set<string>();
    for (const raw of rawItems) {
      if (!raw || typeof raw !== "object") continue;
      const it = raw as Record<string, unknown>;
      const parentId = String(it.dish_id || it.id || "").trim();
      if (parentId) idSet.add(parentId);
      if (Array.isArray(it.combo_selection)) {
        for (const cs of it.combo_selection.slice(0, 30)) {
          if (!cs || typeof cs !== "object") continue;
          const cObj = cs as Record<string, unknown>;
          const childId = String(cObj.dish_id || cObj.id || "").trim();
          if (childId) idSet.add(childId);
        }
      }
    }
    const uniqueDishIds = Array.from(idSet);
    if (uniqueDishIds.length === 0) {
      return NextResponse.json({ error: "Danh sách món không hợp lệ." }, { status: 400, headers });
    }

    const dishSnaps = await Promise.all(
      uniqueDishIds.map((id) => db.collection("dishes").doc(id).get())
    );
    const dishMap = new Map<string, Record<string, unknown>>();
    dishSnaps.forEach((s) => {
      if (s.exists) dishMap.set(s.id, { id: s.id, ...(s.data() || {}) });
    });
    // Also fetch any child dish IDs referenced inside combo_groups when client omits dish_id
    const missingGroupChildIds = new Set<string>();
    for (const dbD of dishMap.values()) {
      if (Array.isArray(dbD.combo_groups)) {
        for (const g of dbD.combo_groups) {
          const gItems = g && typeof g === "object" && Array.isArray((g as Record<string, unknown>).items)
            ? ((g as Record<string, unknown>).items as unknown[])
            : [];
          for (const gi of gItems) {
            if (!gi || typeof gi !== "object") continue;
            const cid = String((gi as Record<string, unknown>).dish_id || (gi as Record<string, unknown>).id || "").trim();
            if (cid && !dishMap.has(cid)) missingGroupChildIds.add(cid);
          }
        }
      }
    }
    if (missingGroupChildIds.size > 0) {
      const extraSnaps = await Promise.all(
        Array.from(missingGroupChildIds).map((id) => db.collection("dishes").doc(id).get())
      );
      extraSnaps.forEach((s) => {
        if (s.exists) dishMap.set(s.id, { id: s.id, ...(s.data() || {}) });
      });
    }

    const nowMs = Date.now();
    const cleanItems: Array<Record<string, unknown>> = [];
    let calculatedTotal = 0;

    for (const raw of rawItems) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw as Record<string, unknown>;
      const dishId = String(item.dish_id || item.id || "").trim();
      const dbDish = dishMap.get(dishId);
      if (!dbDish) {
        return NextResponse.json(
          { error: `Món "${String(item.dish_name || item.name || dishId)}" không tồn tại trong thực đơn.` },
          { status: 400, headers }
        );
      }

      const lockedMs = getSafeMillis(dbDish.locked_until || dbDish.lockedUntil);
      const isLocked =
        lockedMs > 0
          ? lockedMs > nowMs
          : dbDish.is_available === false || dbDish.isLocked === true;
      if (isLocked) {
        return NextResponse.json(
          {
            error: `Món "${String(dbDish.name || "này")}" hiện đã hết hàng hoặc tạm ngưng phục vụ, vui lòng chọn món khác!`,
          },
          { status: 409, headers }
        );
      }

      const basePrice = Math.max(0, Math.round(Number(dbDish.price) || 0));
      const { optionsPrice, safeSelectedOptions, safeComboSelection } =
        computeOptionExtraFromDish(dbDish, item.selected_options, item.combo_selection);
      const unitPrice = basePrice + optionsPrice;
      const qty = Math.max(1, Math.min(50, Math.floor(Number(item.quantity) || 1)));
      const isComboItem = Boolean(dbDish.is_combo || item.is_combo);
      let vatRate = Number(dbDish.vat_rate) === 10 ? 10 : 8;
      if (isComboItem && vatRate !== 10 && safeComboSelection.length > 0) {
        const nameToGroupChildId = new Map<string, string>();
        if (Array.isArray(dbDish.combo_groups)) {
          for (const g of dbDish.combo_groups) {
            const gItems = g && typeof g === "object" && Array.isArray((g as Record<string, unknown>).items)
              ? ((g as Record<string, unknown>).items as unknown[])
              : [];
            for (const gi of gItems) {
              if (!gi || typeof gi !== "object") continue;
              const rec = gi as Record<string, unknown>;
              const nm = String(rec.name || rec.dish_name || "").trim().toLowerCase();
              const cid = String(rec.dish_id || rec.id || "").trim();
              if (nm && cid) nameToGroupChildId.set(nm, cid);
            }
          }
        }
        const hasAlcoholChild = safeComboSelection.some((cs) => {
          const cid = String(cs.dish_id || "").trim() || nameToGroupChildId.get(String(cs.name || "").trim().toLowerCase()) || "";
          if (!cid) return false;
          const childDish = dishMap.get(cid);
          return Boolean(childDish && Number(childDish.vat_rate) === 10);
        });
        if (hasAlcoholChild) vatRate = 10;
      }

      calculatedTotal += unitPrice * qty;
      cleanItems.push({
        dish_id: dishId,
        dish_name: String(dbDish.name || item.dish_name || item.name || "Món ăn").slice(0, 160),
        dish_name_en: String(dbDish.name_en || item.dish_name_en || item.name_en || "").slice(0, 160),
        price: unitPrice,
        base_price: basePrice,
        options_price: optionsPrice,
        vat_rate: vatRate,
        options_summary: String(item.options_summary || "").trim().slice(0, 300),
        options_summary_en: String(item.options_summary_en || "").trim().slice(0, 300),
        selected_options: safeSelectedOptions,
        is_combo: isComboItem,
        combo_selection: safeComboSelection,
        combo_summary: String(item.combo_summary || "").trim().slice(0, 400),
        quantity: qty,
        note: String(item.note || "").trim().slice(0, 300),
      });
    }

    if (cleanItems.length === 0) {
      return NextResponse.json({ error: "Giỏ hàng trống." }, { status: 400, headers });
    }

    // 3. Atomic WriteBatch: orders + order_items + tables status
    const tData = tableSnap.data() || {};
    const activeSessionId =
      String(tData.current_session_id || "").trim() ||
      sessionId ||
      `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const orderRef = db.collection("orders").doc();
    const batch = db.batch();

    batch.set(orderRef, {
      table_id: cleanTable,
      session_id: activeSessionId,
      status: "pending",
      total_amount: calculatedTotal,
      items: cleanItems,
      source: "qr_web",
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    });

    for (const ci of cleanItems) {
      const oiRef = db.collection("order_items").doc();
      batch.set(oiRef, {
        order_id: orderRef.id,
        table_id: cleanTable,
        dish_id: ci.dish_id,
        dish_name: ci.dish_name,
        dish_name_en: ci.dish_name_en,
        price: ci.price,
        base_price: ci.base_price,
        options_price: ci.options_price,
        vat_rate: ci.vat_rate,
        options_summary: ci.options_summary,
        selected_options: ci.selected_options,
        quantity: ci.quantity,
        note: ci.note,
        status: "pending",
        created_at: FieldValue.serverTimestamp(),
      });
    }

    const tablePatch: Record<string, unknown> = {
      status: "dining",
      current_session_id: activeSessionId,
      updated_at: FieldValue.serverTimestamp(),
    };
    if (String(tData.status || "") !== "dining" || !tData.dining_started_at) {
      tablePatch.dining_started_at = FieldValue.serverTimestamp();
    }
    batch.set(tableRef, tablePatch, { merge: true });

    await batch.commit();

    return NextResponse.json(
      {
        ok: true,
        orderId: orderRef.id,
        sessionId: activeSessionId,
        totalAmount: calculatedTotal,
      },
      { headers }
    );
  } catch (err) {
    console.error("pos/create-qr-order error:", err);
    return NextResponse.json(
      { error: "Không thể gửi đơn gọi món lúc này. Vui lòng thử lại hoặc báo nhân viên." },
      { status: 500, headers }
    );
  }
}
