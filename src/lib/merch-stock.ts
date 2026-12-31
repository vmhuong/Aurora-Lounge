export function normVariantKey(s: unknown): string {
  return String(s || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export interface StockLineItem {
  variant: string;
  qty: number;
}

export type StockApplyResult =
  | { ok: true; patch: Record<string, unknown> }
  | { ok: false; status: number; error: string };

interface VariantOptionEntry {
  label?: unknown;
  name?: unknown;
  price?: unknown;
  stock?: unknown;
  [k: string]: unknown;
}

interface VariantComboEntry {
  key?: unknown;
  price?: unknown;
  stock?: unknown;
  [k: string]: unknown;
}

interface OptionGroupEntry {
  name?: unknown;
  values?: VariantOptionEntry[];
  [k: string]: unknown;
}

export function hasConfiguredVariants(pData: Record<string, unknown>): boolean {
  const combos = Array.isArray(pData.variant_combos) ? pData.variant_combos : [];
  if (combos.length > 0) return true;
  const groupsSnake = Array.isArray(pData.option_groups) ? pData.option_groups : [];
  const groupsCamel = Array.isArray(pData.optionGroups) ? pData.optionGroups : [];
  if (groupsSnake.length > 0 || groupsCamel.length > 0) return true;
  const optsSnake = Array.isArray(pData.variant_options) ? pData.variant_options : [];
  const optsCamel = Array.isArray(pData.variantOptions) ? pData.variantOptions : [];
  return optsSnake.length > 0 || optsCamel.length > 0;
}

/**
 * Validate and compute atomic stock patch across all supported product schemas:
 *   - base `stock`
 *   - `variant_combos` (array of { key, price, stock })
 *   - `option_groups` / `optionGroups` (array of { name, values: [{ label, price, stock }] })
 *   - `variant_options` / `variantOptions` (array of { label|name, price, stock })
 */
export function validateAndApplyStockDelta(
  pData: Record<string, unknown>,
  lines: StockLineItem[],
  mode: "deduct" | "refund",
  productName = "sản phẩm"
): StockApplyResult {
  const totalQty = lines.reduce((sum, l) => sum + Math.max(0, Number(l.qty) || 0), 0);
  if (totalQty <= 0) {
    return { ok: true, patch: {} };
  }

  const baseStock = Math.max(0, Number(pData.stock ?? 0));
  if (mode === "deduct" && baseStock < totalQty) {
    return {
      ok: false,
      status: 409,
      error: `"${productName}" không đủ tồn kho (còn ${baseStock}).`,
    };
  }

  const combosRaw = Array.isArray(pData.variant_combos)
    ? (pData.variant_combos.map((c) => ({ ...(c as VariantComboEntry) })) as VariantComboEntry[])
    : null;

  const groupsKey = Array.isArray(pData.option_groups)
    ? "option_groups"
    : Array.isArray(pData.optionGroups)
    ? "optionGroups"
    : null;
  const groupsRaw = groupsKey
    ? (pData[groupsKey] as OptionGroupEntry[]).map((g) => ({
        ...g,
        values: Array.isArray(g.values)
          ? g.values.map((v) => ({ ...(v as VariantOptionEntry) }))
          : [],
      }))
    : null;

  const optsKey = Array.isArray(pData.variant_options)
    ? "variant_options"
    : Array.isArray(pData.variantOptions)
    ? "variantOptions"
    : null;
  const optsRaw = optsKey
    ? (pData[optsKey] as VariantOptionEntry[]).map((o) => ({ ...o }))
    : null;

  const configured = hasConfiguredVariants(pData);
  let combosDirty = false;
  let groupsDirty = false;
  let optsDirty = false;

  for (const line of lines) {
    const qty = Math.max(0, Number(line.qty) || 0);
    if (qty <= 0) continue;
    const rawVariant = String(line.variant || "").trim();
    const vNorm = normVariantKey(rawVariant);

    if (mode === "deduct" && configured) {
      if (!vNorm || vNorm === "tiêu chuẩn" || vNorm === "tieu chuan") {
        return {
          ok: false,
          status: 400,
          error: `Vui lòng chọn phân loại hợp lệ cho "${productName}".`,
        };
      }
    }

    let matchedAny = false;
    const hasCombos = Boolean(combosRaw && combosRaw.length > 0);

    // 1. Check variant_combos exact key match (strict: when combos exist, MUST match an exact combo!)
    if (hasCombos && combosRaw && vNorm) {
      const idx = combosRaw.findIndex((c) => normVariantKey(c.key) === vNorm);
      if (idx >= 0) {
        matchedAny = true;
        const curr = Number(combosRaw[idx].stock);
        if (Number.isFinite(curr)) {
          if (mode === "deduct" && curr < qty) {
            return {
              ok: false,
              status: 409,
              error: `"${productName}" (${rawVariant}) không đủ tồn kho (còn ${curr}).`,
            };
          }
          combosRaw[idx].stock = mode === "deduct" ? curr - qty : curr + qty;
          combosDirty = true;
        }
      } else if (mode === "deduct") {
        return {
          ok: false,
          status: 400,
          error: `Tổ hợp phân loại "${rawVariant}" của "${productName}" không hợp lệ.`,
        };
      }
    }

    // 2. Check option_groups / optionGroups (parts joined by " · ")
    //    When no variant_combos exist and multiple groups are configured, require ALL groups to match!
    if (!hasCombos && groupsRaw && groupsRaw.length > 0 && vNorm) {
      const parts = rawVariant
        .split("·")
        .map((p) => normVariantKey(p))
        .filter(Boolean);
      let groupMatches = 0;
      for (const g of groupsRaw) {
        if (!Array.isArray(g.values)) continue;
        const vIdx = g.values.findIndex((val) => {
          const lv = normVariantKey(val.label ?? val.name);
          return lv && (parts.includes(lv) || lv === vNorm);
        });
        if (vIdx >= 0) {
          groupMatches++;
          matchedAny = true;
          const curr = Number(g.values[vIdx].stock);
          if (Number.isFinite(curr)) {
            if (mode === "deduct" && curr < qty) {
              return {
                ok: false,
                status: 409,
                error: `"${productName}" (${String(g.values[vIdx].label || rawVariant)}) không đủ tồn kho (còn ${curr}).`,
              };
            }
            g.values[vIdx].stock = mode === "deduct" ? curr - qty : curr + qty;
            groupsDirty = true;
          }
        }
      }
      if (mode === "deduct" && groupsRaw.length >= 2 && groupMatches < groupsRaw.length) {
        return {
          ok: false,
          status: 400,
          error: `Vui lòng chọn đầy đủ tất cả nhóm phân loại cho "${productName}".`,
        };
      }
    }

    // 3. Check variant_options / variantOptions
    if (!hasCombos && optsRaw && optsRaw.length > 0 && vNorm) {
      const idx = optsRaw.findIndex(
        (o) => normVariantKey(o.label ?? o.name) === vNorm
      );
      if (idx >= 0) {
        matchedAny = true;
        const curr = Number(optsRaw[idx].stock);
        if (Number.isFinite(curr)) {
          if (mode === "deduct" && curr < qty) {
            return {
              ok: false,
              status: 409,
              error: `"${productName}" (${rawVariant}) không đủ tồn kho (còn ${curr}).`,
            };
          }
          optsRaw[idx].stock = mode === "deduct" ? curr - qty : curr + qty;
          optsDirty = true;
        }
      }
    }

    if (mode === "deduct" && configured && !matchedAny) {
      return {
        ok: false,
        status: 400,
        error: `Phân loại "${rawVariant}" của "${productName}" không tồn tại.`,
      };
    }
  }

  const patch: Record<string, unknown> = {
    stock: mode === "deduct" ? baseStock - totalQty : baseStock + totalQty,
  };
  if (combosDirty && combosRaw) patch.variant_combos = combosRaw;
  if (groupsDirty && groupsKey && groupsRaw) patch[groupsKey] = groupsRaw;
  if (optsDirty && optsKey && optsRaw) patch[optsKey] = optsRaw;

  return { ok: true, patch };
}
