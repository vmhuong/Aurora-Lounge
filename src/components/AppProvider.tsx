"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from "firebase/auth";
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { auth, db, googleProvider } from "@/lib/firebase";
import { formatAuthError, formatVND, MAX_POINTS_RATIO, normalizePhone, SHIPPING_FEE } from "@/lib/format";
import {
  buildMerchMemo,
  DEFAULT_BANK_CONFIG,
  getBankConfig,
  getMerchVietQrUrl,
  type BankConfig,
} from "@/lib/vietqr";
import type { CartItem, MerchProduct } from "@/lib/types";
import { CheckCircle2, Copy, X } from "lucide-react";
import { CompleteProfileModal } from "@/components/CompleteProfileModal";

interface MemberInfo {
  uid: string;
  name: string;
  email: string;
  linkedPhone: string | null;
  points: number;
  totalSpend: number;
  tier: string;
  tierEarnRate: number;
  emailVerified: boolean;
  birthday?: string | null;
  phoneChangeCount?: number;
  savedPhone?: string;
  savedAddress?: string;
  isStaffMember?: boolean;
  staffRoleLabel?: string;
  staffDiscountRate?: number;
}

const PROFILE_CACHE_KEY = "aurora_web2_member_cache_v1";
const PROFILE_CACHE_TTL_MS = 30 * 60 * 1000;

function readCachedMember(uid: string): MemberInfo | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(PROFILE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MemberInfo> & { cachedAt?: number };
    if (!parsed || parsed.uid !== uid) return null;
    if (Date.now() - Number(parsed.cachedAt || 0) >= PROFILE_CACHE_TTL_MS) return null;
    const { cachedAt: _cachedAt, ...member } = parsed;
    void _cachedAt;
    if (typeof member.uid !== "string" || typeof member.email !== "string") return null;
    return {
      uid: member.uid,
      name: typeof member.name === "string" ? member.name : "Thành viên",
      email: member.email,
      linkedPhone: typeof member.linkedPhone === "string" ? member.linkedPhone : null,
      points: typeof member.points === "number" ? member.points : 0,
      totalSpend: typeof member.totalSpend === "number" ? member.totalSpend : 0,
      tier: typeof member.tier === "string" ? member.tier : "Thành viên",
      tierEarnRate: typeof member.tierEarnRate === "number" ? member.tierEarnRate : 3,
      emailVerified: Boolean(member.emailVerified),
      birthday: typeof member.birthday === "string" ? member.birthday : null,
      phoneChangeCount: typeof member.phoneChangeCount === "number" ? member.phoneChangeCount : 0,
      savedPhone: typeof member.savedPhone === "string" ? member.savedPhone : "",
      savedAddress: typeof member.savedAddress === "string" ? member.savedAddress : "",
      isStaffMember: Boolean(member.isStaffMember),
      staffRoleLabel: typeof member.staffRoleLabel === "string" ? member.staffRoleLabel : "",
      staffDiscountRate: typeof member.staffDiscountRate === "number" ? member.staffDiscountRate : 0,
    };
  } catch {
    return null;
  }
}

function writeCachedMember(member: MemberInfo): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(
      PROFILE_CACHE_KEY,
      JSON.stringify({ ...member, cachedAt: Date.now() })
    );
  } catch {
    // ignore storage quota errors
  }
}

function clearCachedMember(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(PROFILE_CACHE_KEY);
  } catch {
    // ignore storage errors
  }
}

function getTierFromSpend(spend: number): { label: string; earnRate: number } {
  if (spend >= 15_000_000) return { label: "Kim Cương", earnRate: 10 };
  if (spend >= 5_000_000) return { label: "Vàng", earnRate: 7 };
  if (spend >= 2_000_000) return { label: "Bạc", earnRate: 5 };
  return { label: "Thành viên", earnRate: 3 };
}

interface QrModalState {
  code: string;
  docId?: string;
  amount: number;
  seconds: number;
  paid?: boolean;
}

