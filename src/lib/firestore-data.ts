import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  where,
} from "firebase/firestore";
import { db } from "./firebase";
import type { MerchProduct, ProductReview, StoreEvent, StoreStory } from "./types";

function toIsoDate(val: unknown): string {
  if (!val) return "";
  if (typeof val === "string") return val;
  if (typeof val === "object" && val !== null && "toDate" in val) {
    const d = (val as { toDate: () => Date }).toDate();
    return d.toLocaleDateString("vi-VN");
  }
  return "";
}

export async function fetchMerchProducts(): Promise<MerchProduct[]> {
  if (!db) return [];
  try {
    const snap = await getDocs(
      query(collection(db, "merch_products"), orderBy("num", "asc"))
    );
    return snap.docs.map((docSnap) => {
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

      return {
        id: docSnap.id,
        slug: String(d.slug || docSnap.id),
        cat: (d.cat === "coffee" || d.cat === "cup" || d.cat === "apparel"
          ? d.cat
          : "coffee") as MerchProduct["cat"],
        catLabel: String(d.catLabel || "Merchandise"),
        num: String(d.num || "01"),
        name: String(d.name || "Sản phẩm"),
        price: Number(d.price) || 0,
        stock: Number(d.stock) || 0,
        rating: Number(d.rating) || 5.0,
        variants: Array.isArray(d.variants) && d.variants.length
          ? d.variants.map(String)
          : ["Tiêu chuẩn"],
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
        reviews: [],
      };
    });
  } catch (err) {
    console.warn("fetchMerchProducts error:", err);
    return [];
  }
}

export async function fetchMerchProductBySlug(
  slug: string
): Promise<MerchProduct | null> {
  if (!db) return null;
  try {
    const snap = await getDocs(
      query(collection(db, "merch_products"), where("slug", "==", slug), limit(1))
    );
    if (snap.empty) return null;
    const all = await fetchMerchProducts();
    const product = all.find((p) => p.slug === slug);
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
      };
    });

    const avgRating =
      reviews.length > 0
        ? Math.round(
            (reviews.reduce((s, r) => s + r.stars, 0) / reviews.length) * 10
          ) / 10
        : product.rating;

    return { ...product, reviews, rating: avgRating };
  } catch (err) {
    console.warn("fetchMerchProductBySlug error:", err);
    return null;
  }
}

export async function fetchStoreStories(): Promise<StoreStory[]> {
  if (!db) return [];
  try {
    const snap = await getDocs(
      query(collection(db, "web2_posts"), orderBy("num", "asc"))
    );
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        num: String(d.num || "01"),
        tag: String(d.tag || "Aurora"),
        title: String(d.title || ""),
        excerpt: String(d.excerpt || ""),
        img: String(d.img || ""),
        href: d.href ? String(d.href) : undefined,
        ctaLabel: d.ctaLabel ? String(d.ctaLabel) : undefined,
        featured: Boolean(d.featured),
      };
    });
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
      return {
        slug: String(d.slug || docSnap.id),
        tag: String(d.tag || "Event"),
        date: String(d.date || ""),
        title: String(d.title || ""),
        desc: String(d.desc || ""),
        img: String(d.img || ""),
        time: String(d.time || ""),
        zone: String(d.zone || ""),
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
