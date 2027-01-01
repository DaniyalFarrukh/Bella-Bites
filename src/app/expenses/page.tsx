"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, Pencil, Plus, Trash2, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { EmptyState, ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { getErrorMessage } from "@/lib/supabase/errors";
import { fetchAllRows } from "@/lib/supabase/pagination";
import { formatPKR } from "@/lib/domain/calculations";
import { buildCsvContent, downloadCsvFile, getKarachiDateKey } from "@/lib/domain/workflows";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { Expense } from "@/types/database";

type RangeKey = "today" | "7days" | "month" | "all";

const QUICK_REASONS = [
  "Staff Roti",
  "Staff Lunch",
  "Tea & Milk",
  "Drinking Water",
  "Gas / Cylinder",
  "Cleaning",
  "Electricity / Fuel",
] as const;

function formatFriendlyDate(dateStr: string, todayKey: string): string {
  if (!dateStr) return "";
  if (todayKey && dateStr === todayKey) return "Today";
  if (todayKey) {
    const yest = getKarachiDateKey(
      new Date(new Date(`${todayKey}T00:00:00+05:00`).getTime() - 86400000)
    );
    if (dateStr === yest) return "Yesterday";
  }
  const d = new Date(`${dateStr}T00:00:00+05:00`);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" });
}

