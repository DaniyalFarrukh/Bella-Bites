"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { SYNC_COMPLETE_EVENT } from "@/lib/offline/syncQueue";

export type RealtimeState = "connecting" | "live" | "fallback" | "offline";

/**
 * Subscribes to Supabase Realtime postgres_changes on one or more tables.
 * - Uses a ref for onRefresh to avoid stale closures.
 * - Debounces rapid event bursts (e.g. order + multiple order_items) into a single fast refresh.
 * - Instantly refreshes when a phone/tablet wakes up, tab regains focus, or network reconnects.
 * - Falls back to periodic polling if the Realtime socket is unavailable.
 */
export function useRealtimeRefresh(
  tables: string[],
  onRefresh: () => void,
  options?: { fallbackIntervalMs?: number; enabled?: boolean; debounceMs?: number }
): RealtimeState {
  const { isConfigured } = getSupabaseEnv();
  const [state, setState] = useState<RealtimeState>(
    isConfigured ? "connecting" : "offline"
  );
  const onRefreshRef = useRef(onRefresh);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  const tableKey = tables.join(",");
  const enabled = options?.enabled ?? true;
  const fallbackMs = options?.fallbackIntervalMs ?? 20000;
  const debounceMs = options?.debounceMs ?? 120;

  useEffect(() => {
    if (!enabled || !isConfigured) return;

    let debounceTimer: number | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        onRefreshRef.current();
      }, debounceMs);
    };

    const supabase = createClient();
    const channelName = `bella-bites-${tableKey}-${Math.random().toString(36).slice(2, 7)}`;
    let channel = supabase.channel(channelName);

    tables.forEach((table) => {
      channel = channel.on(
        "postgres_changes",
        { event: "*", schema: "public", table },
        scheduleRefresh
      );
    });

    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        setState("live");
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        setState("fallback");
      }
    });

    // Refresh immediately when phone/tablet unlocks, switches back to app, or reconnects
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        onRefreshRef.current();
      }
    };
    const handleImmediate = () => {
      onRefreshRef.current();
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", handleImmediate);
    window.addEventListener("online", handleImmediate);
    window.addEventListener(SYNC_COMPLETE_EVENT, handleImmediate);

    // Gentle polling safety net if a mobile carrier silently drops WebSockets
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        onRefreshRef.current();
      }
    }, fallbackMs);

    return () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", handleImmediate);
      window.removeEventListener("online", handleImmediate);
      window.removeEventListener(SYNC_COMPLETE_EVENT, handleImmediate);
      window.clearInterval(timer);
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableKey, enabled, fallbackMs, debounceMs]);

  return state;
}
