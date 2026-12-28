import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthActionClient } from "@/components/AuthActionClient";

export const metadata: Metadata = {
  title: "Đặt lại mật khẩu · Aurora Coffee & Lounge",
  robots: { index: false, follow: false },
};

export default function AuthActionPage() {
  return (
    <Suspense
      fallback={
        <div className="py-24 text-center text-sm text-forest/60">
          Đang tải trang xác thực...
        </div>
      }
    >
      <AuthActionClient />
    </Suspense>
  );
}