export default function ExpensesPage() {
  const { isConfigured } = getSupabaseEnv();

  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [range, setRange] = useState<RangeKey>("today");
  const [search, setSearch] = useState("");
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  const [todayKey, setTodayKey] = useState("");
  const [expenseDate, setExpenseDate] = useState("");

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editReason, setEditReason] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editDate, setEditDate] = useState("");

  const amountInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const today = getKarachiDateKey();
    setTodayKey(today);
    setExpenseDate(today);
  }, []);

  const loadExpenses = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const supabase = createClient();
      const rows = await fetchAllRows<Expense>((from, to) =>
        supabase
          .from("expenses")
          .select("*")
          .order("expense_date", { ascending: false })
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to)
      );
      setExpenses(rows);
    } catch (e) {
      setError(getErrorMessage(e, "Could not load expenses."));
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadExpenses();
  }, [loadExpenses]);

  useRealtimeRefresh(["expenses"], loadExpenses, { enabled: isConfigured });

  const monthPrefix = todayKey ? todayKey.slice(0, 7) : "";

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses.filter((e) => {
      if (q && !e.reason.toLowerCase().includes(q)) return false;
      if (range === "all" || !todayKey) return true;
      if (range === "today") return e.expense_date === todayKey;
      if (range === "month") return e.expense_date.startsWith(monthPrefix);
      const cutoff = new Date(new Date(`${todayKey}T00:00:00+05:00`).getTime() - 6 * 86400000);
      return e.expense_date >= getKarachiDateKey(cutoff);
    });
  }, [expenses, range, search, todayKey, monthPrefix]);

  const totalFiltered = useMemo(
    () => filtered.reduce((sum, e) => sum + Number(e.amount || 0), 0),
    [filtered]
  );

  const handleQuickReason = (label: string) => {
    setReason(label);
    amountInputRef.current?.focus();
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedReason = reason.trim();
    const numericAmount = Number(amount);
    if (!trimmedReason) {
      setError("Enter a reason for the expense.");
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError("Enter an expense amount greater than 0.");
      return;
    }

    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const targetDate = expenseDate || getKarachiDateKey();
      const { error: err } = await supabase.from("expenses").insert({
        reason: trimmedReason,
        amount: Math.round(numericAmount * 100) / 100,
        expense_date: targetDate,
        created_by: user?.id || null,
      });
      if (err) throw err;
      setReason("");
      setAmount("");
      setNotice(`Saved ${trimmedReason} · ${formatPKR(numericAmount)}`);
      await loadExpenses();
    } catch (e) {
      setError(getErrorMessage(e, "Could not add expense."));
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (exp: Expense) => {
    setEditingId(exp.id);
    setEditReason(exp.reason);
    setEditAmount(String(exp.amount));
    setEditDate(exp.expense_date);
  };

  const handleSaveEdit = async (exp: Expense) => {
    const trimmed = editReason.trim();
    const num = Number(editAmount);
    if (!trimmed || !Number.isFinite(num) || num <= 0) {
      setError("Enter a valid reason and amount greater than 0.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const { error: err } = await supabase
        .from("expenses")
        .update({
          reason: trimmed,
          amount: Math.round(num * 100) / 100,
          expense_date: editDate || exp.expense_date,
        })
        .eq("id", exp.id);
      if (err) throw err;
      setEditingId(null);
      setNotice(`Updated "${trimmed}" · ${formatPKR(num)}`);
      await loadExpenses();
    } catch (e) {
      setError(getErrorMessage(e, "Could not update expense."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (expense: Expense) => {
    if (
      !window.confirm(
        `Remove "${expense.reason}" (${formatPKR(expense.amount)})?`
      )
    ) {
      return;
    }
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const { error: err } = await supabase
        .from("expenses")
        .delete()
        .eq("id", expense.id);
      if (err) throw err;
      setNotice(`Removed "${expense.reason}".`);
      await loadExpenses();
    } catch (e) {
      setError(getErrorMessage(e, "Could not remove expense."));
    }
  };

  const handleExportCsv = () => {
    const csv = buildCsvContent(
      ["Date", "Reason", "Amount (PKR)"],
      [
        ...filtered.map((e) => [e.expense_date, e.reason, Number(e.amount).toFixed(2)]),
        ["TOTAL", `${filtered.length} expense(s)`, totalFiltered.toFixed(2)],
      ]
    );
    downloadCsvFile("bella-bite-expenses.csv", csv);
  };

  const rangeLabel =
    range === "today"
      ? "Today"
      : range === "7days"
      ? "Last 7 days"
      : range === "month"
      ? "This month"
      : "All time";

  return (
    <AppShell
      title="Expenses"
      actions={
        <button
          type="button"
          onClick={handleExportCsv}
          disabled={filtered.length === 0}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-[13px] font-medium text-foreground hover:bg-subtle disabled:opacity-50"
        >
          <Download className="h-3.5 w-3.5" strokeWidth={1.6} /> Export CSV
        </button>
      }
    >
      {!isConfigured && <SetupBanner />}
      {error && (
        <div className="mb-4">
          <ErrorBanner message={error} onRetry={loadExpenses} />
        </div>
      )}
      {notice && (
        <div className="mb-4 rounded-xl bg-emerald-50 px-4 py-2.5 text-[13px] font-medium text-emerald-800">
          {notice}
        </div>
      )}

      {/* Single clean Total Expense header + time filter pills */}
      <div className="mb-5 flex flex-col gap-4 rounded-2xl bg-white p-5 shadow-xs ring-1 ring-black/[0.06] sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-[13px] font-medium text-ink-muted">
            Total expense · {rangeLabel}
          </div>
          <div className="mt-1 flex items-baseline gap-2.5">
            <span className="text-[34px] font-bold leading-none tracking-tight tabular-nums text-foreground">
              {formatPKR(totalFiltered)}
            </span>
            <span className="text-[13px] text-ink-muted">
              {filtered.length} {filtered.length === 1 ? "entry" : "entries"}
            </span>
          </div>
        </div>

        <div className="inline-flex flex-wrap gap-1 rounded-xl bg-subtle p-1">
          {([
            { key: "today", label: "Today" },
            { key: "7days", label: "7 days" },
            { key: "month", label: "Month" },
            { key: "all", label: "All" },
          ] as const).map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setRange(opt.key)}
              className={`h-8 rounded-lg px-3.5 text-[13px] font-medium transition-colors ${
                range === opt.key
                  ? "bg-white text-foreground shadow-xs"
                  : "text-ink-secondary hover:text-foreground"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Add expense card with one-tap common reason chips */}
      <form
        onSubmit={handleAddExpense}
        className="mb-5 space-y-3 rounded-2xl bg-white p-4 shadow-xs ring-1 ring-black/[0.06] sm:p-5"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[12px] font-medium text-ink-muted">Quick add:</span>
          {QUICK_REASONS.map((label) => (
            <button
              key={label}
              type="button"
              onClick={() => handleQuickReason(label)}
              className={`h-7 rounded-full border px-3 text-[12px] font-medium transition-colors ${
                reason === label
                  ? "border-brand bg-brand-soft text-brand"
                  : "border-black/[0.1] bg-background text-ink-secondary hover:border-black/[0.2] hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-[minmax(0,2fr)_160px_150px_auto] md:items-end">
          <div>
            <label htmlFor="expense-reason" className="mb-1 block text-[12px] font-medium text-ink-secondary">
              Reason
            </label>
            <input
              id="expense-reason"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="What was the money spent on?"
              className="h-11 w-full rounded-xl border border-black/[0.12] px-3.5 text-[14px] outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand/10"
            />
          </div>

          <div>
            <label htmlFor="expense-amount" className="mb-1 block text-[12px] font-medium text-ink-secondary">
              Amount (PKR)
            </label>
            <input
              ref={amountInputRef}
              id="expense-amount"
              type="number"
              min="1"
              step="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
              className="h-11 w-full rounded-xl border border-black/[0.12] px-3.5 text-[14px] font-medium tabular-nums outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand/10"
            />
          </div>

          <div>
            <label htmlFor="expense-date" className="mb-1 block text-[12px] font-medium text-ink-secondary">
              Date
            </label>
            <input
              id="expense-date"
              type="date"
              value={expenseDate}
              onChange={(e) => setExpenseDate(e.target.value)}
              className="h-11 w-full rounded-xl border border-black/[0.12] px-3 text-[13px] outline-none transition-colors focus:border-brand"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-brand px-5 text-[14px] font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-50"
          >
            <Plus className="h-4 w-4" strokeWidth={2.2} />
            {submitting ? "Adding..." : "Add"}
          </button>
        </div>
      </form>

      {/* Search bar (only shown when there are entries) */}
      {expenses.length > 0 && (
        <div className="mb-3 flex items-center justify-between gap-2">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search expenses..."
            className="h-9 w-full rounded-lg border border-black/[0.08] bg-white px-3 text-[13px] outline-none placeholder:text-ink-muted focus:border-brand sm:w-64"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="text-[12px] font-medium text-ink-muted hover:text-foreground"
            >
              Clear
            </button>
          )}
        </div>
      )}

      {/* Clean expense list with inline edit, delete & bold Total footer */}
      {loading ? (
        <LoadingState label="Loading expenses..." />
      ) : filtered.length === 0 ? (
        <EmptyState
          title={range === "today" ? "No expenses today" : "No expenses found"}
          description="Tap a quick chip above or type a reason and amount to record one."
        />
      ) : (
        <div className="overflow-hidden rounded-2xl bg-white shadow-xs ring-1 ring-black/[0.06]">
          <div className="divide-y divide-black/[0.06]">
            {filtered.map((exp) => {
              const isEditing = editingId === exp.id;
              if (isEditing) {
                return (
                  <div
                    key={exp.id}
                    className="grid grid-cols-1 gap-2 bg-brand-soft/40 px-4 py-3 sm:grid-cols-[minmax(0,2fr)_130px_140px_auto] sm:items-center"
                  >
                    <input
                      value={editReason}
                      onChange={(e) => setEditReason(e.target.value)}
                      aria-label="Edit reason"
                      className="h-9 rounded-lg border border-black/[0.15] bg-white px-3 text-[13px] outline-none focus:border-brand"
                    />
                    <input
                      type="number"
                      min="1"
                      step="0.01"
                      value={editAmount}
                      onChange={(e) => setEditAmount(e.target.value)}
                      aria-label="Edit amount"
                      className="h-9 rounded-lg border border-black/[0.15] bg-white px-3 text-[13px] tabular-nums outline-none focus:border-brand"
                    />
                    <input
                      type="date"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      aria-label="Edit date"
                      className="h-9 rounded-lg border border-black/[0.15] bg-white px-2.5 text-[12px] outline-none focus:border-brand"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleSaveEdit(exp)}
                        aria-label="Save changes"
                        className="inline-flex h-9 items-center gap-1 rounded-lg bg-brand px-3 text-[12px] font-medium text-white hover:bg-brand-hover"
                      >
                        <Check className="h-3.5 w-3.5" /> Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        aria-label="Cancel edit"
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-black/[0.1] bg-white text-ink-secondary hover:bg-subtle"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={exp.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-background/60 sm:px-5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-medium text-foreground">
                      {exp.reason}
                    </div>
                    <div className="mt-0.5 text-[12px] text-ink-muted">
                      {formatFriendlyDate(exp.expense_date, todayKey)}
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-[15px] font-semibold tabular-nums text-foreground">
                      {formatPKR(exp.amount)}
                    </span>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => startEdit(exp)}
                        title="Edit"
                        aria-label={`Edit ${exp.reason}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-subtle hover:text-foreground"
                      >
                        <Pencil className="h-3.5 w-3.5" strokeWidth={1.7} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(exp)}
                        title="Remove"
                        aria-label={`Remove ${exp.reason}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-rose-500 transition-colors hover:bg-rose-50 hover:text-rose-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between border-t border-black/[0.08] bg-background px-4 py-3.5 sm:px-5">
            <span className="text-[14px] font-semibold text-foreground">
              Total ({filtered.length})
            </span>
            <span className="text-[18px] font-bold tabular-nums text-foreground">
              {formatPKR(totalFiltered)}
            </span>
          </div>
        </div>
      )}
    </AppShell>
  );
}
