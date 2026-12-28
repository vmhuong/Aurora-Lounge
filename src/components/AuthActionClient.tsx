"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  applyActionCode,
  confirmPasswordReset,
  verifyPasswordResetCode,
} from "firebase/auth";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  MailCheck,
  ShieldCheck,
} from "lucide-react";
import { auth } from "@/lib/firebase";

function getPasswordStrength(pw: string): { score: number; label: string; color: string } {
  if (!pw) return { score: 0, label: "", color: "bg-forest/15" };
  let s = 0;
  if (pw.length >= 6) s++;
  if (pw.length >= 8) s++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) s++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s++;
  if (s <= 1) return { score: 1, label: "Yếu", color: "bg-red-500" };
  if (s === 2) return { score: 2, label: "Trung bình", color: "bg-amber-500" };
  if (s === 3) return { score: 3, label: "Khá mạnh", color: "bg-emerald-500" };
  return { score: 4, label: "Rất mạnh", color: "bg-emerald-700" };
}

export function AuthActionClient() {
  const searchParams = useSearchParams();
  const mode = searchParams.get("mode") || "";
  const oobCode = searchParams.get("oobCode") || "";

  const [stage, setStage] = useState<"loading" | "form" | "success" | "error">("loading");
  const [accountEmail, setAccountEmail] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [showPw2, setShowPw2] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formErr, setFormErr] = useState("");

  useEffect(() => {
    if (!auth) {
      setStage("error");
      setErrorMsg("Hệ thống xác thực tạm thời chưa sẵn sàng. Vui lòng thử lại sau.");
      return;
    }
    if (!oobCode) {
      setStage("error");
      setErrorMsg("Liên kết không hợp lệ hoặc thiếu mã xác thực.");
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        if (mode === "resetPassword") {
          const email = await verifyPasswordResetCode(auth, oobCode);
          if (!cancelled) {
            setAccountEmail(email);
            setStage("form");
          }
        } else if (mode === "verifyEmail") {
          await applyActionCode(auth, oobCode);
          if (!cancelled) {
            setSuccessMsg("Địa chỉ email của bạn đã được xác minh thành công!");
            setStage("success");
          }
        } else {
          if (!cancelled) {
            setStage("error");
            setErrorMsg("Yêu cầu xác thực không được hỗ trợ.");
          }
        }
      } catch {
        if (!cancelled) {
          setStage("error");
          setErrorMsg(
            "Liên kết đã hết hạn hoặc đã được sử dụng trước đó. Vui lòng yêu cầu gửi lại email mới."
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [mode, oobCode]);

  const strength = getPasswordStrength(newPassword);
  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr("");
    if (newPassword.length < 6) {
      setFormErr("Mật khẩu mới cần có ít nhất 6 ký tự.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setFormErr("Mật khẩu nhập lại chưa khớp. Vui lòng kiểm tra lại.");
      return;
    }
    if (!auth) return;

    setSubmitting(true);
    try {
      await confirmPasswordReset(auth, oobCode, newPassword);
      setSuccessMsg("Mật khẩu của bạn đã được cập nhật thành công!");
      setStage("success");
    } catch {
      setFormErr("Liên kết đã hết hạn hoặc không thể đổi mật khẩu lúc này. Vui lòng gửi lại yêu cầu mới.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-14">
      <div className="w-full max-w-md bg-white/95 rounded-2xl border border-forest/12 shadow-xl overflow-hidden">
        {/* Top brand bar */}
        <div className="bg-forest px-6 py-5 text-stonebg flex items-center justify-between">
          <div>
            <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-amber-400">
              Aurora Coffee &amp; Lounge
            </div>
            <h1 className="font-grotesk font-bold text-lg mt-0.5">
              {mode === "verifyEmail" ? "Xác minh Email" : "Đặt lại mật khẩu"}
            </h1>
          </div>
          <div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-amber-400">
            {mode === "verifyEmail" ? (
              <MailCheck className="w-5 h-5" />
            ) : (
              <KeyRound className="w-5 h-5" />
            )}
          </div>
        </div>

        <div className="p-6 sm:p-7">
          {stage === "loading" && (
            <div className="py-10 text-center space-y-3">
              <div className="w-8 h-8 border-2 border-forest/20 border-t-forest rounded-full animate-spin mx-auto" />
              <p className="text-sm text-forest/70">Đang kiểm tra liên kết bảo mật...</p>
            </div>
          )}

          {stage === "error" && (
            <div className="py-4 text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
                <AlertCircle className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="font-grotesk font-bold text-lg text-forest">
                  Liên kết không còn hiệu lực
                </h2>
                <p className="text-xs text-forest/70 leading-relaxed">{errorMsg}</p>
              </div>
              <Link
                href="/tai-khoan"
                className="inline-flex items-center justify-center gap-2 w-full h-11 rounded-lg bg-forest hover:bg-terra text-stonebg text-xs font-semibold transition"
              >
                Quay lại trang Đăng nhập <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          )}

          {stage === "success" && (
            <div className="py-4 text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="font-grotesk font-bold text-lg text-forest">Hoàn tất!</h2>
                <p className="text-xs text-forest/75 leading-relaxed">{successMsg}</p>
              </div>
              <Link
                href="/tai-khoan"
                className="inline-flex items-center justify-center gap-2 w-full h-11 rounded-lg bg-forest hover:bg-terra text-stonebg text-xs font-semibold transition"
              >
                Đăng nhập ngay <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          )}

          {stage === "form" && (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="px-3.5 py-2.5 rounded-xl bg-stonebg/80 border border-forest/10 flex items-center gap-2.5 text-xs">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                <div className="min-w-0">
                  <span className="text-forest/60">Tài khoản: </span>
                  <strong className="text-forest font-mono truncate">{accountEmail}</strong>
                </div>
              </div>

              {/* New Password */}
              <div className="space-y-1.5">
                <label htmlFor="reset-pw-new" className="block text-xs font-semibold text-forest">
                  Mật khẩu mới <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-forest/40 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="reset-pw-new"
                    type={showPw ? "text" : "password"}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Tối thiểu 6 ký tự..."
                    className="w-full h-11 pl-10 pr-11 rounded-xl border border-forest/15 bg-stonebg/40 focus:bg-white focus:border-forest focus:outline-none text-sm transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((v) => !v)}
                    aria-label={showPw ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-forest/50 hover:text-forest p-1 cursor-pointer"
                  >
                    {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {/* Strength meter */}
                {newPassword.length > 0 && (
                  <div className="space-y-1 pt-0.5">
                    <div className="grid grid-cols-4 gap-1.5">
                      {[1, 2, 3, 4].map((lvl) => (
                        <div
                          key={lvl}
                          className={`h-1 rounded-full transition-colors ${
                            lvl <= strength.score ? strength.color : "bg-forest/10"
                          }`}
                        />
                      ))}
                    </div>
                    <div className="flex justify-between text-[11px] text-forest/60">
                      <span>Độ mạnh: <strong className="text-forest">{strength.label}</strong></span>
                      <span className={newPassword.length >= 6 ? "text-emerald-700 font-medium" : "text-red-600"}>
                        {newPassword.length >= 6 ? "✓ Đủ 6 ký tự" : "Cần ≥ 6 ký tự"}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Confirm Password */}
              <div className="space-y-1.5">
                <label htmlFor="reset-pw-confirm" className="block text-xs font-semibold text-forest">
                  Nhập lại mật khẩu mới <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-forest/40 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="reset-pw-confirm"
                    type={showPw2 ? "text" : "password"}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Nhập lại mật khẩu để xác nhận..."
                    className={`w-full h-11 pl-10 pr-11 rounded-xl border bg-stonebg/40 focus:bg-white focus:outline-none text-sm transition ${
                      passwordsMismatch
                        ? "border-red-400 focus:border-red-500"
                        : passwordsMatch
                        ? "border-emerald-500 focus:border-emerald-600"
                        : "border-forest/15 focus:border-forest"
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw2((v) => !v)}
                    aria-label={showPw2 ? "Ẩn mật khẩu xác nhận" : "Hiện mật khẩu xác nhận"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-forest/50 hover:text-forest p-1 cursor-pointer"
                  >
                    {showPw2 ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {passwordsMismatch && (
                  <p className="text-[11px] text-red-600 font-medium">
                    Mật khẩu nhập lại chưa khớp.
                  </p>
                )}
                {passwordsMatch && (
                  <p className="text-[11px] text-emerald-700 font-medium">
                    ✓ Mật khẩu khớp.
                  </p>
                )}
              </div>

              {formErr && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                  {formErr}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || newPassword.length < 6 || !passwordsMatch}
                className="w-full h-11 rounded-xl bg-forest hover:bg-terra disabled:bg-forest/35 disabled:cursor-not-allowed text-stonebg text-sm font-semibold transition cursor-pointer"
              >
                {submitting ? "Đang lưu mật khẩu..." : "Lưu mật khẩu mới"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
