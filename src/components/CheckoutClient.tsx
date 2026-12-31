"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Coins, ShieldCheck, Store, Tag, Truck } from "lucide-react";
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { formatVND, MAX_POINTS_RATIO, SHIPPING_FEE } from "@/lib/format";
import { buildMerchMemo } from "@/lib/vietqr";
import { useApp } from "./AppProvider";

export function CheckoutClient() {
  const router = useRouter();
  const {
    selectedCartItems: cart,
    selectedSubtotal: subtotal,
    clearSelectedFromCart,
    user,
    authLoading,
    profileSyncing,
    showToast,
  } = useApp();

  const [delivery, setDelivery] = useState<"pickup" | "ship">("pickup");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [pickupSlot, setPickupSlot] = useState("Hôm nay · 16:00 – 18:00");
  const [note, setNote] = useState("");
  const [pointsToUse, setPointsToUse] = useState(0);
  const [voucherInput, setVoucherInput] = useState("");
  const [voucherLoading, setVoucherLoading] = useState(false);
  const [appliedVoucher, setAppliedVoucher] = useState<{
    id: string;
    code: string;
    type: string;
    value: number;
    maxDiscount: number;
    label: string;
  } | null>(null);
  const [voucherErr, setVoucherErr] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [stockError, setStockError] = useState<string | null>(null);

  const makeIdempotencyKey = () => {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  };
  const idempotencyKeyRef = useRef<string>(makeIdempotencyKey());
  const cartSignature = cart.map((it) => `${it.id}:${it.variant || ""}:${it.qty}`).join("|");
  useEffect(() => {
    idempotencyKeyRef.current = makeIdempotencyKey();
  }, [cartSignature, delivery, appliedVoucher?.code, pointsToUse]);

  const isStaff = Boolean(user?.isStaffMember);
  const staffDiscount = isStaff ? Math.round(subtotal * (user?.staffDiscountRate || 0.2)) : 0;

  const voucherDiscount = (() => {
    if (isStaff || !appliedVoucher) return 0;
    if (appliedVoucher.type === "percent") {
      const raw = Math.round((subtotal * appliedVoucher.value) / 100);
      return appliedVoucher.maxDiscount > 0 ? Math.min(raw, appliedVoucher.maxDiscount) : raw;
    }
    return Math.min(subtotal, Math.max(0, appliedVoucher.value));
  })();

  const [freeShipThreshold, setFreeShipThreshold] = useState(0);
  const [baseShippingFee, setBaseShippingFee] = useState(SHIPPING_FEE);

  useEffect(() => {
    if (!db) return;
    getDoc(doc(db, "settings", "merch_shipping"))
      .then((snap) => {
        if (!snap.exists()) return;
        const d = snap.data() || {};
        const thr = Number(d.free_ship_threshold || 0);
        const fee = Number(d.default_shipping_fee ?? SHIPPING_FEE);
        setFreeShipThreshold(Number.isFinite(thr) && thr > 0 ? thr : 0);
        if (Number.isFinite(fee) && fee >= 0) setBaseShippingFee(fee);
      })
      .catch(() => {});
  }, []);

  const afterVoucher = Math.max(0, subtotal - (isStaff ? staffDiscount : voucherDiscount));
  const maxPoints =
    user && !isStaff
      ? Math.min(user.points, Math.floor(afterVoucher * MAX_POINTS_RATIO))
      : 0;
  const clampedPoints = isStaff ? 0 : Math.min(Math.max(0, pointsToUse), maxPoints);
  const isFreeShip = freeShipThreshold > 0 && subtotal >= freeShipThreshold;
  const shippingFee = delivery === "ship" && subtotal > 0 ? (isFreeShip ? 0 : baseShippingFee) : 0;
  const total = Math.max(0, afterVoucher - clampedPoints) + shippingFee;
  const estEarnPoints = isStaff ? 0 : Math.round(Math.max(0, afterVoucher - clampedPoints) * 0.05);

  const handleApplyVoucher = async () => {
    const code = voucherInput.trim().toUpperCase();
    setVoucherErr("");
    if (!code) return;
    setVoucherLoading(true);
    try {
      const idToken = auth?.currentUser ? await auth.currentUser.getIdToken() : "";
      const res = await fetch("/api/validate-voucher", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({ code, subtotal }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.voucher) {
        setVoucherErr(data?.error || "Không thể kiểm tra mã lúc này, vui lòng thử lại.");
        return;
      }
      setAppliedVoucher(data.voucher);
      showToast(`Đã áp dụng mã ${code}!`);
    } catch {
      setVoucherErr("Không thể kiểm tra mã lúc này, vui lòng thử lại.");
    } finally {
      setVoucherLoading(false);
    }
  };

  // Auto-fill from user account (synced across devices)
  useEffect(() => {
    if (!user) return;
    setName((prev) => prev || user.name);
    setEmail((prev) => prev || user.email);
    setPhone((prev) => prev || user.savedPhone || user.linkedPhone || "");
    if (user.savedAddress) setAddress((prev) => prev || user.savedAddress || "");
  }, [user]);

  useEffect(() => {
    if (pointsToUse > maxPoints) setPointsToUse(maxPoints);
  }, [maxPoints, pointsToUse]);

  if (authLoading) {
    return (
      <div className="py-24 text-center text-sm text-forest/60">
        Đang chuẩn bị trang thanh toán...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-lg mx-auto bg-white/85 rounded-md p-10 text-center border border-forest/10 space-y-4">
        <h1 className="font-grotesk font-bold text-2xl">Cần đăng nhập để đặt hàng</h1>
        <p className="text-sm text-forest/70">
          Vui lòng đăng nhập bằng Google hoặc Email để đặt Merchandise và theo dõi đơn hàng.
        </p>
        <Link
          href="/tai-khoan"
          className="inline-flex h-11 px-7 rounded-sm bg-forest hover:bg-terra text-stonebg text-sm font-semibold items-center transition"
        >
          Đi tới trang Tài khoản →
        </Link>
      </div>
    );
  }

  if (!cart.length) {
    return (
      <div className="max-w-lg mx-auto bg-white/85 rounded-md p-10 text-center border border-forest/10 space-y-4">
        <h1 className="font-grotesk font-bold text-2xl">Giỏ hàng đang trống</h1>
        <p className="text-sm text-forest/70">Hãy thêm sản phẩm vào giỏ trước khi thanh toán.</p>
        <Link
          href="/mer"
          className="inline-flex h-11 px-7 rounded-sm bg-forest hover:bg-terra text-stonebg text-sm font-semibold items-center transition"
        >
          Khám phá cửa hàng Mer →
        </Link>
      </div>
    );
  }

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setStockError(null);
    if (!name.trim() || phone.trim().length < 9) {
      return showToast("Vui lòng nhập đầy đủ Họ tên và SĐT nhận hàng.");
    }
    if (delivery === "ship" && address.trim().length < 8) {
      return showToast("Vui lòng nhập địa chỉ giao hàng chi tiết.");
    }
    if (!db) return showToast("Hệ thống đang bảo trì tạm thời, vui lòng thử lại sau ít phút.");

    setSubmitting(true);
    try {
      const cleanItems = cart.map((it) => ({
        id: String(it.id || ""),
        slug: String(it.slug || ""),
        name: String(it.name || "Sản phẩm"),
        price: Number(it.price) || 0,
        img: String(it.img || ""),
        variant: String(it.variant || "Tiêu chuẩn"),
        qty: Math.max(1, Number(it.qty) || 1),
      }));

      // Atomic single server-side transaction: generate unique order_code + recompute price + deduct stock & points + lock voucher
      let orderId = "";
      let orderCode = "";
      let idToken = "";
      try {
        idToken = auth?.currentUser ? await auth.currentUser.getIdToken(true) : "";
        const idemKey = idempotencyKeyRef.current || makeIdempotencyKey();
        idempotencyKeyRef.current = idemKey;
        const res = await fetch("/api/merch/create-order", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${idToken}`,
            "Idempotency-Key": idemKey,
          },
          body: JSON.stringify({
            idempotency_key: idemKey,
            customer_name: name.trim(),
            customer_phone: phone.trim(),
            customer_email: email.trim() || user.email,
            delivery_method: delivery,
            shipping_address: delivery === "ship" ? address.trim() : "",
            pickup_slot: delivery === "pickup" ? pickupSlot : "",
            note: note.trim(),
            items: cleanItems,
            voucher_code: appliedVoucher ? (appliedVoucher.id || appliedVoucher.code) : "",
            points_used: clampedPoints,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error || "Không thể tạo đơn hàng. Vui lòng thử lại.");
        }
        orderId = String(data?.id || "");
        orderCode = String(data?.orderCode || "");
        idempotencyKeyRef.current = makeIdempotencyKey();
      } catch (stockErr: unknown) {
        setStockError(
          stockErr instanceof Error
            ? stockErr.message
            : "Sản phẩm trong giỏ hiện không đủ số lượng tồn kho."
        );
        setSubmitting(false);
        return;
      }

      // Save phone & shipping address to user account for cross-device checkout
      if (db && user) {
        updateDoc(doc(db, "users", user.uid), {
          saved_phone: phone.trim().slice(0, 20),
          saved_address: address.trim().slice(0, 300),
          updated_at: serverTimestamp(),
        }).catch(() => {});
      }

      // 4. Fire-and-forget authenticated order confirmation email via Gmail SMTP API
      if (idToken && (orderId || orderCode)) {
        fetch("/api/send-order-email", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ orderId, orderCode }),
        }).catch(() => {});
      }

      clearSelectedFromCart();
      showToast(`Đã tạo đơn hàng #${orderCode}!`);
      router.push(`/don-hang/${encodeURIComponent(orderCode)}`);
    } catch (err) {
      console.error("Place order error:", err);
      showToast("Không thể tạo đơn hàng lúc này. Vui lòng thử lại.");
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-terra">
            Checkout · VietQR Only · Tự hủy sau 30 phút
          </p>
          <h1 className="font-grotesk font-semibold text-3xl md:text-5xl tracking-tight mt-1">
            Xác nhận <span className="font-serif italic font-normal text-terra">đơn hàng</span>
          </h1>
        </div>
        <Link
          href="/mer"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm border border-forest/15 hover:border-forest text-xs font-semibold transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Tiếp tục chọn món
        </Link>
      </div>

      {stockError && (
        <div className="p-4 rounded-sm bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
          {stockError}
        </div>
      )}

      <form onSubmit={handlePlaceOrder} className="grid lg:grid-cols-12 gap-7 items-start">
        {/* Left: Receiver & Delivery Form */}
        <div className="lg:col-span-7 bg-white/85 rounded-md p-6 md:p-8 border border-forest/10 space-y-6 text-xs">
          <div className="space-y-3">
            <h2 className="font-grotesk font-bold text-lg text-forest">
              1. Hình thức nhận hàng
            </h2>
            <div className="grid sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setDelivery("pickup")}
                className={`p-4 rounded-sm border-2 text-left cursor-pointer transition flex items-start gap-3 ${
                  delivery === "pickup"
                    ? "border-forest bg-forest text-stonebg"
                    : "border-forest/10 bg-stonebg/60 hover:border-forest/30"
                }`}
              >
                <Store className="w-5 h-5 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold text-sm">Nhận tại quán · 0đ</div>
                  <div className="opacity-75 mt-0.5">Ghé quầy Aurora (123 Đường Ven Hồ, Hà Nội) lấy hàng</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setDelivery("ship")}
                className={`p-4 rounded-sm border-2 text-left cursor-pointer transition flex items-start gap-3 ${
                  delivery === "ship"
                    ? "border-forest bg-forest text-stonebg"
                    : "border-forest/10 bg-stonebg/60 hover:border-forest/30"
                }`}
              >
                <Truck className="w-5 h-5 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold text-sm">Giao hàng tận nơi · 30.000đ</div>
                  <div className="opacity-75 mt-0.5">Đóng gói hộp kraft chống sốc</div>
                </div>
              </button>
            </div>
          </div>

          <div className="space-y-3 pt-4 border-t border-forest/10">
            <h2 className="font-grotesk font-bold text-lg text-forest">
              2. Thông tin người nhận
            </h2>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="font-semibold block mb-1">Họ và tên *</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Nguyễn Minh Anh"
                  className="w-full h-11 px-4 rounded-sm bg-stonebg border border-forest/15 focus:outline-none focus:ring-2 focus:ring-terra"
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Số điện thoại nhận hàng *</label>
                <input
                  required
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="0912 345 678"
                  className="w-full h-11 px-4 rounded-sm bg-stonebg border border-forest/15 font-mono focus:outline-none focus:ring-2 focus:ring-terra"
                />
              </div>
            </div>
            <div>
              <label className="font-semibold block mb-1">Email nhận xác nhận đơn</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ban@email.com"
                className="w-full h-11 px-4 rounded-sm bg-stonebg border border-forest/15 focus:outline-none focus:ring-2 focus:ring-terra"
              />
            </div>

            {delivery === "ship" ? (
              <div>
                <label className="font-semibold block mb-1">Địa chỉ giao hàng chi tiết *</label>
                <textarea
                  required
                  rows={2}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Số nhà, tên đường, phường/xã, quận/huyện, tỉnh/TP..."
                  className="w-full p-3.5 rounded-sm bg-stonebg border border-forest/15 focus:outline-none focus:ring-2 focus:ring-terra"
                />
              </div>
            ) : (
              <div>
                <label className="font-semibold block mb-1">Khung giờ dự kiến ghé lấy</label>
                <select
                  value={pickupSlot}
                  onChange={(e) => setPickupSlot(e.target.value)}
                  className="w-full h-11 px-4 rounded-sm bg-stonebg border border-forest/15 font-medium"
                >
                  <option>Hôm nay · 16:00 – 18:00</option>
                  <option>Hôm nay · 18:00 – 21:00</option>
                  <option>Ngày mai · 08:00 – 12:00</option>
                  <option>Ngày mai · 13:00 – 18:00</option>
                </select>
              </div>
            )}

            <div>
              <label className="font-semibold block mb-1">Ghi chú đơn hàng (không bắt buộc)</label>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="VD: Gói làm quà tặng, giao giờ hành chính..."
                className="w-full h-11 px-4 rounded-sm bg-stonebg border border-forest/15"
              />
            </div>
          </div>
        </div>

        {/* Right: Order Summary & Points */}
        <div className="lg:col-span-5 bg-white/85 rounded-md p-6 md:p-7 border border-forest/10 shadow-lg space-y-5 text-xs">
          <h2 className="font-grotesk font-bold text-lg text-forest">
            3. Tóm tắt đơn hàng ({cart.reduce((s, c) => s + c.qty, 0)} SP)
          </h2>

          <div className="divide-y divide-forest/10 max-h-64 overflow-y-auto pr-1">
            {cart.map((item) => (
              <div
                key={`${item.id}-${item.variant}`}
                className="py-3 flex gap-3 items-center"
              >
                <img
                  src={item.img}
                  alt={item.name}
                  className="w-12 h-12 rounded-sm object-cover shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-forest truncate">{item.name}</div>
                  <div className="text-forest/60">
                    {item.variant} × {item.qty}
                  </div>
                </div>
                <div className="font-bold text-forest shrink-0">
                  {formatVND(item.price * item.qty)}
                </div>
              </div>
            ))}
          </div>

          {profileSyncing ? (
            <div className="p-4 rounded-sm bg-stonebg border border-forest/10 text-xs text-forest/70 animate-pulse">
              Đang đồng bộ điểm &amp; đặc quyền thành viên...
            </div>
          ) : isStaff ? (
            <div className="p-4 rounded-sm bg-forest text-stonebg space-y-1.5 border border-ochre/30">
              <div className="flex items-center justify-between">
                <span className="font-bold text-ochre flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" /> Đặc quyền Nhân viên Aurora (-20%)
                </span>
                <span className="font-bold text-amber-300">-{formatVND(staffDiscount)}</span>
              </div>
              <p className="text-[11px] text-stonebg/75 leading-relaxed">
                Tự động giảm 20% tiền hàng cho tài khoản Staff ({user.staffRoleLabel || "Nhân viên"}). Không cộng dồn mã voucher và không áp dụng tích/dùng điểm.
              </p>
            </div>
          ) : (
            <>
              {/* Points Picker (<= 20% subtotal) */}
              <div className="p-4 rounded-sm bg-stonebg space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold flex items-center gap-1.5">
                    <Coins className="w-4 h-4 text-terra" /> Dùng điểm tích lũy (≤ 20%)
                  </span>
                  <span className="text-forest/60">Có {formatVND(user.points)}</span>
                </div>
                {maxPoints > 0 ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={0}
                      max={maxPoints}
                      step={1000}
                      value={clampedPoints}
                      onChange={(e) => setPointsToUse(Number(e.target.value))}
                      className="flex-1 accent-terra"
                    />
                    <button
                      type="button"
                      onClick={() => setPointsToUse(clampedPoints === maxPoints ? 0 : maxPoints)}
                      className="px-3 py-1 rounded-sm bg-forest text-stonebg font-semibold cursor-pointer shrink-0"
                    >
                      {clampedPoints === maxPoints ? "Bỏ dùng" : `Tối đa`}
                    </button>
                  </div>
                ) : (
                  <p className="text-[11px] text-forest/60">
                    {user.points === 0
                      ? "Liên kết SĐT tại quán để dùng điểm tích lũy giảm tối đa 20%."
                      : "Không đủ điểm áp dụng."}
                  </p>
                )}
                {clampedPoints > 0 && (
                  <div className="text-emerald-700 font-semibold">
                    Giảm ngay -{formatVND(clampedPoints)}
                  </div>
                )}
              </div>

              {/* Voucher Input (Mer Online) */}
              <div className="p-4 rounded-sm bg-stonebg space-y-2">
                <div className="font-semibold flex items-center gap-1.5 text-forest">
                  <Tag className="w-4 h-4 text-terra" /> Mã giảm giá Mer Online
                </div>
                {appliedVoucher ? (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-sm bg-emerald-50 border border-emerald-200 text-xs">
                    <div>
                      <strong className="font-mono text-emerald-800">{appliedVoucher.code}</strong>
                      <span className="text-emerald-700 ml-1.5">· {appliedVoucher.label}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAppliedVoucher(null);
                        setVoucherInput("");
                      }}
                      className="text-red-600 font-semibold hover:underline cursor-pointer"
                    >
                      Bỏ
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={voucherInput}
                      onChange={(e) => setVoucherInput(e.target.value.toUpperCase())}
                      placeholder="Nhập mã voucher..."
                      className="flex-1 h-9 px-3 rounded-sm bg-white border border-forest/15 font-mono text-xs focus:outline-none focus:border-forest"
                    />
                    <button
                      type="button"
                      disabled={voucherLoading || !voucherInput.trim()}
                      onClick={handleApplyVoucher}
                      className="px-4 h-9 rounded-sm bg-forest hover:bg-terra disabled:opacity-50 text-stonebg text-xs font-semibold cursor-pointer transition shrink-0"
                    >
                      {voucherLoading ? "..." : "Áp dụng"}
                    </button>
                  </div>
                )}
                {voucherErr && (
                  <p className="text-[11px] text-red-600 font-medium">{voucherErr}</p>
                )}
              </div>
            </>
          )}

          <div className="space-y-1.5 text-sm pt-2 border-t border-forest/10">
            <div className="flex justify-between text-forest/70">
              <span>Tiền hàng</span>
              <span>{formatVND(subtotal)}</span>
            </div>
            {isStaff && staffDiscount > 0 && (
              <div className="flex justify-between text-emerald-700 font-semibold">
                <span>Đặc quyền Staff (-20%)</span>
                <span>-{formatVND(staffDiscount)}</span>
              </div>
            )}
            {!isStaff && voucherDiscount > 0 && (
              <div className="flex justify-between text-emerald-700 font-medium">
                <span>Mã giảm giá ({appliedVoucher?.code})</span>
                <span>-{formatVND(voucherDiscount)}</span>
              </div>
            )}
            {!isStaff && clampedPoints > 0 && (
              <div className="flex justify-between text-emerald-700 font-medium">
                <span>Trừ điểm</span>
                <span>-{formatVND(clampedPoints)}</span>
              </div>
            )}
            <div className="flex justify-between text-forest/70">
              <span>Phí giao hàng</span>
              <span>{formatVND(shippingFee)}</span>
            </div>
            <div className="flex justify-between font-grotesk font-bold text-2xl pt-2 border-t border-forest/15">
              <span>Tổng thanh toán</span>
              <span className="text-terra">{formatVND(total)}</span>
            </div>
            {!isStaff && (
              <div className="text-[11px] text-emerald-700">
                Dự kiến tích thêm ~{formatVND(estEarnPoints)} điểm sau khi hoàn tất đơn.
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting || profileSyncing}
            className="btn-sheen w-full h-12 rounded-sm bg-terra hover:bg-terradark text-white text-sm font-semibold cursor-pointer transition disabled:opacity-60"
          >
            {profileSyncing
              ? "Đang đồng bộ ưu đãi..."
              : submitting
              ? "Đang kiểm tra kho & tạo đơn..."
              : "Đặt hàng & Lấy mã VietQR →"}
          </button>

          <p className="text-[11px] text-forest/60 flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" /> Chỉ xác nhận đơn khi chuyển khoản VietQR thành công
          </p>
        </div>
      </form>
    </div>
  );
}
