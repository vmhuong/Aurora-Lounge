import type { Metadata } from "next";
import { Be_Vietnam_Pro, Instrument_Serif, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { AppProvider } from "@/components/AppProvider";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { CartDrawer } from "@/components/CartDrawer";
import { ScrollReveal } from "@/components/ScrollReveal";
import { HOTLINE_NUMBER, SITE_ADDRESS, SITE_NAME } from "@/lib/format";

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ["vietnamese", "latin"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-be-vietnam-pro",
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["vietnamese", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-space-grotesk",
});

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: ["400"],
  style: ["normal", "italic"],
  variable: "--font-instrument-serif",
});

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://aurora-coffee.vn";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: `${SITE_NAME} — Đặt bàn trực quan & Cửa hàng Merchandise`,
    template: `%s | ${SITE_NAME}`,
  },
  description:
    "Không gian cà phê & lounge tại Ven Hồ, Hà Nội với sơ đồ 3D đặt bàn trực quan 3 tầng, hạt Arabica rang mộc Cầu Đất, gốm thủ công và đêm nhạc Acoustic.",
  openGraph: {
    type: "website",
    locale: "vi_VN",
    siteName: SITE_NAME,
    title: `${SITE_NAME} — Đặt bàn trực quan & Cửa hàng Merchandise`,
    description:
      "Chọn đúng góc ngồi yêu thích trên mặt bằng 3D sắc nét, đặt bàn không cần đăng nhập và khám phá cửa hàng Merchandise Aurora.",
    images: ["/images/floorplans/floorplan-zone-a.jpg"],
  },
  robots: {
    index: true,
    follow: true,
  },
};

const cafeJsonLd = {
  "@context": "https://schema.org",
  "@type": "CafeOrCoffeeShop",
  name: SITE_NAME,
  url: siteUrl,
  telephone: HOTLINE_NUMBER,
  address: {
    "@type": "PostalAddress",
    streetAddress: "Số 123 Đường Ven Hồ",
    addressLocality: "Hà Nội",
    addressCountry: "VN",
  },
  openingHours: "Mo-Su 07:00-23:00",
  image: `${siteUrl}/images/floorplans/floorplan-zone-a.jpg`,
  servesCuisine: "Coffee, Tea, Pastry, Lounge",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="vi"
      className={`${beVietnamPro.variable} ${spaceGrotesk.variable} ${instrumentSerif.variable}`}
    >
      <body className="min-h-screen flex flex-col">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(cafeJsonLd).replace(/</g, "\\u003c") }}
        />
        <AppProvider>
          <ScrollReveal />
          <Header />
          <main className="flex-1">{children}</main>
          <Footer />
          <CartDrawer />
        </AppProvider>
      </body>
    </html>
  );
}
