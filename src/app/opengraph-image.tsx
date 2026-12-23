import { ImageResponse } from "next/og";

export const alt = "Aurora Coffee & Lounge — Đặt bàn trực quan & Merchandise";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px",
          background: "linear-gradient(135deg, #161513 0%, #26201a 55%, #3a2d20 100%)",
          color: "#f6f1ea",
          fontFamily: "sans-serif",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
            <div
              style={{
                width: "52px",
                height: "52px",
                borderRadius: "9999px",
                background: "#f6f1ea",
                color: "#161513",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "28px",
                fontWeight: 700,
              }}
            >
              a
            </div>
            <div style={{ fontSize: "26px", fontWeight: 700, letterSpacing: "0.02em" }}>
              Aurora Coffee &amp; Lounge
            </div>
          </div>
          <div
            style={{
              fontSize: "18px",
              color: "#d4a373",
              letterSpacing: "0.18em",
              textTransform: "uppercase",
            }}
          >
            07:00 – 23:00 · QUẬN 1
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "20px", maxWidth: "900px" }}>
          <div
            style={{
              fontSize: "68px",
              fontWeight: 700,
              lineHeight: 1.08,
              letterSpacing: "-0.02em",
            }}
          >
            Chọn đúng góc ngồi ngập nắng của bạn.
          </div>
          <div style={{ fontSize: "26px", color: "#d6cab9", lineHeight: 1.4 }}>
            Sơ đồ 3D đặt bàn trực quan 3 tầng · Hạt Arabica rang mộc Cầu Đất · Gốm thủ công &amp; Acoustic
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "36px",
            borderTop: "1px solid rgba(246,241,234,0.18)",
            paddingTop: "28px",
            fontSize: "20px",
            color: "#e6d8c7",
          }}
        >
          <span>03 Tầng mặt bằng 3D</span>
          <span style={{ color: "#d4a373" }}>•</span>
          <span>Cửa hàng Merchandise</span>
          <span style={{ color: "#d4a373" }}>•</span>
          <span>Tích điểm thành viên</span>
        </div>
      </div>
    ),
    { ...size }
  );
}
