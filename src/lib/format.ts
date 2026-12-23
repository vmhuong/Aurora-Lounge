export const formatVND = (amount: number): string =>
  `${Number(amount || 0).toLocaleString("vi-VN")}đ`;

export const HOTLINE_NUMBER = "0363292271";
export const HOTLINE_DISPLAY = "0363 292 271";
export const SITE_NAME = "Aurora Coffee & Lounge";
export const SITE_ADDRESS = "Quận 1, TP. Hồ Chí Minh";
export const SITE_HOURS = "07:00 – 23:00 mỗi ngày";
export const SHIPPING_FEE = 30000;
export const MAX_POINTS_RATIO = 0.2;

/** Normalize Vietnamese phone numbers (+84 / 84 / spaces / dashes -> 0xxxxxxxxx). */
export function normalizePhone(raw: string | null | undefined): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("84") && digits.length >= 11) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

export function formatAuthError(err: unknown, fallback = "Thao tác thất bại, vui lòng thử lại."): string {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: string }).code || "")
      : "";
  const msg = err instanceof Error ? err.message : "";
  const hay = `${code} ${msg}`;

  if (hay.includes("auth/invalid-credential") || hay.includes("auth/wrong-password") || hay.includes("auth/user-not-found")) {
    return "Email hoặc mật khẩu chưa đúng. Nếu trước đó bạn dùng Google, hãy bấm 'Tiếp tục với Google'.";
  }
  if (hay.includes("auth/email-already-in-use")) {
    return "Email này đã được đăng ký. Vui lòng chuyển sang tab Đăng nhập.";
  }
  if (hay.includes("auth/weak-password")) {
    return "Mật khẩu cần tối thiểu 6 ký tự.";
  }
  if (hay.includes("auth/invalid-email")) {
    return "Địa chỉ email không hợp lệ.";
  }
  if (hay.includes("auth/too-many-requests")) {
    return "Bạn thao tác quá nhanh. Vui lòng đợi vài phút rồi thử lại.";
  }
  if (hay.includes("auth/popup-closed-by-user") || hay.includes("popup-closed")) {
    return "Bạn đã đóng cửa sổ đăng nhập Google.";
  }
  if (hay.includes("auth/popup-blocked")) {
    return "Trình duyệt đang chặn cửa sổ bật lên. Vui lòng cho phép popup rồi thử lại.";
  }
  if (hay.includes("auth/network-request-failed")) {
    return "Lỗi kết nối mạng. Vui lòng kiểm tra internet và thử lại.";
  }
  if (hay.includes("auth/user-disabled")) {
    return "Tài khoản này đã bị tạm khóa. Vui lòng liên hệ hotline quán.";
  }
  return fallback;
}
