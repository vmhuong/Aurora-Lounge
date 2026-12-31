export function normTextKey(val: unknown): string {
  return String(val || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function buildOptionMap(dish: Record<string, unknown> | undefined) {
  const optionMap = new Map<
    string,
    { label: string; label_en: string; group: string; price: number }
  >();
  if (!dish) return optionMap;

  const registerOpt = (groupName: string, entry: Record<string, unknown>) => {
    const rawLabel = String(entry?.label || entry?.name || "").trim();
    const key = normTextKey(rawLabel);
    if (!key) return;
    optionMap.set(key, {
      label: rawLabel.slice(0, 120),
      label_en: String(entry?.label_en || entry?.name_en || rawLabel).slice(0, 120),
      group: groupName.slice(0, 80),
      price: Math.max(0, Number(entry?.price ?? entry?.extra_price ?? 0) || 0),
    });
  };

  if (Array.isArray(dish.options)) {
    for (const entry of dish.options as Array<Record<string, unknown>>) {
      if (!entry) continue;
      const gName = String(entry.name || entry.group || "");
      if (Array.isArray(entry.values)) {
        for (const v of entry.values as Array<Record<string, unknown>>) registerOpt(gName, v);
      } else if (Array.isArray(entry.items)) {
        for (const v of entry.items as Array<Record<string, unknown>>) registerOpt(gName, v);
      } else {
        registerOpt(gName, entry);
      }
    }
  }
  if (Array.isArray(dish.option_groups)) {
    for (const g of dish.option_groups as Array<Record<string, unknown>>) {
      if (!Array.isArray(g?.values)) continue;
      const gName = String(g.name || "");
      for (const v of g.values as Array<Record<string, unknown>>) registerOpt(gName, v);
    }
  }
  return optionMap;
}

export type QrOptionValidationResult =
  | {
      ok: true;
      optionsPrice: number;
      safeSelectedOptions: Array<Record<string, unknown>>;
      safeComboSelection: Array<Record<string, unknown>>;
      serverOptionsSummary: string;
      serverOptionsSummaryEn: string;
      serverComboSummary: string;
    }
  | { ok: false; status: number; error: string };

/**
 * Validates guest QR item options and combo selections strictly against Firestore `dish`
 * (and `dishMap` for combo child options). Enforces per-group `min`/`max` counts on
 * `combo_groups`, rejects unknown/over-capacity selections, and preserves valid 0đ child options.
 */
export function validateAndComputeOptionExtraFromDish(
  dish: Record<string, unknown>,
  rawSelectedOptions: unknown,
  rawComboSelection: unknown,
  dishMap: Map<string, Record<string, unknown>> = new Map()
): QrOptionValidationResult {
  let optionsPrice = 0;
  const safeSelectedOptions: Array<Record<string, unknown>> = [];
  const safeComboSelection: Array<Record<string, unknown>> = [];

  const optionMap = buildOptionMap(dish);

  if (Array.isArray(rawSelectedOptions)) {
    for (const opt of rawSelectedOptions.slice(0, 30)) {
      if (!opt || typeof opt !== "object") continue;
      const o = opt as Record<string, unknown>;
      const rawLabel = String(o.label || o.name || o.item_name || "").trim();
      if (!rawLabel) continue;
      const key = normTextKey(rawLabel);
      const matched = optionMap.get(key);
      if (!matched) {
        return {
          ok: false,
          status: 400,
          error: `Tùy chọn "${rawLabel}" không hợp lệ cho món "${String(dish.name || "")}".`,
        };
      }
      optionsPrice += matched.price;
      safeSelectedOptions.push({
        group: matched.group || String(o.group || o.group_name || "").slice(0, 80),
        label: matched.label,
        label_en: matched.label_en,
        price: matched.price,
      });
    }
  }

  // Build ordered combo groups with min/max capacity & allowed items
  type ComboItemRec = { dish_id: string; name: string; group: string; extra: number };
  type ComboGroupRec = {
    title: string;
    titleNorm: string;
    min: number;
    max: number;
    count: number;
    byId: Map<string, ComboItemRec>;
    byName: Map<string, ComboItemRec>;
  };

  const comboGroups: ComboGroupRec[] = [];
  const isComboWithGroups =
    Boolean(dish.is_combo) && Array.isArray(dish.combo_groups) && dish.combo_groups.length > 0;

  if (Array.isArray(dish.combo_groups)) {
    for (const g of dish.combo_groups as Array<Record<string, unknown>>) {
      if (!g || !Array.isArray(g.items)) continue;
      const gTitle = String(g.group_title || g.name || "").trim().slice(0, 80);
      const rawMin = g.min ?? g.min_select;
      const min = rawMin !== undefined && rawMin !== null && rawMin !== ""
        ? Math.max(0, Math.floor(Number(rawMin) || 0))
        : 1;
      const rawMax = g.max ?? g.max_select;
      const max = Math.max(
        min,
        rawMax !== undefined && rawMax !== null && rawMax !== ""
          ? Math.max(1, Math.floor(Number(rawMax) || 1))
          : 1
      );
      const byId = new Map<string, ComboItemRec>();
      const byName = new Map<string, ComboItemRec>();
      for (const ci of g.items as Array<Record<string, unknown>>) {
        const name = String(ci?.name || ci?.label || ci?.dish_name || "").trim();
        const cid = String(ci?.dish_id || ci?.id || "").trim();
        const extra = Math.max(
          0,
          Number(ci?.extra ?? ci?.extra_price ?? ci?.surcharge ?? ci?.price_delta ?? 0) || 0
        );
        const rec: ComboItemRec = {
          dish_id: cid.slice(0, 80),
          name: name.slice(0, 120),
          group: gTitle,
          extra,
        };
        if (cid) byId.set(cid, rec);
        if (name) byName.set(normTextKey(name), rec);
      }
      comboGroups.push({
        title: gTitle,
        titleNorm: normTextKey(gTitle),
        min,
        max,
        count: 0,
        byId,
        byName,
      });
    }
  }

  const submittedCombo = Array.isArray(rawComboSelection) ? rawComboSelection : [];
  if (isComboWithGroups && comboGroups.length > 0) {
    const totalMax = comboGroups.reduce((acc, g) => acc + g.max, 0);
    if (submittedCombo.length > totalMax) {
      return {
        ok: false,
        status: 400,
        error: `Combo "${String(dish.name || "")}" chỉ cho phép chọn tối đa ${totalMax} món thành phần.`,
      };
    }
  }

  const comboSummaryLines: string[] = [];
  for (const cs of submittedCombo.slice(0, 30)) {
    if (!cs || typeof cs !== "object") continue;
    const c = cs as Record<string, unknown>;
    const rawId = String(c.dish_id || c.id || "").trim();
    const rawName = String(c.name || c.dish_name || c.label || "").trim();
    const rawGroup = normTextKey(c.group_title || c.group || "");

    let matchedGroup: ComboGroupRec | null = null;
    let matchedItem: ComboItemRec | null = null;

    if (comboGroups.length > 0) {
      // 1. Prefer declared group if supplied
      if (rawGroup) {
        const declared = comboGroups.find((g) => g.titleNorm === rawGroup);
        if (declared) {
          const hit =
            (rawId && declared.byId.get(rawId)) ||
            (rawName && declared.byName.get(normTextKey(rawName))) ||
            null;
          if (hit) {
            if (declared.count >= declared.max) {
              return {
                ok: false,
                status: 400,
                error: `Nhóm "${declared.title}" trong combo "${String(dish.name || "")}" chỉ cho phép chọn tối đa ${declared.max} món.`,
              };
            }
            matchedGroup = declared;
            matchedItem = hit;
          }
        }
      }

      // 2. Fallback: find first group containing item with remaining capacity
      if (!matchedItem) {
        let foundAnyGroup: ComboGroupRec | null = null;
        for (const g of comboGroups) {
          const hit =
            (rawId && g.byId.get(rawId)) ||
            (rawName && g.byName.get(normTextKey(rawName))) ||
            null;
          if (hit) {
            if (!foundAnyGroup) foundAnyGroup = g;
            if (g.count < g.max) {
              matchedGroup = g;
              matchedItem = hit;
              break;
            }
          }
        }
        if (!matchedItem && foundAnyGroup) {
          return {
            ok: false,
            status: 400,
            error: `Nhóm "${foundAnyGroup.title}" trong combo "${String(dish.name || "")}" chỉ cho phép chọn tối đa ${foundAnyGroup.max} món.`,
          };
        }
      }
    }

    if (!matchedItem || !matchedGroup) {
      return {
        ok: false,
        status: 400,
        error: `Món thành phần "${rawName || rawId}" không thuộc combo "${String(dish.name || "")}".`,
      };
    }

    matchedGroup.count += 1;

    // Validate & preserve 0đ child dish options (e.g., ít đá, không hành)
    const safeChildOptions: Array<{ group_name: string; item_name: string; price: number }> = [];
    const childOptLabels: string[] = [];
    if (Array.isArray(c.selected_options) && c.selected_options.length > 0) {
      const childDish = matchedItem.dish_id ? dishMap.get(matchedItem.dish_id) : undefined;
      const childOptMap = buildOptionMap(childDish);
      for (const co of c.selected_options.slice(0, 15)) {
        if (!co || typeof co !== "object") continue;
        const coObj = co as Record<string, unknown>;
        const coLabel = String(coObj.item_name || coObj.label || coObj.name || "").trim();
        if (!coLabel) continue;
        const matchedCo = childOptMap.get(normTextKey(coLabel));
        if (!matchedCo || matchedCo.price > 0) {
          return {
            ok: false,
            status: 400,
            error: `Tùy chọn "${coLabel}" của món "${matchedItem.name}" trong combo không hợp lệ.`,
          };
        }
        safeChildOptions.push({
          group_name: matchedCo.group || String(coObj.group_name || coObj.group || "").slice(0, 80),
          item_name: matchedCo.label,
          price: 0,
        });
        childOptLabels.push(matchedCo.label);
      }
    }

    optionsPrice += matchedItem.extra;
    const childOptSummary = childOptLabels.join(", ").slice(0, 200);
    safeComboSelection.push({
      group: matchedItem.group,
      group_title: matchedItem.group,
      dish_id: matchedItem.dish_id,
      name: matchedItem.name,
      extra_price: matchedItem.extra,
      ...(safeChildOptions.length > 0
        ? {
            options_summary: childOptSummary,
            selected_options: safeChildOptions,
          }
        : {}),
    });

    const optSuffix = childOptSummary ? ` (${childOptSummary})` : "";
    const extraSuffix =
      matchedItem.extra > 0 ? ` (+${matchedItem.extra.toLocaleString("vi-VN")}đ)` : "";
    comboSummaryLines.push(`${matchedItem.name}${optSuffix}${extraSuffix}`);
  }

  // Enforce group minimums (prevents omitting required combo groups)
  if (isComboWithGroups && comboGroups.length > 0) {
    for (const g of comboGroups) {
      if (g.count < g.min) {
        return {
          ok: false,
          status: 400,
          error: `Vui lòng chọn tối thiểu ${g.min} món cho nhóm "${g.title}" trong combo "${String(dish.name || "")}".`,
        };
      }
    }
  }

  const optSummary = safeSelectedOptions
    .map((o) =>
      Number(o.price) > 0
        ? `${o.label} (+${Number(o.price).toLocaleString("vi-VN")}đ)`
        : String(o.label)
    )
    .join(", ")
    .slice(0, 300);
  const optSummaryEn = safeSelectedOptions
    .map((o) =>
      Number(o.price) > 0
        ? `${o.label_en} (+${Number(o.price).toLocaleString("vi-VN")}đ)`
        : String(o.label_en)
    )
    .join(", ")
    .slice(0, 300);
  const comboSummary = comboSummaryLines.join("\n").slice(0, 400);

  return {
    ok: true,
    optionsPrice,
    safeSelectedOptions,
    safeComboSelection,
    serverOptionsSummary: optSummary,
    serverOptionsSummaryEn: optSummaryEn,
    serverComboSummary: comboSummary,
  };
}
