"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Download,
  Package,
  Truck,
  X,
  XCircle,
} from "lucide-react";
import {
  collection,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { formatVND } from "@/lib/format";
import { fetchMerchProducts } from "@/lib/firestore-data";
import {
  buildMerchMemo,
  DEFAULT_BANK_CONFIG,
  getBankConfig,
  getMerchVietQrUrl,
  type BankConfig,
} from "@/lib/vietqr";
import { useApp } from "./AppProvider";

interface OrderDoc {
  id: string;
  order_code: string;
  transfer_memo?: string;
  status: string;
  customer_name?: string;
  customer_phone?: string;
  customer_email?: string;
  delivery_method?: string;
  shipping_address?: string;
  shipping_carrier?: string;
  tracking_code?: string;
  pickup_slot?: string;
  note?: string;
  items?: { id?: string; name: string; variant: string; qty: number; price: number; img?: string }[];
  subtotal?: number;
  shipping_fee?: number;
  points_used?: number;
  total?: number;
  createdAtMs: number;
}

const CANCEL_REASONS = [
  "Đổi ý không muốn mua nữa",
  "Đặt nhầm phiên bản / số lượng",
  "Muốn thay đổi địa chỉ nhận hàng",
  "Thời gian chờ chuyển khoản bất tiện",
];

const STEPS = [
  { key: "pending_payment", label: "Chờ CK", icon: Package },
  { key: "paid", label: "Đã thanh toán", icon: CheckCircle2 },
  { key: "packing", label: "Đang đóng gói", icon: Package },
  { key: "shipping", label: "Đang giao / Sẵn sàng", icon: Truck },
  { key: "completed", label: "Hoàn tất", icon: CheckCircle2 },
];

export function OrderTrackingClient({ orderCode }: { orderCode: string }) {
  const { showToast, user, authLoading, addToCart, setCartOpen } = useApp();
  const [order, setOrder] = useState<OrderDoc | null>(null);
  const [loading, setLoading] = useState(true);
  const [bankConfig, setBankConfig] = useState<BankConfig>(DEFAULT_BANK_CONFIG);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [cancelModal, setCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState(CANCEL_REASONS[0]);

  useEffect(() => {
    getBankConfig().then(setBankConfig).catch(() => {});
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const autoCancellingRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (authLoading) return;
    if (!db || !orderCode || !user?.uid) {
      setOrder(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    const q = query(
      collection(db, "merch_orders"),
      where("order_code", "==", orderCode),
      where("uid", "==", user.uid)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (snap.empty) {
          setOrder(null);
        } else {
          const d = snap.docs[0];
          const data = d.data();
          const ts =
            data.created_at && typeof data.created_at.toMillis === "function"
              ? data.created_at.toMillis()
              : Date.now();
          // Atomic server-side auto-cancel after 30 minutes (refunds stock + voucher + points)
          if (
            data.status === "pending_payment" &&
            Date.now() - ts > 30 * 60 * 1000 &&
            !autoCancellingRef.current.has(d.id)
          ) {
            autoCancellingRef.current.add(d.id);
            auth?.currentUser
              ?.getIdToken()
              .then((idToken) =>
                fetch("/api/merch/cancel-order", {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${idToken}`,
                  },
                  body: JSON.stringify({
                    orderId: d.id,
                    reason: "Tự động hủy quá 30 phút chưa thanh toán",
                  }),
                })
              )
              .catch(() => {})
              .finally(() => {
                autoCancellingRef.current.delete(d.id);
              });
          }
          setOrder({ id: d.id, ...(data as Omit<OrderDoc, "id" | "createdAtMs">), createdAtMs: ts });
        }
        setLoading(false);
      },
      () => setLoading(false)
    );
    return () => unsub();
  }, [orderCode, user?.uid, authLoading]);

  if (loading || authLoading) {
    return (
      <div className="py-24 text-center text-sm text-forest/60">
        Đang tải thông tin đơn hàng #{orderCode}...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-lg mx-auto bg-white/85 rounded-md p-10 text-center border border-forest/10 space-y-4">
        <h1 className="font-grotesk font-bold text-2xl">Vui lòng đăng nhập</h1>
        <p className="text-sm text-forest/70">
          Để bảo vệ thông tin cá nhân, bạn cần đăng nhập bằng tài khoản đã đặt đơn #{orderCode}.
        </p>
        <Link
          href="/tai-khoan"
          className="inline-flex h-11 px-6 rounded-sm bg-forest text-stonebg text-xs font-semibold items-center"
        >
          Đăng nhập tại Tài khoản
        </Link>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="max-w-lg mx-auto bg-white/85 rounded-md p-10 text-center border border-forest/10 space-y-4">
        <h1 className="font-grotesk font-bold text-2xl">Không tìm thấy đơn #{orderCode}</h1>
        <p className="text-sm text-forest/70">
          Vui lòng kiểm tra lại mã đơn hoặc mở mục Đơn Mer trong trang Tài khoản.
        </p>
        <Link
          href="/tai-khoan"
          className="inline-flex h-11 px-6 rounded-sm bg-forest text-stonebg text-xs font-semibold items-center"
        >
          Về trang Tài khoản
        </Link>
      </div>
    );
  }

  const memo = order.transfer_memo || buildMerchMemo(order.order_code);
  const qrUrl = getMerchVietQrUrl(order.total || 0, order.order_code, bankConfig);
  const remainSec = Math.max(0, Math.floor((order.createdAtMs + 30 * 60 * 1000 - nowMs) / 1000));
  const stepIndex = STEPS.findIndex(
    (s) => s.key === (order.status === "cancel_requested" ? "paid" : order.status)
  );

  const copyText = (val: string, label: string) => {
    navigator.clipboard?.writeText(val);
    showToast(`Đã sao chép ${label}: ${val}`);
  };

  const handleConfirmCancel = async () => {
    const fbUser = auth?.currentUser;
    if (!fbUser) {
      showToast("Vui lòng đăng nhập lại để hủy đơn.");
      return;
    }
    try {
      const idToken = await fbUser.getIdToken();
      const res = await fetch("/api/merch/cancel-order", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          orderId: order.id,
          reason: cancelReason,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data?.error || "Không thể hủy đơn lúc này.");
        return;
      }
      setCancelModal(false);
      if (data.status === "cancel_requested") {
        showToast(`Đã gửi yêu cầu hủy đơn #${order.order_code}!`);
      } else {
        const extra: string[] = [];
        if (data.refundedVoucher) extra.push(`hoàn mã ${data.refundedVoucher}`);
        if (Number(data.refundedPoints) > 0) extra.push(`hoàn ${Number(data.refundedPoints).toLocaleString("vi-VN")} điểm`);
        showToast(`Đã hủy đơn #${order.order_code}${extra.length ? ` (${extra.join(", ")})` : ""}!`);
      }
    } catch {
      showToast("Lỗi kết nối khi hủy đơn hàng.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-terra">
            Theo dõi đơn hàng trực tuyến
          </p>
          <h1 className="font-grotesk font-semibold text-3xl md:text-4xl tracking-tight mt-1">
            Đơn hàng <span className="font-mono text-terra">#{order.order_code}</span>
          </h1>
        </div>
        <Link
          href="/tai-khoan"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm border border-forest/15 hover:border-forest text-xs font-semibold transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Tất cả đơn hàng
        </Link>
      </div>

      {/* Visual Stepper */}
      {order.status === "cancelled" ? (
        <div className="p-5 rounded-sm bg-red-50 border border-red-200 flex items-center gap-3 text-sm text-red-800">
          <XCircle className="w-6 h-6 shrink-0" />
          <div>
            <strong>Đơn hàng đã bị hủy.</strong> Nếu cần đặt lại, bạn có thể chọn sản phẩm tại cửa hàng Merchandise.
          </div>
        </div>
      ) : (
        <div className="bg-white/85 rounded-md p-5 md:p-6 border border-forest/10 overflow-x-auto">
          <div className="flex items-center justify-between min-w-[520px] gap-2">
            {STEPS.map((st, idx) => {
              const active = idx <= stepIndex;
              const Icon = st.icon;
              return (
                <div key={st.key} className="flex-1 flex flex-col items-center text-center gap-1.5 relative">
                  <div
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition ${
                      active ? "bg-forest text-stonebg" : "bg-stonebg text-forest/35"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <span
                    className={`text-[11px] font-semibold ${
                      active ? "text-forest" : "text-forest/40"
                    }`}
                  >
                    {st.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Shipping Tracking Card */}
      {(order.tracking_code || order.shipping_carrier) && order.status !== "cancelled" && (
        <div className="bg-white/90 rounded-md p-4 md:p-5 border border-forest/15 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-forest text-stonebg flex items-center justify-center shrink-0">
              <Truck className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[11px] font-mono uppercase tracking-widest text-forest/55">
                Thông tin vận đơn{order.shipping_carrier ? ` · ${order.shipping_carrier}` : ""}
              </div>
              <div className="font-mono font-bold text-base text-forest mt-0.5">
                {order.tracking_code || "Đang cập nhật mã vận đơn"}
              </div>
            </div>
          </div>
          {order.tracking_code && (
            <button
              type="button"
              onClick={() => copyText(order.tracking_code!, "mã vận đơn")}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-sm bg-stonebg hover:bg-forest hover:text-stonebg text-xs font-semibold transition cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" /> Sao chép mã vận đơn
            </button>
          )}
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-7 items-start">
        {/* Left: VietQR Payment Card or Paid Confirmation */}
        <div className="lg:col-span-5 bg-white/90 rounded-md p-6 border border-forest/10 shadow-lg text-center space-y-4">
          {order.status === "pending_payment" ? (
            <>
              <div className="text-[11px] font-mono uppercase tracking-widest text-terra">
                Hết hạn sau:{" "}
                <strong className="text-sm">
                  {String(Math.floor(remainSec / 60)).padStart(2, "0")}:
                  {String(remainSec % 60).padStart(2, "0")}
                </strong>
              </div>
              <h2 className="font-grotesk font-bold text-2xl">Quét mã VietQR</h2>
              <div className="mx-auto w-56 rounded-sm bg-white border border-forest/15 p-2 shadow-sm">
                <img src={qrUrl} alt={`VietQR ${order.order_code}`} className="w-full h-auto rounded-sm" />
              </div>
              <a
                href={qrUrl}
                download={`VietQR-${order.order_code}.png`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-sm bg-stonebg hover:bg-forest/10 text-xs font-semibold transition"
              >
                <Download className="w-3.5 h-3.5" /> Tải mã QR
              </a>
              <div className="bg-stonebg rounded-sm p-4 text-xs text-left space-y-2">
                <div className="flex justify-between">
                  <span className="text-forest/60">Ngân hàng</span>
                  <span className="font-semibold">{bankConfig.bankName}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-forest/60">Số tài khoản</span>
                  <button
                    type="button"
                    onClick={() => copyText(bankConfig.accountNo, "STK")}
                    className="font-mono font-bold inline-flex items-center gap-1 cursor-pointer hover:text-terra"
                  >
                    {bankConfig.accountNo} <Copy className="w-3 h-3" />
                  </button>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-forest/60">Số tiền</span>
                  <button
                    type="button"
                    onClick={() => copyText(String(order.total || 0), "số tiền")}
                    className="font-mono font-bold text-terra inline-flex items-center gap-1 cursor-pointer"
                  >
                    {formatVND(order.total || 0)} <Copy className="w-3 h-3" />
                  </button>
                </div>
                <div className="flex justify-between items-center pt-1 border-t border-forest/10">
                  <span className="text-forest/60">Nội dung CK</span>
                  <button
                    type="button"
                    onClick={() => copyText(memo, "nội dung CK")}
                    className="font-mono font-bold text-terra inline-flex items-center gap-1 cursor-pointer"
                  >
                    {memo} <Copy className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCancelModal(true)}
                className="w-full h-11 rounded-sm border border-red-300 text-red-700 hover:bg-red-50 text-xs font-semibold cursor-pointer transition"
              >
                Hủy đơn hàng
              </button>
            </>
          ) : order.status === "cancelled" ? (
            <div className="py-6 space-y-3 text-xs text-forest/70">
              <p>Đơn hàng đã hủy — không cần chuyển khoản.</p>
              <button
                type="button"
                onClick={async () => {
                  const list = order.items || [];
                  if (list.length === 0) {
                    showToast("Đơn hàng chưa có thông tin sản phẩm để mua lại.");
                    return;
                  }
                  const catalog = await fetchMerchProducts().catch(() => []);
                  list.forEach((it) => {
                    const matched = catalog.find(
                      (p) =>
                        p.id === it.id ||
                        p.slug === it.id ||
                        p.name === it.name
                    );
                    const fallbackSlug = String(it.id || "").replace(/^prod-/, "");
                    addToCart(
                      matched || {
                        id: it.id || it.name,
                        slug: fallbackSlug,
                        num: "",
                        name: it.name,
                        cat: "coffee",
                        catLabel: "Merchandise",
                        price: Number(it.price) || 0,
                        stock: 99,
                        rating: 5,
                        img: it.img || "",
                        gallery: it.img ? [it.img] : [],
                        variants: it.variant ? [it.variant] : [],
                        desc: "",
                        story: "",
                        specs: [],
                        reviews: [],
                      },
                      it.variant || undefined,
                      Number(it.qty) || 1
                    );
                  });
                  setCartOpen(true);
                  showToast(`Đã thêm ${list.length} sản phẩm vào giỏ hàng!`);
                }}
                className="inline-flex h-10 px-6 rounded-sm bg-forest hover:bg-terra text-stonebg font-semibold items-center cursor-pointer transition"
              >
                Mua lại sản phẩm
              </button>
            </div>
          ) : (
            <div className="py-8 space-y-3">
              <CheckCircle2 className="w-14 h-14 text-emerald-600 mx-auto" />
              <h2 className="font-grotesk font-bold text-2xl text-emerald-800">
                Đã nhận thanh toán!
              </h2>
              <p className="text-xs text-forest/70">
                Aurora đang chuẩn bị đơn hàng của bạn. Trạng thái sẽ tự động cập nhật ngay tại trang này.
              </p>
              {order.status === "paid" && (
                <button
                  type="button"
                  onClick={() => setCancelModal(true)}
                  className="px-5 py-2 rounded-sm border border-amber-300 text-amber-800 hover:bg-amber-50 text-xs font-semibold cursor-pointer"
                >
                  Yêu cầu hủy đơn
                </button>
              )}
            </div>
          )}
        </div>

        {/* Right: Order Items & Receiver Info */}
        <div className="lg:col-span-7 bg-white/85 rounded-md p-6 md:p-7 border border-forest/10 space-y-5 text-xs">
          <div>
            <h2 className="font-grotesk font-bold text-lg text-forest mb-2">
              Thông tin nhận hàng
            </h2>
            <div className="space-y-1 text-forest/80">
              <div>
                <strong>{order.customer_name}</strong> · <span className="font-mono">{order.customer_phone}</span>
              </div>
              <div>
                {order.delivery_method === "ship"
                  ? `Giao hàng: ${order.shipping_address || "Chưa rõ địa chỉ"}`
                  : `Nhận tại quán (${order.pickup_slot || "Trong giờ mở cửa"})`}
              </div>
              {order.note && <div className="text-amber-800">Ghi chú: {order.note}</div>}
            </div>
          </div>

          <div className="pt-4 border-t border-forest/10">
            <h2 className="font-grotesk font-bold text-lg text-forest mb-3">
              Chi tiết sản phẩm
            </h2>
            <div className="divide-y divide-forest/10">
              {(order.items || []).map((i, idx) => (
                <div key={idx} className="py-2.5 flex justify-between items-center gap-3">
                  <div>
                    <strong className="text-forest">{i.name}</strong>{" "}
                    <span className="text-forest/60">({i.variant}) × {i.qty}</span>
                  </div>
                  <span className="font-semibold">{formatVND(i.price * i.qty)}</span>
                </div>
              ))}
            </div>
            <div className="pt-3 mt-3 border-t border-forest/10 space-y-1 text-sm">
              <div className="flex justify-between text-forest/70">
                <span>Tiền hàng</span>
                <span>{formatVND(order.subtotal || 0)}</span>
              </div>
              {(order.points_used || 0) > 0 && (
                <div className="flex justify-between text-emerald-700 font-medium">
                  <span>Trừ điểm</span>
                  <span>-{formatVND(order.points_used || 0)}</span>
                </div>
              )}
              <div className="flex justify-between text-forest/70">
                <span>Phí ship</span>
                <span>{formatVND(order.shipping_fee || 0)}</span>
              </div>
              <div className="flex justify-between font-grotesk font-bold text-xl pt-2 border-t border-forest/15">
                <span>Tổng cộng</span>
                <span className="text-terra">{formatVND(order.total || 0)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Cancel Reason Dialog */}
      {cancelModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-stonebg rounded-md w-full max-w-md p-6 shadow-2xl space-y-4 relative">
            <button
              type="button"
              onClick={() => setCancelModal(false)}
              className="absolute top-5 right-5 w-8 h-8 rounded-full hover:bg-forest/10 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <h3 className="font-grotesk font-bold text-xl">
              {order.status === "paid" ? "Yêu cầu hủy đơn đã CK" : "Xác nhận hủy đơn"}
            </h3>
            <p className="text-xs text-forest/65">Chọn lý do để cửa hàng hỗ trợ nhanh hơn:</p>
            <div className="space-y-2 text-xs">
              {CANCEL_REASONS.map((r) => (
                <label
                  key={r}
                  className="flex items-center gap-2.5 p-3 rounded-sm bg-white/85 border border-forest/10 cursor-pointer"
                >
                  <input
                    type="radio"
                    name="cancelReason"
                    checked={cancelReason === r}
                    onChange={() => setCancelReason(r)}
                    className="accent-terra"
                  />
                  <span>{r}</span>
                </label>
              ))}
            </div>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCancelModal(false)}
                className="flex-1 h-11 rounded-sm bg-white border border-forest/15 text-xs font-semibold cursor-pointer"
              >
                Quay lại
              </button>
              <button
                type="button"
                onClick={handleConfirmCancel}
                className="flex-1 h-11 rounded-sm bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
              >
                Xác nhận hủy
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
