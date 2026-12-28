"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CloudOff, Printer, RefreshCw, Trash2, Wifi } from "lucide-react";
import { Modal } from "@/components/ui/DataTableStates";
import { formatPKR } from "@/lib/domain/calculations";
import {
  QUEUE_CHANGED_EVENT,
  readQueue,
  removeQueueEntry,
  resetEntryForRetry,
  syncOfflineQueue,
  type OfflineQueueEntry,
} from "@/lib/offline/syncQueue";
import { printOfflineKot } from "@/lib/offline/printKot";

export function OfflineSyncBar() {
  const [isOnline, setIsOnline] = useState(true);
  const [queue, setQueue] = useState<OfflineQueueEntry[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [open, setOpen] = useState(false);
  const [lastMsg, setLastMsg] = useState<string | null>(null);

  const refreshQueue = useCallback(() => {
    setQueue(readQueue());
  }, []);

  const runSync = useCallback(async () => {
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    if (readQueue().length === 0) return;
    setSyncing(true);
    setLastMsg(null);
    const result = await syncOfflineQueue();
    setSyncing(false);
    refreshQueue();
    if (result.syncedCount > 0) {
      setLastMsg(
        `Synced ${result.syncedCount} offline order${result.syncedCount === 1 ? "" : "s"} to Bella Bite.`
      );
    } else if (result.failedCount > 0) {
      setLastMsg(`${result.failedCount} order(s) need attention before syncing.`);
    }
  }, [refreshQueue]);

  useEffect(() => {
    setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    refreshQueue();

    const handleOnline = () => {
      setIsOnline(true);
      runSync();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    const handleQueueChange = () => {
      refreshQueue();
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener(QUEUE_CHANGED_EVENT, handleQueueChange);

    // Gentle auto-sync retry every 30s when online and queue has pending items
    const timer = window.setInterval(() => {
      if (navigator.onLine && readQueue().some((e) => e.status === "pending")) {
        runSync();
      }
    }, 30000);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener(QUEUE_CHANGED_EVENT, handleQueueChange);
      window.clearInterval(timer);
    };
  }, [refreshQueue, runSync]);

  const failedCount = queue.filter((e) => e.status === "failed").length;
  const totalWaiting = queue.length;

  // Hide completely when online and nothing is waiting to sync
  if (isOnline && totalWaiting === 0 && !lastMsg) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors ${
          !isOnline
            ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
            : failedCount > 0
            ? "border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100"
            : totalWaiting > 0
            ? "border-sky-300 bg-sky-50 text-sky-900 hover:bg-sky-100"
            : "border-emerald-200 bg-emerald-50 text-emerald-800"
        }`}
      >
        {!isOnline ? (
          <CloudOff className="h-3.5 w-3.5" strokeWidth={1.7} />
        ) : syncing ? (
          <RefreshCw className="h-3.5 w-3.5 animate-spin" strokeWidth={1.7} />
        ) : (
          <Wifi className="h-3.5 w-3.5" strokeWidth={1.7} />
        )}
        <span>
          {!isOnline
            ? totalWaiting > 0
              ? `Offline · ${totalWaiting} saved`
              : "Offline"
            : syncing
            ? `Syncing ${totalWaiting}...`
            : failedCount > 0
            ? `${failedCount} sync issue${failedCount === 1 ? "" : "s"}`
            : totalWaiting > 0
            ? `${totalWaiting} waiting to sync`
            : "Synced"}
        </span>
      </button>

      <Modal
        open={open}
        title={isOnline ? "Offline sync queue" : "You are offline"}
        subtitle={
          isOnline
            ? "Orders saved on this device while offline sync automatically to the main portal."
            : "New orders are saved safely on this device and will upload as soon as internet returns."
        }
        onClose={() => {
          setOpen(false);
          setLastMsg(null);
        }}
      >
        <div className="space-y-3 text-[13px]">
          {lastMsg && (
            <div className="rounded-lg bg-emerald-50 px-3 py-2 text-[12px] font-medium text-emerald-800">
              {lastMsg}
            </div>
          )}

          {queue.length === 0 ? (
            <p className="py-6 text-center text-ink-muted">
              All orders are synced with the server.
            </p>
          ) : (
            <div className="max-h-72 divide-y divide-black/[0.07] overflow-y-auto rounded-lg border border-black/[0.08]">
              {queue.map((entry) => (
                <div key={entry.id} className="space-y-1.5 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-foreground">
                        #{entry.payload.orderNumber} · {entry.payload.customerName}
                      </div>
                      <div className="text-[12px] text-ink-muted">
                        {entry.payload.orderType.replace("_", "-")} ·{" "}
                        {formatPKR(entry.payload.totalAmount)} ·{" "}
                        {new Date(entry.createdAt).toLocaleTimeString("en-PK", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        entry.status === "failed"
                          ? "bg-rose-50 text-rose-700"
                          : entry.status === "syncing"
                          ? "bg-sky-50 text-sky-700"
                          : "bg-amber-50 text-amber-800"
                      }`}
                    >
                      {entry.status === "failed"
                        ? "Needs attention"
                        : entry.status === "syncing"
                        ? "Syncing"
                        : "Saved locally"}
                    </span>
                  </div>

                  {entry.error && (
                    <div className="text-[12px] text-rose-700">{entry.error}</div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => printOfflineKot(entry.payload)}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.1] px-2.5 text-[12px] font-medium text-foreground hover:bg-background"
                    >
                      <Printer className="h-3 w-3" /> Print KOT
                    </button>
                    {isOnline && entry.status === "failed" && (
                      <button
                        type="button"
                        onClick={() => {
                          resetEntryForRetry(entry.id);
                          runSync();
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.1] px-2.5 text-[12px] font-medium text-foreground hover:bg-background"
                      >
                        <RefreshCw className="h-3 w-3" /> Retry
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        removeQueueEntry(entry.id);
                        refreshQueue();
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-rose-700 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3 w-3" /> Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="h-9 rounded-lg border border-black/[0.1] px-4 font-medium"
            >
              Close
            </button>
            {isOnline && queue.length > 0 && (
              <button
                type="button"
                disabled={syncing}
                onClick={runSync}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-4 font-medium text-white hover:bg-brand-hover disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
                Sync now
              </button>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}
