"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  BadgeCheck,
  Calendar,
  Coins,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Heart,
  Lock,
  Mail,
  MailCheck,
  MapPin,
  Phone,
  Plus,
  ShieldCheck,
  Star,
  X,
} from "lucide-react";
import { fetchMerchProducts } from "@/lib/firestore-data";
import {
  buildReviewDocId,
  canEditReview,
  groupOrderReviewProducts,
} from "@/lib/merch-review";
import type { MerchProduct } from "@/lib/types";
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { formatAuthError, formatVND } from "@/lib/format";
import { useApp } from "./AppProvider";

interface MerchOrderRow {
  id: string;
  order_code: string;
  status: string;
  total: number;
  delivery_method: string;
  items: { id: string; name: string; variant: string; qty: number; price?: number; img?: string }[];
  createdAtMs: number;
}

interface MyReviewRow {
  id: string;
  order_id: string;
  product_id: string;
  product_name: string;
  variant: string;
  rating: number;
  comment: string;
  approved: boolean;
  edit_count: number;
}

interface DineOrderItem {
  id: string;
  name: string;
  qty: number;
  price: number;
  note?: string;
}

interface DineOrderRow {
  id: string;
  orderId?: string;
  table_id: string;
  total: number;
  subtotal?: number;
  discount?: number;
  points_used?: number;
  points_earned?: number;
  voucher_code?: string;
  payment_method?: string;
  dateLabel: string;
  itemsSummary: string;
  isManualAdjust?: boolean;
  inlineItems?: DineOrderItem[];
}

interface BookingRow {
  id: string;
  booking_code?: string;
  table_id?: string;
  booking_time?: string;
  booking_date?: string;
  guest_count?: number;
  guests?: number;
  note?: string;
  status: string;
}

const BOOKING_STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  pending_confirm: { label: "Chờ xác nhận", cls: "text-amber-700" },
  reserved: { label: "Đã xác nhận", cls: "text-emerald-700" },
  checked_in: { label: "Đã nhận bàn", cls: "text-emerald-800" },
  expired: { label: "Quá hạn", cls: "text-orange-700" },
  cancelled: { label: "Đã hủy", cls: "text-red-600" },
};

const GOOGLE_MAPS_REVIEW_URL =
  process.env.NEXT_PUBLIC_GOOGLE_MAPS_REVIEW_URL ||
  "https://www.google.com/maps/search/?api=1&query=Aurora+Coffee+%26+Lounge+So+123+Duong+Ven+Ho+Ha+Noi";

const STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  pending_payment: { label: "Chờ CK", cls: "text-amber-700" },
  paid: { label: "Đã thanh toán", cls: "text-emerald-700" },
  cancel_requested: { label: "Chờ hủy", cls: "text-orange-700" },
  packing: { label: "Đang đóng gói", cls: "text-blue-700" },
  shipping: { label: "Đang giao", cls: "text-indigo-700" },
  completed: { label: "Hoàn tất", cls: "text-emerald-700" },
  cancelled: { label: "Đã hủy", cls: "text-red-600" },
};

