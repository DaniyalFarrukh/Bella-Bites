"use client";

import { useEffect } from "react";

export function MobileViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    const root = document.documentElement;
    const syncViewport = () => {
      // Keep the browser's normal pinch-to-zoom behavior.
      if (viewport.scale !== 1) return;
      root.style.setProperty("--bb-viewport-height", `${viewport.height}px`);
      root.style.setProperty("--bb-viewport-top", `${viewport.offsetTop}px`);
    };

    syncViewport();
    viewport.addEventListener("resize", syncViewport);
    viewport.addEventListener("scroll", syncViewport);
    return () => {
      viewport.removeEventListener("resize", syncViewport);
      viewport.removeEventListener("scroll", syncViewport);
      root.style.removeProperty("--bb-viewport-height");
      root.style.removeProperty("--bb-viewport-top");
    };
  }, []);

  return null;
}
