import type { Metadata } from "next";
import Link from "next/link";
import { Calendar, Coffee } from "lucide-react";
import { fetchStoreEvents, fetchStoreStories } from "@/lib/firestore-data";
import { formatEventDate } from "@/lib/format";

export const revalidate = 60;

export const metadata: Metadata = {
  title: "Journal & Sự kiện",
  description:
    "Cập nhật các đêm nhạc Acoustic, workshop pha chế Pour-Over và câu chuyện hậu trường tại Aurora Coffee & Lounge.",
};

export default async function JournalPage() {
  const [events, stories] = await Promise.all([
    fetchStoreEvents(),
    fetchStoreStories(),
  ]);

  return (
    <section className="max-w-[1360px] mx-auto px-6 md:px-10 pt-28 pb-16 space-y-16">
      <div>
        <p className="text-[11px] font-mono uppercase tracking-widest text-terra">
          Stories &amp; Acoustic
        </p>
        <h1 className="font-grotesk font-semibold text-4xl md:text-6xl tracking-tight mt-1 mb-10">
          Aurora <span className="font-serif italic font-normal text-terra">Journal</span>
        </h1>

        {events.length === 0 ? (
          <div className="rounded-md bg-white/75 border border-forest/10 p-12 text-center space-y-3">
            <Calendar className="w-8 h-8 text-terra mx-auto opacity-80" />
            <p className="font-grotesk font-semibold text-lg text-forest">
              Lịch sự kiện tháng mới đang được cập nhật
            </p>
            <p className="text-xs text-forest/65 max-w-sm mx-auto">
              Hẹn gặp bạn tại các đêm Acoustic &amp; workshop pha chế sắp tới tại Aurora.
            </p>
            <Link
              href="/dat-ban"
              className="inline-flex h-10 px-6 rounded-sm bg-forest text-stonebg text-xs font-semibold items-center"
            >
              Đặt bàn ghé quán
            </Link>
          </div>
        ) : (
          <div className="grid md:grid-cols-3 gap-6">
            {events.map((ev) => (
              <Link
                key={ev.slug}
                href={`/journal/${encodeURIComponent(ev.slug)}`}
                className="group bg-white/75 rounded-sm p-3 border border-forest/10 card-lift block"
              >
                <div className="aspect-[4/3] rounded-sm overflow-hidden bg-forest">
                  {ev.img && (
                    <img
                      src={ev.img}
                      alt={ev.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-700"
                    />
                  )}
                </div>
                <div className="px-2 pt-3 pb-2 space-y-1">
                  <div className="flex items-center justify-between text-xs font-mono text-terra">
                    <span>{ev.tag}</span>
                    <span>{formatEventDate(ev.date)}</span>
                  </div>
                  <h2 className="font-grotesk font-semibold text-xl">{ev.title}</h2>
                  <p className="text-xs text-forest/65 leading-relaxed">{ev.desc}</p>
                  <div className="text-[11px] text-forest/55 pt-1">
                    {ev.time} · {ev.zone}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>

      <div>
        <h2 className="font-grotesk font-semibold text-3xl md:text-4xl tracking-tight mb-8">
          Chuyện <span className="font-serif italic font-normal text-terra">về Aurora</span>
        </h2>
        {stories.length === 0 ? (
          <div className="rounded-md bg-white/75 border border-forest/10 p-12 text-center space-y-3">
            <Coffee className="w-8 h-8 text-terra mx-auto opacity-80" />
            <p className="font-grotesk font-semibold text-lg text-forest">
              Những câu chuyện mới đang được biên tập
            </p>
            <p className="text-xs text-forest/65">Quay lại sau để đọc thêm hành trình cùng Aurora.</p>
          </div>
        ) : (
          <div className="grid md:grid-cols-2 gap-6">
            {stories.map((story) => (
              <Link
                key={story.id}
                href={`/journal/${encodeURIComponent(story.id)}`}
                className="bg-white/75 rounded-sm p-3 border border-forest/10 card-lift flex flex-col sm:flex-row gap-4 group"
              >
                <div className="sm:w-44 aspect-[4/3] sm:aspect-square rounded-sm overflow-hidden bg-forest shrink-0">
                  {story.img && (
                    <img
                      src={story.img}
                      alt={story.title}
                      className="w-full h-full object-cover"
                    />
                  )}
                </div>
                <div className="p-2 flex flex-col justify-center space-y-1.5">
                  <div className="text-[10px] font-mono uppercase tracking-widest text-terra">
                    {story.num} · {story.tag}
                  </div>
                  <h3 className="font-grotesk font-semibold text-lg leading-snug">
                    {story.title}
                  </h3>
                  <p className="text-xs text-forest/70 leading-relaxed">{story.excerpt}</p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
