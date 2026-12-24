"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Menu, ShoppingBag, X } from "lucide-react";
import { useApp } from "./AppProvider";

const NAV_ITEMS = [
  { href: "/", label: "Trang chủ" },
  { href: "/dat-ban", label: "Đặt bàn" },
  { href: "/mer", label: "Merchandise" },
  { href: "/journal", label: "Sự kiện" },
];

export function Header() {
  const pathname = usePathname();
  const { cartCount, setCartOpen, user } = useApp();
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY || 0;
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      setScrolled(y > 40);
      setProgress(Math.min(100, (y / max) * 100));
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  return (
    <>
      {/* Scroll progress indicator */}
      <div
        className="fixed top-0 left-0 h-[2.5px] z-[60] pointer-events-none"
        style={{
          width: `${progress}%`,
          background: "linear-gradient(90deg, #b85a3a, #c89b3c)",
          transition: "width 90ms linear",
        }}
      />

      {/* Floating glass pill header (V6 style) */}
      <header className="fixed top-5 left-0 right-0 z-40 px-4 md:px-8 flex justify-center pointer-events-none">
        <div
          className={`pointer-events-auto glass-bar header-pill rounded-full h-14 px-3 md:px-5 flex items-center gap-4 md:gap-7 max-w-[1220px] w-full justify-between ${
            scrolled ? "scrolled" : ""
          }`}
        >
          <a
            href="/"
            className="flex items-center gap-2.5 pl-1 shrink-0"
            title="Về trang chủ"
          >
            <span className="w-7 h-7 rounded-full bg-forest text-stonebg font-serif italic text-base flex items-center justify-center">
              a
            </span>
            <span className="font-grotesk font-semibold text-base tracking-tight text-forest">
              Aurora
            </span>
          </a>

          <nav
            aria-label="Điều hướng chính"
            className="hidden md:flex items-center gap-7 text-[11px] tracking-[0.16em] uppercase font-medium"
          >
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`transition ${
                  isActive(item.href)
                    ? "text-forest font-semibold"
                    : "text-ash hover:text-forest"
                }`}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <Link
              href="/tai-khoan"
              className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3 rounded-full hover:bg-forest/5 text-[11px] tracking-[0.1em] uppercase font-medium transition"
            >
              {user ? user.name : "Tài khoản"}
            </Link>
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              aria-label="Mở giỏ hàng"
              className="h-9 px-3.5 rounded-full bg-forest hover:bg-terra text-stonebg text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>{cartCount}</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="Menu"
              className="md:hidden w-9 h-9 rounded-full hover:bg-forest/5 flex items-center justify-center cursor-pointer"
            >
              {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Menu */}
      {mobileOpen && (
        <nav className="md:hidden fixed top-24 left-4 right-4 z-40 glass-bar rounded-3xl p-4 space-y-1 text-xs font-medium uppercase tracking-[0.14em]">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`block w-full text-left px-4 py-2.5 rounded-2xl ${
                isActive(item.href) ? "bg-forest text-stonebg" : "hover:bg-forest/5"
              }`}
            >
              {item.label}
            </Link>
          ))}
          <Link
            href="/tai-khoan"
            onClick={() => setMobileOpen(false)}
            className="block w-full text-left px-4 py-2.5 rounded-2xl hover:bg-forest/5"
          >
            {user ? user.name : "Tài khoản"}
          </Link>
        </nav>
      )}
    </>
  );
}
