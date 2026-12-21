import type { Metadata } from "next";
import { CheckoutClient } from "@/components/CheckoutClient";

export const metadata: Metadata = {
  title: "Thanh toán đơn hàng",
  robots: { index: false, follow: false },
};

export default function CheckoutPage() {
  return (
    <section className="max-w-[1280px] mx-auto px-6 md:px-10 pt-28 pb-16">
      <CheckoutClient />
    </section>
  );
}
