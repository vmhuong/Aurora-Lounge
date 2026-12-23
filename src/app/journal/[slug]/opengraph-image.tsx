import { ImageResponse } from "next/og";
import { fetchStoreEventBySlug, fetchStoreStoryBySlug } from "@/lib/firestore-data";

export const alt = "Aurora Journal & Sự kiện";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function JournalOpenGraphImage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [event, story] = await Promise.all([
    fetchStoreEventBySlug(slug),
    fetchStoreStoryBySlug(slug),
  ]);
  const item = event || story;

  const title = item?.title || "Aurora Journal & Sự kiện";
  const tag = event ? "SỰ KIỆN" : story?.tag || "JOURNAL";
  const desc = (
    event?.desc ||
    story?.excerpt ||
    "Câu chuyện rang xay, không gian và lịch đêm nhạc Acoustic tại Aurora Coffee & Lounge."
  ).slice(0, 140);
  const imgUrl = item?.img && /^https?:\/\//.test(item.img) ? item.img : null;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          position: "relative",
          background: "#161513",
          color: "#f6f1ea",
          fontFamily: "sans-serif",
        }}
      >
        {imgUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imgUrl}
            alt={title}
            width={1200}
            height={630}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              opacity: 0.42,
            }}
          />
        ) : null}
        <div
          style={{
            position: "relative",
            width: "100%",
            height: "100%",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            padding: "64px",
            background:
              "linear-gradient(180deg, rgba(22,21,19,0.55) 0%, rgba(22,21,19,0.78) 60%, rgba(22,21,19,0.94) 100%)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span
              style={{
                background: "#d4a373",
                color: "#161513",
                padding: "8px 20px",
                borderRadius: "9999px",
                fontSize: "16px",
                fontWeight: 700,
                letterSpacing: "0.14em",
                textTransform: "uppercase",
              }}
            >
              {tag}
            </span>
            <span style={{ fontSize: "22px", fontWeight: 700, color: "#f6f1ea" }}>
              Aurora Coffee &amp; Lounge
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "18px", maxWidth: "980px" }}>
            <div style={{ fontSize: "58px", fontWeight: 700, lineHeight: 1.1 }}>{title}</div>
            <div style={{ fontSize: "24px", color: "#ded4c5", lineHeight: 1.4 }}>{desc}</div>
          </div>

          <div style={{ fontSize: "18px", color: "#cbbba6", letterSpacing: "0.08em" }}>
            AURORA JOURNAL · CHUYỆN CÀ PHÊ &amp; KHÔNG GIAN
          </div>
        </div>
      </div>
    ),
    { ...size }
  );
}
