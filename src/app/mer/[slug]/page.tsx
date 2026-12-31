import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { ProductDetailClient } from "@/components/ProductDetailClient";
import {
  fetchMerchProductBySlug,
  fetchMerchProducts,
} from "@/lib/firestore-data";

export const revalidate = 60;

export async function generateStaticParams() {
  const products = await fetchMerchProducts();
  return products.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const product = await fetchMerchProductBySlug(slug);
  if (!product) return { title: "Không tìm thấy sản phẩm" };
  return {
    title: product.name,
    description: product.desc,
    openGraph: {
      title: `${product.name} | Aurora Coffee & Lounge`,
      description: product.desc,
      images: product.img ? [product.img] : [],
    },
  };
}

export default async function ProductDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [product, allProducts] = await Promise.all([
    fetchMerchProductBySlug(slug),
    fetchMerchProducts(),
  ]);
  if (!product) notFound();
  if (product.slug && product.slug !== slug) {
    redirect(`/mer/${product.slug}`);
  }

  const related = allProducts.filter((p) => p.id !== product.id).slice(0, 4);

  const productJsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    image: product.gallery,
    description: product.desc,
    offers: {
      "@type": "Offer",
      priceCurrency: "VND",
      price: product.price,
      availability:
        product.stock > 0
          ? "https://schema.org/InStock"
          : "https://schema.org/OutOfStock",
    },
    ...(product.reviews.length > 0
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: product.rating,
            reviewCount: product.reviews.length,
          },
        }
      : {}),
  };

  return (
    <section className="max-w-[1360px] mx-auto px-6 md:px-10 pt-28 pb-16">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(productJsonLd).replace(/</g, "\\u003c") }}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 mb-8 text-xs">
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-forest/60">
          <Link href="/" className="hover:text-forest">
            Trang chủ
          </Link>
          <span>/</span>
          <Link href="/mer" className="hover:text-forest">
            Cửa hàng Mer
          </Link>
          <span>/</span>
          <span className="text-forest font-medium">{product.name}</span>
        </nav>
        <Link
          href="/mer"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm border border-forest/15 hover:border-forest font-semibold transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Quay lại cửa hàng
        </Link>
      </div>

      <ProductDetailClient product={product} related={related} />
    </section>
  );
}
