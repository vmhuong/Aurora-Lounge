import Link from "next/link";
import { ArrowUpRight, Coffee, Music, Phone, Sparkles, Star, Sun } from "lucide-react";
import { HeroLiveMap } from "@/components/HeroLiveMap";
import {
  fetchMerchProducts,
  fetchStoreEvents,
  fetchStoreStories,
} from "@/lib/firestore-data";
import { formatEventDate, formatVND, HOTLINE_DISPLAY, HOTLINE_NUMBER, SITE_HOURS } from "@/lib/format";

export const revalidate = 60;

export default async function HomePage() {
  const [stories, events, products] = await Promise.all([
    fetchStoreStories(),
    fetchStoreEvents(),
    fetchMerchProducts(),
  ]);

  // Curate homepage strictly for editorial rhythm & business value (full archives live on /journal and /mer)
  const featuredStory = stories.find((s) => s.featured) || stories[0];
  const secondaryStories = stories
    .filter((s) => s.id !== featuredStory?.id)
    .slice(0, 3);
  const featuredEvents = events.slice(0, 3);
  const featuredProducts = products.slice(0, 4);

  return (
    <div className="fade-up">
      {/* 1. SPLIT-SCREEN SPATIAL HERO */}
      <section className="min-h-screen grid lg:grid-cols-12">
        <div className="lg:col-span-5 pt-28 md:pt-32 pb-12 px-6 md:px-12 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.22em] text-terra mb-6">
              <span className="w-8 h-px bg-terra" /> 07:00 – 23:00 · Ven Hồ, Hà Nội
            </div>
            <h1 className="font-grotesk font-semibold text-4xl sm:text-5xl xl:text-[4.2rem] leading-[1.02] tracking-[-0.03em]">
              Chọn đúng góc ngồi{" "}
              <span className="font-serif italic font-normal text-terra">ngập nắng</span>{" "}
              của bạn.
            </h1>
            <p className="mt-6 text-sm md:text-[15px] text-forest/70 max-w-sm leading-relaxed">
              Không gian cà phê &amp; lounge thế hệ mới. Bấm trực tiếp vào mặt bằng 3D bên cạnh để{" "}
              <strong>giữ đúng bàn yêu thích</strong> — không cần tạo tài khoản.
            </p>
          </div>

          <div className="mt-12 space-y-6">
            <div className="flex flex-wrap gap-3">
              <Link
                href="/dat-ban"
                className="btn-sheen h-12 px-6 rounded-sm bg-forest hover:bg-terra text-stonebg text-xs font-semibold tracking-wide transition inline-flex items-center gap-2"
              >
                Mở sơ đồ 3 tầng <ArrowUpRight className="w-4 h-4" />
              </Link>
              <Link
                href="/mer"
                className="h-12 px-6 rounded-sm border border-forest/25 hover:border-forest text-xs font-semibold transition inline-flex items-center"
              >
                Xem cửa hàng Mer
              </Link>
            </div>
            <div className="pt-6 border-t border-forest/15 grid grid-cols-3 gap-4 text-xs">
              <div>
                <div className="font-grotesk font-bold text-2xl">03</div>
                <div className="text-forest/60">Tầng mặt bằng 3D</div>
              </div>
              <div>
                <div className="font-grotesk font-bold text-2xl">3h</div>
                <div className="text-forest/60">Giãn cách bàn</div>
              </div>
              <div>
                <div className="font-grotesk font-bold text-2xl">20%</div>
                <div className="text-forest/60">Trừ điểm Mer</div>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 p-4 lg:p-5 lg:pt-24 flex flex-col">
          <HeroLiveMap />
        </div>
      </section>

      {/* 2. KINETIC MARQUEE */}
      <div className="marquee-wrap bg-forest text-stonebg py-4 overflow-hidden my-10">
        <div className="marquee-track font-grotesk text-sm md:text-base tracking-[0.22em] uppercase">
          <span className="px-6">Spatial Reservation</span>
          <span className="text-terra">✦</span>
          <span className="px-6">Single Origin Roastery</span>
          <span className="text-terra">✦</span>
          <span className="px-6">Handcrafted Ceramic</span>
          <span className="text-terra">✦</span>
          <span className="px-6">Acoustic Sessions</span>
          <span className="text-terra">✦</span>
          <span className="px-6">Spatial Reservation</span>
          <span className="text-terra">✦</span>
          <span className="px-6">Single Origin Roastery</span>
          <span className="text-terra">✦</span>
          <span className="px-6">Handcrafted Ceramic</span>
          <span className="text-terra">✦</span>
          <span className="px-6">Acoustic Sessions</span>
          <span className="text-terra">✦</span>
        </div>
      </div>

      {/* 3. CÂU CHUYỆN AURORA */}
      <section className="max-w-[1360px] mx-auto px-6 md:px-10 py-14 md:py-20">
        <div className="grid lg:grid-cols-12 gap-10 lg:gap-14 items-center">
          <div className="lg:col-span-6 reveal">
            <div className="grid grid-cols-12 gap-4 items-end">
              <div className="col-span-7 aspect-[4/5] rounded-md overflow-hidden bg-forest shadow-xl group">
                <img
                  src="https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?auto=format&fit=crop&w=1000&q=85"
                  alt="Pha chế thủ công tại Aurora Coffee"
                  className="w-full h-full object-cover group-hover:scale-105 transition duration-700"
                />
              </div>
              <div className="col-span-5 space-y-4">
                <div className="aspect-square rounded-sm overflow-hidden bg-forest shadow-lg group">
                  <img
                    src="https://images.unsplash.com/photo-1517256064527-09c73fc73e38?auto=format&fit=crop&w=800&q=85"
                    alt="Không gian cà phê ấm cúng Aurora"
                    className="w-full h-full object-cover group-hover:scale-105 transition duration-700"
                  />
                </div>
                <div className="bg-forest text-stonebg rounded-sm p-5 float-soft shadow-xl">
                  <div className="font-grotesk font-bold text-3xl text-ochre">4.9★</div>
                  <div className="text-[11px] text-stonebg/75 mt-1 leading-snug">
                    Không gian cà phê &amp; lounge được yêu thích bên Ven Hồ, Hà Nội
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 space-y-6 reveal reveal-delay-1">
            <div className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.22em] text-terra">
              <span className="w-8 h-px bg-terra" /> Câu chuyện Aurora
            </div>
            <h2 className="font-grotesk font-semibold text-3xl md:text-5xl tracking-tight leading-[1.08]">
              Một khoảng lặng ấm áp giữa{" "}
              <span className="font-serif italic font-normal text-terra">nhịp phố</span> Hà Nội.
            </h2>
            <p className="text-sm md:text-[15px] text-forest/75 leading-relaxed">
              Aurora bắt đầu từ niềm tin rằng một quán cà phê đẹp không chỉ nằm ở ly đồ uống ngon, mà còn ở{" "}
              <strong>đúng góc ngồi hợp tâm trạng</strong>. Chúng tôi kết hợp hạt Arabica rang mộc từ Cầu Đất, đồ gốm nung thủ công và ánh sáng tự nhiên thay đổi theo từng khung giờ trong ngày.
            </p>
            <div className="grid sm:grid-cols-3 gap-4 pt-2">
              <div className="p-4 rounded-sm bg-white/75 border border-forest/10 card-lift">
                <Coffee className="w-5 h-5 text-terra mb-2.5" />
                <div className="font-grotesk font-semibold text-sm">Rang mới mỗi tuần</div>
                <div className="text-xs text-forest/65 mt-1 leading-relaxed">
                  100% trái chín Cầu Đất, giữ trọn hậu vị ngọt thanh.
                </div>
              </div>
              <div className="p-4 rounded-sm bg-white/75 border border-forest/10 card-lift">
                <Sun className="w-5 h-5 text-terra mb-2.5" />
                <div className="font-grotesk font-semibold text-sm">Ánh sáng tự nhiên</div>
                <div className="text-xs text-forest/65 mt-1 leading-relaxed">
                  3 tầng với 3 nhịp năng lượng: yên tĩnh, view phố, sân thượng.
                </div>
              </div>
              <div className="p-4 rounded-sm bg-white/75 border border-forest/10 card-lift">
                <Music className="w-5 h-5 text-terra mb-2.5" />
                <div className="font-grotesk font-semibold text-sm">Acoustic cuối tuần</div>
                <div className="text-xs text-forest/65 mt-1 leading-relaxed">
                  Đêm nhạc mộc ấm cúng &amp; workshop pha chế thủ công.
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                href="/dat-ban"
                className="btn-sheen h-11 px-6 rounded-sm bg-forest hover:bg-terra text-stonebg text-xs font-semibold inline-flex items-center transition"
              >
                Giữ chỗ ngay hôm nay
              </Link>
              <Link
                href="/journal"
                className="h-11 px-6 rounded-sm border border-forest/20 hover:border-forest text-xs font-semibold inline-flex items-center transition"
              >
                Khám phá Journal
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 4. INSIDE AURORA — CURATED (1 FEATURED + 3 HIGHLIGHTS, NO DUMPING ALL POSTS) */}
      {featuredStory && (
        <section className="bg-plaster/80 border-y border-forest/10 py-14 md:py-20">
          <div className="max-w-[1360px] mx-auto px-6 md:px-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10 reveal">
              <div>
                <p className="text-[11px] font-mono uppercase tracking-[0.22em] text-terra mb-2">
                  Inside Aurora
                </p>
                <h2 className="font-grotesk font-semibold text-3xl md:text-5xl tracking-tight leading-none">
                  Góc nhìn <span className="font-serif italic font-normal text-terra">chọn lọc</span>
                </h2>
              </div>
              <Link
                href="/journal"
                className="text-xs font-mono uppercase tracking-widest border-b border-forest pb-1 hover:text-terra hover:border-terra transition self-start"
              >
                Xem tất cả câu chuyện →
              </Link>
            </div>

            <article className="grid lg:grid-cols-12 gap-6 lg:gap-10 items-center bg-white/80 rounded-md p-4 md:p-6 border border-forest/10 card-lift reveal mb-6">
              <div className="lg:col-span-7 aspect-[16/10] rounded-sm overflow-hidden bg-forest group">
                {featuredStory.img && (
                  <img
                    src={featuredStory.img}
                    alt={featuredStory.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition duration-700"
                  />
                )}
              </div>
              <div className="lg:col-span-5 space-y-4 p-2 md:p-4">
                <div className="flex items-center gap-3 text-[11px] font-mono uppercase tracking-widest text-terra">
                  <span>
                    {featuredStory.num} · {featuredStory.tag}
                  </span>
                </div>
                <h3 className="font-grotesk font-semibold text-2xl md:text-3xl leading-tight">
                  {featuredStory.title}
                </h3>
                <p className="text-sm text-forest/75 leading-relaxed">
                  {featuredStory.excerpt}
                </p>
                <Link
                  href={featuredStory.href || `/journal/${encodeURIComponent(featuredStory.id)}`}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-forest border-b border-forest pb-0.5 hover:text-terra hover:border-terra transition"
                >
                  {featuredStory.ctaLabel || "Đọc câu chuyện →"}
                </Link>
              </div>
            </article>

            {secondaryStories.length > 0 && (
              <div className="grid md:grid-cols-3 gap-5">
                {secondaryStories.map((story, idx) => (
                  <Link
                    key={story.id}
                    href={`/journal/${encodeURIComponent(story.id)}`}
                    className={`bg-white/80 rounded-sm p-3 border border-forest/10 card-lift reveal reveal-delay-${Math.min(idx, 2)} group block`}
                  >
                    <div className="aspect-[4/3] rounded-sm overflow-hidden bg-forest">
                      {story.img && (
                        <img
                          src={story.img}
                          alt={story.title}
                          className="w-full h-full object-cover group-hover:scale-105 transition duration-700"
                        />
                      )}
                    </div>
                    <div className="p-3 space-y-2">
                      <div className="text-[10px] font-mono uppercase tracking-widest text-terra">
                        {story.num} · {story.tag}
                      </div>
                      <h3 className="font-grotesk font-semibold text-lg leading-snug group-hover:text-terra transition">
                        {story.title}
                      </h3>
                      <p className="text-xs text-forest/70 leading-relaxed line-clamp-3">
                        {story.excerpt}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* 5. BUSINESS VALUE: MANG AURORA VỀ NHÀ (TOP 4 MERCHANDISE) */}
      {featuredProducts.length > 0 && (
        <section className="max-w-[1360px] mx-auto px-6 md:px-10 py-14">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8 reveal">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.22em] text-terra mb-2 inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" /> Mang Aurora về nhà
              </p>
              <h2 className="font-grotesk font-semibold text-3xl md:text-5xl tracking-tight leading-none">
                Sản phẩm <span className="font-serif italic font-normal text-terra">nổi bật</span>
              </h2>
            </div>
            <Link
              href="/mer"
              className="text-xs font-mono uppercase tracking-widest border-b border-forest pb-1 hover:text-terra hover:border-terra transition self-start"
            >
              Xem toàn bộ cửa hàng →
            </Link>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 md:gap-5">
            {featuredProducts.map((p, idx) => (
              <Link
                key={p.id}
                href={`/mer/${p.slug}`}
                className={`bg-white/80 rounded-sm p-2.5 border border-forest/10 card-lift reveal reveal-delay-${Math.min(idx, 3)} group block`}
              >
                <div className="relative aspect-[4/3] rounded-sm overflow-hidden bg-stonebg">
                  {p.img && (
                    <img
                      src={p.img}
                      alt={p.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                    />
                  )}
                </div>
                <div className="px-1.5 pt-3 pb-1">
                  <div className="font-grotesk font-semibold text-sm group-hover:text-terra truncate transition">
                    {p.name}
                  </div>
                  <div className="flex items-center justify-between mt-1">
                    <span className="text-xs text-terra font-semibold">
                      {formatVND(p.price)}
                    </span>
                    <span className="text-[11px] text-forest/55 inline-flex items-center gap-0.5">
                      <Star className="w-3 h-3 fill-ochre text-ochre" /> {p.rating}
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* 6. SỰ KIỆN SẮP DIỄN RA (TOP 3) */}
      {featuredEvents.length > 0 && (
        <section className="max-w-[1360px] mx-auto px-6 md:px-10 py-10">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8 reveal">
            <h2 className="font-grotesk font-semibold text-3xl md:text-5xl tracking-tight">
              Sự kiện <span className="font-serif italic font-normal text-terra">sắp tới</span>
            </h2>
            <Link
              href="/journal"
              className="text-xs font-mono uppercase tracking-widest border-b border-forest pb-1 hover:text-terra hover:border-terra transition self-start"
            >
              Xem lịch đầy đủ →
            </Link>
          </div>
          <div className="grid md:grid-cols-3 gap-5">
            {featuredEvents.map((ev, idx) => (
              <Link
                key={ev.slug}
                href={`/journal/${encodeURIComponent(ev.slug)}`}
                className={`group bg-white/65 rounded-sm p-2.5 border border-forest/10 card-lift reveal reveal-delay-${Math.min(idx, 2)} block`}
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
                <div className="px-2 pt-3 pb-2">
                  <div className="flex items-center justify-between text-xs font-mono text-terra">
                    <span>{ev.tag}</span>
                    <span>{formatEventDate(ev.date)}</span>
                  </div>
                  <h3 className="font-grotesk font-semibold text-lg mt-1 group-hover:text-terra transition">{ev.title}</h3>
                  <p className="text-xs text-forest/65 mt-1 leading-relaxed line-clamp-2">
                    {ev.desc}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* 7. QUOTES & VISIT CTA */}
      <section className="max-w-[1360px] mx-auto px-6 md:px-10 py-10">
        <div className="grid md:grid-cols-3 gap-4 mb-10 reveal">
          {[
            {
              quote:
                "Thích nhất là tự chọn đúng bàn sát cửa sổ trên mặt bằng 3D rồi tới quán là có sẵn, không phải chờ hay lo hết chỗ đẹp.",
              name: "Hoàng Nam",
              meta: "Khách quen Tầng 2",
            },
            {
              quote:
                "Ly gốm ở quán cầm rất thích, hôm rồi liên kết SĐT xong dùng điểm mua luôn 1 bộ về nhà pha pour-over.",
              name: "Minh Thư",
              meta: "Hạng Gold",
            },
            {
              quote:
                "Không gian tối ở Sân thượng siêu chill, nhạc acoustic vừa đủ nghe để nói chuyện với bạn bè.",
              name: "Gia Bảo",
              meta: "Ghé tối thứ 7",
            },
          ].map((item) => (
            <div
              key={item.name}
              className="bg-white/75 rounded-sm p-5 border border-forest/10 card-lift text-xs space-y-3"
            >
              <div className="flex gap-0.5 text-ochre">
                {[1, 2, 3, 4, 5].map((s) => (
                  <Star key={s} className="w-3.5 h-3.5 fill-ochre" />
                ))}
              </div>
              <p className="text-forest/80 leading-relaxed text-[13px]">&ldquo;{item.quote}&rdquo;</p>
              <div className="font-semibold text-forest">
                {item.name} <span className="text-forest/50 font-normal">· {item.meta}</span>
              </div>
            </div>
          ))}
        </div>

        <div className="relative rounded-md overflow-hidden bg-forest text-stonebg p-8 md:p-14 reveal shadow-2xl">
          <img
            src="https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=1500&q=80"
            alt="Ghé Aurora Coffee & Lounge"
            className="absolute inset-0 w-full h-full object-cover opacity-25"
          />
          <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
            <div className="max-w-xl">
              <p className="text-[11px] font-mono uppercase tracking-[0.24em] text-ochre mb-3">
                Visit Aurora · Số 123 Đường Ven Hồ, Hà Nội
              </p>
              <h2 className="font-grotesk font-semibold text-3xl md:text-5xl tracking-tight leading-[1.06]">
                Hẹn bạn tại góc bàn{" "}
                <span className="font-serif italic font-normal text-ochre">đẹp nhất</span> tối nay.
              </h2>
              <p className="text-sm text-stonebg/75 mt-3">
                Mở cửa {SITE_HOURS} · Hotline hỗ trợ &amp; đặt nhóm:{" "}
                <strong>{HOTLINE_DISPLAY}</strong>.
              </p>
            </div>
            <div className="flex flex-wrap gap-3 shrink-0">
              <Link
                href="/dat-ban"
                className="btn-sheen h-12 px-7 rounded-sm bg-terra hover:bg-terradark text-white text-sm font-semibold inline-flex items-center transition"
              >
                Đặt bàn trực quan →
              </Link>
              <a
                href={`tel:${HOTLINE_NUMBER}`}
                className="h-12 px-6 rounded-sm border border-stonebg/30 hover:bg-stonebg/10 text-stonebg text-sm font-semibold inline-flex items-center gap-2 transition"
              >
                <Phone className="w-4 h-4" /> Gọi quán
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
