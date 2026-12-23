"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

export function ScrollReveal() {
  const pathname = usePathname();

  useEffect(() => {
    const revealVisibleInViewport = () => {
      const els = document.querySelectorAll(".reveal:not(.is-visible)");
      const vh = window.innerHeight || document.documentElement.clientHeight;
      els.forEach((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.top < vh + 48 && rect.bottom > -48) {
          el.classList.add("is-visible");
        }
      });
    };

    if (!("IntersectionObserver" in window)) {
      document.querySelectorAll(".reveal").forEach((el) => el.classList.add("is-visible"));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.05, rootMargin: "0px 0px 40px 0px" }
    );

    const observeAll = () => {
      document.querySelectorAll(".reveal:not(.is-visible)").forEach((el) => {
        observer.observe(el);
      });
      revealVisibleInViewport();
    };

    observeAll();

    // Watch for dynamically streamed / hydrated .reveal nodes (e.g. force-dynamic or Suspense)
    const mutationObserver = new MutationObserver(() => {
      observeAll();
    });
    mutationObserver.observe(document.body, { childList: true, subtree: true });

    // Safety fallback for fast scrolls or late layout shifts
    window.addEventListener("scroll", revealVisibleInViewport, { passive: true });
    const t1 = window.setTimeout(observeAll, 250);
    const t2 = window.setTimeout(() => {
      // Never leave any element permanently hidden
      document.querySelectorAll(".reveal:not(.is-visible)").forEach((el) => {
        el.classList.add("is-visible");
      });
    }, 1500);

    return () => {
      observer.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener("scroll", revealVisibleInViewport);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [pathname]);

  return null;
}
