import { cache } from "react";
import {
  collection,
  getDocs,
  query,
  where,
} from "firebase/firestore";
import { db } from "./firebase";
import { inferEventZoneKey } from "./format";
import type {
  MerchProduct,
  ProductOptionGroup,
  ProductReview,
  StoreEvent,
  StoreStory,
  VariantOption,
} from "./types";

function toIsoDate(val: unknown): string {
  if (!val) return "";
  if (typeof val === "string") return val;
  if (typeof val === "object" && val !== null && "toDate" in val) {
    const d = (val as { toDate: () => Date }).toDate();
    return d.toLocaleDateString("vi-VN");
  }
  return "";
}

export const fetchMerchProducts = cache(async (): Promise<MerchProduct[]> => {
  if (!db) return [];
  try {
    const [snap, revSnap, salesSnap] = await Promise.all([
      getDocs(collection(db, "merch_products")),
      getDocs(query(collection(db, "merch_reviews"), where("approved", "==", true))).catch(
        () => null
      ),
      getDocs(query(collection(db, "merch_sales"), where("active", "==", true))).catch(
        () => null
      ),
    ]);

    // Build active sale lookup map: product_id -> variant -> { salePrice, origPrice, percent, campaignName }
    const todayStr = new Date().toISOString().slice(0, 10);
    const salesByProduct: Record<
      string,
      Record<string, { salePrice: number; origPrice: number; percent?: number; campaignName?: string }>
    > = {};
    if (salesSnap) {
      salesSnap.docs.forEach((sd) => {
        const s = sd.data();
        const start = String(s.start_date || "");
        const end = String(s.end_date || "");
        if (start && todayStr < start) return;
        if (end && todayStr > end) return;
        const pct = s.mode === "percent" ? Number(s.percent) || 0 : 0;
        const list = Array.isArray(s.items) ? s.items : [];
        list.forEach((it: Record<string, unknown>) => {
          const pid = String(it.product_id || "");
          const vLabel = String(it.variant || "Tiêu chuẩn");
          const orig = Number(it.orig_price) || 0;
          const sp = Number(it.sale_price) || 0;
          if (!pid || sp <= 0) return;
          if (!salesByProduct[pid]) salesByProduct[pid] = {};
          const existing = salesByProduct[pid][vLabel];
          if (!existing || sp < existing.salePrice) {
            salesByProduct[pid][vLabel] = {
              salePrice: sp,
              origPrice: orig > 0 ? orig : sp,
              percent: pct > 0 ? pct : orig > sp ? Math.round(((orig - sp) / orig) * 100) : undefined,
              campaignName: String(s.name || ""),
            };
          }
        });
      });
    }

    const reviewsByProduct: Record<string, ProductReview[]> = {};
    if (revSnap) {
      revSnap.docs.forEach((rd) => {
        const r = rd.data();
        const pid = String(r.product_id || "");
        if (!pid) return;
        if (!reviewsByProduct[pid]) reviewsByProduct[pid] = [];
        reviewsByProduct[pid].push({
          id: rd.id,
          name: String(r.user_name || r.name || "Khách hàng"),
          date: toIsoDate(r.created_at) || String(r.date || ""),
          stars: Number(r.rating) || 5,
          variant: String(r.variant || "Tiêu chuẩn"),
          text: String(r.comment || r.text || ""),
          edited: Number(r.edit_count || 0) > 0,
        });
      });
    }

    const items = snap.docs.map((docSnap) => {
      const d = docSnap.data();
      const specsRaw = Array.isArray(d.specs) ? d.specs : [];
      const specs: [string, string][] = specsRaw
        .map((row: unknown) => {
          if (Array.isArray(row) && row.length >= 2) {
            return [String(row[0]), String(row[1])] as [string, string];
          }
          if (row && typeof row === "object" && "label" in row && "value" in row) {
            const r = row as { label: string; value: string };
            return [String(r.label), String(r.value)] as [string, string];
          }
          return null;
        })
        .filter((x): x is [string, string] => Boolean(x));

      const basePrice = Number(d.price) || 0;
      const baseStock = Number(d.stock) || 0;
      const rawVarOpts = Array.isArray(d.variant_options)
        ? d.variant_options
        : Array.isArray(d.variantOptions)
        ? d.variantOptions
        : null;

      let variantOptions: VariantOption[] = [];
      if (rawVarOpts && rawVarOpts.length > 0) {
        variantOptions = rawVarOpts
          .map((vo: unknown) => {
            if (!vo || typeof vo !== "object") return null;
            const o = vo as { label?: unknown; price?: unknown; stock?: unknown };
            const label = String(o.label || "").trim();
            if (!label) return null;
            const opt: VariantOption = { label };
            if (o.price !== undefined && o.price !== null && o.price !== "" && Number(o.price) > 0) {
              opt.price = Number(o.price);
            } else {
              opt.price = basePrice;
            }
            if (o.stock !== undefined && o.stock !== null && o.stock !== "") {
              opt.stock = Number(o.stock);
            }
            return opt;
          })
          .filter((x): x is VariantOption => x !== null);
      }

      const variants =
        variantOptions.length > 0
          ? variantOptions.map((vo) => vo.label)
          : Array.isArray(d.variants) && d.variants.length
          ? d.variants.map(String)
          : ["Tiêu chuẩn"];

      if (variantOptions.length === 0) {
        variantOptions = variants.map((label) => ({ label, price: basePrice }));
      }

      // Parse multi-group variants (e.g. Màu sắc + Size) if configured in admin.html
      let optionGroups: ProductOptionGroup[] = [];
      const rawGroups = Array.isArray(d.option_groups)
        ? d.option_groups
        : Array.isArray(d.optionGroups)
        ? d.optionGroups
        : null;
      if (rawGroups && rawGroups.length > 0) {
        optionGroups = rawGroups
          .map((g: unknown) => {
            if (!g || typeof g !== "object") return null;
            const grp = g as { name?: unknown; values?: unknown };
            const gName = String(grp.name || "").trim();
            if (!gName || !Array.isArray(grp.values)) return null;
            const values: VariantOption[] = grp.values
              .map((v: unknown) => {
                if (typeof v === "string") {
                  return v.trim() ? { label: v.trim() } : null;
                }
                if (!v || typeof v !== "object") return null;
                const o = v as { label?: unknown; price?: unknown; stock?: unknown };
                const label = String(o.label || "").trim();
                if (!label) return null;
                const opt: VariantOption = { label };
                if (o.price !== undefined && o.price !== null && o.price !== "" && Number(o.price) > 0) {
                  opt.price = Number(o.price);
                }
                if (o.stock !== undefined && o.stock !== null && o.stock !== "") {
                  opt.stock = Number(o.stock);
                }
                return opt;
              })
              .filter((x): x is VariantOption => x !== null);
            return values.length > 0 ? { name: gName, values } : null;
          })
          .filter((x): x is ProductOptionGroup => x !== null);
      }

      // Parse exact combination price/stock matrix (e.g. "Kem ấm · Size M": { price, stock })
      const variantCombos: Record<string, { price?: number; stock?: number }> = {};
      if (Array.isArray(d.variant_combos)) {
        d.variant_combos.forEach((c: unknown) => {
          if (!c || typeof c !== "object") return;
          const row = c as { key?: unknown; price?: unknown; stock?: unknown };
          const k = String(row.key || "").trim();
          if (!k) return;
          const entry: { price?: number; stock?: number } = {};
          if (row.price !== undefined && row.price !== null && row.price !== "" && Number(row.price) > 0) {
            entry.price = Number(row.price);
          }
          if (row.stock !== undefined && row.stock !== null && row.stock !== "") {
            entry.stock = Number(row.stock);
          }
          variantCombos[k] = entry;
        });
      }

      const comboPrices = Object.values(variantCombos)
        .map((c) => c.price)
        .filter((p): p is number => typeof p === "number" && p > 0);
      const pricedOpts = variantOptions
        .map((v) => v.price)
        .filter((p): p is number => typeof p === "number" && p > 0);
      const allVariantPrices = [
        ...comboPrices,
        ...optionGroups.flatMap((g) =>
          g.values.map((v) => Number(v.price) || 0).filter((n) => n > 0)
        ),
        ...pricedOpts,
      ];
      const displayPrice =
        allVariantPrices.length > 0 ? Math.min(...allVariantPrices) : basePrice;
      const maxPrice =
        allVariantPrices.length > 0 ? Math.max(...allVariantPrices) : basePrice;

      const prodSales = salesByProduct[docSnap.id];
      const saleVals = prodSales ? Object.values(prodSales) : [];
      const minSalePrice =
        saleVals.length > 0 ? Math.min(...saleVals.map((sv) => sv.salePrice)) : undefined;
      const maxSalePercent =
        saleVals.length > 0
          ? Math.max(...saleVals.map((sv) => sv.percent || 0))
          : undefined;

      return {
        id: docSnap.id,
        slug: String(d.slug || docSnap.id),
        cat: (d.cat === "coffee" || d.cat === "cup" || d.cat === "apparel"
          ? d.cat
          : "coffee") as MerchProduct["cat"],
        catLabel: String(d.catLabel || "Merchandise"),
        num: String(d.num || "99"),
        name: String(d.name || "Sản phẩm"),
        price: displayPrice,
        maxPrice: maxPrice > displayPrice ? maxPrice : undefined,
        salePrice: minSalePrice && minSalePrice < displayPrice ? minSalePrice : (minSalePrice && saleVals.length > 0 ? minSalePrice : undefined),
        salePercent: maxSalePercent && maxSalePercent > 0 ? maxSalePercent : undefined,
        salePrices: prodSales,
        stock: baseStock,
        rating: (() => {
          const pRevs = reviewsByProduct[docSnap.id] || [];
          if (pRevs.length === 0) return 0;
          return (
            Math.round((pRevs.reduce((s, r) => s + r.stars, 0) / pRevs.length) * 10) / 10
          );
        })(),
        variants,
        variantOptions,
        optionGroups: optionGroups.length > 0 ? optionGroups : undefined,
        variantCombos: Object.keys(variantCombos).length > 0 ? variantCombos : undefined,
        img: String(d.img || ""),
        gallery:
          Array.isArray(d.gallery) && d.gallery.length
            ? d.gallery.map(String)
            : d.img
            ? [String(d.img)]
            : [],
        desc: String(d.desc || ""),
        story: String(d.story || d.desc || ""),
        specs,
        reviews: reviewsByProduct[docSnap.id] || [],
      };
    });

    items.sort((a, b) => a.num.localeCompare(b.num) || a.name.localeCompare(b.name, "vi"));
    return items;
  } catch (err) {
    console.warn("fetchMerchProducts error:", err);
    return [];
  }
});