interface AppContextValue {
  cart: CartItem[];
  cartCount: number;
  cartOpen: boolean;
  setCartOpen: (open: boolean) => void;
  delivery: "pickup" | "ship";
  setDelivery: (d: "pickup" | "ship") => void;
  usePoints: boolean;
  setUsePoints: (v: boolean) => void;
  addToCart: (product: MerchProduct, variant?: string, qty?: number) => void;
  changeQty: (index: number, delta: number) => void;
  changeCartVariant: (index: number, newVariant: string, overridePrice?: number) => void;
  removeCartItems: (keys: string[]) => void;
  clearCart: () => void;
  selectedCartKeys: string[];
  toggleCartSelect: (key: string) => void;
  toggleSelectAllCart: () => void;
  clearSelectedFromCart: () => void;
  selectedCartItems: CartItem[];
  selectedSubtotal: number;
  wishlist: string[];
  toggleWishlist: (productId: string, productName?: string) => void;
  isWishlisted: (productId: string) => boolean;
  subtotal: number;
  shippingFee: number;
  maxPoints: number;
  pointsUsed: number;
  total: number;
  user: MemberInfo | null;
  authLoading: boolean;
  profileSyncing: boolean;
  refreshUserProfile: () => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (name: string, email: string, password: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  reloadUser: () => Promise<void>;
  logout: () => Promise<void>;
  showToast: (msg: string) => void;
  openVietQR: (orderCode: string, amount: number, docId?: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedCartKeys, setSelectedCartKeys] = useState<string[]>([]);
  const [wishlist, setWishlist] = useState<string[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [delivery, setDelivery] = useState<"pickup" | "ship">("pickup");
  const [usePoints, setUsePoints] = useState(false);
  const [user, setUser] = useState<MemberInfo | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [profileSyncing, setProfileSyncing] = useState(false);
  const [profileHydrated, setProfileHydrated] = useState(false);
  const loadSeqRef = useRef(0);
  const [toast, setToast] = useState<string | null>(null);
  const [qrModal, setQrModal] = useState<QrModalState | null>(null);
  const [bankConfig, setBankConfig] = useState<BankConfig>(DEFAULT_BANK_CONFIG);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(t);
  }, [toast]);

  // Load bank config from Firestore settings/payment
  useEffect(() => {
    getBankConfig().then(setBankConfig).catch(() => {});
  }, []);

  // Countdown for VietQR modal (30:00)
  useEffect(() => {
    if (!qrModal || qrModal.paid || qrModal.seconds <= 0) return;
    const timer = setInterval(() => {
      setQrModal((prev) =>
        prev ? { ...prev, seconds: Math.max(0, prev.seconds - 1) } : null
      );
    }, 1000);
    return () => clearInterval(timer);
  }, [qrModal?.code, qrModal?.paid]);

  // Realtime listen to merch_orders/{docId} for auto-confirmation when SePay/admin marks paid
  useEffect(() => {
    if (!db || !qrModal?.docId) return;
    const unsub = onSnapshot(doc(db, "merch_orders", qrModal.docId), (snap) => {
      if (!snap.exists()) return;
      const status = snap.data()?.status;
      if (status === "paid" || status === "packing" || status === "shipping" || status === "completed") {
        setQrModal((prev) => (prev ? { ...prev, paid: true } : null));
        showToast(`Đơn ${qrModal.code} đã nhận thanh toán thành công!`);
      } else if (status === "cancelled") {
        setQrModal(null);
        showToast(`Đơn ${qrModal.code} đã được hủy.`);
      }
    });
    return () => unsub();
  }, [qrModal?.docId, qrModal?.code, showToast]);

  // Persist guest cart in localStorage (logged-in cart syncs to Firestore users/{uid}.cart)
  useEffect(() => {
    if (user) return;
    try {
      const saved = localStorage.getItem("aurora_web2_cart");
      if (saved) setCart(JSON.parse(saved));
    } catch {
      // ignore storage errors
    }
  }, [user]);

  useEffect(() => {
    if (user) return;
    try {
      localStorage.setItem("aurora_web2_cart", JSON.stringify(cart));
    } catch {
      // ignore storage errors
    }
  }, [cart, user]);

  const sanitizeCartForFirestore = (items: CartItem[]) =>
    items.slice(0, 50).map((item) => ({
      id: String(item.id || ""),
      slug: String(item.slug || ""),
      name: String(item.name || "Sản phẩm"),
      price: Number(item.price) || 0,
      img: String(item.img || ""),
      variant: String(item.variant || "Tiêu chuẩn"),
      qty: Math.max(1, Number(item.qty) || 1),
    }));

