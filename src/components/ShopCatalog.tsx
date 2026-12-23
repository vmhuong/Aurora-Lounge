"use client";

import Link from "next/link";
import { useState } from "react";
import { Heart, Plus, Star } from "lucide-react";
import type { MerchProduct } from "@/lib/types";
import { formatVND } from "@/lib/format";
import { useApp } from "./AppProvider";

const CATS = [
  { key: "all", label: "Tất cả" },
  { key: "coffee", label: "Cà phê" },
  { key: "cup", label: "Ly & Bình" },
  { key: "apparel", label: "Phụ kiện" },
] as const;

export function ShopCatalog({ products }: { products: MerchProduct[] }) {
  const [cat, setCat] = useState<(typeof CATS)[number]["key"]>("all");
  const { addToCart, toggleWishlist, isWishlisted } = useApp();

  const list =
    cat === "all" ? products : products.filter((p) => p.cat === cat);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4 mb-10">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-terra">
            Login Required · VietQR Only · ≤ 20% Points
          </p>
          <h1 className="font-grotesk font-semibold text-4xl md:text-6xl tracking-tight mt-1">
            Objects <span className="font-serif italic font-normal text-terra">store</span>
          </h1>
        </div>
        <div className="flex flex-wrap gap-1 bg-forest/5 p-1 rounded-sm">
          {CATS.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => setCat(c.key)}
              className={`h-9 px-4 rounded-sm text-xs font-semibold cursor-pointer transition ${
                cat === c.key ? "bg-forest text-stonebg" : "text-forest/70 hover:text-forest"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {list.length === 0 ? (
        <div className="rounded-md bg-white/75 border border-forest/10 p-14 text-center space-y-3">
          <div className="font-grotesk font-semibold text-lg text-forest">
            Chưa có sản phẩm nào trong mục này
          </div>
          <p className="text-xs text-forest/65">
            Bộ sưu tập mới của Aurora đang được chuẩn bị — bạn có thể xem các danh mục khác.
          </p>
          <button
            type="button"
            onClick={() => setCat("all")}
            className="px-5 py-2 rounded-sm bg-forest text-stonebg text-xs font-semibold cursor-pointer"
          >
            Xem tất cả sản phẩm
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 md:gap-5">
          {list.map((p) => (
            <article
              key={p.id}
              className="bg-white/80 rounded-sm p-2.5 border border-forest/10 card-lift group"
            >
              <div className="relative aspect-[4/3] rounded-sm overflow-hidden bg-stonebg">
                <Link href={`/mer/${p.slug}`} className="block w-full h-full">
                  {p.img && (
                    <img
                      src={p.img}
                      alt={p.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                    />
                  )}
                </Link>
                <button
                  type="button"
                  onClick={() => toggleWishlist(p.id, p.name)}
                  aria-label={isWishlisted(p.id) ? `Bỏ yêu thích ${p.name}` : `Yêu thích ${p.name}`}
                  title={isWishlisted(p.id) ? "Bỏ yêu thích" : "Thêm vào yêu thích"}
                  className={`absolute top-2.5 right-2.5 w-8 h-8 rounded-full glass-bar flex items-center justify-center cursor-pointer transition-all duration-200 hover:scale-110 hover:bg-white hover:shadow-md hover:text-terra ${
                    isWishlisted(p.id)
                      ? "opacity-100 text-terra heart-pop"
                      : "opacity-100 md:opacity-0 md:group-hover:opacity-100 md:translate-y-1 md:group-hover:translate-y-0 text-forest/70"
                  }`}
                >
                  <Heart
                    className={`w-4 h-4 transition-transform duration-200 ${
                      isWishlisted(p.id) ? "fill-terra text-terra scale-105" : "group-hover:scale-105"
                    }`}
                  />
                </button>
              </div>
              <div className="px-1.5 pt-3 pb-1 flex items-end justify-between gap-2">
                <div className="min-w-0">
                  <Link
                    href={`/mer/${p.slug}`}
                    className="font-grotesk font-semibold text-sm hover:text-terra truncate block"
                  >
                    {p.name}
                  </Link>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                    {p.salePrice && p.salePrice > 0 && p.salePrice < p.price ? (
                      <>
                        <span className="text-xs text-terra font-bold tabular-nums">
                          {formatVND(p.salePrice)}
                        </span>
                        <span className="text-[10.5px] text-forest/40 line-through tabular-nums">
                          {formatVND(p.price)}
                        </span>
                        {p.salePercent ? (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-sm bg-terra/10 text-terra">
                            -{p.salePercent}%
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <span className="text-xs text-terra font-semibold tabular-nums">
                        {p.maxPrice && p.maxPrice > p.price
                          ? `${formatVND(p.price)} – ${formatVND(p.maxPrice)}`
                          : formatVND(p.price)}
                      </span>
                    )}
                    {p.rating > 0 ? (
                      <span className="text-[11px] text-forest/55 inline-flex items-center gap-0.5">
                        <Star className="w-3 h-3 fill-ochre text-ochre" /> {p.rating}
                      </span>
                    ) : (
                      <span className="text-[10.5px] text-forest/40">Chưa có đánh giá</span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => addToCart(p)}
                  aria-label={`Thêm ${p.name} vào giỏ hàng`}
                  title="Thêm vào giỏ hàng"
                  className="group w-8 h-8 rounded-sm border border-forest/25 bg-transparent text-forest hover:bg-forest hover:text-stonebg hover:border-forest active:scale-90 flex items-center justify-center cursor-pointer transition-all duration-200 shrink-0"
                >
                  <Plus className="w-4 h-4 stroke-[1.75] transition-transform duration-200 group-hover:rotate-90" />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  );
}
