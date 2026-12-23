import { ImageResponse } from "next/og";
import { fetchMerchProductBySlug } from "@/lib/firestore-data";

export const alt = "Sản phẩm Aurora Merchandise";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

function formatVnd(n: number) {
  return `${Number(n || 0).toLocaleString("vi-VN")} đ`;
}

export default async function ProductOpenGraphImage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const product = await fetchMerchProductBySlug(slug);

  const title = product?.name || "Aurora Merchandise";
  const category = product?.catLabel || "Cửa hàng Aurora";
  const price = product ? formatVnd(product.price) : "";
  const desc = (product?.desc || "Bộ sưu tập cà phê rang mộc & phụ kiện thủ công từ Aurora.").slice(0, 120);
  const imgUrl = product?.img && /^https?:\/\//.test(product.img) ? product.img : null;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          background: "#f6f1ea",
          color: "#161513",
          fontFamily: "sans-serif",
          padding: "56px",
          gap: "48px",
          alignItems: "center",
        }}
      >
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            height: "100%",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
            <div
              style={{
                width: "40px",
                height: "40px",
                borderRadius: "9999px",
                background: "#161513",
                color: "#f6f1ea",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "22px",
                fontWeight: 700,
              }}
            >
              a
            </div>
            <span style={{ fontSize: "20px", fontWeight: 700 }}>Aurora Merchandise</span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
            <span
              style={{
                fontSize: "16px",
                color: "#9a7b5c",
                textTransform: "uppercase",
                letterSpacing: "0.18em",
                fontWeight: 700,
              }}
            >
              {category}
            </span>
            <div style={{ fontSize: "50px", fontWeight: 700, lineHeight: 1.12 }}>{title}</div>
            <div style={{ fontSize: "21px", color: "#5c5347", lineHeight: 1.45 }}>{desc}</div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
            {price ? (
              <div
                style={{
                  background: "#161513",
                  color: "#f6f1ea",
                  padding: "14px 28px",
                  borderRadius: "9999px",
                  fontSize: "28px",
                  fontWeight: 700,
                }}
              >
                {price}
              </div>
            ) : null}
            <span style={{ fontSize: "18px", color: "#7a6f61" }}>Giao hàng toàn quốc</span>
          </div>
        </div>

        <div
          style={{
            width: "420px",
            height: "518px",
            borderRadius: "28px",
            overflow: "hidden",
            background: "#e9e0d3",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            border: "1px solid #dfd5c7",
          }}
        >
          {imgUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imgUrl}
              alt={title}
              width={420}
              height={518}
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          ) : (
            <span style={{ fontSize: "24px", color: "#8c7f70", fontWeight: 600 }}>Aurora</span>
          )}
        </div>
      </div>
    ),
    { ...size }
  );
}