  const persistCartToAccount = useCallback(
    (nextCart: CartItem[]) => {
      if (db && user) {
        try {
          updateDoc(doc(db, "users", user.uid), {
            cart: sanitizeCartForFirestore(nextCart),
            updated_at: serverTimestamp(),
          }).catch(() => {});
        } catch {
          // Never crash UI on Firestore validation/network error
        }
      }
    },
    [user]
  );

  // Persist guest wishlist in localStorage (logged-in wishlist syncs to Firestore users/{uid})
  useEffect(() => {
    if (user) return;
    try {
      const saved = localStorage.getItem("aurora_web2_wishlist");
      if (saved) setWishlist(JSON.parse(saved));
    } catch {
      // ignore
    }
  }, [user]);

  useEffect(() => {
    if (user) return;
    try {
      localStorage.setItem("aurora_web2_wishlist", JSON.stringify(wishlist));
    } catch {
      // ignore
    }
  }, [wishlist, user]);

  const toggleWishlist = useCallback(
    (productId: string, productName?: string) => {
      setWishlist((prev) => {
        const exists = prev.includes(productId);
        const next = exists ? prev.filter((id) => id !== productId) : [...prev, productId];
        if (db && user) {
          updateDoc(doc(db, "users", user.uid), {
            wishlist: next,
            updated_at: serverTimestamp(),
          }).catch(() => {});
        }
        showToast(
          exists
            ? `Đã bỏ yêu thích ${productName || "sản phẩm"}.`
            : `Đã thêm ${productName || "sản phẩm"} vào Yêu thích!`
        );
        return next;
      });
    },
    [showToast, user]
  );

  const isWishlisted = useCallback(
    (productId: string) => wishlist.includes(productId),
    [wishlist]
  );