export function AccountClient() {
  const {
    user,
    authLoading,
    profileSyncing,
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    resetPassword,
    resendVerificationEmail,
    reloadUser,
    logout,
    showToast,
    wishlist,
    toggleWishlist,
    addToCart,
    setCartOpen,
  } = useApp();

  const [authMode, setAuthMode] = useState<"login" | "register" | "forgot">("login");
  const [tab, setTab] = useState<"link" | "vouchers" | "bookings" | "dine" | "merch" | "wishlist">("link");
  const [revealedVoucherIds, setRevealedVoucherIds] = useState<Set<string>>(new Set());
  const [myVouchers, setMyVouchers] = useState<Array<{
    id: string;
    code: string;
    campaign_name: string;
    source: string;
    scope: string;
    type: string;
    value: number;
    max_discount: number;
    min_bill: number;
    owner_only: boolean;
    custom_message: string;
    valid_from_ms: number;
    valid_to_ms: number;
    status: "available" | "upcoming" | "used" | "expired";
  }>>([]);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPw, setLoginPw] = useState("");
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotSent, setForgotSent] = useState(false);
  const [forgotError, setForgotError] = useState<string | null>(null);
  const [forgotCooldown, setForgotCooldown] = useState(0);

  useEffect(() => {
    if (forgotCooldown <= 0) return;
    const t = setTimeout(() => setForgotCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [forgotCooldown]);
  const [cancelOrderTarget, setCancelOrderTarget] = useState<MerchOrderRow | null>(null);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [regName, setRegName] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPw, setRegPw] = useState("");
  const [regPw2, setRegPw2] = useState("");
  const [regOtpToken, setRegOtpToken] = useState<string | null>(null);
  const [regOtpInput, setRegOtpInput] = useState("");
  const [regOtpErr, setRegOtpErr] = useState<string | null>(null);
  const [regOtpCooldown, setRegOtpCooldown] = useState(0);

  useEffect(() => {
    if (regOtpCooldown <= 0) return;
    const t = setTimeout(() => setRegOtpCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [regOtpCooldown]);
  const [linkPhone, setLinkPhone] = useState("");
  const [otpToken, setOtpToken] = useState<string | null>(null);
  const [otpInput, setOtpInput] = useState("");
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [pendingLink, setPendingLink] = useState<{
    id: string;
    phone: string;
    code: string;
  } | null>(null);
  const [merchOrders, setMerchOrders] = useState<MerchOrderRow[]>([]);
  const [dineOrders, setDineOrders] = useState<DineOrderRow[]>([]);
  const [expandedDineId, setExpandedDineId] = useState<string | null>(null);
  const [dineItemsCache, setDineItemsCache] = useState<Record<string, DineOrderItem[]>>({});
  const [dineItemsLoading, setDineItemsLoading] = useState<string | null>(null);
  const [myBookings, setMyBookings] = useState<BookingRow[]>([]);
  const [allProducts, setAllProducts] = useState<MerchProduct[]>([]);
  const [myReviews, setMyReviews] = useState<MyReviewRow[]>([]);
  const [reviewModalOrder, setReviewModalOrder] = useState<MerchOrderRow | null>(null);
  const [selectedReviewProductId, setSelectedReviewProductId] = useState<string>("");
  const [reviewStars, setReviewStars] = useState(5);
  const [reviewText, setReviewText] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const autoCancellingRef = useRef<Set<string>>(new Set());

  // Realtime subscribe to user's merch_orders + server-side auto-cancel expired >30m
  useEffect(() => {
    if (!db || !user) return;
    const q = query(collection(db, "merch_orders"), where("uid", "==", user.uid));
    const unsub = onSnapshot(q, (snap) => {
      const now = Date.now();
      const rows: MerchOrderRow[] = [];
      snap.docs.forEach((docSnap) => {
        const d = docSnap.data();
        const ts =
          d.created_at && typeof d.created_at.toMillis === "function"
            ? d.created_at.toMillis()
            : now;
        const status = String(d.status || "pending_payment");

        // Trigger atomic server-side cancel (refunds stock + voucher + points)
        if (
          status === "pending_payment" &&
          now - ts > 30 * 60 * 1000 &&
          !autoCancellingRef.current.has(docSnap.id)
        ) {
          autoCancellingRef.current.add(docSnap.id);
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
                  orderId: docSnap.id,
                  reason: "Tự động hủy quá 30 phút chưa thanh toán",
                }),
              })
            )
            .catch(() => {})
            .finally(() => {
              autoCancellingRef.current.delete(docSnap.id);
            });
        }

        rows.push({
          id: docSnap.id,
          order_code: String(d.order_code || docSnap.id),
          status,
          total: Number(d.total) || 0,
          delivery_method: String(d.delivery_method || "pickup"),
          items: Array.isArray(d.items) ? d.items : [],
          createdAtMs: ts,
        });
      });
      rows.sort((a, b) => b.createdAtMs - a.createdAtMs);
      setMerchOrders(rows);
    });
    return () => unsub();
  }, [user?.uid]);

  // Realtime subscribe to user's own reviews (single-field query, no composite index needed)
  useEffect(() => {
    if (!db || !user) {
      setMyReviews([]);
      return;
    }
    const q = query(collection(db, "merch_reviews"), where("uid", "==", user.uid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: MyReviewRow[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            order_id: String(d.order_id || ""),
            product_id: String(d.product_id || ""),
            product_name: String(d.product_name || ""),
            variant: String(d.variant || "Tiêu chuẩn"),
            rating: Number(d.rating) || 5,
            comment: String(d.comment || ""),
            approved: Boolean(d.approved),
            edit_count: Number(d.edit_count || 0),
          };
        });
        setMyReviews(list);
      },
      () => {}
    );
    return () => unsub();
  }, [user?.uid]);

  // Check existing pending phone_link_requests + refresh profile when approved
  useEffect(() => {
    if (!db || !user) return;
    const q = query(
      collection(db, "phone_link_requests"),
      where("uid", "==", user.uid),
      where("status", "==", "pending_link")
    );
    const unsub = onSnapshot(q, (snap) => {
      if (snap.empty) {
        setPendingLink(null);
      } else {
        const docSnap = snap.docs[0];
        const d = docSnap.data();
        setPendingLink({
          id: docSnap.id,
          phone: String(d.phone || ""),
          code: String(d.verification_code || ""),
        });
      }
    });
    return () => unsub();
  }, [user?.uid]);

  const handleCancelLinkRequest = async () => {
    if (!db || !pendingLink) return;
    try {
      await updateDoc(doc(db, "phone_link_requests", pendingLink.id), {
        status: "cancelled",
        updated_at: serverTimestamp(),
      });
      setPendingLink(null);
      showToast("Đã hủy yêu cầu liên kết SĐT.");
    } catch {
      showToast("Không thể hủy yêu cầu lúc này.");
    }
  };

  // Load products for Wishlist tab
  useEffect(() => {
    if (tab !== "wishlist" || allProducts.length > 0) return;
    fetchMerchProducts().then(setAllProducts).catch(() => {});
  }, [tab, allProducts.length]);

  // Realtime subscribe to user's bookings (by user_uid and/or linkedPhone)
  useEffect(() => {
    if (!db || !user) {
      setMyBookings([]);
      return;
    }
    const merged = new Map<string, BookingRow>();
    const syncList = () => {
      const list = Array.from(merged.values()).sort((a, b) =>
        String(b.booking_time || b.booking_date || "").localeCompare(
          String(a.booking_time || a.booking_date || "")
        )
      );
      setMyBookings(list);
    };
    const unsubs: (() => void)[] = [];
    unsubs.push(
      onSnapshot(
        query(collection(db, "bookings"), where("user_uid", "==", user.uid)),
        (snap) => {
          snap.docs.forEach((d) => merged.set(d.id, { id: d.id, ...(d.data() as Omit<BookingRow, "id">) }));
          syncList();
        }
      )
    );
    if (user.linkedPhone) {
      unsubs.push(
        onSnapshot(
          query(collection(db, "bookings"), where("customer_phone", "==", user.linkedPhone)),
          (snap) => {
            snap.docs.forEach((d) => merged.set(d.id, { id: d.id, ...(d.data() as Omit<BookingRow, "id">) }));
            syncList();
          }
        )
      );
    }
    return () => unsubs.forEach((u) => u());
  }, [user?.uid, user?.linkedPhone]);

  const handleCancelBooking = async (bookingId: string, isGroup = false) => {
    const confirmMsg = isGroup
      ? "Bạn chắc chắn muốn hủy cả nhóm đặt bàn này?"
      : "Bạn chắc chắn muốn hủy lịch đặt bàn này?";
    if (!confirm(confirmMsg)) return;
    try {
      const fbUser = auth?.currentUser;
      if (!fbUser) {
        showToast("Vui lòng đăng nhập lại để hủy đặt bàn.");
        return;
      }
      const idToken = await fbUser.getIdToken();
      const resp = await fetch("/api/booking/cancel", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ bookingId, cancelGroup: true }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        showToast(data.error || "Không thể hủy lịch đặt bàn.");
        return;
      }
      showToast("Đã hủy lịch đặt bàn và giải phóng bàn trống!");
    } catch {
      showToast("Không thể hủy lịch đặt bàn lúc này.");
    }
  };

  // Load full dine-in orders & loyalty history via Admin SDK API (prevents strict Firestore rules from hiding loyalty_transactions)
  useEffect(() => {
    if (!user?.uid) {
      setDineOrders([]);
      setMyVouchers([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const fbUser = auth?.currentUser;
        if (!fbUser) return;
        const idToken = await fbUser.getIdToken();
        const [histRes, vRes] = await Promise.all([
          fetch("/api/member/history", { headers: { Authorization: `Bearer ${idToken}` } }),
          fetch("/api/member/vouchers", { headers: { Authorization: `Bearer ${idToken}` } }),
        ]);
        if (!cancelled && histRes.ok) {
          const data = await histRes.json();
          if (Array.isArray(data?.history)) setDineOrders(data.history as DineOrderRow[]);
        }
        if (!cancelled && vRes.ok) {
          const vData = await vRes.json();
          if (Array.isArray(vData?.vouchers)) setMyVouchers(vData.vouchers);
        }
      } catch {
        // ignore offline
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.uid, user?.linkedPhone]);

  const toggleDineOrderDetail = async (order: DineOrderRow) => {
    const targetOrderId = order.orderId;
    if (!targetOrderId) return;
    if (expandedDineId === order.id) {
      setExpandedDineId(null);
      return;
    }
    setExpandedDineId(order.id);
    if (dineItemsCache[order.id]) return;

    if (order.inlineItems && order.inlineItems.length > 0) {
      setDineItemsCache((prev) => ({ ...prev, [order.id]: order.inlineItems! }));
      return;
    }

    if (!db) return;
    setDineItemsLoading(order.id);
    try {
      const qItems = query(
        collection(db, "order_items"),
        where("order_id", "==", targetOrderId)
      );
      const snap = await getDocs(qItems);
      const items: DineOrderItem[] = snap.docs
        .map((docSnap) => {
          const it = docSnap.data();
          if (String(it.status || "").toLowerCase() === "cancelled") return null;
          return {
            id: docSnap.id,
            name: String(it.name || it.dish_name || it.title || "Món tại quán"),
            qty: Number(it.qty ?? it.quantity ?? 1) || 1,
            price: Number(it.price ?? it.unit_price ?? 0) || 0,
            note: it.note ? String(it.note) : undefined,
          } as DineOrderItem;
        })
        .filter((x): x is DineOrderItem => x !== null);
      setDineItemsCache((prev) => ({ ...prev, [order.id]: items }));
    } catch {
      setDineItemsCache((prev) => ({ ...prev, [order.id]: [] }));
    } finally {
      setDineItemsLoading(null);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await loginWithEmail(loginEmail, loginPw);
    } catch (err: unknown) {
      showToast(formatAuthError(err, "Đăng nhập thất bại. Vui lòng thử lại."));
    } finally {
      setBusy(false);
    }
  };

  const handleRequestRegOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegOtpErr(null);
    if (regPw.length < 6) return setRegOtpErr("Mật khẩu phải có ít nhất 6 ký tự.");
    if (regPw !== regPw2) return setRegOtpErr("Mật khẩu nhập lại chưa khớp!");
    setBusy(true);
    try {
      const res = await fetch("/api/auth/register-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: regName.trim(),
          email: regEmail.trim(),
          password: regPw,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.otpToken) {
        setRegOtpErr(data.error || "Không thể gửi mã OTP. Vui lòng thử lại.");
        return;
      }
      setRegOtpToken(String(data.otpToken));
      setRegOtpInput("");
      setRegOtpCooldown(60);
      showToast(`Đã gửi mã OTP 6 số tới ${regEmail.trim()}!`);
    } catch {
      setRegOtpErr("Lỗi kết nối. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyRegOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegOtpErr(null);
    const code = regOtpInput.trim();
    if (!/^\d{6}$/.test(code)) {
      return setRegOtpErr("Vui lòng nhập đủ 6 chữ số OTP.");
    }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/register-verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: regName.trim(),
          email: regEmail.trim(),
          password: regPw,
          otp: code,
          otpToken: regOtpToken,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setRegOtpErr(data.error || "Mã OTP không đúng hoặc đã hết hạn.");
        return;
      }
      showToast("Xác thực email & tạo tài khoản thành công!");
      await loginWithEmail(regEmail.trim(), regPw);
      setRegOtpToken(null);
      setRegOtpInput("");
    } catch (err: unknown) {
      setRegOtpErr(formatAuthError(err, "Không thể hoàn tất đăng ký. Vui lòng thử lại."));
    } finally {
      setBusy(false);
    }
  };

  const handleOpenForgot = () => {
    setForgotEmail(loginEmail.trim());
    setForgotSent(false);
    setForgotError(null);
    setAuthMode("forgot");
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (forgotCooldown > 0) return;
    const target = forgotEmail.trim();
    if (!target || !target.includes("@")) {
      setForgotError("Vui lòng nhập địa chỉ email hợp lệ.");
      return;
    }
    setBusy(true);
    setForgotError(null);
    setForgotSent(false);
    try {
      await resetPassword(target);
      setForgotSent(true);
      setForgotCooldown(60);
    } catch (err: unknown) {
      const errMsg = err instanceof Error && err.message ? err.message : "";
      setForgotError(
        errMsg || formatAuthError(err, "Không thể gửi email đặt lại mật khẩu lúc này.")
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSendPhoneOtp = async (mode: "link" | "change" = "link") => {
    if (!user) return;
    if (!user.emailVerified) {
      setOtpError("Bạn cần xác minh địa chỉ email trước khi liên kết hoặc đổi SĐT.");
      showToast("Vui lòng xác minh email trước.");
      return;
    }
    const cleanPhone = linkPhone.trim().replace(/\s+/g, "");
    if (!cleanPhone || cleanPhone.length < 9 || cleanPhone.length > 12) {
      return showToast("Vui lòng nhập SĐT hợp lệ (9–12 số).");
    }
    setOtpBusy(true);
    setOtpError(null);
    try {
      const idToken = auth?.currentUser ? await auth.currentUser.getIdToken(true) : "";
      const res = await fetch("/api/send-email-otp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ phone: cleanPhone, mode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setOtpError(data.error || "Không thể gửi mã OTP lúc này.");
        showToast(data.error || "Không thể gửi mã OTP.");
        return;
      }
      setOtpToken(data.token || "redis");
      setOtpInput("");
      showToast(`Đã gửi mã OTP 6 số tới ${user.email}!`);
    } catch {
      const msg = "Lỗi kết nối khi gửi mã OTP. Vui lòng thử lại.";
      setOtpError(msg);
      showToast(msg);
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyOtpAndSubmitLink = async (mode: "link" | "change" = "link") => {
    const cleanPhone = linkPhone.trim().replace(/\s+/g, "");
    const cleanOtp = otpInput.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      return showToast("Vui lòng nhập đủ 6 chữ số OTP.");
    }
    if (!user || !otpToken) return;
    setOtpBusy(true);
    setOtpError(null);
    try {
      const idToken = auth?.currentUser ? await auth.currentUser.getIdToken(true) : "";
      const res = await fetch("/api/verify-email-otp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          phone: cleanPhone,
          otp: cleanOtp,
          token: otpToken,
          mode,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.verified) {
        const msg = data.error || "Mã OTP không chính xác.";
        setOtpError(msg);
        showToast(msg);
        return;
      }

      setLinkPhone("");
      setOtpToken(null);
      setOtpInput("");
      await reloadUser();
      showToast(
        mode === "change"
          ? `Đã đổi SĐT liên kết sang ${data.linkedPhone} thành công!`
          : `Đã liên kết SĐT ${data.linkedPhone} thành công!`
      );
    } catch {
      const msg = "Không thể hoàn tất xác thực OTP lúc này.";
      setOtpError(msg);
      showToast(msg);
    } finally {
      setOtpBusy(false);
    }
  };

  const handleReorder = async (order: MerchOrderRow) => {
    const orderItems = order.items || [];
    if (orderItems.length === 0) {
      showToast("Không tìm thấy sản phẩm trong đơn này.");
      return;
    }
    let catalog = allProducts;
    if (catalog.length === 0) {
      catalog = await fetchMerchProducts().catch(() => []);
      if (catalog.length > 0) setAllProducts(catalog);
    }
    orderItems.forEach((it) => {
      const matched = catalog.find(
        (p) => p.id === it.id || p.slug === it.id || p.name === it.name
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
    showToast(`Đã thêm ${orderItems.length} sản phẩm từ đơn #${order.order_code} vào giỏ hàng!`);
  };

  const handleCancelOrder = async (order: MerchOrderRow) => {
    const fbUser = auth?.currentUser;
    if (!fbUser) {
      showToast("Vui lòng đăng nhập lại để hủy đơn.");
      return;
    }
    const isPaidRequest = order.status === "paid";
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
          reason: isPaidRequest
            ? "Khách yêu cầu hủy đơn đã CK"
            : "Khách tự hủy đơn chờ CK",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || "Không thể hủy đơn lúc này.");
        return;
      }
      setCancelOrderTarget(null);
      if (data.status === "cancel_requested") {
        showToast(`Đã gửi yêu cầu hủy đơn ${order.order_code}!`);
      } else {
        const extra: string[] = [];
        if (data.refundedVoucher) extra.push(`hoàn mã ${data.refundedVoucher}`);
        if (Number(data.refundedPoints) > 0) extra.push(`hoàn ${Number(data.refundedPoints).toLocaleString("vi-VN")} điểm`);
        showToast(
          `Đã hủy đơn ${order.order_code}${extra.length ? ` (${extra.join(", ")})` : ""}!`
        );
      }
    } catch {
      showToast("Lỗi kết nối khi hủy đơn hàng.");
    }
  };

  const reviewByKey = new Map<string, MyReviewRow>();
  const reviewByOrderName = new Map<string, MyReviewRow>();
  myReviews.forEach((r) => {
    if (r.order_id && r.product_id) {
      reviewByKey.set(buildReviewDocId(r.order_id, r.product_id), r);
    }
    if (r.order_id && r.product_name) {
      reviewByOrderName.set(`${r.order_id}__${r.product_name.trim().toLowerCase()}`, r);
    }
  });
  const findReviewForProduct = (orderId: string, productId: string, productName?: string) => {
    const direct = reviewByKey.get(buildReviewDocId(orderId, productId));
    if (direct) return direct;
    const normName = String(productName || "").trim().toLowerCase();
    return normName ? reviewByOrderName.get(`${orderId}__${normName}`) || null : null;
  };

  const selectReviewProduct = (order: MerchOrderRow, productId: string) => {
    setSelectedReviewProductId(productId);
    setReviewError(null);
    const prod = groupOrderReviewProducts(order.items || []).find((p) => p.productId === productId);
    const existing = findReviewForProduct(order.id, productId, prod?.name);
    if (existing) {
      setReviewStars(existing.rating);
      setReviewText(existing.comment);
    } else {
      setReviewStars(5);
      setReviewText("");
    }
  };

  const openReviewModal = (order: MerchOrderRow, preferredProductId?: string) => {
    const orderProducts = groupOrderReviewProducts(order.items || []);
    if (orderProducts.length === 0) return;
    const firstUnreviewed = orderProducts.find(
      (p) => !findReviewForProduct(order.id, p.productId, p.name)
    );
    const targetId =
      preferredProductId || firstUnreviewed?.productId || orderProducts[0].productId;
    setReviewModalOrder(order);
    selectReviewProduct(order, targetId);
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !reviewModalOrder || !selectedReviewProductId || reviewBusy) return;
    const fbUser = auth?.currentUser;
    if (!fbUser) {
      setReviewError("Vui lòng đăng nhập lại để gửi đánh giá.");
      return;
    }

    const orderProducts = groupOrderReviewProducts(reviewModalOrder.items || []);
    const activeProduct = orderProducts.find(
      (p) => p.productId === selectedReviewProductId
    );
    if (!activeProduct) return;

    const existing = findReviewForProduct(
      reviewModalOrder.id,
      activeProduct.productId,
      activeProduct.name
    );
    const isEdit = Boolean(existing);
    if (isEdit && existing && !canEditReview(existing.edit_count)) {
      setReviewError("Bạn đã dùng hết 1 lượt chỉnh sửa cho sản phẩm này.");
      return;
    }

    const trimmed = reviewText.trim();
    if (!trimmed) {
      setReviewError("Vui lòng nhập nội dung nhận xét.");
      return;
    }

    setReviewBusy(true);
    setReviewError(null);
    try {
      const idToken = await fbUser.getIdToken();
      const res = await fetch("/api/merch/review", {
        method: isEdit ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(
          isEdit
            ? {
                reviewId: existing!.id,
                orderId: reviewModalOrder.id,
                productId: activeProduct.productId,
                rating: reviewStars,
                comment: trimmed,
              }
            : {
                orderId: reviewModalOrder.id,
                productId: activeProduct.productId,
                rating: reviewStars,
                comment: trimmed,
              }
        ),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data.error || "Không thể lưu đánh giá lúc này.";
        setReviewError(msg);
        showToast(msg);
        return;
      }

      if (isEdit) {
        showToast(`Đã lưu chỉnh sửa đánh giá cho "${activeProduct.name}" (chờ duyệt lại)!`);
      } else {
        showToast(`Đã gửi đánh giá cho "${activeProduct.name}" chờ Admin duyệt!`);
      }

      // If creating on a multi-product order, auto-advance to the next unreviewed product
      if (!isEdit && orderProducts.length > 1) {
        const nextUnreviewed = orderProducts.find(
          (p) =>
            p.productId !== activeProduct.productId &&
            !reviewByKey.has(buildReviewDocId(reviewModalOrder.id, p.productId))
        );
        if (nextUnreviewed) {
          selectReviewProduct(reviewModalOrder, nextUnreviewed.productId);
          return;
        }
      }

      if (!isEdit && orderProducts.length === 1) {
        setReviewModalOrder(null);
        setSelectedReviewProductId("");
        setReviewText("");
        setReviewStars(5);
      }
    } catch {
      const msg = "Lỗi kết nối khi lưu đánh giá. Vui lòng thử lại.";
      setReviewError(msg);
      showToast(msg);
    } finally {
      setReviewBusy(false);
    }
  };

  if (authLoading) {
    return (
      <div className="py-24 text-center text-sm text-forest/60">
        Đang kiểm tra trạng thái đăng nhập...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="grid md:grid-cols-12 rounded-md overflow-hidden shadow-2xl border border-forest/10 max-w-4xl mx-auto">
        <div className="md:col-span-5 bg-forest text-stonebg p-8 md:p-10 flex flex-col justify-between gap-8">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-[0.26em] text-ochre">
              Member Pass
            </p>
            <h1 className="font-grotesk font-semibold text-4xl leading-[1.08] mt-3">
              Kết nối{" "}
              <span className="font-serif italic font-normal text-ochre">Aurora</span>
            </h1>
            <p className="text-xs md:text-sm text-stonebg/75 mt-4 leading-relaxed">
              Đăng nhập bằng Google hoặc tạo tài khoản Email để liên kết SĐT tại quán, theo dõi điểm tích lũy và dùng điểm giảm tối đa 20% cho đơn Merchandise.
            </p>
          </div>
          <div className="space-y-2.5 text-xs text-stonebg/75 pt-6 border-t border-stonebg/15">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-ochre shrink-0" />
              <span>1 tài khoản ↔ 1 SĐT tích điểm duy nhất</span>
            </div>
            <div className="flex items-center gap-2">
              <Coins className="w-4 h-4 text-ochre shrink-0" />
              <span>Trừ điểm tối đa 20% tiền hàng Mer</span>
            </div>
            <div className="flex items-center gap-2">
              <MailCheck className="w-4 h-4 text-ochre shrink-0" />
              <span>Xác minh Email miễn phí (0đ phí SMS)</span>
            </div>
          </div>
        </div>

        <div className="md:col-span-7 bg-white/90 p-7 md:p-10 space-y-5">
          <div className="flex gap-1 bg-stonebg p-1 rounded-sm">
            <button
              type="button"
              onClick={() => setAuthMode("login")}
              className={`flex-1 h-9 rounded-sm text-xs font-semibold cursor-pointer transition ${
                authMode === "login"
                  ? "bg-forest text-stonebg"
                  : "text-forest/70 hover:text-forest"
              }`}
            >
              Đăng nhập
            </button>
            <button
              type="button"
              onClick={() => setAuthMode("register")}
              className={`flex-1 h-9 rounded-sm text-xs font-semibold cursor-pointer transition ${
                authMode === "register"
                  ? "bg-forest text-stonebg"
                  : "text-forest/70 hover:text-forest"
              }`}
            >
              Đăng ký mới
            </button>
          </div>

          {authMode === "forgot" ? (
            <form onSubmit={handleResetSubmit} className="space-y-4 text-xs">
              <div className="space-y-1">
                <h2 className="font-grotesk font-bold text-xl text-forest">
                  Đặt lại mật khẩu
                </h2>
                <p className="text-forest/65 leading-relaxed">
                  Nhập email tài khoản của bạn. Hệ thống sẽ gửi liên kết đặt lại mật khẩu (kiểm tra cả mục Spam/Quảng cáo).
                </p>
              </div>
              <div>
                <label className="font-semibold block mb-1 text-forest/80">Email</label>
                <input
                  type="email"
                  required
                  value={forgotEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                  placeholder="ban@email.com"
                  className="w-full h-11 px-4 rounded-sm bg-stonebg border border-forest/15 focus:outline-none focus:ring-2 focus:ring-terra"
                />
              </div>
              {forgotSent && (
                <div className="p-3.5 rounded-sm bg-emerald-50 border border-emerald-200 text-emerald-800 leading-relaxed">
                  Đã gửi liên kết đặt lại mật khẩu tới <strong>{forgotEmail}</strong>. Vui lòng kiểm tra hộp thư (kể cả mục Spam). Nếu trước đó bạn dùng Google thì bấm <strong>Tiếp tục với Google</strong> bên dưới nhé.
                </div>
              )}
              {forgotError && (
                <div className="p-3.5 rounded-sm bg-red-50 border border-red-200 text-red-700">
                  {forgotError}
                </div>
              )}
              <button
                type="submit"
                disabled={busy || forgotCooldown > 0}
                className="btn-sheen w-full h-11 rounded-sm bg-terra hover:bg-terradark text-white text-sm font-semibold cursor-pointer transition disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {busy
                  ? "Đang gửi..."
                  : forgotCooldown > 0
                  ? `Gửi lại sau ${forgotCooldown}s`
                  : "Gửi link đặt lại mật khẩu"}
              </button>
              <button
                type="button"
                onClick={() => setAuthMode("login")}
                className="w-full text-center text-xs font-semibold text-forest/70 hover:text-forest cursor-pointer"
              >
                ← Quay lại đăng nhập
              </button>
            </form>
          ) : authMode === "login" ? (
            <form onSubmit={handleLogin} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold block mb-1 text-forest/80">Email</label>
                <input
                  type="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="ban@email.com"
                  className="w-full h-11 px-4 rounded-sm bg-stonebg border border-forest/15 focus:outline-none focus:ring-2 focus:ring-terra"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-semibold text-forest/80">Mật khẩu</label>
                  <button
                    type="button"
                    onClick={handleOpenForgot}
                    className="text-[11px] text-terra hover:underline cursor-pointer"
                  >
                    Quên mật khẩu?
                  </button>
                </div>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={loginPw}
                  onChange={(e) => setLoginPw(e.target.value)}
                  placeholder="••••••••"
                  className="w-full h-11 px-4 rounded-sm bg-stonebg border border-forest/15 focus:outline-none focus:ring-2 focus:ring-terra"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="btn-sheen w-full h-11 rounded-sm bg-forest hover:bg-terra text-stonebg text-sm font-semibold cursor-pointer transition disabled:opacity-60"
              >
                {busy ? "Đang xử lý..." : "Đăng nhập bằng Email"}
              </button>
            </form>
          ) : regOtpToken ? (
            <form onSubmit={handleVerifyRegOtp} className="space-y-4 text-xs">
              <div className="p-3.5 rounded-sm bg-emerald-50 border border-emerald-200 text-emerald-900 leading-relaxed">
                Đã gửi mã OTP 6 chữ số tới <strong>{regEmail}</strong>. Vui lòng kiểm tra hộp thư (kể cả mục Spam) và nhập mã để hoàn tất đăng ký.
              </div>
              <div>
                <label className="font-semibold block mb-1 text-forest/80">Mã OTP xác thực Email *</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={regOtpInput}
                  onChange={(e) => setRegOtpInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="Nhập 6 chữ số OTP..."
                  className="w-full h-12 px-4 rounded-sm bg-stonebg border border-forest/20 font-mono text-lg tracking-[0.35em] text-center font-bold focus:outline-none focus:ring-2 focus:ring-terra"
                />
              </div>
              {regOtpErr && (
                <div className="p-3 rounded-sm bg-red-50 border border-red-200 text-red-700 font-medium">
                  {regOtpErr}
                </div>
              )}
              <button
                type="submit"
                disabled={busy || regOtpInput.length !== 6}
                className="btn-sheen w-full h-11 rounded-sm bg-forest hover:bg-terra text-stonebg text-sm font-semibold cursor-pointer transition disabled:opacity-60"
              >
                {busy ? "Đang xác thực..." : "Xác nhận OTP & Tạo tài khoản"}
              </button>
              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => { setRegOtpToken(null); setRegOtpErr(null); }}
                  className="text-xs font-semibold text-forest/70 hover:text-forest cursor-pointer"
                >
                  ← Sửa thông tin
                </button>
                <button
                  type="button"
                  disabled={busy || regOtpCooldown > 0}
                  onClick={handleRequestRegOtp}
                  className="text-xs font-semibold text-terra hover:underline disabled:opacity-50 cursor-pointer"
                >
                  {regOtpCooldown > 0 ? `Gửi lại OTP (${regOtpCooldown}s)` : "Gửi lại mã OTP"}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleRequestRegOtp} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold block mb-1 text-forest/80">Họ và tên</label>
                <input
                  type="text"
                  required
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="Nguyễn Minh Anh"
                  className="w-full h-11 px-4 rounded-sm bg-stonebg border border-forest/15 focus:outline-none focus:ring-2 focus:ring-terra"
                />
              </div>
              <div>
                <label className="font-semibold block mb-1 text-forest/80">Email</label>
                <input
                  type="email"
                  required
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  placeholder="ban@email.com"
                  className="w-full h-11 px-4 rounded-sm bg-stonebg border border-forest/15 focus:outline-none focus:ring-2 focus:ring-terra"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold block mb-1 text-forest/80">Mật khẩu</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={regPw}
                    onChange={(e) => setRegPw(e.target.value)}
                    placeholder="Tối thiểu 6 ký tự"
                    className="w-full h-11 px-4 rounded-sm bg-stonebg border border-forest/15 focus:outline-none focus:ring-2 focus:ring-terra"
                  />
                </div>
                <div>
                  <label className="font-semibold block mb-1 text-forest/80">
                    Nhập lại mật khẩu
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={regPw2}
                    onChange={(e) => setRegPw2(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-11 px-4 rounded-sm bg-stonebg border border-forest/15 focus:outline-none focus:ring-2 focus:ring-terra"
                  />
                </div>
              </div>
              {regOtpErr && (
                <div className="p-3 rounded-sm bg-red-50 border border-red-200 text-red-700 font-medium">
                  {regOtpErr}
                </div>
              )}
              <button
                type="submit"
                disabled={busy}
                className="btn-sheen w-full h-11 rounded-sm bg-terra hover:bg-terradark text-white text-sm font-semibold cursor-pointer transition disabled:opacity-60"
              >
                {busy ? "Đang gửi OTP..." : "Gửi mã OTP xác thực Email"}
              </button>
              <p className="text-[11px] text-forest/60 leading-relaxed">
                Hệ thống gửi mã OTP 6 số tới email của bạn để xác minh ngay trước khi tạo tài khoản.
              </p>
            </form>
          )}

          <div className="flex items-center gap-3 text-[11px] text-forest/50 uppercase tracking-widest">
            <span className="flex-1 h-px bg-forest/10" />
            <span>Hoặc</span>
            <span className="flex-1 h-px bg-forest/10" />
          </div>

          <button
            type="button"
            onClick={loginWithGoogle}
            className="w-full h-11 px-6 rounded-sm bg-white hover:bg-stonebg border border-forest/20 text-forest text-xs font-semibold cursor-pointer transition inline-flex items-center justify-center gap-2"
          >
            <Mail className="w-4 h-4 text-terra" /> Tiếp tục với Google
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid lg:grid-cols-12 gap-7 items-start">
      <aside className="lg:col-span-4 space-y-5">
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#16211c] via-[#1c2922] to-[#0f1713] text-stonebg p-6 sm:p-7 shadow-lg border border-ochre/20 flex flex-col justify-between gap-6">
          {/* Subtle luxury glow accents */}
          <div className="pointer-events-none absolute -top-16 -right-16 w-48 h-48 rounded-full bg-ochre/15 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-16 -left-12 w-40 h-40 rounded-full bg-emerald-500/10 blur-3xl" />

          <div className="relative flex items-center justify-between gap-2">
            {profileSyncing ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-stonebg/10 border border-stonebg/20 text-[10.5px] font-mono uppercase tracking-[0.14em] text-stonebg/75 animate-pulse">
                <span className="w-1.5 h-1.5 rounded-full bg-ochre/70" />
                Đang đồng bộ...
              </span>
            ) : user.isStaffMember ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/20 border border-amber-300/50 text-[10.5px] font-mono uppercase tracking-[0.14em] text-amber-200 font-bold">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-300" />
                STAFF · GIẢM 20%
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-ochre/15 border border-ochre/35 text-[10.5px] font-mono uppercase tracking-[0.14em] text-ochre font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-ochre" />
                {user.tier} · Tích {user.tierEarnRate}%
              </span>
            )}
            <span className="text-[10px] font-mono uppercase tracking-[0.22em] text-stonebg/40">
              {profileSyncing ? "Aurora Card" : user.isStaffMember ? "Staff Pass" : "Aurora Card"}
            </span>
          </div>

          <div className="relative">
            <div className="font-grotesk font-bold text-2xl sm:text-[28px] tracking-tight leading-tight">
              {user.name}
            </div>
            <div className="flex items-center gap-1.5 text-xs text-stonebg/65 mt-1 break-all">
              {user.emailVerified && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" title="Email đã xác minh" />
              )}
              <span>{user.email}</span>
            </div>
          </div>

          {profileSyncing ? (
            <div className="relative pt-4 border-t border-stonebg/12 space-y-3 animate-pulse">
              <div className="text-xs text-stonebg/70">
                Đang đồng bộ điểm &amp; hạng thành viên...
              </div>
              <div className="h-8 w-40 rounded-md bg-stonebg/10" />
              <div className="grid grid-cols-2 gap-3 pt-3 border-t border-stonebg/10">
                <div className="h-7 w-24 rounded-md bg-stonebg/10" />
                <div className="h-7 w-24 ml-auto rounded-md bg-stonebg/10" />
              </div>
            </div>
          ) : user.isStaffMember ? (
            <div className="relative pt-4 border-t border-stonebg/12 space-y-3">
              <div className="p-3.5 rounded-xl bg-amber-400/10 border border-amber-300/30 space-y-1">
                <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-amber-200/80">
                  Đặc quyền nhân viên nội bộ
                </div>
                <div className="font-grotesk font-bold text-xl text-amber-200">
                  Giảm 20% toàn bộ hóa đơn
                </div>
                <p className="text-[11px] text-stonebg/70 leading-relaxed">
                  Áp dụng tự động cho cả đơn Mer Online &amp; tại cửa hàng. Không cộng dồn voucher và không tích/dùng điểm.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-stonebg/10 text-[11px]">
                <div>
                  <div className="text-stonebg/50 text-[10px] uppercase tracking-wider">SĐT Staff</div>
                  <div className="font-mono font-semibold text-stonebg mt-0.5">
                    {user.linkedPhone || "—"}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-stonebg/50 text-[10px] uppercase tracking-wider">Chức vụ</div>
                  <div className="font-semibold text-amber-200 mt-0.5">
                    {user.staffRoleLabel || "Nhân viên Aurora"}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="relative pt-4 border-t border-stonebg/12 space-y-4">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <div className="text-[10px] font-mono uppercase text-stonebg/55 tracking-[0.16em]">
                    Điểm khả dụng
                  </div>
                  <div className="font-grotesk font-bold text-3xl text-ochre tabular-nums leading-tight mt-0.5 flex items-baseline gap-1.5">
                    <span>{formatVND(user.points).replace(/\s*đ$/i, "")}</span>
                    <span className="text-xs font-medium text-ochre/75 uppercase tracking-wider">điểm</span>
                  </div>
                </div>
                <Coins className="w-5 h-5 text-ochre/50 shrink-0" />
              </div>

              <div className="grid grid-cols-2 gap-3 pt-3 border-t border-stonebg/10 text-[11px]">
                <div>
                  <div className="text-stonebg/50 text-[10px] uppercase tracking-wider">SĐT tích điểm</div>
                  <div className="font-mono font-semibold text-stonebg mt-0.5">
                    {user.linkedPhone || "Chưa liên kết"}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-stonebg/50 text-[10px] uppercase tracking-wider">Chi tiêu tích lũy</div>
                  <div className="font-semibold text-stonebg tabular-nums mt-0.5">
                    {formatVND(user.totalSpend)}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="bg-white/90 rounded-2xl p-2 border border-forest/10 text-xs font-semibold space-y-0.5 shadow-2xs">
          {[
            { key: "link", label: "Hồ sơ & Liên kết SĐT" },
            { key: "vouchers", label: `Ví voucher (${myVouchers.filter((v) => v.status === "available").length})` },
            { key: "bookings", label: `Đặt bàn của tôi (${myBookings.length})` },
            { key: "merch", label: `Đơn hàng & Đánh giá (${merchOrders.length})` },
            { key: "wishlist", label: `Sản phẩm yêu thích (${wishlist.length})` },
            { key: "dine", label: `Lịch sử sử dụng (${dineOrders.length})` },
          ].map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key as "link" | "vouchers" | "bookings" | "dine" | "merch" | "wishlist")}
              className={`w-full text-left px-4 py-3 rounded-xl cursor-pointer transition ${
                tab === t.key ? "bg-forest text-stonebg shadow-xs" : "text-forest/80 hover:bg-forest/5 hover:text-forest"
              }`}
            >
              {t.label}
            </button>
          ))}
          <div className="my-1 border-t border-forest/10" />
          <button
            type="button"
            onClick={() => setLogoutConfirmOpen(true)}
            className="w-full text-left px-4 py-2.5 rounded-xl text-rose-700 hover:bg-rose-50 cursor-pointer transition"
          >
            Đăng xuất
          </button>
        </div>
      </aside>

      <div className="lg:col-span-8 bg-white/90 rounded-2xl p-6 sm:p-8 border border-forest/10 shadow-2xs space-y-6">
        {!user.emailVerified && (
          <div className="p-4 rounded-sm bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5">
              <div className="font-bold text-amber-900">Chưa xác minh email</div>
              <div className="text-amber-800">
                Vui lòng mở hộp thư <strong>{user.email}</strong> (kiểm tra cả mục Spam) và bấm liên kết xác minh.
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await resendVerificationEmail();
                  } catch (err: unknown) {
                    showToast(
                      formatAuthError(err, "Không thể gửi lại email lúc này.")
                    );
                  }
                }}
                className="px-3.5 py-2 rounded-full bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer transition"
              >
                Gửi lại email xác minh
              </button>
              <button
                type="button"
                onClick={() => reloadUser()}
                className="px-3.5 py-2 rounded-full border border-amber-300 text-amber-900 hover:bg-amber-100 font-semibold cursor-pointer transition"
              >
                Tôi đã xác minh
              </button>
            </div>
          </div>
        )}

        {tab === "link" && (
          <div className="space-y-6">
            <div className="pb-4 border-b border-forest/10">
              <h2 className="font-grotesk font-bold text-2xl text-forest">
                Hồ sơ &amp; Liên kết SĐT
              </h2>
              <p className="text-xs text-forest/60 mt-1">
                Thông tin định danh thành viên, quyền lợi sinh nhật và đồng bộ điểm tích lũy tại quán.
              </p>
            </div>

            {/* 2-Card Clean Info Summary */}
            <div className="grid sm:grid-cols-2 gap-3.5">
              <div className="rounded-xl border border-forest/10 bg-stonebg/60 p-4 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between text-[11px] text-forest/55 font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-terra" />
                    Ngày sinh
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-forest/50 bg-white px-2 py-0.5 rounded-full border border-forest/10">
                    <Lock className="w-2.5 h-2.5" />
                    Đã khóa
                  </span>
                </div>
                <div className="font-grotesk font-bold text-xl text-forest tabular-nums">
                  {user.birthday
                    ? (() => {
                        const m = user.birthday.match(/^(\d{4})-(\d{2})-(\d{2})$/);
                        return m ? `${m[3]}/${m[2]}/${m[1]}` : user.birthday;
                      })()
                    : "Chưa cập nhật"}
                </div>
                <div className="text-[11px] text-forest/55">
                  Dùng nhận voucher sinh nhật hàng năm · Cần sửa vui lòng ra quầy Aurora.
                </div>
              </div>

              <div className={`rounded-xl border p-4 flex flex-col justify-between gap-2 ${user.linkedPhone ? "border-emerald-200/90 bg-emerald-50/50" : "border-forest/10 bg-stonebg/60"}`}>
                <div className="flex items-center justify-between text-[11px] text-forest/55 font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <Phone className={`w-3.5 h-3.5 ${user.linkedPhone ? "text-emerald-700" : "text-terra"}`} />
                    SĐT tích điểm
                  </span>
                  {user.linkedPhone && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-white px-2 py-0.5 rounded-full border border-emerald-200">
                      <BadgeCheck className="w-3 h-3" />
                      Đã xác thực
                    </span>
                  )}
                </div>
                <div className="font-mono font-bold text-xl text-forest tracking-wide">
                  {user.linkedPhone || "Chưa liên kết"}
                </div>
                <div className="text-[11px] text-forest/55">
                  {user.linkedPhone
                    ? "1 tài khoản ↔ 1 SĐT duy nhất (đồng bộ trực tiếp POS)."
                    : "Liên kết SĐT để xem điểm & lịch sử hóa đơn tại quán."}
                </div>
              </div>
            </div>

            {pendingLink ? (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-amber-900">
                    Chờ quầy duyệt: {pendingLink.phone}
                  </div>
                  <div className="text-amber-800">
                    Mã đối chiếu: <strong>{pendingLink.code}</strong> — báo thu ngân hoặc Zalo OA để nhân viên xác nhận ngay.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCancelLinkRequest}
                  className="px-4 py-2 rounded-xl border border-red-300 text-red-700 hover:bg-red-50 font-semibold cursor-pointer transition shrink-0"
                >
                  Hủy yêu cầu
                </button>
              </div>
            ) : user.linkedPhone ? (
              <div className="space-y-4">
                {(user.phoneChangeCount || 0) >= 1 ? (
                  <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 text-xs text-amber-900 leading-relaxed flex items-start gap-2.5">
                    <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                    <div>
                      <strong>Đã sử dụng hết lượt tự đổi SĐT (1/1).</strong> Nếu cần đổi số điện thoại lần nữa, vui lòng tới quầy Aurora để nhân viên hỗ trợ trực tiếp.
                    </div>
                  </div>
                ) : !user.emailVerified ? (
                  <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 text-xs text-amber-900">
                    Bạn cần <strong>xác minh email</strong> ở khung phía trên trước khi đổi số điện thoại liên kết.
                  </div>
                ) : (
                  <div className="rounded-xl border border-forest/12 bg-white p-5 space-y-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-sm text-forest">Đổi số điện thoại liên kết</div>
                        <p className="text-forest/60 mt-0.5">
                          Xác thực nhanh bằng OTP gửi về <strong>{user.email}</strong> (tự động cập nhật, không cần chờ duyệt).
                        </p>
                      </div>
                      <span className="px-2.5 py-1 rounded-full bg-stonebg border border-forest/10 text-[10.5px] font-semibold text-forest/75 shrink-0">
                        Còn 1/1 lượt
                      </span>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <input
                        type="tel"
                        value={linkPhone}
                        onChange={(e) => {
                          setLinkPhone(e.target.value);
                          if (otpToken) setOtpToken(null);
                        }}
                        placeholder="Nhập SĐT mới muốn đổi sang..."
                        className="flex-1 h-11 px-4 rounded-xl bg-stonebg/60 border border-forest/15 font-mono text-xs focus:outline-none focus:border-forest focus:bg-white transition"
                      />
                      <button
                        type="button"
                        disabled={otpBusy}
                        onClick={() => handleSendPhoneOtp("change")}
                        className="h-11 px-5 rounded-xl bg-forest hover:bg-terra text-stonebg text-xs font-semibold cursor-pointer transition disabled:opacity-50 shrink-0"
                      >
                        {otpBusy && !otpToken ? "Đang gửi..." : otpToken ? "Gửi lại OTP" : "Gửi OTP đổi SĐT"}
                      </button>
                    </div>
                    {otpToken && (
                      <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2.5">
                        <div className="text-emerald-900">
                          Nhập mã OTP 6 số gửi tới <strong>{user.email}</strong> để đổi SĐT ngay:
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            value={otpInput}
                            onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
                            placeholder="Nhập 6 số OTP..."
                            className="flex-1 h-10 px-4 rounded-xl bg-white border border-emerald-300 font-mono text-sm tracking-[0.3em] text-center"
                          />
                          <button
                            type="button"
                            disabled={otpBusy}
                            onClick={() => handleVerifyOtpAndSubmitLink("change")}
                            className="h-10 px-5 rounded-xl bg-terra hover:bg-terradark text-white font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {otpBusy ? "Đang xác thực..." : "Xác nhận đổi SĐT"}
                          </button>
                        </div>
                      </div>
                    )}
                    {otpError && (
                      <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700">
                        {otpError}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="p-4 rounded-sm bg-stonebg text-xs text-forest/75">
                Bạn chưa liên kết số điện thoại tích điểm tại quán. Hãy xác minh email ở khung trên (nếu chưa), sau đó nhập SĐT để gửi yêu cầu cho thu ngân duyệt (0đ phí SMS).
              </div>
            )}

            {!pendingLink && !user.linkedPhone && (
              <div className="space-y-3">
                {!user.emailVerified ? (
                  <div className="p-4 rounded-sm bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    Bạn cần <strong>xác minh địa chỉ email</strong> ở khung phía trên trước khi liên kết số điện thoại.
                  </div>
                ) : (
                  <>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="tel"
                        value={linkPhone}
                        onChange={(e) => {
                          setLinkPhone(e.target.value);
                          if (otpToken) setOtpToken(null);
                        }}
                        placeholder="Nhập SĐT muốn liên kết..."
                        className="flex-1 h-11 px-3.5 rounded-sm bg-stonebg border border-forest/15 font-mono text-xs"
                      />
                      <button
                        type="button"
                        disabled={otpBusy}
                        onClick={() => handleSendPhoneOtp("link")}
                        className="h-11 px-6 rounded-sm bg-forest hover:bg-terra text-stonebg text-xs font-semibold cursor-pointer transition disabled:opacity-50"
                      >
                        {otpBusy && !otpToken ? "Đang gửi..." : otpToken ? "Gửi lại OTP" : "Gửi mã OTP về Email"}
                      </button>
                    </div>

                    {otpToken && (
                      <div className="p-4 rounded-sm bg-emerald-50 border border-emerald-200 space-y-3 text-xs">
                        <div className="text-emerald-900">
                          Mã OTP 6 số đã được gửi tới <strong>{user.email}</strong> (có hiệu lực 10 phút). Nhập mã bên dưới để tự động liên kết ngay (không cần chờ duyệt):
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            value={otpInput}
                            onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
                            placeholder="Nhập 6 số OTP..."
                            className="flex-1 h-11 px-4 rounded-sm bg-white border border-emerald-300 font-mono text-sm tracking-[0.3em] text-center"
                          />
                          <button
                            type="button"
                            disabled={otpBusy}
                            onClick={() => handleVerifyOtpAndSubmitLink("link")}
                            className="h-11 px-6 rounded-sm bg-terra hover:bg-terradark text-white text-xs font-semibold cursor-pointer transition disabled:opacity-50"
                          >
                            {otpBusy ? "Đang xác thực..." : "Xác nhận OTP & Liên kết"}
                          </button>
                        </div>
                      </div>
                    )}

                    {otpError && (
                      <div className="p-3 rounded-sm bg-red-50 border border-red-200 text-xs text-red-700">
                        {otpError}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {tab === "dine" && (
          <div className="space-y-3">
            <h2 className="font-grotesk font-bold text-2xl mb-2">
              Lịch sử sử dụng tại quán
            </h2>
            {!user.linkedPhone ? (
              <p className="text-xs text-forest/65">
                Hãy liên kết SĐT tại quán ở tab đầu tiên để xem lịch sử hóa đơn từ POS.
              </p>
            ) : dineOrders.length === 0 ? (
              <p className="text-xs text-forest/65">
                Chưa có hóa đơn nào gắn với số điện thoại {user.linkedPhone}.
              </p>
            ) : (
              dineOrders.map((o) => {
                const isOpen = expandedDineId === o.id;
                const items = dineItemsCache[o.id];
                const isLoadingItems = dineItemsLoading === o.id;
                const hasOrderDetail = Boolean(o.orderId);
                return (
                  <div
                    key={o.id}
                    className="rounded-sm bg-stonebg border border-forest/10 overflow-hidden text-xs"
                  >
                    {hasOrderDetail ? (
                      <button
                        type="button"
                        onClick={() => toggleDineOrderDetail(o)}
                        className="w-full p-4 flex items-center justify-between gap-4 text-left hover:bg-forest/[0.03] transition cursor-pointer"
                      >
                        <div className="min-w-0">
                          <strong className="text-sm text-forest block">
                            {o.table_id ? `Bàn ${o.table_id}` : "Tại quán"}
                            {o.dateLabel ? ` · ${o.dateLabel}` : ""}
                          </strong>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-forest/60">
                            <span>{o.itemsSummary}</span>
                            {o.points_earned ? (
                              <>
                                <span className="text-forest/25">·</span>
                                <span className="font-medium text-forest/80 tabular-nums">
                                  +{o.points_earned.toLocaleString("vi-VN")} điểm
                                </span>
                              </>
                            ) : null}
                            {o.points_used ? (
                              <>
                                <span className="text-forest/25">·</span>
                                <span className="font-medium text-terra tabular-nums">
                                  -{o.points_used.toLocaleString("vi-VN")} điểm
                                </span>
                              </>
                            ) : null}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <strong className="text-sm font-grotesk text-forest block tabular-nums">
                            {formatVND(o.total)}
                          </strong>
                          <span className="text-[11px] font-medium text-terra underline underline-offset-2">
                            {isOpen ? "Ẩn chi tiết" : "Xem chi tiết"}
                          </span>
                        </div>
                      </button>
                    ) : (
                      <div className="w-full p-4 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <strong className="text-sm text-forest block">
                            Điều chỉnh điểm{o.dateLabel ? ` · ${o.dateLabel}` : ""}
                          </strong>
                          <div className="text-forest/65 mt-0.5 text-[11px]">
                            {o.itemsSummary}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          {o.points_earned ? (
                            <span className="text-sm font-bold text-emerald-700 tabular-nums">
                              +{o.points_earned.toLocaleString("vi-VN")} điểm
                            </span>
                          ) : o.points_used ? (
                            <span className="text-sm font-bold text-red-600 tabular-nums">
                              -{o.points_used.toLocaleString("vi-VN")} điểm
                            </span>
                          ) : (
                            <span className="text-xs text-forest/50">—</span>
                          )}
                        </div>
                      </div>
                    )}

                    {isOpen && (
                      <div className="px-4 pb-4 pt-3 border-t border-forest/10 bg-white/70 space-y-2.5">
                        <div className="text-[11px] uppercase tracking-wider font-semibold text-forest/50">
                          Chi tiết món đã gọi
                        </div>
                        {isLoadingItems ? (
                          <div className="py-3 text-forest/55 text-xs">
                            Đang tải chi tiết hóa đơn...
                          </div>
                        ) : !items || items.length === 0 ? (
                          <div className="py-2 text-forest/55 text-xs">
                            Hóa đơn này chưa có danh sách món chi tiết.
                          </div>
                        ) : (
                          <div className="divide-y divide-forest/10">
                            {items.map((it) => (
                              <div
                                key={it.id}
                                className="py-2 flex items-start justify-between gap-3"
                              >
                                <div>
                                  <div className="font-medium text-forest">
                                    {it.name}{" "}
                                    <span className="text-forest/55 font-normal">
                                      × {it.qty}
                                    </span>
                                  </div>
                                  {it.note && (
                                    <div className="text-[11px] text-forest/55 mt-0.5">
                                      Ghi chú: {it.note}
                                    </div>
                                  )}
                                </div>
                                <div className="font-medium text-forest whitespace-nowrap">
                                  {it.price > 0 ? formatVND(it.price * it.qty) : "—"}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="pt-2 border-t border-forest/10 space-y-1 text-[11px] text-forest/70">
                          {o.subtotal && o.subtotal !== o.total ? (
                            <div className="flex justify-between">
                              <span>Tạm tính</span>
                              <span>{formatVND(o.subtotal)}</span>
                            </div>
                          ) : null}
                          {o.discount && o.discount > 0 ? (
                            <div className="flex justify-between text-emerald-700">
                              <span>
                                Giảm giá{o.voucher_code ? ` (${o.voucher_code})` : ""}
                              </span>
                              <span>-{formatVND(o.discount)}</span>
                            </div>
                          ) : null}
                          {o.points_used && o.points_used > 0 ? (
                            <div className="flex justify-between text-amber-700">
                              <span>Điểm đã dùng</span>
                              <span>-{formatVND(o.points_used)}</span>
                            </div>
                          ) : null}
                          {o.payment_method ? (
                            <div className="flex justify-between">
                              <span>Thanh toán</span>
                              <span className="font-medium text-forest">
                                {o.payment_method}
                              </span>
                            </div>
                          ) : null}
                          <div className="flex justify-between pt-1 text-xs font-bold text-forest">
                            <span>Tổng cộng</span>
                            <span>{formatVND(o.total)}</span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {tab === "bookings" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-grotesk font-bold text-2xl">Đặt bàn của tôi</h2>
              <Link
                href="/dat-ban"
                className="px-4 py-2 rounded-sm bg-forest hover:bg-terra text-stonebg text-xs font-semibold transition"
              >
                + Đặt bàn mới
              </Link>
            </div>

            {myBookings.length === 0 ? (
              <div className="p-8 rounded-sm bg-stonebg text-center text-xs text-forest/65 space-y-2">
                <p>Bạn chưa có lịch đặt bàn nào.</p>
                <Link href="/dat-ban" className="text-terra font-semibold underline">
                  Chọn bàn trên sơ đồ 3D ngay →
                </Link>
              </div>
            ) : (
              <div className="space-y-3">
                {(() => {
                  // Group 2-table reservations sharing the same booking_code + status
                  const grouped: Array<BookingRow & { groupedTables: string[] }> = [];
                  const seenCodes = new Map<string, number>();
                  for (const bk of myBookings) {
                    const codeKey = bk.booking_code ? `${bk.booking_code}_${bk.status}` : "";
                    const tId = String(bk.table_id || "").trim().toUpperCase();
                    if (codeKey && seenCodes.has(codeKey)) {
                      const idx = seenCodes.get(codeKey)!;
                      if (tId && !grouped[idx].groupedTables.includes(tId)) {
                        grouped[idx].groupedTables.push(tId);
                      }
                    } else {
                      if (codeKey) seenCodes.set(codeKey, grouped.length);
                      grouped.push({
                        ...bk,
                        groupedTables: tId ? [tId] : [],
                      });
                    }
                  }
                  return grouped.map((bk) => {
                    const st = BOOKING_STATUS_LABEL[bk.status] || {
                      label: bk.status,
                      cls: "text-forest/70",
                    };
                    const timeDisplay = bk.booking_date
                      ? `${bk.booking_date} · ${String(bk.booking_time || "").slice(0, 5)}`
                      : String(bk.booking_time || "").replace("T", " ");
                    const tableHeading =
                      bk.groupedTables.length > 0
                        ? `Bàn ${bk.groupedTables.join(", ")}`
                        : "Nhờ quán xếp bàn";
                    return (
                      <div
                        key={bk.id}
                        className="p-4 rounded-sm bg-stonebg space-y-2 text-xs"
                      >
                        <div className="flex flex-wrap justify-between gap-2">
                          <div>
                            <strong className="text-sm">{tableHeading}</strong>{" "}
                            · <span className={`font-semibold ${st.cls}`}>{st.label}</span>
                            {bk.booking_code && (
                              <span className="ml-1.5 font-mono text-[10.5px] text-forest/50">
                                #{bk.booking_code}
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-forest/65">{timeDisplay}</span>
                        </div>
                        <div className="text-forest/70">
                          {Number(bk.guest_count || bk.guests) || 2} khách
                          {bk.note ? ` · Ghi chú: ${bk.note}` : ""}
                        </div>
                        <div className="flex flex-wrap justify-end gap-2 pt-1">
                          {(bk.status === "pending_confirm" || bk.status === "reserved") && (
                            <button
                              type="button"
                              onClick={() =>
                                handleCancelBooking(bk.id, bk.groupedTables.length > 1)
                              }
                              className="px-3.5 py-1.5 rounded-sm border border-red-300 text-red-700 hover:bg-red-50 font-semibold cursor-pointer transition"
                            >
                              {bk.groupedTables.length > 1
                                ? "Hủy cả 2 bàn"
                                : "Hủy đặt bàn"}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            )}

            {/* Google Maps Review Prompt */}
            <div className="p-4 rounded-sm bg-amber-50/80 border border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-terra shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold text-forest">
                    Bạn đã từng ghé Aurora?
                  </div>
                  <div className="text-forest/70 mt-0.5">
                    Chia sẻ cảm nhận trên Google Maps giúp quán phục vụ bạn tốt hơn mỗi ngày.
                  </div>
                </div>
              </div>
              <a
                href={GOOGLE_MAPS_REVIEW_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm bg-terra hover:bg-terradark text-white font-semibold shrink-0 transition"
              >
                Đánh giá Google Maps <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        )}

        {tab === "vouchers" && (
          <div className="space-y-4">
            <div className="pb-3 border-b border-forest/10">
              <h2 className="font-grotesk font-bold text-2xl text-forest">Ví voucher của tôi</h2>
              <p className="text-xs text-forest/60 mt-1">
                Toàn bộ mã ưu đãi sinh nhật và quà tặng riêng đã gửi cho tài khoản của bạn.
              </p>
            </div>
            {myVouchers.length === 0 ? (
              <div className="py-12 text-center text-xs text-forest/55 bg-stonebg/60 rounded-xl border border-forest/10">
                Hiện bạn chưa có voucher riêng nào. Các ưu đãi sinh nhật &amp; tri ân sẽ tự động xuất hiện tại đây!
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-3.5">
                {myVouchers.map((v) => {
                  const active = v.status === "available";
                  const isRevealed = revealedVoucherIds.has(v.id);
                  const maskedCode = "•".repeat(Math.max(8, Math.min(10, v.code.length)));
                  const cleanTitle = v.campaign_name
                    .replace(/\s*\(CRM\)\s*/gi, "")
                    .replace(/\s*\(AUTO\)\s*/gi, "")
                    .trim();
                  const displayTitle =
                    v.source === "birthday_auto"
                      ? "Ưu đãi sinh nhật"
                      : v.source === "crm_manual" || /ưu đãi riêng|dành riêng/i.test(cleanTitle)
                      ? "Quà tặng riêng"
                      : cleanTitle || "Ưu đãi Aurora";
                  const expLabel = v.valid_to_ms
                    ? new Date(v.valid_to_ms).toLocaleDateString("vi-VN", {
                        day: "2-digit",
                        month: "2-digit",
                        year: "numeric",
                      })
                    : "Không giới hạn";
                  const scopeLabel =
                    v.scope === "both" ? "Tại quán & Online" : v.scope === "merch" ? "Mua Online" : "Tại quán";
                  const discountLabel = v.type === "percent" ? `Giảm ${v.value}%` : `Giảm ${formatVND(v.value)}`;
                  const stLabel =
                    v.status === "available"
                      ? "Khả dụng"
                      : v.status === "upcoming"
                      ? "Sắp mở"
                      : v.status === "used"
                      ? "Đã dùng"
                      : "Hết hạn";
                  const toggleReveal = () => {
                    setRevealedVoucherIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(v.id)) next.delete(v.id);
                      else next.add(v.id);
                      return next;
                    });
                  };
                  return (
                    <div
                      key={v.id}
                      className={`relative overflow-hidden rounded-2xl border flex flex-col justify-between transition ${
                        active
                          ? "bg-white border-forest/15 shadow-sm hover:shadow-md"
                          : "bg-stonebg/50 border-forest/10 opacity-70"
                      }`}
                    >
                      {/* Top Accent Strip */}
                      <div className={`h-[3px] w-full ${active ? "bg-gradient-to-r from-forest via-ochre to-terra" : "bg-forest/15"}`} />

                      <div className="px-4 pt-3.5 pb-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-terra truncate">
                            {displayTitle}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border whitespace-nowrap shrink-0 ${
                              active
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : "bg-stonebg text-forest/55 border-forest/10"
                            }`}
                          >
                            {active && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />}
                            {stLabel}
                          </span>
                        </div>

                        <div className="flex items-baseline justify-between gap-2">
                          <div className="font-grotesk font-bold text-xl tracking-tight text-forest leading-none">
                            {discountLabel}
                          </div>
                          <div className="text-[10.5px] text-forest/50 whitespace-nowrap">
                            HSD: <strong className="font-mono font-semibold text-forest/75">{expLabel}</strong>
                          </div>
                        </div>

                        <div className="text-[11px] text-forest/60 truncate">
                          {scopeLabel} · {v.min_bill > 0 ? `Đơn từ ${formatVND(v.min_bill)}` : "Không tối thiểu"}
                        </div>
                      </div>

                      {/* Slim dashed ticket perforation */}
                      <div className="relative flex items-center">
                        <div className="w-2.5 h-4 rounded-r-full bg-[#f6f1ea] border-y border-r border-forest/12 -ml-px" />
                        <div className="flex-1 border-t border-dashed border-forest/15 mx-1" />
                        <div className="w-2.5 h-4 rounded-l-full bg-[#f6f1ea] border-y border-l border-forest/12 -mr-px" />
                      </div>

                      {/* Compact code bar */}
                      <div className="px-4 py-2.5">
                        <div className="h-8 rounded-lg bg-stonebg/80 border border-forest/10 pl-3 pr-1 flex items-center justify-between gap-2">
                          <span
                            className={`font-mono font-bold text-xs select-all truncate ${
                              isRevealed ? "tracking-[0.1em] text-forest" : "tracking-[0.24em] text-forest/50"
                            }`}
                          >
                            {isRevealed ? v.code : maskedCode}
                          </span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={toggleReveal}
                              title={isRevealed ? "Ẩn mã" : "Hiện mã"}
                              aria-label={isRevealed ? "Ẩn mã" : "Hiện mã"}
                              className="w-6 h-6 rounded-md hover:bg-white text-forest/65 hover:text-forest inline-flex items-center justify-center cursor-pointer transition"
                            >
                              {isRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                            {active && (
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard?.writeText(v.code);
                                  showToast("Đã sao chép mã ưu đãi!");
                                }}
                                title="Sao chép mã"
                                aria-label="Sao chép mã"
                                className="w-6 h-6 rounded-md bg-forest hover:bg-terra text-stonebg inline-flex items-center justify-center cursor-pointer transition"
                              >
                                <Copy className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === "wishlist" && (
          <div className="space-y-4">
            <h2 className="font-grotesk font-bold text-2xl">Sản phẩm yêu thích</h2>
            {wishlist.length === 0 ? (
              <div className="p-8 rounded-sm bg-stonebg text-center text-xs text-forest/65 space-y-2">
                <Heart className="w-7 h-7 text-terra/60 mx-auto" />
                <p>Bạn chưa lưu sản phẩm yêu thích nào.</p>
                <Link href="/mer" className="text-terra font-semibold underline">
                  Khám phá cửa hàng Merchandise →
                </Link>
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-3">
                {allProducts
                  .filter((p) => wishlist.includes(p.id))
                  .map((p) => (
                    <div
                      key={p.id}
                      className="p-3 rounded-sm bg-stonebg border border-forest/10 flex gap-3 items-center text-xs"
                    >
                      <Link href={`/mer/${p.slug}`} className="w-16 h-16 rounded-sm overflow-hidden shrink-0 bg-white">
                        {p.img && <img src={p.img} alt={p.name} className="w-full h-full object-cover" />}
                      </Link>
                      <div className="flex-1 min-w-0">
                        <Link href={`/mer/${p.slug}`} className="font-grotesk font-semibold text-sm hover:text-terra truncate block">
                          {p.name}
                        </Link>
                        <div className="text-terra font-semibold mt-0.5">{formatVND(p.price)}</div>
                      </div>
                      <div className="flex flex-col gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => addToCart(p)}
                          aria-label={`Thêm ${p.name} vào giỏ hàng`}
                          title="Thêm vào giỏ hàng"
                          className="group w-8 h-8 rounded-sm border border-forest/25 bg-transparent text-forest hover:bg-forest hover:text-stonebg hover:border-forest active:scale-90 flex items-center justify-center cursor-pointer transition-all duration-200"
                        >
                          <Plus className="w-4 h-4 stroke-[1.75] transition-transform duration-200 group-hover:rotate-90" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleWishlist(p.id, p.name)}
                          aria-label={`Bỏ yêu thích ${p.name}`}
                          className="w-8 h-8 rounded-full bg-white border border-forest/10 text-terra flex items-center justify-center cursor-pointer hover:bg-red-50 transition"
                        >
                          <Heart className="w-3.5 h-3.5 fill-terra" />
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}

        {tab === "merch" && (
          <div className="space-y-3">
            <h2 className="font-grotesk font-bold text-2xl mb-2">
              Đơn Merchandise &amp; Đánh giá
            </h2>
            {merchOrders.length === 0 ? (
              <p className="text-xs text-forest/65">Bạn chưa có đơn hàng Merchandise nào.</p>
            ) : (
              merchOrders.map((o) => {
                const st = STATUS_LABEL[o.status] || { label: o.status, cls: "text-forest/70" };
                const orderProducts = groupOrderReviewProducts(o.items || []);
                const reviewedProducts = orderProducts
                  .map((p) => ({
                    product: p,
                    review: findReviewForProduct(o.id, p.productId, p.name),
                  }));
                const reviewedCount = reviewedProducts.filter((x) => Boolean(x.review)).length;
                const editableCount = reviewedProducts.filter(
                  (x) => x.review && canEditReview(x.review.edit_count)
                ).length;
                const hasUnreviewed = reviewedCount < orderProducts.length;
                const reviewBtnLabel =
                  reviewedCount === 0
                    ? "Viết đánh giá"
                    : hasUnreviewed
                    ? `Đánh giá (${reviewedCount}/${orderProducts.length} SP)`
                    : editableCount > 0
                    ? "Xem / Sửa đánh giá"
                    : "Xem đánh giá";
                return (
                  <div
                    key={o.id}
                    className="p-4 rounded-sm bg-stonebg space-y-2.5 text-xs"
                  >
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="flex flex-wrap items-center gap-2">
                        <strong className="font-mono">#{o.order_code}</strong> ·{" "}
                        <span className={`font-semibold ${st.cls}`}>{st.label}</span>
                        {o.status === "completed" && orderProducts.length > 0 && reviewedCount > 0 && (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                              hasUnreviewed
                                ? "bg-amber-100 text-amber-800"
                                : "bg-emerald-100 text-emerald-800"
                            }`}
                          >
                            {hasUnreviewed
                              ? `Đã đánh giá ${reviewedCount}/${orderProducts.length} SP`
                              : "Đã đánh giá đủ"}
                          </span>
                        )}
                      </span>
                      <strong className="text-sm">{formatVND(o.total)}</strong>
                    </div>
                    <div className="text-forest/65">
                      {o.items
                        .map((i) => `${i.name} (${i.variant}) × ${i.qty}`)
                        .join(", ")}{" "}
                      · {o.delivery_method === "ship" ? "Giao hàng" : "Nhận tại quán"}
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Link
                        href={`/don-hang/${encodeURIComponent(o.order_code)}`}
                        className="px-4 py-1.5 rounded-sm bg-white border border-forest/15 hover:border-forest text-forest font-semibold transition"
                      >
                        {o.status === "pending_payment" ? "Xem QR / Thanh toán" : "Theo dõi đơn"}
                      </Link>
                      {(o.status === "pending_payment" || o.status === "paid") && (
                        <button
                          type="button"
                          onClick={() => setCancelOrderTarget(o)}
                          className={`px-4 py-1.5 rounded-sm font-semibold cursor-pointer transition ${
                            o.status === "paid"
                              ? "border border-amber-300 text-amber-800 hover:bg-amber-50"
                              : "border border-red-300 text-red-700 hover:bg-red-50"
                          }`}
                        >
                          {o.status === "paid" ? "Yêu cầu hủy" : "Hủy đơn"}
                        </button>
                      )}
                      {(o.status === "cancelled" || o.status === "completed") && (o.items || []).length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleReorder(o)}
                          className="px-4 py-1.5 rounded-sm bg-forest hover:bg-terra text-stonebg font-semibold cursor-pointer transition"
                        >
                          Mua lại
                        </button>
                      )}
                      {o.status === "completed" && orderProducts.length > 0 && (
                        <button
                          type="button"
                          onClick={() => openReviewModal(o)}
                          className={`px-4 py-1.5 rounded-sm font-semibold cursor-pointer transition ${
                            hasUnreviewed
                              ? "bg-terra hover:bg-terradark text-white"
                              : editableCount > 0
                              ? "bg-white border border-terra text-terra hover:bg-terra/5"
                              : "bg-white border border-forest/20 text-forest/75 hover:border-forest"
                          }`}
                        >
                          {reviewBtnLabel}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Cancel Order Confirmation Modal */}
      {cancelOrderTarget && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setCancelOrderTarget(null);
          }}
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="bg-stonebg rounded-md w-full max-w-sm p-6 shadow-2xl space-y-4 border border-forest/10">
            <h3 className="font-grotesk font-bold text-xl text-forest">
              {cancelOrderTarget.status === "paid"
                ? "Xác nhận yêu cầu hủy đơn"
                : "Xác nhận hủy đơn hàng"}
            </h3>
            <p className="text-xs text-forest/70 leading-relaxed">
              {cancelOrderTarget.status === "paid" ? (
                <>
                  Bạn chắc chắn muốn gửi yêu cầu hủy đơn{" "}
                  <strong>#{cancelOrderTarget.order_code}</strong>? Nhân viên quán sẽ liên hệ hoàn tiền theo thông tin đơn hàng.
                </>
              ) : (
                <>
                  Bạn chắc chắn muốn hủy đơn{" "}
                  <strong>#{cancelOrderTarget.order_code}</strong>? Tồn kho sản phẩm sẽ được hoàn lại ngay.
                </>
              )}
            </p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCancelOrderTarget(null)}
                className="flex-1 h-10 rounded-sm bg-white border border-forest/15 text-xs font-semibold cursor-pointer hover:bg-forest/5 transition"
              >
                Giữ lại đơn
              </button>
              <button
                type="button"
                onClick={() => handleCancelOrder(cancelOrderTarget)}
                className="flex-1 h-10 rounded-sm bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer transition"
              >
                {cancelOrderTarget.status === "paid" ? "Gửi yêu cầu hủy" : "Xác nhận hủy"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Logout Confirmation Modal */}
      {logoutConfirmOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-stonebg rounded-md w-full max-w-sm p-6 shadow-2xl space-y-4 border border-forest/10">
            <h3 className="font-grotesk font-bold text-xl text-forest">
              Xác nhận đăng xuất
            </h3>
            <p className="text-xs text-forest/70 leading-relaxed">
              Bạn chắc chắn muốn đăng xuất khỏi tài khoản <strong>{user.email}</strong>?
            </p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setLogoutConfirmOpen(false)}
                className="flex-1 h-10 rounded-sm bg-white border border-forest/15 text-xs font-semibold cursor-pointer hover:bg-forest/5 transition"
              >
                Ở lại
              </button>
              <button
                type="button"
                onClick={async () => {
                  setLogoutConfirmOpen(false);
                  await logout();
                }}
                className="flex-1 h-10 rounded-sm bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer transition"
              >
                Đăng xuất
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Review Modal (Multi-product selector + 1 write & 1 edit per product per order) */}
      {reviewModalOrder && (() => {
        const orderProducts = groupOrderReviewProducts(reviewModalOrder.items || []);
        const activeProduct =
          orderProducts.find((p) => p.productId === selectedReviewProductId) ||
          orderProducts[0];
        if (!activeProduct) return null;
        const activeReview = findReviewForProduct(
          reviewModalOrder.id,
          activeProduct.productId,
          activeProduct.name
        );
        const isEditMode = Boolean(activeReview);
        const isLocked = Boolean(activeReview && !canEditReview(activeReview.edit_count));

        return (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget && !reviewBusy) {
                setReviewModalOrder(null);
                setReviewError(null);
              }
            }}
            className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          >
            <form
              onSubmit={handleSubmitReview}
              className="bg-stonebg rounded-md w-full max-w-lg max-h-[90vh] flex flex-col shadow-2xl overflow-hidden border border-forest/10"
            >
              {/* Sticky header */}
              <div className="px-6 pt-5 pb-3.5 border-b border-forest/10 flex items-start justify-between gap-3 shrink-0 bg-stonebg">
                <div>
                  <h3 className="font-grotesk font-bold text-xl text-forest">
                    Đánh giá đơn #{reviewModalOrder.order_code}
                  </h3>
                  <p className="text-[11px] text-forest/60 mt-0.5">
                    Mỗi sản phẩm trong đơn được viết 1 lần và chỉnh sửa tối đa 1 lần.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReviewModalOrder(null);
                    setReviewError(null);
                  }}
                  className="w-8 h-8 rounded-full hover:bg-forest/10 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Scrollable content */}
              <div className="px-6 py-4 overflow-y-auto flex-1 space-y-4">
                {/* Multi-product selector */}
                {orderProducts.length > 1 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-mono uppercase tracking-wider text-forest/55">
                      Chọn sản phẩm để đánh giá ({orderProducts.length} SP)
                    </div>
                    <div className="space-y-1.5">
                      {orderProducts.map((p) => {
                        const rev = findReviewForProduct(
                          reviewModalOrder.id,
                          p.productId,
                          p.name
                        );
                        const selected = p.productId === activeProduct.productId;
                        const locked = Boolean(rev && !canEditReview(rev.edit_count));
                        return (
                          <button
                            key={p.productId}
                            type="button"
                            onClick={() => selectReviewProduct(reviewModalOrder, p.productId)}
                            className={`w-full text-left flex items-center gap-3 p-2.5 rounded-sm border transition cursor-pointer ${
                              selected
                                ? "bg-white border-terra ring-1 ring-terra/30"
                                : "bg-white/60 border-forest/10 hover:bg-white"
                            }`}
                          >
                            {p.img ? (
                              <img
                                src={p.img}
                                alt={p.name}
                                className="w-10 h-10 rounded-sm object-cover shrink-0 bg-stonebg"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-sm bg-forest/10 shrink-0" />
                            )}
                            <div className="flex-1 min-w-0">
                              <div className="text-xs font-semibold text-forest truncate">
                                {p.name}
                              </div>
                              <div className="text-[10.5px] text-forest/55 truncate">
                                {p.variantLabel} · SL: {p.totalQty}
                              </div>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                                !rev
                                  ? "bg-forest/10 text-forest/70"
                                  : locked
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-amber-100 text-amber-800"
                              }`}
                            >
                              {!rev
                                ? "Chưa đánh giá"
                                : locked
                                ? "Đã khóa sửa"
                                : "Còn 1 lần sửa"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Active product detail */}
                <div className="flex items-center gap-3 p-3 rounded-sm bg-white/80 border border-forest/10">
                  {activeProduct.img ? (
                    <img
                      src={activeProduct.img}
                      alt={activeProduct.name}
                      className="w-12 h-12 rounded-sm object-cover shrink-0 bg-stonebg"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-sm bg-forest/10 shrink-0" />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-grotesk font-semibold text-forest truncate">
                      {activeProduct.name}
                    </div>
                    <div className="text-[11px] text-forest/60">
                      {activeProduct.variantLabel} · Số lượng: {activeProduct.totalQty}
                    </div>
                    {activeReview && (
                      <div className="mt-1 inline-flex items-center gap-1.5 text-[10.5px] font-semibold">
                        <span
                          className={`px-2 py-0.5 rounded-full ${
                            activeReview.approved
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {activeReview.approved ? "Đã hiển thị" : "Chờ Admin duyệt"}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Notices */}
                {isEditMode && !isLocked && (
                  <div className="rounded-sm border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 leading-relaxed">
                    Bạn còn <strong>1 lần chỉnh sửa duy nhất</strong> cho sản phẩm này. Sau khi lưu, đánh giá sẽ chuyển về trạng thái <strong>Chờ duyệt lại</strong>.
                  </div>
                )}
                {isLocked && (
                  <div className="rounded-sm border border-forest/15 bg-forest/5 px-3 py-2 text-[11px] text-forest/75 leading-relaxed">
                    Bạn đã dùng hết <strong>1 lượt chỉnh sửa</strong> cho sản phẩm này (chế độ chỉ xem).
                  </div>
                )}
                {reviewError && (
                  <div className="rounded-sm border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                    {reviewError}
                  </div>
                )}

                {/* Rating */}
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-forest/80">
                    Mức độ hài lòng
                  </div>
                  <div className="flex gap-1.5">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        disabled={isLocked || reviewBusy}
                        onClick={() => setReviewStars(n)}
                        className={isLocked ? "cursor-default" : "cursor-pointer"}
                      >
                        <Star
                          className={`w-7 h-7 ${
                            n <= reviewStars
                              ? "fill-ochre text-ochre"
                              : "text-forest/20"
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                </div>

                {/* Comment */}
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-forest/80">
                    Nhận xét của bạn
                  </div>
                  <textarea
                    required
                    readOnly={isLocked}
                    disabled={reviewBusy}
                    maxLength={1000}
                    rows={4}
                    value={reviewText}
                    onChange={(e) => {
                      setReviewText(e.target.value);
                      if (reviewError) setReviewError(null);
                    }}
                    placeholder="Cảm nhận thực tế của bạn về sản phẩm..."
                    className={`w-full p-3.5 rounded-sm border text-xs leading-relaxed ${
                      isLocked
                        ? "bg-forest/5 border-forest/10 text-forest/75 cursor-default"
                        : "bg-white/90 border-forest/15 text-forest"
                    }`}
                  />
                </div>
              </div>

              {/* Sticky footer */}
              <div className="px-6 py-3.5 border-t border-forest/10 flex gap-2 shrink-0 bg-stonebg">
                <button
                  type="button"
                  onClick={() => {
                    setReviewModalOrder(null);
                    setReviewError(null);
                  }}
                  className="px-4 h-10 rounded-sm bg-white border border-forest/15 hover:bg-forest/5 text-xs font-semibold cursor-pointer transition"
                >
                  Đóng
                </button>
                {!isLocked && (
                  <button
                    type="submit"
                    disabled={reviewBusy}
                    className="flex-1 h-10 rounded-sm bg-forest hover:bg-terra text-stonebg text-xs font-semibold cursor-pointer transition disabled:opacity-50"
                  >
                    {reviewBusy
                      ? "Đang lưu..."
                      : isEditMode
                      ? "Lưu chỉnh sửa (1/1)"
                      : "Gửi đánh giá"}
                  </button>
                )}
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
}
