import type { Metadata } from "next";
import { ShopCatalog } from "@/components/ShopCatalog";
import { fetchMerchProducts } from "@/lib/firestore-data";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Cửa hàng Merchandise",
  description:
    "Arabica rang mộc Cầu Đất, ly gốm thủ công Aurora, túi tote canvas và bình giữ nhiệt. Thanh toán VietQR, trừ điểm tối đa 20%.",
};

export default async function MerPage() {
  const products = await fetchMerchProducts();
  return (
    <section className="max-w-[1360px] mx-auto px-6 md:px-10 pt-28 pb-16">
      <ShopCatalog products={products} />
    </section>
  );
}