  const loadMemberDoc = useCallback(async (fbUser: User) => {
    const seq = ++loadSeqRef.current;
    let linkedPhone: string | null = null;
    let points = 0;
    let totalSpend = 0;
    let remoteWishlist: string[] | null = null;
    let remoteCart: CartItem[] | null = null;
    let savedPhone = "";
    let savedAddress = "";
    let birthday: string | null = null;
    let phoneChangeCount = 0;
    let isStaffMember = false;
    let staffRoleLabel = "";
    let staffDiscountRate = 0;

    try {
      const clientTask = (async () => {
        if (!db) return null;
        try {
          const userRef = doc(db, "users", fbUser.uid);
          const snap = await getDoc(userRef);
          if (snap.exists()) {
            return { data: snap.data(), isNew: false };
          }
          await setDoc(userRef, {
            displayName: fbUser.displayName || fbUser.email?.split("@")[0] || "Khách hàng",
            email: fbUser.email || "",
            photoURL: fbUser.photoURL || "",
            wishlist: [],
            cart: [],
            created_at: serverTimestamp(),
            updated_at: serverTimestamp(),
          });
          return { data: null, isNew: true };
        } catch {
          return null;
        }
      })();

      const summaryTask = (async () => {
        try {
          const idToken = await fbUser.getIdToken();
          const res = await fetch("/api/member/summary", {
            headers: { Authorization: `Bearer ${idToken}` },
          });
          if (!res.ok) return null;
          return (await res.json()) as {
            ok?: boolean;
            linkedPhone?: string | null;
            points?: number;
            totalSpend?: number;
            birthday?: string | null;
            phoneChangeCount?: number;
            savedPhone?: string;
            savedAddress?: string;
            isStaff?: boolean;
            staff?: { roleLabel?: string; discountRate?: number } | null;
          };
        } catch {
          return null;
        }
      })();

      const [clientResult, summaryResult] = await Promise.all([clientTask, summaryTask]);
      if (seq !== loadSeqRef.current) return;

      if (clientResult?.isNew) {
        remoteWishlist = [];
        remoteCart = [];
      } else if (clientResult?.data) {
        const data = clientResult.data;
        linkedPhone =
          typeof data.linked_phone === "string" && data.linked_phone
            ? normalizePhone(data.linked_phone)
            : null;
        points = typeof data.points_balance === "number" ? data.points_balance : 0;
        birthday =
          typeof data.birthday === "string" && data.birthday.trim()
            ? data.birthday.trim()
            : null;
        phoneChangeCount =
          typeof data.phone_change_count === "number" ? data.phone_change_count : 0;
        if (Array.isArray(data.wishlist)) {
          remoteWishlist = data.wishlist.map(String);
        }
        if (Array.isArray(data.cart)) {
          remoteCart = data.cart as CartItem[];
        }
        if (typeof data.saved_phone === "string") savedPhone = data.saved_phone;
        if (typeof data.saved_address === "string") savedAddress = data.saved_address;
      }

      if (summaryResult?.ok) {
        linkedPhone = summaryResult.linkedPhone ? normalizePhone(summaryResult.linkedPhone) : null;
        if (typeof summaryResult.points === "number") points = summaryResult.points;
        if (typeof summaryResult.totalSpend === "number") totalSpend = summaryResult.totalSpend;
        birthday =
          typeof summaryResult.birthday === "string" && summaryResult.birthday.trim()
            ? summaryResult.birthday.trim()
            : null;
        if (typeof summaryResult.phoneChangeCount === "number") {
          phoneChangeCount = summaryResult.phoneChangeCount;
        }
        if (typeof summaryResult.savedPhone === "string") savedPhone = summaryResult.savedPhone;
        if (typeof summaryResult.savedAddress === "string") {
          savedAddress = summaryResult.savedAddress;
        }
        if (summaryResult.isStaff && summaryResult.staff) {
          isStaffMember = true;
          staffRoleLabel = String(summaryResult.staff.roleLabel || "Nhân viên Aurora");
          staffDiscountRate = Number(summaryResult.staff.discountRate || 0.2);
        } else {
          isStaffMember = false;
          staffRoleLabel = "";
          staffDiscountRate = 0;
        }
      }

      if (remoteWishlist !== null) {
        setWishlist(remoteWishlist);
      }
      if (remoteCart !== null) {
        setCart(remoteCart);
        setSelectedCartKeys(remoteCart.map((c) => `${c.id}::${c.variant || ""}`));
      }

      const tierInfo = getTierFromSpend(totalSpend);
      const nextMember: MemberInfo = {
        uid: fbUser.uid,
        name: fbUser.displayName || fbUser.email?.split("@")[0] || "Thành viên",
        email: fbUser.email || "",
        linkedPhone,
        points,
        totalSpend,
        tier: tierInfo.label,
        tierEarnRate: tierInfo.earnRate,
        emailVerified: fbUser.emailVerified,
        birthday,
        phoneChangeCount,
        savedPhone,
        savedAddress,
        isStaffMember,
        staffRoleLabel,
        staffDiscountRate,
      };
      setUser(nextMember);
      writeCachedMember(nextMember);
    } finally {
      if (seq === loadSeqRef.current) {
        setProfileSyncing(false);
        setProfileHydrated(true);
      }
    }
  }, []);

  const refreshUserProfile = useCallback(async () => {
    if (auth?.currentUser) {
      await loadMemberDoc(auth.currentUser);
    }
  }, [loadMemberDoc]);

  useEffect(() => {
    if (!auth) {
      setAuthLoading(false);
      return;
    }
    const unsub = onAuthStateChanged(auth, (fbUser: User | null) => {
      if (!fbUser) {
        loadSeqRef.current++;
        clearCachedMember();
        setUser(null);
        setUsePoints(false);
        setProfileSyncing(false);
        setProfileHydrated(false);
        setAuthLoading(false);
        try {
          const saved = localStorage.getItem("aurora_web2_wishlist");
          setWishlist(saved ? JSON.parse(saved) : []);
        } catch {
          setWishlist([]);
        }
        try {
          const savedCart = localStorage.getItem("aurora_web2_cart");
          setCart(savedCart ? JSON.parse(savedCart) : []);
        } catch {
          setCart([]);
        }
        return;
      }

      const cached = readCachedMember(fbUser.uid);
      const initialMember: MemberInfo = cached
        ? {
            ...cached,
            name: fbUser.displayName || cached.name,
            email: fbUser.email || cached.email,
            emailVerified: fbUser.emailVerified,
          }
        : {
            uid: fbUser.uid,
            name: fbUser.displayName || fbUser.email?.split("@")[0] || "Thành viên",
            email: fbUser.email || "",
            linkedPhone: null,
            points: 0,
            totalSpend: 0,
            tier: "Thành viên",
            tierEarnRate: 3,
            emailVerified: fbUser.emailVerified,
            birthday: null,
            phoneChangeCount: 0,
            savedPhone: "",
            savedAddress: "",
            isStaffMember: false,
            staffRoleLabel: "",
            staffDiscountRate: 0,
          };

      setUser(initialMember);
      setProfileSyncing(!cached);
      setProfileHydrated(Boolean(cached));
      setAuthLoading(false);
      void loadMemberDoc(fbUser);
    });
    return () => unsub();
  }, [loadMemberDoc]);

