"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowRight, Plus, Trash2, Truck, X } from "lucide-react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { formatVND } from "@/lib/format";
import { fetchMerchProducts } from "@/lib/firestore-data";
import type { MerchProduct } from "@/lib/types";
import { useApp } from "./AppProvider";

export function CartDrawer() {
  const router = useRouter();
  const {
    cart,
    cartOpen,
    setCartOpen,
    changeQty,
    changeCartVariant,
    removeCartItems,
    selectedCartKeys,
    toggleCartSelect,
    toggleSelectAllCart,
    selectedCartItems,
    selectedSubtotal,
    addToCart,
    user,
    showToast,
  } = useApp();

  const [mounted, setMounted] = useState(false);
  const [closing, setClosing] = useState(false);
  const [catalogMap, setCatalogMap] = useState<Record<string, MerchProduct>>({});
  const [catalogList, setCatalogList] = useState<MerchProduct[]>([]);
  const [freeShipThreshold, setFreeShipThreshold] = useState(0);

  // Load live catalog + freeship threshold when drawer opens
  useEffect(() => {
    if (!cartOpen) return;
    if (catalogList.length === 0) {
      fetchMerchProducts()
        .then((list) => {
          setCatalogList(list);
          const map: Record<string, MerchProduct> = {};
          list.forEach((p) => {
            map[p.id] = p;
            if (p.slug) map[p.slug] = p;
          });
          setCatalogMap(map);
        })
        .catch(() => {});
    }
    if (db) {
      getDoc(doc(db, "settings", "merch_shipping"))
        .then((snap) => {
          if (snap.exists()) {
            const val = Number(snap.data()?.free_ship_threshold || 0);
            setFreeShipThreshold(Number.isFinite(val) && val > 0 ? val : 0);
          }
        })
        .catch(() => {});
    }
  }, [cartOpen, catalogList.length]);

  // Smooth keyframe enter & exit animation
  useEffect(() => {
    if (cartOpen) {
      setMounted(true);
      setClosing(false);
      return;
    }
    if (!mounted) return;
    setClosing(true);
    const t = setTimeout(() => {
      setMounted(false);
      setClosing(false);
    }, 240);
    return () => clearTimeout(t);
  }, [cartOpen, mounted]);

  // Close with Escape key
  useEffect(() => {
    if (!cartOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCartOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cartOpen, setCartOpen]);

  if (!mounted) return null;

  const allSelected = cart.length > 0 && selectedCartKeys.length === cart.length;
  const selectedQty = selectedCartItems.reduce((sum, item) => sum + (Number(item.qty) || 1), 0);
  const freeshipRemain = freeShipThreshold > 0 ? Math.max(0, freeShipThreshold - selectedSubtotal) : 0;
  const freeshipPct = freeShipThreshold > 0 ? Math.min(100, Math.round((selectedSubtotal / freeShipThreshold) * 100)) : 0;

  // Cross-sell: pick up to 2 in-stock products not in cart (preferring complementary categories)
  const cartIds = new Set(cart.map((c) => c.id));
  const cartCats = new Set(cart.map((c) => catalogMap[c.id]?.cat).filter(Boolean));
  const crossSellItems = catalogList
    .filter((p) => !cartIds.has(p.id) && Number(p.stock || 0) > 0)
    .sort((a, b) => Number(cartCats.has(a.cat)) - Number(cartCats.has(b.cat)))
    .slice(0, 2);

  const handleDeleteSelected = () => {
    if (!selectedCartKeys.length) return;
    const msg =
      allSelected
        ? `Xóa toàn bộ ${cart.length} sản phẩm khỏi giỏ hàng?`
        : `Xóa ${selectedCartKeys.length} sản phẩm đã chọn khỏi giỏ hàng?`;
    if (!confirm(msg)) return;
    removeCartItems(selectedCartKeys);
    showToast(`Đã xóa ${selectedCartKeys.length} sản phẩm khỏi giỏ.`);
  };

  const handleGoCheckout = () => {
    if (!cart.length) return showToast("Giỏ hàng đang trống.");
    if (!selectedCartItems.length) return showToast("Vui lòng tích chọn ít nhất 1 sản phẩm để thanh toán.");
    setCartOpen(false);
    if (!user) {
      router.push("/tai-khoan");
      showToast("Vui lòng đăng nhập trước khi tiến hành thanh toán.");
      return;
    }
    router.push("/thanh-toan");
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Giỏ hàng"
      onClick={() => setCartOpen(false)}
      className={`fixed inset-0 z-50 flex justify-end bg-black/45 ${
        closing ? "cart-backdrop-out" : "cart-backdrop-in"
      }`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-stonebg w-full max-w-md h-full flex flex-col shadow-2xl p-6 ${
          closing ? "cart-slide-out" : "cart-slide-in"
        }`}
      >
        <div className="flex items-center justify-between pb-4 border-b border-forest/15">
          <h3 className="font-grotesk font-bold text-xl">
            Giỏ hàng {cart.length > 0 && <span className="text-sm font-normal text-forest/55">({cart.length})</span>}
          </h3>
          <button
            type="button"
            onClick={() => setCartOpen(false)}
            aria-label="Đóng giỏ hàng"
            className="w-9 h-9 rounded-full hover:bg-forest/10 flex items-center justify-center cursor-pointer transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {cart.length > 0 && freeShipThreshold > 0 && (
          <div className="mt-3 p-3 rounded-sm bg-white/80 border border-forest/10 space-y-1.5 text-[11.5px]">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-forest">
                <Truck className="w-3.5 h-3.5 text-terra" />
                {freeshipRemain > 0 ? (
                  <>
                    Mua thêm <strong className="text-terra">{formatVND(freeshipRemain)}</strong> để được Freeship
                  </>
                ) : (
                  <span className="text-emerald-700">Bạn đã đạt miễn phí vận chuyển!</span>
                )}
              </span>
              <span className="font-mono text-[10.5px] text-forest/55">{freeshipPct}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-forest/10 overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${freeshipRemain === 0 ? "bg-emerald-600" : "bg-terra"}`}
                style={{ width: `${freeshipPct}%` }}
              />
            </div>
          </div>
        )}

        {cart.length > 0 && (
          <div className="flex items-center justify-between py-2.5 border-b border-forest/10 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none font-semibold text-forest/80 hover:text-forest">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={toggleSelectAllCart}
                className="w-4 h-4 accent-terra rounded-sm cursor-pointer"
              />
              <span>
                Chọn tất cả ({selectedCartKeys.length}/{cart.length})
              </span>
            </label>
            <button
              type="button"
              disabled={!selectedCartKeys.length}
              onClick={handleDeleteSelected}
              className="inline-flex items-center gap-1 text-red-700 hover:text-red-800 disabled:text-forest/30 disabled:cursor-not-allowed font-semibold cursor-pointer transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{allSelected ? "Xóa tất cả" : "Xóa đã chọn"}</span>
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto py-4 space-y-3">
          {cart.length ? (
            cart.map((item, idx) => {
              const key = `${item.id}::${item.variant || ""}`;
              const isChecked = selectedCartKeys.includes(key);
              const liveProd = catalogMap[item.id] || catalogMap[item.slug];
              const itemSlug = liveProd?.slug || item.slug || item.id;
              return (
                <div
                  key={key}
                  className={`flex items-center gap-3 p-3 rounded-sm bg-white/85 border transition ${
                    isChecked ? "border-forest/25" : "border-forest/5 opacity-75"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => toggleCartSelect(key)}
                    aria-label={`Chọn ${item.name}`}
                    className="w-4 h-4 accent-terra rounded-sm cursor-pointer shrink-0"
                  />
                  <Link
                    href={`/mer/${itemSlug}`}
                    onClick={() => setCartOpen(false)}
                    className="shrink-0 block hover:opacity-90 transition"
                  >
                    <img
                      src={item.img}
                      alt={item.name}
                      className="w-16 h-16 rounded-sm object-cover shrink-0"
                    />
                  </Link>
                  <div className="flex-1 min-w-0">
                    <Link
                      href={`/mer/${itemSlug}`}
                      onClick={() => setCartOpen(false)}
                      className="font-grotesk font-semibold text-sm hover:text-terra truncate block"
                    >
                      {item.name}
                    </Link>
                    <div className="text-xs text-forest/60 mt-0.5 flex flex-wrap items-center gap-1.5">
                      {(() => {
                        const groups =
                          liveProd?.optionGroups && liveProd.optionGroups.length > 0
                            ? liveProd.optionGroups
                            : item.availableGroups && item.availableGroups.length > 0
                            ? item.availableGroups
                            : null;
                        const varOpts =
                          liveProd?.variantOptions && liveProd.variantOptions.length > 0
                            ? liveProd.variantOptions
                            : item.availableVariants && item.availableVariants.length > 0
                            ? item.availableVariants
                            : [];

                        if (groups && groups.length > 0) {
                          const parts = String(item.variant || "").split(" · ").map((s) => s.trim());
                          return groups.map((g, gIdx) => {
                            const currVal = parts[gIdx] || g.values[0]?.label || "";
                            return (
                              <select
                                key={g.name}
                                value={currVal}
                                onChange={(e) => {
                                  const nextParts = groups.map((gg, i) =>
                                    i === gIdx ? e.target.value : parts[i] || gg.values[0]?.label || ""
                                  );
                                  const nextKey = nextParts.filter(Boolean).join(" · ");
                                  const combos = liveProd?.variantCombos || item.availableCombos;
                                  const comboHit = combos?.[nextKey];
                                  let nextPrice =
                                    comboHit && typeof comboHit.price === "number" && comboHit.price > 0
                                      ? comboHit.price
                                      : liveProd?.price || item.price;
                                  if (!comboHit?.price) {
                                    groups.forEach((gg, i) => {
                                      const vo = gg.values.find((v) => v.label === nextParts[i]);
                                      if (vo && typeof vo.price === "number" && vo.price > 0) {
                                        nextPrice = vo.price;
                                      }
                                    });
                                  }
                                  changeCartVariant(idx, nextKey, nextPrice);
                                }}
                                aria-label={`Đổi ${g.name} cho ${item.name}`}
                                className="h-6 px-1.5 rounded-sm bg-stonebg border border-forest/15 text-[11px] font-medium text-forest focus:outline-none focus:border-forest cursor-pointer"
                              >
                                {g.values.map((vo) => (
                                  <option key={vo.label} value={vo.label}>
                                    {vo.label}
                                  </option>
                                ))}
                              </select>
                            );
                          });
                        }

                        if (varOpts.length > 1) {
                          return (
                            <select
                              value={item.variant}
                              onChange={(e) => {
                                const vo = varOpts.find((v) => v.label === e.target.value);
                                changeCartVariant(idx, e.target.value, vo?.price);
                              }}
                              aria-label={`Đổi phiên bản cho ${item.name}`}
                              className="h-6 px-1.5 rounded-sm bg-stonebg border border-forest/15 text-[11px] font-medium text-forest focus:outline-none focus:border-forest cursor-pointer"
                            >
                              {varOpts.map((vo) => (
                                <option key={vo.label} value={vo.label}>
                                  {vo.label}
                                  {vo.price && vo.price > 0 ? ` — ${formatVND(vo.price)}` : ""}
                                </option>
                              ))}
                            </select>
                          );
                        }

                        return <span>{item.variant}</span>;
                      })()}
                      <span>· {formatVND(item.price)}</span>
                    </div>
                    <div className="flex items-center justify-between mt-1.5 text-xs">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => changeQty(idx, -1)}
                          className="w-6 h-6 rounded-full bg-stonebg cursor-pointer hover:bg-forest/10 transition"
                        >
                          -
                        </button>
                        <span className="font-semibold w-5 text-center">{item.qty}</span>
                        <button
                          type="button"
                          onClick={() => changeQty(idx, 1)}
                          className="w-6 h-6 rounded-full bg-stonebg cursor-pointer hover:bg-forest/10 transition"
                        >
                          +
                        </button>
                      </div>
                      <span className="font-semibold text-forest">
                        {formatVND(item.price * item.qty)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="py-16 text-center text-xs text-forest/60 space-y-3">
              <p>Giỏ hàng trống</p>
              <Link
                href="/mer"
                onClick={() => setCartOpen(false)}
                className="inline-block px-5 py-2 rounded-sm bg-forest text-stonebg font-semibold"
              >
                Khám phá Merchandise
              </Link>
            </div>
          )}
          {cart.length > 0 && crossSellItems.length > 0 && (
            <div className="pt-3 mt-2 border-t border-forest/10 space-y-2">
              <div className="text-[11px] font-mono uppercase tracking-wider text-forest/55">
                Gợi ý mua kèm
              </div>
              {crossSellItems.map((prod) => (
                <div
                  key={prod.id}
                  className="flex items-center gap-2.5 p-2 rounded-sm bg-white/70 border border-forest/10"
                >
                  <Link
                    href={`/mer/${prod.slug}`}
                    onClick={() => setCartOpen(false)}
                    className="shrink-0 block hover:opacity-90 transition"
                  >
                    <img
                      src={prod.img}
                      alt={prod.name}
                      className="w-11 h-11 rounded-sm object-cover shrink-0 bg-stonebg"
                    />
                  </Link>
                  <div className="flex-1 min-w-0">
                    <Link
                      href={`/mer/${prod.slug}`}
                      onClick={() => setCartOpen(false)}
                      className="text-xs font-semibold truncate block hover:text-terra transition"
                    >
                      {prod.name}
                    </Link>
                    <div className="text-[11px] text-terra font-semibold">
                      {formatVND(prod.salePrice || prod.price)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      addToCart(prod, prod.variants?.[0], 1);
                      showToast(`Đã thêm ${prod.name} vào giỏ!`);
                    }}
                    className="h-7 px-2.5 rounded-sm bg-forest hover:bg-terra text-stonebg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition shrink-0"
                  >
                    <Plus className="w-3 h-3" /> Thêm
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="pt-4 border-t border-forest/15 space-y-3 text-xs">
          <div className="flex justify-between items-baseline text-sm">
            <span className="text-forest/70">
              Tạm tính ({selectedQty} sản phẩm)
            </span>
            <span className="font-grotesk font-bold text-xl text-terra tabular-nums">
              {formatVND(selectedSubtotal)}
            </span>
          </div>
          <p className="text-[11px] text-forest/55">
            Bạn sẽ chọn hình thức nhận hàng, địa chỉ và điểm tích lũy (≤ 20%) ở bước thanh toán.
          </p>
          <button
            type="button"
            disabled={!selectedCartItems.length}
            onClick={handleGoCheckout}
            className="btn-sheen w-full h-12 rounded-sm bg-forest hover:bg-terra disabled:bg-forest/30 disabled:cursor-not-allowed text-stonebg text-sm font-semibold cursor-pointer transition inline-flex items-center justify-center gap-2"
          >
            Tiến hành thanh toán{selectedQty > 0 ? ` (${selectedQty})` : ""}{" "}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