export async function fetchMerchProductBySlug(
  slug: string
): Promise<MerchProduct | null> {
  if (!db) return null;
  try {
    const all = await fetchMerchProducts();
    const product = all.find(
      (p) =>
        p.slug === slug ||
        p.id === slug ||
        p.id === `prod-${slug}` ||
        (slug.startsWith("prod-") && p.slug === slug.slice(5))
    );
    if (!product) return null;

    const revSnap = await getDocs(
      query(
        collection(db, "merch_reviews"),
        where("product_id", "==", product.id),
        where("approved", "==", true)
      )
    );
    const reviews: ProductReview[] = revSnap.docs.map((rd) => {
      const r = rd.data();
      return {
        id: rd.id,
        name: String(r.user_name || r.name || "Khách hàng"),
        date: toIsoDate(r.created_at) || String(r.date || ""),
        stars: Number(r.rating) || 5,
        variant: String(r.variant || "Tiêu chuẩn"),
        text: String(r.comment || r.text || ""),
        edited: Number(r.edit_count || 0) > 0,
      };
    });

    const avgRating =
      reviews.length > 0
        ? Math.round(
            (reviews.reduce((s, r) => s + r.stars, 0) / reviews.length) * 10
          ) / 10
        : 0;

    return { ...product, reviews, rating: avgRating };
  } catch (err) {
    console.warn("fetchMerchProductBySlug error:", err);
    return null;
  }
}