  // Keep selectedCartKeys pruned of deleted items
  useEffect(() => {
    setSelectedCartKeys((prev) => {
      const validSet = new Set(cart.map((item) => `${item.id}::${item.variant || ""}`));
      if (prev.length === 0) return prev;
      const next = prev.filter((k) => validSet.has(k));
      return next.length === prev.length ? prev : next;
    });
  }, [cart]);

  const addToCart = useCallback(
    (product: MerchProduct, variant?: string, qty = 1, overridePrice?: number) => {
      const varOpts =
        product.variantOptions && product.variantOptions.length > 0
          ? product.variantOptions
          : (product.variants || ["Tiêu chuẩn"]).map((label) => ({
              label,
              price: product.price,
            }));
      const defaultMultiLabel =
        product.optionGroups && product.optionGroups.length > 0
          ? product.optionGroups.map((g) => g.values[0]?.label).filter(Boolean).join(" · ")
          : "";
      const selectedVariant = variant || defaultMultiLabel || varOpts[0]?.label || "Tiêu chuẩn";
      const matchedOpt = varOpts.find((vo) => vo.label === selectedVariant);
      const matchedSale = product.salePrices?.[selectedVariant];
      const unitPrice =
        typeof overridePrice === "number" && overridePrice > 0
          ? overridePrice
          : matchedSale && matchedSale.salePrice > 0
          ? matchedSale.salePrice
          : matchedOpt && typeof matchedOpt.price === "number" && matchedOpt.price > 0
          ? matchedOpt.price
          : product.price;
      const key = `${product.id}::${selectedVariant || ""}`;
      setCart((prev) => {
        const idx = prev.findIndex((c) => c.id === product.id && c.variant === selectedVariant);
        let next: CartItem[];
        if (idx >= 0) {
          next = [...prev];
          next[idx] = {
            ...next[idx],
            qty: next[idx].qty + qty,
            price: unitPrice,
            availableVariants: varOpts,
            ...(product.optionGroups ? { availableGroups: product.optionGroups } : {}),
            ...(product.variantCombos ? { availableCombos: product.variantCombos } : {}),
          };
        } else {
          next = [
            ...prev,
            {
              id: product.id,
              slug: product.slug,
              name: product.name,
              price: unitPrice,
              img: product.img,
              variant: selectedVariant,
              qty,
              availableVariants: varOpts,
              ...(product.optionGroups ? { availableGroups: product.optionGroups } : {}),
              ...(product.variantCombos ? { availableCombos: product.variantCombos } : {}),
            },
          ];
        }
        queueMicrotask(() => persistCartToAccount(next));
        return next;
      });
      setSelectedCartKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
      showToast(`Đã thêm ${qty} × ${product.name} (${selectedVariant})`);
    },
    [showToast, persistCartToAccount]
  );

  const changeCartVariant = useCallback(
    (index: number, newVariant: string, overridePrice?: number) => {
      setCart((prev) => {
        const current = prev[index];
        if (!current || current.variant === newVariant) return prev;
        const opts = current.availableVariants || [];
        const matched = opts.find((vo) => vo.label === newVariant);
        const newPrice =
          typeof overridePrice === "number" && overridePrice > 0
            ? overridePrice
            : matched && typeof matched.price === "number" && matched.price > 0
            ? matched.price
            : current.price;
        const oldKey = `${current.id}::${current.variant || ""}`;
        const newKey = `${current.id}::${newVariant}`;
        const dupIdx = prev.findIndex(
          (c, i) => i !== index && c.id === current.id && c.variant === newVariant
        );
        let next: CartItem[];
        if (dupIdx >= 0) {
          next = prev
            .map((item, i) =>
              i === dupIdx ? { ...item, qty: item.qty + current.qty, price: newPrice } : item
            )
            .filter((_, i) => i !== index);
        } else {
          next = prev.map((item, i) =>
            i === index ? { ...item, variant: newVariant, price: newPrice } : item
          );
        }
        queueMicrotask(() => {
          persistCartToAccount(next);
          setSelectedCartKeys((sel) => {
            const withoutOld = sel.filter((k) => k !== oldKey);
            return sel.includes(oldKey) && !withoutOld.includes(newKey)
              ? [...withoutOld, newKey]
              : withoutOld;
          });
        });
        return next;
      });
    },
    [persistCartToAccount]
  );

