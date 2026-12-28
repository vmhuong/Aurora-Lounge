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
import {
  buildEventBookingUrl,
  formatEventDate,
  parseEventStartTime,
  SITE_NAME,
} from "@/lib/format";
import { parseVNDateTimeMs } from "@/lib/booking-availability";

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

function buildRichParagraphs(isEvent: boolean, title: string, tag: string, baseBody: string): string[] {
  const cleanTag = tag.toLowerCase();
  if (isEvent) {
    return [
      baseBody,
      "Không gian buổi sự kiện được sắp đặt theo hướng gần gũi và giới hạn số lượng ghế ngồi để mỗi vị khách đều có trọn vẹn trải nghiệm âm thanh, ánh sáng và hương vị cà phê. Đội ngũ barista của Aurora sẽ chuẩn bị menu đặc biệt chỉ phục vụ trong khung giờ diễn ra chương trình.",
      "Bạn nên đặt bàn trước tối thiểu 2 giờ qua sơ đồ 3D để chọn góc ngồi yêu thích (khu Acoustic, cửa kính hoặc quầy bar). Khi đến nơi, chỉ cần đọc tên hoặc SĐT đặt bàn để nhân viên dẫn vào vị trí đã giữ sẵn.",
    ];
  }
  if (cleanTag.includes("roast") || cleanTag.includes("cà phê") || cleanTag.includes("rang")) {
    return [
      baseBody,
      "Tại xưởng rang nhỏ của Aurora, từng mẻ hạt Cầu Đất và Đắk Lắk đều được ghi nhận biểu đồ nhiệt theo thời gian thực. Chúng tôi ưu tiên phong cách rang mộc vừa (Medium Roast) để giữ lại cấu trúc hương hoa, trái cây chín và hậu vị ngọt thanh tự nhiên thay vì vị đắng gắt.",
      "Sau khi rang, hạt được nghỉ 48–72 giờ trong túi van một chiều nhằm thoát bớt khí CO₂ trước khi đưa lên quầy pha chế hoặc đóng gói thành dòng sản phẩm Merchandise mang về.",
      "Nếu muốn thử cảm nhận sự khác biệt giữa các phương pháp pha (Pour-Over V60, Espresso hay Cold Brew), bạn có thể ghé quầy bar Zone B để trò chuyện trực tiếp với barista và chọn độ xay phù hợp cho dụng cụ ở nhà.",
    ];
  }
  if (cleanTag.includes("không gian") || cleanTag.includes("kiến trúc") || cleanTag.includes("space")) {
    return [
      baseBody,
      "Ánh sáng tự nhiên, mặt bàn gỗ mộc, tường đá trung tính và khoảng thở giữa từng cụm bàn là những nguyên tắc cốt lõi khi chúng tôi thiết kế Aurora. Mỗi khu vực — từ góc làm việc yên tĩnh, bàn nhóm bạn đến sân Acoustic buổi tối — đều có mật độ ghế vừa phải để giữ sự riêng tư dễ chịu.",
      "Chúng tôi tin rằng một quán cà phê đẹp không chỉ để chụp vài tấm ảnh, mà là nơi bạn có thể ngồi lại đọc trọn một chương sách, hoàn thành một buổi họp quan trọng hay lặng yên nghe hết một bản nhạc.",
    ];
  }
  return [
    baseBody,
    `Trong câu chuyện "${title}", đội ngũ Aurora muốn chia sẻ những lát cắt thật nhất phía sau quầy pha chế — từ cách chọn nguyên liệu đầu mùa, cân chỉnh nhiệt độ nước cho đến việc chăm chút từng chiếc ly gốm được mang ra bàn.`,
    "Mọi chi tiết nhỏ đều nhằm một mục tiêu đơn giản: để mỗi lần bạn bước qua cửa, cảm giác quen thuộc và sự chỉn chu vẫn luôn nguyên vẹn như lần đầu tiên.",
    "Đừng ngần ngại đặt trước một góc ngồi trên sơ đồ bàn trực quan hoặc khám phá thêm các sản phẩm thủ công tại cửa hàng Merchandise để mang một phần nhịp sống chậm của Aurora về nhà.",
  ];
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
  const paragraphs = buildRichParagraphs(isEvent, title, tag, body);
  const bookingUrl = event ? buildEventBookingUrl(event) : "/dat-ban";
  const formattedEventDate = event ? formatEventDate(event.date) : "";
  const eventStartTime = event ? parseEventStartTime(event.time, event.startTime) : "";
  const eventStartMs = event ? parseVNDateTimeMs(event.date, eventStartTime) : NaN;
  const isEventPast = Boolean(event && !Number.isNaN(eventStartMs) && eventStartMs < Date.now());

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
  const relatedList = isEvent ? relatedEvents : relatedStories;

  return (
    <article className="max-w-[1360px] mx-auto px-6 md:px-10 pt-28 pb-20 space-y-10">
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

      <div className="grid lg:grid-cols-12 gap-8 lg:gap-12 items-start">
        {/* Main Editorial Column */}
        <div className="lg:col-span-8 space-y-8">
          <header className="space-y-4">
            <div className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.22em] text-terra">
              <span>{tag}</span>
              <span className="text-forest/25">·</span>
              <span className="text-forest/55">{isEvent ? "Sự kiện tại quán" : "3 phút đọc"}</span>
            </div>
            <h1 className="font-grotesk font-semibold text-3xl sm:text-5xl tracking-tight leading-[1.08] text-forest">
              {title}
            </h1>
            <p className="text-base sm:text-lg text-forest/70 leading-relaxed max-w-3xl">
              {body}
            </p>
          </header>

          {img && (
            <div className="aspect-[16/9] rounded-md overflow-hidden bg-forest shadow-xl">
              <img src={img} alt={title} className="w-full h-full object-cover" />
            </div>
          )}

          <div className="bg-white/85 rounded-md p-6 sm:p-10 border border-forest/10 space-y-5 text-[15.5px] leading-[1.85] text-forest/85">
            {paragraphs.slice(1).map((para, idx) => (
              <p key={idx}>{para}</p>
            ))}

            <blockquote className="my-6 pl-5 border-l-2 border-terra font-serif italic text-lg text-forest/80 leading-relaxed">
              &ldquo;Một tách cà phê tử tế luôn bắt đầu từ sự kiên nhẫn — ở vùng trồng, trên trống rang và trong từng phút ngồi chậm lại cùng nhau.&rdquo;
            </blockquote>

            <div className="flex flex-wrap gap-3 pt-4 border-t border-forest/10">
              <Link
                href={bookingUrl}
                className="btn-sheen h-11 px-6 rounded-sm bg-forest hover:bg-terra text-stonebg text-xs font-semibold inline-flex items-center transition"
              >
                {isEvent ? "Đặt lịch sự kiện ngay →" : "Đặt bàn trực quan →"}
              </Link>
              <Link
                href="/mer"
                className="h-11 px-6 rounded-sm border border-forest/20 hover:border-forest text-xs font-semibold inline-flex items-center transition"
              >
                Khám phá cửa hàng Mer
              </Link>
            </div>
          </div>
        </div>

        {/* Sticky Info & Related Sidebar */}
        <aside className="lg:col-span-4 lg:sticky lg:top-28 space-y-6">
          <div className="bg-forest text-stonebg rounded-md p-6 space-y-4">
            <div className="text-[11px] font-mono uppercase tracking-widest text-ochre">
              {isEvent ? "Thông tin sự kiện" : "Aurora Coffee & Lounge"}
            </div>
            {event ? (
              <div className="space-y-3 text-xs text-stonebg/85">
                {formattedEventDate && (
                  <div className="flex items-center gap-2.5">
                    <Calendar className="w-4 h-4 text-ochre shrink-0" />
                    <span>Ngày diễn ra: <strong className="text-stonebg">{formattedEventDate}</strong></span>
                  </div>
                )}
                {event.time && (
                  <div className="flex items-center gap-2.5">
                    <Clock className="w-4 h-4 text-ochre shrink-0" />
                    <span>Khung giờ: <strong className="text-stonebg">{event.time}</strong></span>
                  </div>
                )}
                {event.zone && (
                  <div className="flex items-center gap-2.5">
                    <MapPin className="w-4 h-4 text-ochre shrink-0" />
                    <span>Khu vực: <strong className="text-stonebg">{event.zone}</strong></span>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-stonebg/75 leading-relaxed">
                Ghé quán tại Quận 1 (07:00 – 23:00 mỗi ngày) để thưởng thức cà phê rang mộc và không gian yên tĩnh.
              </p>
            )}
            {isEventPast ? (
              <div className="space-y-2.5">
                <div className="p-3 rounded-sm bg-amber-500/15 border border-amber-400/40 text-xs text-amber-200 leading-relaxed">
                  <strong className="block text-amber-300 mb-0.5">Sự kiện này đã diễn ra</strong>
                  Thời gian giữ chỗ ({eventStartTime}{formattedEventDate ? ` · ${formattedEventDate}` : ""}) đã kết thúc.
                </div>
                <Link
                  href="/dat-ban"
                  className="w-full h-10 rounded-sm bg-ochre hover:bg-white text-forest text-xs font-semibold inline-flex items-center justify-center transition"
                >
                  Đặt bàn khung giờ khác →
                </Link>
              </div>
            ) : (
              <>
                <Link
                  href={bookingUrl}
                  className="w-full h-10 rounded-sm bg-ochre hover:bg-white text-forest text-xs font-semibold inline-flex items-center justify-center transition"
                >
                  {isEvent ? "Đặt lịch giữ chỗ ngay →" : "Đặt góc ngồi trước"}
                </Link>
                {event && (
                  <p className="text-[11px] text-stonebg/65 text-center leading-snug">
                    Tự động chọn sẵn {event.zone || "khu vực sự kiện"}
                    {formattedEventDate ? ` · ${formattedEventDate}` : ""} lúc {eventStartTime}
                  </p>
                )}
              </>
            )}
          </div>

          {relatedList.length > 0 && (
            <div className="bg-white/85 rounded-md p-5 border border-forest/10 space-y-4">
              <h2 className="font-grotesk font-semibold text-base text-forest">
                Đọc thêm tại{" "}
                <span className="font-serif italic font-normal text-terra">Journal</span>
              </h2>
              <div className="divide-y divide-forest/10">
                {relatedList.map((r) => {
                  const href = `/journal/${encodeURIComponent("slug" in r ? r.slug : r.id)}`;
                  return (
                    <Link
                      key={href}
                      href={href}
                      className="py-3 first:pt-0 last:pb-0 flex gap-3 items-start group"
                    >
                      <div className="w-16 h-16 rounded-sm overflow-hidden bg-forest shrink-0">
                        {r.img && (
                          <img
                            src={r.img}
                            alt={r.title}
                            className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                          />
                        )}
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-[10px] font-mono uppercase text-terra">{r.tag}</div>
                        <div className="font-grotesk font-semibold text-xs text-forest group-hover:text-terra line-clamp-2 leading-snug">
                          {r.title}
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </aside>
      </div>
    </article>
  );
}
