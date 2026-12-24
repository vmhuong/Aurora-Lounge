"use client";

import { useState } from "react";
import { Calendar, CheckCircle2, MailCheck, Phone } from "lucide-react";
import { auth } from "@/lib/firebase";

interface CompleteProfileModalProps {
  email: string;
  emailVerified: boolean;
  linkedPhone: string | null;
  onResendVerification: () => Promise<void>;
  onReloadUser: () => Promise<void>;
  onCompleted: () => Promise<void>;
  showToast: (msg: string) => void;
}

export function CompleteProfileModal({
  email,
  emailVerified,
  linkedPhone,
  onResendVerification,
  onReloadUser,
  onCompleted,
  showToast,
}: CompleteProfileModalProps) {
  const [step, setStep] = useState<"birthday" | "phone">("birthday");
  const [birthday, setBirthday] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [phone, setPhone] = useState("");
  const [otpToken, setOtpToken] = useState<string | null>(null);
  const [otp, setOtp] = useState("");
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneError, setPhoneError] = useState("");

  const getIdToken = async () => {
    if (!auth?.currentUser) return "";
    return await auth.currentUser.getIdToken(true);
  };

  const handleSaveBirthday = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthday)) {
      setError("Vui lòng chọn đầy đủ ngày tháng năm sinh.");
      return;
    }
    setBusy(true);
    try {
      const idToken = await getIdToken();
      const res = await fetch("/api/complete-profile", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ birthday }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || "Không thể lưu ngày sinh.");
        return;
      }
      showToast("Đã lưu ngày sinh thành công!");
      if (linkedPhone) {
        await onCompleted();
      } else {
        setStep("phone");
      }
    } catch {
      setError("Lỗi kết nối máy chủ, vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  };

  const handleSendOtp = async () => {
    setPhoneError("");
    if (!emailVerified) {
      setPhoneError("Bạn cần xác minh email trước khi liên kết số điện thoại.");
      return;
    }
    const cleanPhone = phone.trim().replace(/\s+/g, "");
    if (!cleanPhone || cleanPhone.length < 9 || cleanPhone.length > 12) {
      setPhoneError("Vui lòng nhập số điện thoại hợp lệ (9–12 số).");
      return;
    }
    setPhoneBusy(true);
    try {
      const idToken = await getIdToken();
      const res = await fetch("/api/send-email-otp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ phone: cleanPhone, mode: "link" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPhoneError(data?.error || "Không thể gửi mã OTP.");
        return;
      }
      setOtpToken(data.token || "redis");
      setOtp("");
      showToast(`Đã gửi mã OTP 6 số tới ${email}!`);
    } catch {
      setPhoneError("Lỗi kết nối khi gửi mã OTP.");
    } finally {
      setPhoneBusy(false);
    }
  };

  const handleVerifyOtp = async () => {
    setPhoneError("");
    if (!/^\d{6}$/.test(otp.trim())) {
      setPhoneError("Vui lòng nhập đủ 6 chữ số OTP.");
      return;
    }
    setPhoneBusy(true);
    try {
      const idToken = await getIdToken();
      const res = await fetch("/api/verify-email-otp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          phone: phone.trim().replace(/\s+/g, ""),
          otp: otp.trim(),
          token: otpToken || "",
          mode: "link",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.verified) {
        setPhoneError(data?.error || "Mã OTP không chính xác.");
        return;
      }
      showToast(`Đã liên kết SĐT ${data.linkedPhone} thành công!`);
      await onCompleted();
    } catch {
      setPhoneError("Lỗi kết nối khi xác thực OTP.");
    } finally {
      setPhoneBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] bg-black/65 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-md border border-forest/15 shadow-2xl overflow-hidden text-forest">
        <div className="px-6 py-5 bg-forest text-stonebg">
          <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-ochre mb-1">
            {step === "birthday" ? "Bước 1 / 2 · Bắt buộc" : "Bước 2 / 2 · Không bắt buộc"}
          </div>
          <h3 className="font-grotesk font-bold text-xl">
            {step === "birthday" ? "Hoàn thiện tài khoản Aurora" : "Liên kết SĐT tích điểm ngay?"}
          </h3>
          <p className="text-xs text-stonebg/75 mt-1">
            {step === "birthday"
              ? "Điền ngày sinh để nhận voucher ưu đãi sinh nhật dành riêng cho bạn."
              : "Đồng bộ toàn bộ điểm tích lũy & lịch sử hóa đơn tại quán ngay lập tức."}
          </p>
        </div>

        {step === "birthday" ? (
          <form onSubmit={handleSaveBirthday} className="p-6 space-y-4">
            <label className="block space-y-1.5 text-xs">
              <span className="font-semibold flex items-center gap-1.5 text-forest">
                <Calendar className="w-3.5 h-3.5 text-terra" />
                Ngày tháng năm sinh *
              </span>
              <input
                type="date"
                required
                min="1920-01-01"
                max={new Date().toISOString().slice(0, 10)}
                value={birthday}
                onChange={(e) => setBirthday(e.target.value)}
                className="w-full h-11 px-3.5 rounded-xl bg-stonebg border border-forest/20 text-sm font-medium focus:outline-none focus:border-forest"
              />
            </label>

            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11.5px] text-amber-900 leading-relaxed">
              <strong>Lưu ý:</strong> Ngày sinh chỉ được điền <strong>1 lần duy nhất</strong> để đảm bảo quyền lợi voucher sinh nhật. Nếu cần chỉnh sửa sau này, vui lòng ra quầy Aurora để nhân viên hỗ trợ.
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full h-11 rounded-xl bg-forest hover:bg-terra text-stonebg text-xs font-bold transition cursor-pointer disabled:opacity-50"
            >
              {busy ? "Đang lưu..." : "Lưu ngày sinh & Tiếp tục"}
            </button>
          </form>
        ) : (
          <div className="p-6 space-y-4 text-xs">
            <div className="flex items-center gap-2 text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5 font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Đã lưu ngày sinh ({birthday}).</span>
            </div>

            {!emailVerified ? (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-3">
                <div className="flex items-start gap-2 text-amber-900">
                  <MailCheck className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="leading-relaxed">
                    <strong>Bạn cần xác minh email trước khi liên kết SĐT.</strong> Vui lòng mở hộp thư{" "}
                    <strong>{email}</strong> (kể cả mục Spam) và bấm liên kết xác minh.
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={onResendVerification}
                    className="h-9 px-3.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                  >
                    Gửi email xác minh
                  </button>
                  <button
                    type="button"
                    onClick={onReloadUser}
                    className="h-9 px-3.5 rounded-lg border border-amber-300 text-amber-900 hover:bg-amber-100 font-semibold cursor-pointer"
                  >
                    Tôi đã xác minh
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <label className="block space-y-1.5">
                  <span className="font-semibold flex items-center gap-1.5 text-forest">
                    <Phone className="w-3.5 h-3.5 text-terra" />
                    Số điện thoại tích điểm tại quán
                  </span>
                  <div className="flex gap-2">
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value);
                        if (otpToken) setOtpToken(null);
                      }}
                      placeholder="VD: 0912345678"
                      className="flex-1 h-11 px-3.5 rounded-xl bg-stonebg border border-forest/20 font-mono text-xs"
                    />
                    <button
                      type="button"
                      disabled={phoneBusy}
                      onClick={handleSendOtp}
                      className="h-11 px-4 rounded-xl bg-forest hover:bg-terra text-stonebg font-semibold cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      {phoneBusy && !otpToken ? "Đang gửi..." : otpToken ? "Gửi lại" : "Gửi OTP"}
                    </button>
                  </div>
                </label>

                {otpToken && (
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2.5">
                    <p className="text-emerald-900">
                      Nhập mã OTP 6 số vừa gửi tới <strong>{email}</strong> để liên kết ngay (không cần chờ duyệt):
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={otp}
                        onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                        placeholder="6 số OTP"
                        className="flex-1 h-10 px-3 rounded-lg bg-white border border-emerald-300 font-mono text-sm tracking-[0.25em] text-center"
                      />
                      <button
                        type="button"
                        disabled={phoneBusy}
                        onClick={handleVerifyOtp}
                        className="h-10 px-4 rounded-lg bg-terra hover:bg-terradark text-white font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {phoneBusy ? "..." : "Xác nhận"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {phoneError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                {phoneError}
              </div>
            )}

            <button
              type="button"
              onClick={onCompleted}
              className="w-full h-10 rounded-xl border border-forest/20 text-forest/75 hover:bg-forest/5 font-semibold cursor-pointer transition"
            >
              Để sau, vào trang chủ
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