  const changeQty = useCallback(
    (index: number, delta: number) => {
      setCart((prev) => {
        const next = [...prev];
        const newQty = (next[index]?.qty || 0) + delta;
        if (newQty <= 0) next.splice(index, 1);
        else next[index] = { ...next[index], qty: newQty };
        queueMicrotask(() => persistCartToAccount(next));
        return next;
      });
    },
    [persistCartToAccount]
  );

  const clearCart = useCallback(() => {
    setCart([]);
    setSelectedCartKeys([]);
    persistCartToAccount([]);
  }, [persistCartToAccount]);

  const removeCartItems = useCallback(
    (keys: string[]) => {
      if (!keys.length) return;
      const removeSet = new Set(keys);
      setCart((prev) => {
        const next = prev.filter((item) => !removeSet.has(`${item.id}::${item.variant || ""}`));
        queueMicrotask(() => persistCartToAccount(next));
        return next;
      });
      setSelectedCartKeys((prev) => prev.filter((k) => !removeSet.has(k)));
    },
    [persistCartToAccount]
  );

  const toggleCartSelect = useCallback((key: string) => {
    setSelectedCartKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  }, []);

  const toggleSelectAllCart = useCallback(() => {
    const allKeys = cart.map((item) => `${item.id}::${item.variant || ""}`);
    setSelectedCartKeys((prev) => (prev.length === allKeys.length && allKeys.length > 0 ? [] : allKeys));
  }, [cart]);

  const clearSelectedFromCart = useCallback(() => {
    if (!selectedCartKeys.length) return;
    removeCartItems(selectedCartKeys);
  }, [selectedCartKeys, removeCartItems]);

  const selectedCartItems = cart.filter((item) =>
    selectedCartKeys.includes(`${item.id}::${item.variant || ""}`)
  );
  const selectedSubtotal = selectedCartItems.reduce((sum, item) => sum + item.price * item.qty, 0);

  const subtotal = cart.reduce((sum, item) => sum + item.price * item.qty, 0);
  const shippingFee = delivery === "ship" && subtotal > 0 ? SHIPPING_FEE : 0;
  const maxPoints = user ? Math.min(user.points, Math.floor(subtotal * MAX_POINTS_RATIO)) : 0;
  const pointsUsed = user && usePoints ? maxPoints : 0;
  const total = Math.max(0, subtotal - pointsUsed) + shippingFee;
  const cartCount = cart.reduce((sum, item) => sum + item.qty, 0);

  const loginWithGoogle = useCallback(async () => {
    if (!auth) return showToast("Chưa cấu hình Firebase Auth.");
    try {
      await signInWithPopup(auth, googleProvider);
      showToast("Đã đăng nhập bằng Google!");
    } catch (err: unknown) {
      showToast(formatAuthError(err, "Đăng nhập Google thất bại. Vui lòng thử lại."));
    }
  }, [showToast]);

  const loginWithEmail = useCallback(
    async (email: string, password: string) => {
      if (!auth) return showToast("Chưa cấu hình Firebase Auth.");
      await signInWithEmailAndPassword(auth, email, password);
      showToast("Đăng nhập thành công!");
    },
    [showToast]
  );

  const registerWithEmail = useCallback(
    async (name: string, email: string, password: string) => {
      if (!auth) return showToast("Chưa cấu hình Firebase Auth.");
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(cred.user, { displayName: name });
      await sendEmailVerification(cred.user).catch(() => {});
      showToast("Tạo tài khoản thành công! Vui lòng kiểm tra email để xác minh.");
    },
    [showToast]
  );

