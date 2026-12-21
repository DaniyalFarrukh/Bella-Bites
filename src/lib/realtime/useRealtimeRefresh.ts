"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";

export type RealtimeState = "connecting" | "live" | "fallback" | "offline";

/**
 * Subscribes to Supabase Realtime postgres_changes on one or more tables.
 * Automatically falls back to periodic polling if the Realtime socket is unavailable.
 */
export function useRealtimeRefresh(
  tables: string[],
  onRefresh: () => void,
  options?: { fallbackIntervalMs?: number; enabled?: boolean }
): RealtimeState {
  const [state, setState] = useState<RealtimeState>("connecting");
  const tableKey = tables.join(",");
  const enabled = options?.enabled ?? true;
  const fallbackMs = options?.fallbackIntervalMs ?? 30000;

  useEffect(() => {
    if (!enabled) return;
    const { isConfigured } = getSupabaseEnv();
    if (!isConfigured) {
      setState("offline");
      return;
    }

    const supabase = createClient();
    const channelName = `bella-bites-${tableKey}-${Math.random().toString(36).slice(2, 7)}`;
    let channel = supabase.channel(channelName);

    tables.forEach((table) => {
      channel = channel.on(
        "postgres_changes",
        { event: "*", schema: "public", table },
        () => {
          onRefresh();
        }
      );
    });

    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        setState("live");
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        setState("fallback");
      }
    });

    const timer = window.setInterval(() => {
      onRefresh();
    }, fallbackMs);

    return () => {
      window.clearInterval(timer);
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableKey, enabled, fallbackMs]);

  return state;
}
