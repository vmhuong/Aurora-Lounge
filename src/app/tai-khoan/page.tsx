import type { Metadata } from "next";
import { AccountClient } from "@/components/AccountClient";

export const metadata: Metadata = {
  title: "Tài khoản thành viên",
  description:
    "Đăng nhập Google hoặc Email, liên kết SĐT tích điểm tại quán, xem lịch sử thưởng thức và quản lý đơn hàng Merchandise.",
  robots: { index: false, follow: false },
};

export default function AccountPage() {
  return (
    <section className="max-w-[1120px] mx-auto px-6 pt-28 pb-16">
      <AccountClient />
    </section>
  );
}