  const resetPassword = useCallback(
    async (email: string) => {
      // Primary: branded Aurora email via server API pointing to custom /auth/action UI
      try {
        const res = await fetch("/api/auth/send-password-reset", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.ok) {
          showToast("Đã gửi email đặt lại mật khẩu! Vui lòng kiểm tra hộp thư (kể cả Spam).");
          return;
        }
        if (res.status === 429 || res.status === 400) {
          throw new Error(data?.error || "Không thể gửi yêu cầu lúc này.");
        }
      } catch (apiErr) {
        if (apiErr instanceof Error && !apiErr.message.includes("fetch")) {
          throw apiErr;
        }
      }

      // Fallback: Firebase default reset email
      if (!auth) return;
      const continueUrl =
        typeof window !== "undefined" ? `${window.location.origin}/tai-khoan` : undefined;
      try {
        await sendPasswordResetEmail(
          auth,
          email,
          continueUrl ? { url: continueUrl, handleCodeInApp: false } : undefined
        );
      } catch (err: unknown) {
        const code =
          typeof err === "object" && err !== null && "code" in err
            ? String((err as { code?: string }).code || "")
            : "";
        if (code.includes("unauthorized-continue-uri") || code.includes("invalid-continue-uri")) {
          await sendPasswordResetEmail(auth, email);
        } else {
          throw err;
        }
      }
      showToast("Đã gửi yêu cầu đặt lại mật khẩu! Vui lòng kiểm tra hộp thư (kể cả Spam).");
    },
    [showToast]
  );

  const resendVerificationEmail = useCallback(async () => {
    if (!auth?.currentUser) return;
    await sendEmailVerification(auth.currentUser);
    showToast("Đã gửi lại email xác minh! Hãy kiểm tra hộp thư (kể cả Spam).");
  }, [showToast]);

  const reloadUser = useCallback(async () => {
    if (!auth?.currentUser) return;
    await auth.currentUser.reload();
    await loadMemberDoc(auth.currentUser);
    showToast(
      auth.currentUser.emailVerified
        ? "Email đã được xác minh thành công!"
        : "Email chưa được xác minh. Vui lòng bấm link trong hộp thư."
    );
  }, [loadMemberDoc, showToast]);

  const logout = useCallback(async () => {
    if (!auth) return;
    clearCachedMember();
    await signOut(auth);
    showToast("Đã đăng xuất.");
  }, [showToast]);

  const openVietQR = useCallback((code: string, amount: number, docId?: string) => {
    setQrModal({ code, amount, docId, seconds: 1800, paid: false });
  }, []);

