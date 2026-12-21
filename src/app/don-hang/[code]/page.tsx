import type { Metadata } from "next";
import { OrderTrackingClient } from "@/components/OrderTrackingClient";

export const metadata: Metadata = {
  title: "Theo dõi đơn hàng",
  robots: { index: false, follow: false },
};

export default async function OrderTrackingPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return (
    <section className="max-w-[1280px] mx-auto px-6 md:px-10 pt-28 pb-16">
      <OrderTrackingClient orderCode={decodeURIComponent(code)} />
    </section>
  );
}
