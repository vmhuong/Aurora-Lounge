"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowRight, X } from "lucide-react";
import { formatVND } from "@/lib/format";
import { useApp } from "./AppProvider";

export function CartDrawer() {
  const router = useRouter();
  const {
    cart,
    cartOpen,
    setCartOpen,
    changeQty,
    subtotal,
    user,
    showToast,
  } = useApp();

  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);

  // Smooth enter & exit transition
  useEffect(() => {
    if (cartOpen) {
      setMounted(true);
      const raf = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(raf);
    }
    setVisible(false);
    const t = setTimeout(() => setMounted(false), 260);
    return () => clearTimeout(t);
  }, [cartOpen]);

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

  const handleGoCheckout = () => {
    if (!cart.length) return showToast("Giỏ hàng đang trống.");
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
      className={`fixed inset-0 z-50 flex justify-end transition-opacity duration-250 ease-out ${
        visible ? "bg-black/45 opacity-100" : "bg-black/0 opacity-0"
      }`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-stonebg w-full max-w-md h-full flex flex-col shadow-2xl p-6 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          visible ? "translate-x-0" : "translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between pb-4 border-b border-forest/15">
          <h3 className="font-grotesk font-bold text-xl">Giỏ hàng</h3>
          <button
            type="button"
            onClick={() => setCartOpen(false)}
            aria-label="Đóng giỏ hàng"
            className="w-9 h-9 rounded-full hover:bg-forest/10 flex items-center justify-center cursor-pointer transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto py-4 space-y-3">
          {cart.length ? (
            cart.map((item, idx) => (
              <div
                key={`${item.id}-${item.variant}`}
                className="flex gap-3 p-3 rounded-sm bg-white/85 border border-forest/5 transition hover:border-forest/15"
              >
                <img
                  src={item.img}
                  alt={item.name}
                  className="w-16 h-16 rounded-sm object-cover shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <Link
                    href={`/mer/${item.slug}`}
                    onClick={() => setCartOpen(false)}
                    className="font-grotesk font-semibold text-sm hover:text-terra truncate block"
                  >
                    {item.name}
                  </Link>
                  <div className="text-xs text-forest/60">
                    {item.variant} · {formatVND(item.price)}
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
            ))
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
        </div>

        <div className="pt-4 border-t border-forest/15 space-y-3 text-xs">
          <div className="flex justify-between items-baseline text-sm">
            <span className="text-forest/70">Tạm tính (chưa gồm ship &amp; điểm)</span>
            <span className="font-grotesk font-bold text-xl text-terra">
              {formatVND(subtotal)}
            </span>
          </div>
          <p className="text-[11px] text-forest/55">
            Bạn sẽ chọn hình thức nhận hàng, địa chỉ và điểm tích lũy (≤ 20%) ở bước thanh toán.
          </p>
          <button
            type="button"
            onClick={handleGoCheckout}
            className="btn-sheen w-full h-12 rounded-sm bg-forest hover:bg-terra text-stonebg text-sm font-semibold cursor-pointer transition inline-flex items-center justify-center gap-2"
          >
            Tiến hành thanh toán <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
