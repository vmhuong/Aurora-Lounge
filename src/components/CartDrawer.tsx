"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { formatVND } from "@/lib/format";
import { buildMerchMemo } from "@/lib/vietqr";
import { useApp } from "./AppProvider";

export function CartDrawer() {
  const router = useRouter();
  const {
    cart,
    cartOpen,
    setCartOpen,
    delivery,
    setDelivery,
    usePoints,
    setUsePoints,
    changeQty,
    clearCart,
    subtotal,
    shippingFee,
    maxPoints,
    pointsUsed,
    total,
    user,
    showToast,
    openVietQR,
  } = useApp();

  if (!cartOpen) return null;

  const handleCheckout = async () => {
    if (!cart.length) return showToast("Giỏ hàng đang trống.");
    if (!user) {
      setCartOpen(false);
      router.push("/tai-khoan");
      return showToast("Cần đăng nhập tài khoản để đặt hàng Merchandise.");
    }
    const orderCode = `MER-${Math.floor(1000 + Math.random() * 9000)}`;
    const memo = buildMerchMemo(orderCode);
    let createdDocId: string | undefined;

    if (db) {
      try {
        const ref = await addDoc(collection(db, "merch_orders"), {
          uid: user.uid,
          customer_email: user.email,
          customer_name: user.name,
          customer_phone: user.linkedPhone || "",
          order_code: orderCode,
          transfer_memo: memo,
          items: cart,
          delivery_method: delivery,
          payment_method: "vietqr",
          status: "pending_payment",
          subtotal,
          shipping_fee: shippingFee,
          points_used: pointsUsed,
          total,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
        createdDocId = ref.id;
      } catch (err) {
        console.error("Create merch_order error:", err);
        showToast("Không thể tạo đơn hàng trên Firestore. Vui lòng thử lại.");
        return;
      }
    }

    setCartOpen(false);
    clearCart();
    openVietQR(orderCode, total, createdDocId);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/45 flex justify-end">
      <div className="bg-stonebg w-full max-w-md h-full flex flex-col shadow-2xl p-6">
        <div className="flex items-center justify-between pb-4 border-b border-forest/15">
          <h3 className="font-grotesk font-bold text-xl">Giỏ hàng &amp; Thanh toán</h3>
          <button
            type="button"
            onClick={() => setCartOpen(false)}
            aria-label="Đóng giỏ hàng"
            className="w-9 h-9 rounded-full hover:bg-forest/10 flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto py-4 space-y-3">
          {cart.length ? (
            cart.map((item, idx) => (
              <div
                key={`${item.id}-${item.variant}`}
                className="flex gap-3 p-3 rounded-2xl bg-white/80 border border-forest/5"
              >
                <img
                  src={item.img}
                  alt={item.name}
                  className="w-16 h-16 rounded-xl object-cover shrink-0"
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
                  <div className="flex items-center gap-2 mt-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => changeQty(idx, -1)}
                      className="w-6 h-6 rounded-full bg-stonebg cursor-pointer hover:bg-forest/10"
                    >
                      -
                    </button>
                    <span className="font-semibold w-5 text-center">{item.qty}</span>
                    <button
                      type="button"
                      onClick={() => changeQty(idx, 1)}
                      className="w-6 h-6 rounded-full bg-stonebg cursor-pointer hover:bg-forest/10"
                    >
                      +
                    </button>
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
                className="inline-block px-5 py-2 rounded-full bg-forest text-stonebg font-semibold"
              >
                Khám phá Merchandise
              </Link>
            </div>
          )}
        </div>

        <div className="pt-4 border-t border-forest/15 space-y-3 text-xs">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setDelivery("pickup")}
              className={`flex-1 h-10 rounded-full font-semibold cursor-pointer transition ${
                delivery === "pickup" ? "bg-forest text-stonebg" : "bg-white/70"
              }`}
            >
              Tại quán (0đ)
            </button>
            <button
              type="button"
              onClick={() => setDelivery("ship")}
              className={`flex-1 h-10 rounded-full font-semibold cursor-pointer transition ${
                delivery === "ship" ? "bg-forest text-stonebg" : "bg-white/70"
              }`}
            >
              Giao hàng (30k)
            </button>
          </div>

          <label className="flex items-center justify-between p-3 rounded-2xl bg-white/80 cursor-pointer">
            <div>
              <div className="font-semibold">Dùng điểm tích lũy (≤ 20%)</div>
              <div className="text-[11px] text-forest/60">
                {user
                  ? `Có ${formatVND(user.points)} · Tối đa ${formatVND(maxPoints)}`
                  : "Cần đăng nhập tài khoản"}
              </div>
            </div>
            <input
              type="checkbox"
              disabled={!user || subtotal === 0 || maxPoints === 0}
              checked={user ? usePoints : false}
              onChange={(e) => setUsePoints(e.target.checked)}
              className="w-4 h-4 accent-terra"
            />
          </label>

          <div className="space-y-1 text-sm">
            <div className="flex justify-between text-forest/70">
              <span>Tiền hàng</span>
              <span>{formatVND(subtotal)}</span>
            </div>
            {pointsUsed > 0 && (
              <div className="flex justify-between text-emerald-700 font-medium">
                <span>Trừ điểm</span>
                <span>-{formatVND(pointsUsed)}</span>
              </div>
            )}
            <div className="flex justify-between text-forest/70">
              <span>Phí ship</span>
              <span>{formatVND(shippingFee)}</span>
            </div>
            <div className="flex justify-between font-grotesk font-bold text-xl pt-2 border-t border-forest/15">
              <span>Tổng cộng</span>
              <span className="text-terra">{formatVND(total)}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCheckout}
            className="btn-sheen w-full h-12 rounded-full bg-forest hover:bg-terra text-stonebg text-sm font-semibold cursor-pointer transition"
          >
            Thanh toán VietQR
          </button>
        </div>
      </div>
    </div>
  );
}
