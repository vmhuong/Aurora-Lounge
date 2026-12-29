"use client";

import { useState } from "react";
import Link from "next/link";
import { Coins, Heart, Plus, QrCode, RefreshCw, ShoppingBag, Star, Store } from "lucide-react";
import type { MerchProduct } from "@/lib/types";
import { formatVND } from "@/lib/format";
import { useApp } from "./AppProvider";

export function ProductDetailClient({
  product,
  related,
}: {
  product: MerchProduct;
  related: MerchProduct[];
}) {
  const { addToCart, setCartOpen, toggleWishlist, isWishlisted } = useApp();
  const liked = isWishlisted(product.id);
  const [imgIdx, setImgIdx] = useState(0);
  const optionGroups =
    product.optionGroups && product.optionGroups.length > 0 ? product.optionGroups : null;
  const [selectedByGroup, setSelectedByGroup] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    if (optionGroups) {
      optionGroups.forEach((g) => {
        if (g.values[0]) init[g.name] = g.values[0].label;
      });
    }
    return init;
  });
  const [variant, setVariant] = useState(product.variants[0]);
  const [qty, setQty] = useState(1);

  const variantOptions: { label: string; price?: number; stock?: number }[] =
    product.variantOptions && product.variantOptions.length > 0
      ? product.variantOptions
      : product.variants.map((label) => ({ label, price: product.price, stock: product.stock }));

  const effectiveVariant = optionGroups
    ? optionGroups.map((g) => selectedByGroup[g.name] || g.values[0]?.label).filter(Boolean).join(" · ")
    : variant;

  let activePrice = product.price;
  let activeStock = product.stock;
  const comboMatch = product.variantCombos?.[effectiveVariant];
  if (comboMatch) {
    if (typeof comboMatch.price === "number" && comboMatch.price > 0) {
      activePrice = comboMatch.price;
    }
    if (typeof comboMatch.stock === "number") {
      activeStock = comboMatch.stock;
    }
  } else if (optionGroups) {
    optionGroups.forEach((g) => {
      const picked = selectedByGroup[g.name] || g.values[0]?.label;
      const valObj = g.values.find((v) => v.label === picked);
      if (valObj && typeof valObj.price === "number" && valObj.price > 0) {
        activePrice = valObj.price;
      }
      if (valObj && typeof valObj.stock === "number") {
        activeStock = valObj.stock;
      }
    });
  } else {
    const activeOption = variantOptions.find((vo) => vo.label === variant) || variantOptions[0];
    if (activeOption && typeof activeOption.price === "number" && activeOption.price > 0) {
      activePrice = activeOption.price;
    }
    if (activeOption && typeof activeOption.stock === "number") {
      activeStock = activeOption.stock;
    }
  }

  const activeSale = product.salePrices?.[effectiveVariant];
  const displayPrice =
    activeSale && activeSale.salePrice > 0 && activeSale.salePrice < activePrice
      ? activeSale.salePrice
      : activePrice;

  const handleAdd = (openCart: boolean) => {
    addToCart(product, effectiveVariant, qty);
    if (openCart) setCartOpen(true);
  };

  return (
    <>
      <div className="grid lg:grid-cols-12 gap-8 lg:gap-12 items-start">
        {/* Left: Compact vertical thumbnails + main image */}
        <div className="lg:col-span-7 flex flex-col-reverse sm:flex-row gap-3.5 items-start">
          <div className="flex sm:flex-col gap-2.5 w-full sm:w-20 shrink-0">
            {product.gallery.map((src, i) => (
              <button
                key={`${src}-${i}`}
                type="button"
                onClick={() => setImgIdx(i)}
                className={`aspect-square flex-1 sm:flex-none sm:w-20 rounded-sm overflow-hidden border-2 cursor-pointer transition ${
                  i === imgIdx
                    ? "border-terra shadow-md"
                    : "border-transparent opacity-65 hover:opacity-100"
                }`}
              >
                <img
                  src={src}
                  alt={`${product.name} góc ${i + 1}`}
                  className="w-full h-full object-cover"
                />
              </button>
            ))}
          </div>

          <div className="relative flex-1 w-full aspect-[4/3] rounded-md overflow-hidden bg-forest shadow-xl">
            <img
              src={product.gallery[imgIdx] || product.img}
              alt={product.name}
              className="w-full h-full object-cover"
            />
            <span className="absolute top-4 left-4 glass-dark text-stonebg text-[10px] font-mono px-3 py-1 rounded-sm">
              {product.catLabel}
            </span>
            <span className="absolute bottom-4 right-4 glass-bar text-forest text-xs font-semibold px-3 py-1 rounded-sm inline-flex items-center gap-1.5">
              <Star className="w-3.5 h-3.5 fill-ochre text-ochre" />
              {product.rating} ({product.reviews.length} đánh giá)
            </span>
          </div>
        </div>

        {/* Right: Buy box */}
        <div className="lg:col-span-5 bg-white/85 backdrop-blur rounded-md p-7 md:p-8 border border-forest/10 shadow-lg space-y-6">
          <div>
            <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-widest">
              <span className="text-terra">{product.catLabel}</span>
              <span className={activeStock > 0 ? "text-emerald-700 font-semibold" : "text-rose-600 font-semibold"}>
                {activeStock > 0 ? `● Còn ${activeStock} sản phẩm` : "● Tạm hết hàng"}
              </span>
            </div>
            <div className="flex items-start justify-between gap-3 mt-2">
              <h1 className="font-grotesk font-semibold text-3xl md:text-4xl tracking-tight leading-tight">
                {product.name}
              </h1>
              <button
                type="button"
                onClick={() => toggleWishlist(product.id, product.name)}
                aria-label={liked ? "Bỏ yêu thích" : "Thêm vào yêu thích"}
                title={liked ? "Bỏ yêu thích" : "Thêm vào yêu thích"}
                className={`group w-9 h-9 rounded-sm border cursor-pointer transition-all duration-200 flex items-center justify-center shrink-0 mt-1 active:scale-90 ${
                  liked
                    ? "border-terra/60 bg-terra/10 text-terra heart-pop"
                    : "border-forest/15 bg-transparent hover:border-terra hover:text-terra text-forest/55"
                }`}
              >
                <Heart
                  className={`w-4 h-4 stroke-[1.75] transition-transform duration-200 group-hover:scale-110 ${
                    liked ? "fill-terra" : ""
                  }`}
                />
              </button>
            </div>
            <div className="flex flex-wrap items-baseline gap-2.5 mt-3">
              <span className="font-grotesk font-bold text-3xl text-terra tabular-nums">
                {formatVND(displayPrice)}
              </span>
              {displayPrice < activePrice && (
                <>
                  <span className="text-sm text-forest/40 line-through tabular-nums">
                    {formatVND(activePrice)}
                  </span>
                  <span className="px-2 py-0.5 rounded-sm bg-terra/10 text-terra text-xs font-bold">
                    -{activeSale?.percent || Math.round(((activePrice - displayPrice) / activePrice) * 100)}%
                  </span>
                </>
              )}
            </div>
            <p className="text-sm text-forest/75 leading-relaxed mt-4">{product.desc}</p>
          </div>

          <div className="pt-5 border-t border-forest/10 space-y-4">
            {optionGroups ? (
              optionGroups.map((grp) => {
                const currentVal = selectedByGroup[grp.name] || grp.values[0]?.label;
                return (
                  <div key={grp.name} className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-forest/70">
                      {grp.name}: <span className="text-forest">{currentVal}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {grp.values.map((vo) => {
                        const isActive = vo.label === currentVal;
                        const hasCustomPrice =
                          typeof vo.price === "number" && vo.price > 0 && vo.price !== product.price;
                        return (
                          <button
                            key={vo.label}
                            type="button"
                            onClick={() =>
                              setSelectedByGroup((prev) => ({ ...prev, [grp.name]: vo.label }))
                            }
                            className={`px-4 py-2 rounded-sm text-xs font-semibold cursor-pointer transition flex items-center gap-1.5 ${
                              isActive
                                ? "bg-forest text-stonebg shadow-sm"
                                : "bg-stonebg border border-forest/15 text-forest/80 hover:border-forest"
                            }`}
                          >
                            <span>{vo.label}</span>
                            {hasCustomPrice && (
                              <span
                                className={`text-[10.5px] font-normal ${
                                  isActive ? "text-ochre" : "text-terra"
                                }`}
                              >
                                {formatVND(vo.price!)}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            ) : (
              <>
                <div className="text-xs font-semibold uppercase tracking-wider text-forest/70">
                  Chọn phiên bản: <span className="text-forest">{variant}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {variantOptions.map((vo) => {
                    const isActive = vo.label === variant;
                    const optOut = typeof vo.stock === "number" && vo.stock <= 0;
                    const hasCustomPrice =
                      typeof vo.price === "number" && vo.price > 0 && vo.price !== product.price;
                    return (
                      <button
                        key={vo.label}
                        type="button"
                        onClick={() => setVariant(vo.label)}
                        className={`px-4 py-2 rounded-sm text-xs font-semibold cursor-pointer transition flex items-center gap-1.5 ${
                          optOut
                            ? isActive
                              ? "bg-forest/55 text-stonebg/85 line-through"
                              : "bg-stonebg/60 border border-dashed border-forest/20 text-forest/40 line-through hover:border-forest/40"
                            : isActive
                            ? "bg-forest text-stonebg shadow-sm"
                            : "bg-stonebg border border-forest/15 text-forest/80 hover:border-forest"
                        }`}
                      >
                        <span>{vo.label}</span>
                        {optOut && (
                          <span className="text-[10px] font-normal no-underline">(Hết)</span>
                        )}
                        {!optOut && hasCustomPrice && (
                          <span
                            className={`text-[10.5px] font-normal ${
                              isActive ? "text-ochre" : "text-terra"
                            }`}
                          >
                            {formatVND(vo.price!)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          <div className="flex items-center gap-4">
            <div className="inline-flex items-center rounded-full bg-stonebg border border-forest/15 h-12 px-2">
              <button
                type="button"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                className="w-8 h-8 rounded-full hover:bg-forest/10 flex items-center justify-center font-bold cursor-pointer"
              >
                -
              </button>
              <span className="w-9 text-center font-grotesk font-bold text-sm">{qty}</span>
              <button
                type="button"
                disabled={activeStock <= 0}
                onClick={() => setQty((q) => Math.min(Math.max(1, activeStock), q + 1))}
                className="w-8 h-8 rounded-full hover:bg-forest/10 flex items-center justify-center font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                +
              </button>
            </div>
            <button
              type="button"
              disabled={activeStock <= 0}
              onClick={() => handleAdd(false)}
              className="flex-1 h-12 rounded-sm bg-forest hover:bg-terra text-stonebg text-sm font-semibold cursor-pointer transition inline-flex items-center justify-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:bg-forest"
            >
              <ShoppingBag className="w-4 h-4" />{" "}
              {activeStock <= 0 ? "Biến thể này đã hết hàng" : "Thêm vào giỏ"}
            </button>
          </div>

          <button
            type="button"
            disabled={activeStock <= 0}
            onClick={() => handleAdd(true)}
            className="btn-sheen w-full h-12 rounded-sm bg-terra hover:bg-terradark text-white text-sm font-semibold cursor-pointer transition disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {activeStock <= 0 ? "Tạm hết hàng" : "Mua ngay · Thanh toán VietQR"}
          </button>

          <div className="pt-5 border-t border-forest/10 grid grid-cols-2 gap-3 text-[11px] text-forest/75">
            <div className="flex items-center gap-2">
              <QrCode className="w-4 h-4 text-terra shrink-0" />
              <span>Chỉ VietQR / SePay</span>
            </div>
            <div className="flex items-center gap-2">
              <Coins className="w-4 h-4 text-terra shrink-0" />
              <span>Dùng điểm ≤ 20%</span>
            </div>
            <div className="flex items-center gap-2">
              <Store className="w-4 h-4 text-terra shrink-0" />
              <span>Lấy tại quán 0đ</span>
            </div>
            <div className="flex items-center gap-2">
              <RefreshCw className="w-4 h-4 text-terra shrink-0" />
              <span>Đổi trả lỗi 7 ngày</span>
            </div>
          </div>
        </div>
      </div>

      {/* Both Story/Specs AND Reviews rendered in DOM for full SEO indexing */}
      <div className="mt-16 pt-12 border-t border-forest/10 grid lg:grid-cols-12 gap-8">
        <div className="lg:col-span-5 space-y-3">
          <h2 className="font-grotesk font-semibold text-2xl">
            Câu chuyện <span className="font-serif italic font-normal text-terra">sản phẩm</span>
          </h2>
          <p className="text-sm text-forest/75 leading-relaxed">{product.story}</p>
        </div>
        <div className="lg:col-span-7 bg-white/80 rounded-sm border border-forest/10 divide-y divide-forest/10 overflow-hidden">
          {product.specs.map(([k, v]) => (
            <div
              key={k}
              className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-sm"
            >
              <span className="text-forest/60 font-medium">{k}</span>
              <span className="font-semibold text-forest sm:text-right">{v}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-14 pt-12 border-t border-forest/10 grid lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-4 bg-forest text-stonebg rounded-md p-7 space-y-4">
          <div className="text-[11px] font-mono uppercase tracking-widest text-ochre">
            Đánh giá đã xác minh
          </div>
          {product.reviews.length > 0 ? (
            <div className="flex items-end gap-3">
              <span className="font-grotesk font-bold text-6xl leading-none">
                {product.rating}
              </span>
              <span className="text-xs text-stonebg/70 pb-1">
                / 5 · {product.reviews.length} nhận xét
              </span>
            </div>
          ) : (
            <div className="space-y-1.5 py-2">
              <div className="font-grotesk font-semibold text-2xl text-stonebg">
                Chưa có lượt đánh giá
              </div>
              <p className="text-xs text-stonebg/65 leading-relaxed">
                Hãy là người đầu tiên chia sẻ trải nghiệm sau khi nhận sản phẩm này.
              </p>
            </div>
          )}
          <p className="text-xs text-stonebg/70 leading-relaxed">
            Chỉ khách hàng đã mua và có đơn hàng ở trạng thái <strong>Hoàn tất</strong> mới có thể gửi đánh giá.
          </p>
          <Link
            href="/tai-khoan"
            className="w-full h-11 rounded-sm bg-terra hover:bg-terradark text-white text-xs font-semibold inline-flex items-center justify-center transition"
          >
            Xem đơn hàng để đánh giá
          </Link>
        </div>

        <div className="lg:col-span-8 space-y-4">
          {product.reviews.map((r) => (
            <article
              key={r.id}
              className="bg-white/80 rounded-sm p-5 border border-forest/10 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-grotesk font-semibold text-sm text-forest">
                    {r.name}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-medium">
                    Đã mua · {r.variant}
                  </span>
                </div>
                <span className="text-forest/55 font-mono">
                  {r.date}
                  {r.edited ? " · Đã chỉnh sửa" : ""}
                </span>
              </div>
              <div className="flex gap-0.5">
                {[1, 2, 3, 4, 5].map((i) => (
                  <Star
                    key={i}
                    className={`w-3.5 h-3.5 ${
                      i <= r.stars ? "fill-ochre text-ochre" : "text-forest/20"
                    }`}
                  />
                ))}
              </div>
              <p className="text-sm text-forest/80 leading-relaxed">{r.text}</p>
            </article>
          ))}
        </div>
      </div>

      {/* Compact Related Products */}
      <div className="mt-16 pt-12 border-t border-forest/10">
        <div className="flex items-end justify-between gap-4 mb-8">
          <h2 className="font-grotesk font-semibold text-3xl md:text-4xl tracking-tight">
            Có thể bạn <span className="font-serif italic font-normal text-terra">cũng thích</span>
          </h2>
          <Link
            href="/mer"
            className="text-xs font-mono uppercase tracking-widest border-b border-forest pb-1 hover:text-terra hover:border-terra transition"
          >
            Xem tất cả →
          </Link>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {related.map((rp) => (
            <article
              key={rp.id}
              className="bg-white/80 rounded-sm p-2 border border-forest/10 card-lift group"
            >
              <Link
                href={`/mer/${rp.slug}`}
                className="aspect-[4/3] rounded-sm overflow-hidden bg-stonebg block"
              >
                <img
                  src={rp.img}
                  alt={rp.name}
                  className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                />
              </Link>
              <div className="px-1.5 pt-2.5 pb-1 flex items-end justify-between gap-2">
                <div className="min-w-0">
                  <Link
                    href={`/mer/${rp.slug}`}
                    className="font-grotesk font-semibold text-xs hover:text-terra truncate block"
                  >
                    {rp.name}
                  </Link>
                  <div className="text-[11px] text-terra font-semibold mt-0.5">
                    {formatVND(rp.price)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => addToCart(rp)}
                  aria-label={`Thêm ${rp.name} vào giỏ hàng`}
                  title="Thêm vào giỏ hàng"
                  className="group w-7 h-7 rounded-sm border border-forest/25 bg-transparent text-forest hover:bg-forest hover:text-stonebg hover:border-forest active:scale-90 flex items-center justify-center cursor-pointer transition-all duration-200 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[1.75] transition-transform duration-200 group-hover:rotate-90" />
                </button>
              </div>
            </article>
          ))}
        </div>
      </div>
    </>
  );
}
