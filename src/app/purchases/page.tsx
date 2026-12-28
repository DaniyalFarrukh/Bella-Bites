"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowDownToLine } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorBanner, LoadingState, TableScroll } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { formatPKR } from "@/lib/domain/calculations";
import type { Purchase } from "@/types/database";

export default function PurchasesPage() {
  const { isConfigured } = getSupabaseEnv();
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const { data, error: err } = await supabase
        .from("purchases")
        .select("*, suppliers(name)")
        .order("created_at", { ascending: false });
      if (err) throw err;
      setPurchases((data || []) as Purchase[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load purchases");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const totalSpend = purchases.reduce((sum, p) => sum + Number(p.total_amount || 0), 0);

  return (
    <AppShell
      title="Purchases"
      subtitle={`Purchase history & spending • Total recorded: ${formatPKR(totalSpend)}`}
      actions={
        <Link href="/inventory/receiving" className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-3.5 py-2 text-xs font-semibold text-white">
          <ArrowDownToLine className="h-3.5 w-3.5" /> Receive Stock Purchase
        </Link>
      }
    >
      {!isConfigured && <SetupBanner />}
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}
      {loading ? (
        <LoadingState />
      ) : purchases.length === 0 ? (
        <EmptyState title="No purchases recorded" description="Receive purchased stock to automatically update inventory and purchase history." />
      ) : (
        <TableScroll label="Purchase history" className="rounded-2xl border border-black/[0.08] bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-black/[0.08] bg-background text-ink-muted">
              <tr>
                <th className="px-4 py-3 font-semibold">PO #</th>
                <th className="px-4 py-3 font-semibold">Supplier</th>
                <th className="px-4 py-3 font-semibold">Ref #</th>
                <th className="px-4 py-3 font-semibold">Date</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05]">
              {purchases.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3 font-semibold text-brand">{p.purchase_number}</td>
                  <td className="px-4 py-3">{p.suppliers?.name || "—"}</td>
                  <td className="px-4 py-3 font-mono text-[11px] text-ink-muted">{p.reference_no || "—"}</td>
                  <td className="px-4 py-3">{p.purchase_date}</td>
                  <td className="px-4 py-3"><StatusBadge status={p.status} /></td>
                  <td className="px-4 py-3 text-right font-semibold">{formatPKR(p.total_amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </AppShell>
  );
}