export async function fetchStoreStories(): Promise<StoreStory[]> {
  if (!db) return [];
  try {
    const snap = await getDocs(collection(db, "web2_posts"));
    const items = snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        num: String(d.num || "99"),
        tag: String(d.tag || "Aurora"),
        title: String(d.title || ""),
        excerpt: String(d.excerpt || ""),
        img: String(d.img || ""),
        href: d.href ? String(d.href) : undefined,
        ctaLabel: d.ctaLabel ? String(d.ctaLabel) : undefined,
        featured: Boolean(d.featured),
      };
    });
    items.sort((a, b) => {
      if (a.featured !== b.featured) return a.featured ? -1 : 1;
      return a.num.localeCompare(b.num) || a.title.localeCompare(b.title, "vi");
    });
    return items;
  } catch (err) {
    console.warn("fetchStoreStories error:", err);
    return [];
  }
}

export async function fetchStoreEvents(): Promise<StoreEvent[]> {
  if (!db) return [];
  try {
    const snap = await getDocs(collection(db, "web2_events"));
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      const zone = String(d.zone || "");
      const startTime = String(d.start_time || "").trim();
      const endTime = String(d.end_time || "").trim();
      const time =
        String(d.time || "").trim() ||
        (startTime ? (endTime ? `${startTime} - ${endTime}` : startTime) : "");
      return {
        slug: String(d.slug || docSnap.id),
        tag: String(d.tag || "Event"),
        date: String(d.date || ""),
        title: String(d.title || ""),
        desc: String(d.desc || ""),
        img: String(d.img || ""),
        time,
        startTime: startTime || undefined,
        endTime: endTime || undefined,
        zone,
        zoneKey: inferEventZoneKey(zone, d.zone_key ? String(d.zone_key) : undefined),
      };
    });
  } catch (err) {
    console.warn("fetchStoreEvents error:", err);
    return [];
  }
}

export async function fetchStoreStoryBySlug(
  slug: string
): Promise<StoreStory | null> {
  const stories = await fetchStoreStories();
  return stories.find((s) => s.id === slug) || null;
}

export async function fetchStoreEventBySlug(
  slug: string
): Promise<StoreEvent | null> {
  const events = await fetchStoreEvents();
  return events.find((e) => e.slug === slug) || null;
}