  const handleCancelFromQr = async () => {
    if (!qrModal) return;
    if (!qrModal.docId) {
      setQrModal(null);
      return;
    }
    try {
      const idToken = await auth?.currentUser?.getIdToken();
      if (!idToken) {
        showToast("Vui lòng đăng nhập lại để hủy đơn hàng.");
        return;
      }
      const res = await fetch("/api/merch/cancel-order", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          orderId: qrModal.docId,
          reason: "Khách hủy khi chờ thanh toán",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data?.error || "Không thể hủy đơn hàng lúc này.");
        return;
      }
      setQrModal(null);
      showToast(`Đã hủy đơn ${qrModal.code}.`);
    } catch {
      showToast("Lỗi kết nối khi hủy đơn hàng. Vui lòng thử lại.");
    }
  };

  const qrMemo = qrModal ? buildMerchMemo(qrModal.code) : "";
  const qrUrl = qrModal ? getMerchVietQrUrl(qrModal.amount, qrModal.code, bankConfig) : "";

  return (
    <AppContext.Provider
      value={{
        cart,
        cartCount,
        cartOpen,
        setCartOpen,
        delivery,
        setDelivery,
        usePoints,
        setUsePoints,
        addToCart,
        changeQty,
        changeCartVariant,
        removeCartItems,
        clearCart,
        selectedCartKeys,
        toggleCartSelect,
        toggleSelectAllCart,
        clearSelectedFromCart,
        selectedCartItems,
        selectedSubtotal,
        wishlist,
        toggleWishlist,
        isWishlisted,
        subtotal,
        shippingFee,
        maxPoints,
        pointsUsed,
        total,
        user,
        authLoading,
        profileSyncing,
        refreshUserProfile,
        loginWithGoogle,
        loginWithEmail,
        registerWithEmail,
        resetPassword,
        resendVerificationEmail,
        reloadUser,
        logout,
        showToast,
        openVietQR,
      }}
    >
      {children}

      {toast && (
        <div
          role="status"
          className="fixed top-24 left-1/2 -translate-x-1/2 z-[70] px-5 py-2.5 rounded-sm glass-dark text-stonebg text-xs font-semibold shadow-2xl"
        >
          {toast}
        </div>
      )}

      {qrModal && (
        <div className="fixed inset-0 z-[60] bg-black/55 flex items-center justify-center p-4">
          <div className="bg-stonebg rounded-md w-full max-w-md p-6 md:p-7 shadow-2xl relative text-center space-y-3.5">
            <button
              type="button"
              onClick={() => setQrModal(null)}
              aria-label="Đóng"
              className="absolute top-5 right-5 w-9 h-9 rounded-full hover:bg-forest/10 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            {qrModal.paid ? (
              <div className="py-6 space-y-4">
                <CheckCircle2 className="w-16 h-16 text-emerald-600 mx-auto" />
                <h3 className="font-grotesk font-bold text-3xl text-emerald-800">
                  Thanh toán thành công!
                </h3>
                <p className="text-sm text-forest/75">
                  Đơn <strong>{qrModal.code}</strong> ({formatVND(qrModal.amount)}) đã được xác nhận.
                </p>
                <button
                  type="button"
                  onClick={() => setQrModal(null)}
                  className="w-full h-11 rounded-sm bg-forest text-stonebg text-xs font-semibold cursor-pointer"
                >
                  Đóng
                </button>
              </div>
            ) : (
              <>
                <p className="text-[11px] font-mono uppercase tracking-widest text-terra">
                  Chờ chuyển khoản ·{" "}
                  {String(Math.floor(qrModal.seconds / 60)).padStart(2, "0")}:
                  {String(qrModal.seconds % 60).padStart(2, "0")}
                </p>
                <h3 className="font-grotesk font-bold text-2xl">Quét mã VietQR</h3>
                <div className="mx-auto w-56 rounded-sm bg-white border border-forest/15 p-2 shadow-sm">
                  <img
                    src={qrUrl}
                    alt={`VietQR ${qrModal.code}`}
                    className="w-full h-auto rounded-sm"
                  />
                </div>
                <div className="bg-white/85 rounded-sm p-3.5 text-xs text-left space-y-1.5 border border-forest/10">
                  <div className="flex justify-between">
                    <span className="text-forest/60">Ngân hàng</span>
                    <span className="font-semibold">{bankConfig.bankName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-forest/60">Số tài khoản</span>
                    <span className="font-mono font-semibold">{bankConfig.accountNo}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-forest/60">Chủ tài khoản</span>
                    <span className="font-semibold">{bankConfig.accountNameDisplay}</span>
                  </div>
                  <div className="flex items-center justify-between pt-1 border-t border-forest/10">
                    <span className="text-forest/60">Nội dung CK</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(qrMemo);
                        showToast(`Đã chép: ${qrMemo}`);
                      }}
                      className="inline-flex items-center gap-1 font-mono font-bold text-terra cursor-pointer"
                    >
                      {qrMemo} <Copy className="w-3 h-3" />
                    </button>
                  </div>
                </div>
                <div className="font-grotesk font-bold text-2xl text-terra">
                  {formatVND(qrModal.amount)}
                </div>
                <p className="text-[11px] text-forest/60">
                  Hệ thống tự cập nhật ngay khi SePay nhận chuyển khoản (tự hủy sau 30 phút nếu chưa thanh toán).
                </p>
                <button
                  type="button"
                  onClick={handleCancelFromQr}
                  className="w-full h-11 rounded-sm border border-red-300 text-red-700 hover:bg-red-50 text-xs font-semibold cursor-pointer transition"
                >
                  Hủy đơn hàng
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {user && profileHydrated && !user.birthday && (
        <CompleteProfileModal
          email={user.email}
          emailVerified={user.emailVerified}
          linkedPhone={user.linkedPhone}
          onResendVerification={async () => {
            try {
              await resendVerificationEmail();
            } catch (err: unknown) {
              showToast(formatAuthError(err, "Không thể gửi lại email lúc này."));
            }
          }}
          onReloadUser={reloadUser}
          onCompleted={refreshUserProfile}
          showToast={showToast}
        />
      )}
    </AppContext.Provider>
  );
}
