import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://aurora-coffee.vn";
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/tai-khoan"],
    },
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
