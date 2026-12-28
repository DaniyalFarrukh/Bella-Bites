"use client";

import React, { useId } from "react";
import { AlertCircle, Inbox, Loader2, X } from "lucide-react";
import { DialogFrame } from "./DialogFrame";

export function LoadingState({ label = "Loading data" }: { label?: string }) {
  return (
    <div className="flex min-h-[240px] flex-col items-center justify-center gap-3 rounded-xl border border-black/[0.08] bg-white p-8 text-ink-muted">
      <Loader2 className="h-5 w-5 animate-spin text-ink-secondary" strokeWidth={1.6} />
      <p className="text-[13px]">{label}</p>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-black/[0.12] bg-white px-6 py-12 text-center">
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-subtle text-ink-secondary">
        <Inbox className="h-5 w-5" strokeWidth={1.5} />
      </div>
      <h3 className="text-[14px] font-medium text-foreground">{title}</h3>
      <p className="mt-1 max-w-sm text-[13px] text-ink-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-3 text-[13px] text-rose-900"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" strokeWidth={1.6} />
        <span className="wrap-anywhere">{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="shrink-0 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[12px] font-medium text-rose-800 transition-colors hover:bg-rose-100"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function TableScroll({
  label,
  children,
  className = "",
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className={`bb-table-scroll max-w-full overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand ${className}`}
    >
      {children}
    </div>
  );
}

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  children,
  maxWidth = "max-w-lg",
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  const titleId = useId();

  return (
    <DialogFrame
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      className="items-center justify-center pt-[max(0.75rem,var(--bb-safe-top))] pr-[max(0.75rem,var(--bb-safe-right))] pb-[max(0.75rem,var(--bb-safe-bottom))] pl-[max(0.75rem,var(--bb-safe-left))] sm:p-6"
    >
      <div
        className={`relative w-full min-w-0 ${maxWidth} max-h-full scroll-pt-16 overflow-auto overscroll-contain rounded-2xl border border-black/[0.08] bg-white shadow-xl`}
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-2 border-b border-black/[0.08] bg-white px-4 py-3 sm:px-6">
          <div className="min-w-0 self-center wrap-anywhere">
            <h2 id={titleId} className="text-[15px] font-semibold text-foreground">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-[12px] text-ink-muted">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex size-11 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-subtle hover:text-foreground sm:size-9"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" strokeWidth={1.6} />
          </button>
        </div>
        <div className="min-w-0 p-4 sm:p-6">{children}</div>
      </div>
    </DialogFrame>
  );
}
