"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="vi">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#f6f1ea",
          color: "#161513",
          fontFamily: "system-ui, -apple-system, sans-serif",
          padding: "24px",
        }}
      >
        <div
          style={{
            maxWidth: "460px",
            width: "100%",
            background: "#fff",
            border: "1px solid #e6ddd1",
            borderRadius: "24px",
            padding: "40px 32px",
            textAlign: "center",
            boxShadow: "0 8px 30px rgba(0,0,0,0.04)",
          }}
        >
          <p
            style={{
              fontSize: "11px",
              letterSpacing: "0.22em",
              textTransform: "uppercase",
              color: "#9a7b5c",
              fontWeight: 600,
              margin: "0 0 8px",
            }}
          >
            Aurora Coffee &amp; Lounge
          </p>
          <h1 style={{ fontSize: "28px", margin: "0 0 12px", fontWeight: 700 }}>
            Hệ thống đang gián đoạn
          </h1>
          <p
            style={{
              fontSize: "14px",
              color: "#5c5347",
              lineHeight: 1.6,
              margin: "0 0 28px",
            }}
          >
            Rất tiếc vì sự bất tiện này. Vui lòng thử tải lại trang để tiếp tục
            trải nghiệm.
          </p>
          <div style={{ display: "flex", gap: "10px", justifyContent: "center" }}>
            <button
              type="button"
              onClick={reset}
              style={{
                height: "44px",
                padding: "0 24px",
                borderRadius: "9999px",
                background: "#161513",
                color: "#fff",
                border: "none",
                fontSize: "13px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Tải lại trang
            </button>
            <a
              href="/"
              style={{
                height: "44px",
                padding: "0 24px",
                borderRadius: "9999px",
                background: "#fff",
                color: "#161513",
                border: "1px solid #ddd3c5",
                fontSize: "13px",
                fontWeight: 600,
                display: "inline-flex",
                alignItems: "center",
                textDecoration: "none",
              }}
            >
              Trang chủ
            </a>
          </div>
          {error?.digest ? (
            <p
              style={{
                marginTop: "20px",
                fontSize: "11px",
                color: "#9c9183",
                fontFamily: "monospace",
              }}
            >
              Ref: {error.digest}
            </p>
          ) : null}
        </div>
      </body>
    </html>
  );
}
