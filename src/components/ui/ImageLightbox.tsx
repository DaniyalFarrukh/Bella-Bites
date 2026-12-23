"use client";

import React, { useEffect, useState } from "react";
import { RotateCcw, RotateCw, Save, X, ZoomIn, ZoomOut } from "lucide-react";

interface ImageLightboxProps {
  open: boolean;
  src: string | null;
  alt: string;
  onClose: () => void;
  /** Optional handler to persist rotated image (e.g. canvas upload to Supabase Storage). */
  onSaveRotation?: (rotatedBlob: Blob) => Promise<void>;
}

export function ImageLightbox({
  open,
  src,
  alt,
  onClose,
  onSaveRotation,
}: ImageLightboxProps) {
  const [rotation, setRotation] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setRotation(0);
      setZoom(1);
      setSaveError(null);
    }
  }, [open, src]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "r" || e.key === "R") setRotation((r) => (r + 90) % 360);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !src) return null;

  const canSaveRotation = Boolean(onSaveRotation) && rotation % 360 !== 0;

  const handlePersistRotation = async () => {
    if (!onSaveRotation || rotation % 360 === 0) return;
    setSaving(true);
    setSaveError(null);
    try {
      const img = new Image();
      img.crossOrigin = "anonymous";
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("Could not load image to save rotation."));
        img.src = src;
      });

      const norm = ((rotation % 360) + 360) % 360;
      const swap = norm === 90 || norm === 270;
      const canvas = document.createElement("canvas");
      canvas.width = swap ? img.naturalHeight : img.naturalWidth;
      canvas.height = swap ? img.naturalWidth : img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas not supported in this browser.");

      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((norm * Math.PI) / 180);
      ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Could not export rotated image."))),
          "image/jpeg",
          0.92
        );
      });

      await onSaveRotation(blob);
      setRotation(0);
      onClose();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Could not save rotation.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Photo viewer: ${alt}`}
    >
      {/* Top bar */}
      <div
        className="mb-3 flex w-full max-w-3xl items-center justify-between gap-3 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="truncate text-[15px] font-semibold">{alt}</div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close photo viewer"
          className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Image stage */}
      <div
        className="relative flex max-h-[68vh] w-full max-w-3xl flex-1 items-center justify-center overflow-hidden rounded-2xl bg-black/30 p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <img
          src={src}
          alt={alt}
          style={{
            transform: `rotate(${rotation}deg) scale(${zoom})`,
          }}
          className="max-h-[60vh] max-w-full rounded-xl bg-white object-contain shadow-2xl transition-transform duration-200"
        />
      </div>

      {saveError && (
        <div
          className="mt-2 rounded-lg bg-rose-600/90 px-3 py-1.5 text-[12px] font-medium text-white"
          onClick={(e) => e.stopPropagation()}
        >
          {saveError}
        </div>
      )}

      {/* Controls */}
      <div
        className="mt-4 flex flex-wrap items-center justify-center gap-2 rounded-2xl bg-white/10 px-4 py-2.5 backdrop-blur-md"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => setRotation((r) => (r - 90 + 360) % 360)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-[13px] font-medium text-white hover:bg-white/25"
        >
          <RotateCcw className="h-4 w-4" /> Rotate left
        </button>
        <button
          type="button"
          onClick={() => setRotation((r) => (r + 90) % 360)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-[13px] font-medium text-white hover:bg-white/25"
        >
          <RotateCw className="h-4 w-4" /> Rotate right
        </button>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
          aria-label="Zoom out"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-white/15 text-white hover:bg-white/25"
        >
          <ZoomOut className="h-4 w-4" />
        </button>
        <span className="min-w-[44px] text-center text-[12px] font-medium tabular-nums text-white/85">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
          aria-label="Zoom in"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-white/15 text-white hover:bg-white/25"
        >
          <ZoomIn className="h-4 w-4" />
        </button>
        {canSaveRotation && (
          <button
            type="button"
            disabled={saving}
            onClick={handlePersistRotation}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#C9331A] px-3.5 text-[13px] font-semibold text-white hover:bg-[#AE2912] disabled:opacity-60"
          >
            <Save className="h-4 w-4" />
            {saving ? "Saving..." : "Save rotation"}
          </button>
        )}
      </div>
    </div>
  );
}
