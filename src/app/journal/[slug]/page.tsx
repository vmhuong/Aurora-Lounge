import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Calendar, Clock, MapPin } from "lucide-react";
import {
  fetchStoreEventBySlug,
  fetchStoreEvents,
  fetchStoreStories,
  fetchStoreStoryBySlug,
} from "@/lib/firestore-data";
import { SITE_NAME } from "@/lib/format";

export const revalidate = 60;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const [event, story] = await Promise.all([
    fetchStoreEventBySlug(slug),
    fetchStoreStoryBySlug(slug),
  ]);
  const item = event || story;
  if (!item) return { title: "Không tìm thấy bài viết" };
  const desc = "desc" in item ? item.desc : item.excerpt;
  return {
    title: item.title,
    description: desc,
    openGraph: {
      title: `${item.title} | ${SITE_NAME}`,
      description: desc,
      images: item.img ? [item.img] : [],
    },
  };
}

export default async function JournalDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [event, story, allEvents, allStories] = await Promise.all([
    fetchStoreEventBySlug(slug),
    fetchStoreStoryBySlug(slug),
    fetchStoreEvents(),
    fetchStoreStories(),
  ]);

  if (!event && !story) notFound();

  const isEvent = Boolean(event);
  const title = event ? event.title : story!.title;
  const tag = event ? event.tag : story!.tag;
  const img = event ? event.img : story!.img;
  const body = event ? event.desc : story!.excerpt;

  const jsonLd = isEvent
    ? {
        "@context": "https://schema.org",
        "@type": "Event",
        name: event!.title,
        description: event!.desc,
        image: event!.img ? [event!.img] : undefined,
        location: {
          "@type": "Place",
          name: `${SITE_NAME} — ${event!.zone || "Quận 1"}`,
        },
      }
    : {
        "@context": "https://schema.org",
        "@type": "Article",
        headline: story!.title,
        description: story!.excerpt,
        image: story!.img ? [story!.img] : undefined,
        author: { "@type": "Organization", name: SITE_NAME },
      };

  const relatedStories = allStories.filter((s) => s.id !== story?.id).slice(0, 3);
  const relatedEvents = allEvents.filter((e) => e.slug !== event?.slug).slice(0, 3);

  return (
    <article className="max-w-[1040px] mx-auto px-6 md:px-10 pt-28 pb-16 space-y-10">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-forest/60">
          <Link href="/" className="hover:text-forest">Trang chủ</Link>
          <span>/</span>
          <Link href="/journal" className="hover:text-forest">Journal</Link>
          <span>/</span>
          <span className="text-forest font-medium line-clamp-1">{title}</span>
        </nav>
        <Link
          href="/journal"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm border border-forest/15 hover:border-forest font-semibold transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Quay lại Journal
        </Link>
      </div>

      <header className="space-y-4">
        <div className="text-[11px] font-mono uppercase tracking-[0.22em] text-terra">
          {tag}
        </div>
        <h1 className="font-grotesk font-semibold text-3xl sm:text-5xl tracking-tight leading-[1.08]">
          {title}
        </h1>
        {event && (
          <div className="flex flex-wrap gap-4 text-xs text-forest/70 pt-1">
            {event.date && (
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-terra" /> {event.date}
              </span>
            )}
            {event.time && (
              <span className="inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-terra" /> {event.time}
              </span>
            )}
            {event.zone && (
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-terra" /> {event.zone}
              </span>
            )}
          </div>
        )}
      </header>

      {img && (
        <div className="aspect-[16/9] rounded-md overflow-hidden bg-forest shadow-xl">
          <img src={img} alt={title} className="w-full h-full object-cover" />
        </div>
      )}

      <div className="bg-white/85 rounded-md p-6 md:p-10 border border-forest/10 space-y-5 text-[15px] leading-relaxed text-forest/85">
        <p>{body}</p>
        <p className="text-sm text-forest/65 pt-4 border-t border-forest/10">
          {isEvent
            ? "Bạn muốn giữ chỗ đẹp cho buổi sự kiện này? Bấm đặt bàn trực quan trên mặt bằng 3D bên dưới để quán sắp xếp góc ngồi tốt nhất."
            : "Ghé Aurora Coffee & Lounge để trực tiếp cảm nhận không gian, hương vị rang mộc và những câu chuyện nhỏ mỗi ngày."}
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <Link
            href="/dat-ban"
            className="btn-sheen h-11 px-6 rounded-sm bg-forest hover:bg-terra text-stonebg text-xs font-semibold inline-flex items-center transition"
          >
            Đặt bàn trực quan →
          </Link>
          <Link
            href="/mer"
            className="h-11 px-6 rounded-sm border border-forest/20 hover:border-forest text-xs font-semibold inline-flex items-center transition"
          >
            Khám phá cửa hàng Mer
          </Link>
        </div>
      </div>

      {/* Related */}
      <div className="pt-8 border-t border-forest/10 space-y-5">
        <h2 className="font-grotesk font-semibold text-2xl">
          Đọc thêm tại <span className="font-serif italic font-normal text-terra">Aurora Journal</span>
        </h2>
        <div className="grid sm:grid-cols-3 gap-4">
          {(isEvent ? relatedEvents : relatedStories).map((r) => {
            const href = `/journal/${encodeURIComponent("slug" in r ? r.slug : r.id)}`;
            return (
              <Link
                key={href}
                href={href}
                className="bg-white/80 rounded-sm p-2.5 border border-forest/10 card-lift group block"
              >
                <div className="aspect-[4/3] rounded-sm overflow-hidden bg-forest">
                  {r.img && <img src={r.img} alt={r.title} className="w-full h-full object-cover group-hover:scale-105 transition duration-500" />}
                </div>
                <div className="pt-2.5 px-1 space-y-1">
                  <div className="text-[10px] font-mono uppercase text-terra">{r.tag}</div>
                  <div className="font-grotesk font-semibold text-sm group-hover:text-terra line-clamp-2">{r.title}</div>
                </div>
              </Link>
            );
          })}
        </div>
      </div>
    </article>
  );
}
