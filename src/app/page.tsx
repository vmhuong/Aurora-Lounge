import Link from "next/link";
import { ArrowUpRight, Coffee, Music, Phone, Star, Sun } from "lucide-react";
import { HeroLiveMap } from "@/components/HeroLiveMap";
import { fetchStoreEvents, fetchStoreStories } from "@/lib/firestore-data";
import { HOTLINE_DISPLAY, HOTLINE_NUMBER, SITE_HOURS } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const [stories, events] = await Promise.all([
    fetchStoreStories(),
    fetchStoreEvents(),
  ]);
  const featuredStory = stories.find((s) => s.featured) || stories[0];
  const secondaryStories = stories.filter((s) => s.id !== featuredStory?.id);

  return (
    <div className="fade-up">
      {/* 1. SPLIT-SCREEN SPATIAL HERO (V3 Body + V6 Pill Header) */}
      <section className="min-h-screen grid lg:grid-cols-12">
        <div className="lg:col-span-5 pt-28 md:pt-32 pb-12 px-6 md:px-12 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.22em] text-terra mb-6">
              <span className="w-8 h-px bg-terra" /> 07:00 – 23:00 · Quận 1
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
                className="btn-sheen h-12 px-6 rounded-full bg-forest hover:bg-terra text-stonebg text-xs font-semibold tracking-wide transition inline-flex items-center gap-2"
              >
                Mở sơ đồ 3 tầng <ArrowUpRight className="w-4 h-4" />
              </Link>
              <Link
                href="/mer"
                className="h-12 px-6 rounded-full border border-forest/25 hover:border-forest text-xs font-semibold transition inline-flex items-center"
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
              <div className="col-span-7 aspect-[4/5] rounded-[2rem] overflow-hidden bg-forest shadow-xl group">
                <img
                  src="https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?auto=format&fit=crop&w=1000&q=85"
                  alt="Pha chế thủ công tại Aurora Coffee"
                  className="w-full h-full object-cover group-hover:scale-105 transition duration-700"
                />
              </div>
              <div className="col-span-5 space-y-4">
                <div className="aspect-square rounded-[1.75rem] overflow-hidden bg-forest shadow-lg group">
                  <img
                    src="https://images.unsplash.com/photo-1517256064527-09c73fc73e38?auto=format&fit=crop&w=800&q=85"
                    alt="Không gian cà phê ấm cúng Aurora"
                    className="w-full h-full object-cover group-hover:scale-105 transition duration-700"
                  />
                </div>
                <div className="bg-forest text-stonebg rounded-[1.5rem] p-5 float-soft shadow-xl">
                  <div className="font-grotesk font-bold text-3xl text-ochre">4.9★</div>
                  <div className="text-[11px] text-stonebg/75 mt-1 leading-snug">
                    Không gian cà phê &amp; lounge được yêu thích tại Quận 1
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
              <span className="font-serif italic font-normal text-terra">nhịp phố</span> Quận 1.
            </h2>
            <p className="text-sm md:text-[15px] text-forest/75 leading-relaxed">
              Aurora bắt đầu từ niềm tin rằng một quán cà phê đẹp không chỉ nằm ở ly đồ uống ngon, mà còn ở{" "}
              <strong>đúng góc ngồi hợp tâm trạng</strong>. Chúng tôi kết hợp hạt Arabica rang mộc từ Cầu Đất, đồ gốm nung thủ công và ánh sáng tự nhiên thay đổi theo từng khung giờ trong ngày.
            </p>
            <div className="grid sm:grid-cols-3 gap-4 pt-2">
              <div className="p-4 rounded-2xl bg-white/75 border border-forest/10 card-lift">
                <Coffee className="w-5 h-5 text-terra mb-2.5" />
                <div className="font-grotesk font-semibold text-sm">Rang mới mỗi tuần</div>
                <div className="text-xs text-forest/65 mt-1 leading-relaxed">
                  100% trái chín vùng Cầu Đất, giữ trọn hậu vị ngọt thanh.
                </div>
              </div>
              <div className="p-4 rounded-2xl bg-white/75 border border-forest/10 card-lift">
                <Sun className="w-5 h-5 text-terra mb-2.5" />
                <div className="font-grotesk font-semibold text-sm">Ánh sáng tự nhiên</div>
                <div className="text-xs text-forest/65 mt-1 leading-relaxed">
                  3 tầng với 3 nhịp năng lượng: yên tĩnh, view phố, sân thượng.
                </div>
              </div>
              <div className="p-4 rounded-2xl bg-white/75 border border-forest/10 card-lift">
                <Music className="w-5 h-5 text-terra mb-2.5" />
                <div className="font-grotesk font-semibold text-sm">Acoustic cuối tuần</div>
                <div className="text-xs text-forest/65 mt-1 leading-relaxed">
                  Những đêm nhạc nhẹ mộc mạc và workshop pha chế thủ công.
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                href="/dat-ban"
                className="btn-sheen h-11 px-6 rounded-full bg-forest hover:bg-terra text-stonebg text-xs font-semibold inline-flex items-center transition"
              >
                Giữ chỗ ngay hôm nay
              </Link>
              <Link
                href="/journal"
                className="h-11 px-6 rounded-full border border-forest/20 hover:border-forest text-xs font-semibold inline-flex items-center transition"
              >
                Xem lịch sự kiện
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 4. CÁC BÀI GIỚI THIỆU VỀ CỬA HÀNG (FIRESTORE web2_posts) */}
      <section className="bg-plaster/80 border-y border-forest/10 py-14 md:py-20">
        <div className="max-w-[1360px] mx-auto px-6 md:px-10">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10 reveal">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.22em] text-terra mb-2">
                Inside Aurora
              </p>
              <h2 className="font-grotesk font-semibold text-3xl md:text-5xl tracking-tight leading-none">
                Khám phá <span className="font-serif italic font-normal text-terra">về quán</span>
              </h2>
            </div>
            <p className="text-xs md:text-sm text-forest/65 max-w-sm">
              Nội dung được cập nhật trực tiếp từ trang quản trị Aurora (`web2_posts`).
            </p>
          </div>

          {stories.length === 0 ? (
            <div className="rounded-[2rem] bg-white/75 border border-forest/10 p-10 text-center text-sm text-forest/60">
              Chưa có bài giới thiệu nào trên Firestore. Hãy thêm bài viết trong mục{" "}
              <strong>Web 2 (Online) → Nội dung &amp; Sự kiện</strong> trên <code>admin.html</code>.
            </div>
          ) : (
            <>
              {featuredStory && (
                <article className="grid lg:grid-cols-12 gap-6 lg:gap-10 items-center bg-white/80 rounded-[2rem] p-4 md:p-6 border border-forest/10 card-lift reveal mb-6">
                  <div className="lg:col-span-7 aspect-[16/10] rounded-[1.5rem] overflow-hidden bg-forest group">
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
                    {featuredStory.href && (
                      <Link
                        href={featuredStory.href}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-forest border-b border-forest pb-0.5 hover:text-terra hover:border-terra transition"
                      >
                        {featuredStory.ctaLabel || "Xem thêm →"}
                      </Link>
                    )}
                  </div>
                </article>
              )}

              {secondaryStories.length > 0 && (
                <div className="grid md:grid-cols-3 gap-5">
                  {secondaryStories.map((story, idx) => (
                    <article
                      key={story.id}
                      className={`bg-white/80 rounded-[1.75rem] p-3 border border-forest/10 card-lift reveal reveal-delay-${Math.min(idx, 2)} group`}
                    >
                      <div className="aspect-[4/3] rounded-[1.25rem] overflow-hidden bg-forest">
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
                        <h3 className="font-grotesk font-semibold text-xl leading-snug">
                          {story.title}
                        </h3>
                        <p className="text-xs text-forest/70 leading-relaxed">
                          {story.excerpt}
                        </p>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </section>

      {/* 5. UP NEXT EVENTS (FIRESTORE web2_events) */}
      <section className="max-w-[1360px] mx-auto px-6 md:px-10 py-14">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8 reveal">
          <h2 className="font-grotesk font-semibold text-3xl md:text-5xl tracking-tight">
            Up <span className="font-serif italic font-normal text-terra">next</span>
          </h2>
          <Link
            href="/journal"
            className="text-xs font-mono uppercase tracking-widest border-b border-forest pb-1 hover:text-terra hover:border-terra transition self-start"
          >
            Xem tất cả lịch →
          </Link>
        </div>
        {events.length === 0 ? (
          <div className="rounded-[1.6rem] bg-white/60 border border-forest/10 p-8 text-center text-sm text-forest/60">
            Chưa có sự kiện nào trên Firestore (<code>web2_events</code>).
          </div>
        ) : (
          <div className="grid md:grid-cols-3 gap-5">
            {events.map((ev, idx) => (
              <article
                key={ev.slug}
                className={`group bg-white/60 rounded-[1.6rem] p-2.5 border border-forest/10 card-lift reveal reveal-delay-${Math.min(idx, 2)}`}
              >
                <div className="aspect-[4/3] rounded-[1.2rem] overflow-hidden bg-forest">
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
                    <span>{ev.date}</span>
                  </div>
                  <h3 className="font-grotesk font-semibold text-lg mt-1">{ev.title}</h3>
                  <p className="text-xs text-forest/65 mt-1 leading-relaxed">{ev.desc}</p>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* 6. QUOTES & VISIT CTA */}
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
              className="bg-white/75 rounded-[1.5rem] p-5 border border-forest/10 card-lift text-xs space-y-3"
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

        <div className="relative rounded-[2.5rem] overflow-hidden bg-forest text-stonebg p-8 md:p-14 reveal shadow-2xl">
          <img
            src="https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=1500&q=80"
            alt="Ghé Aurora Coffee & Lounge"
            className="absolute inset-0 w-full h-full object-cover opacity-25"
          />
          <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
            <div className="max-w-xl">
              <p className="text-[11px] font-mono uppercase tracking-[0.24em] text-ochre mb-3">
                Visit Aurora · Quận 1, TP. HCM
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
                className="btn-sheen h-12 px-7 rounded-full bg-terra hover:bg-terradark text-white text-sm font-semibold inline-flex items-center transition"
              >
                Đặt bàn trực quan →
              </Link>
              <a
                href={`tel:${HOTLINE_NUMBER}`}
                className="h-12 px-6 rounded-full border border-stonebg/30 hover:bg-stonebg/10 text-stonebg text-sm font-semibold inline-flex items-center gap-2 transition"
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
