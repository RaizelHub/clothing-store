import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { getAdminBackInStock, getInventory, updateInventory } from "@/api/admin";
import { Input } from "@/components/ui/fields";
import { Notice } from "@/components/ui/misc";
import { ErrorState, TableSkeleton } from "@/components/ui/StateViews";
import { formatDateTime } from "@/lib/format";
import type { BackInStockStatus } from "@/types/api";
import { cn } from "@/lib/utils";

export function InventoryPage() {
  const [params] = useSearchParams();
  const lowOnly = params.get("low") === "true";
  const queryClient = useQueryClient();
  const { data: rows, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ["admin", "inventory", lowOnly],
    queryFn: () => getInventory(lowOnly),
  });
  const [waitlistFilter, setWaitlistFilter] = useState<BackInStockStatus | "all">("active");
  const waitlistQuery = useQuery({
    queryKey: ["admin", "back-in-stock", waitlistFilter],
    queryFn: () => getAdminBackInStock({ status: waitlistFilter }),
  });

  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: ({ id, stock }: { id: number; stock: number }) => updateInventory(id, stock),
    onSuccess: (res) => {
      setEditing(null);
      if (res.notified_count && res.notified_count > 0) {
        setNotice(
          `Stock updated to ${res.stock}. Back-in-stock notifications sent to ${res.notified_count} subscriber${res.notified_count === 1 ? "" : "s"}.`
        );
      } else {
        setNotice(null);
      }
      queryClient.invalidateQueries({ queryKey: ["admin", "inventory"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "stats"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "back-in-stock"] });
    },
  });

  const waitlistCounts = waitlistQuery.data?.counts ?? { active: 0, notified: 0, cancelled: 0 };
  const waitlistSubs = waitlistQuery.data?.subscriptions ?? [];

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl">Inventory</h1>
        <Link
          to={lowOnly ? "/admin/inventory" : "/admin/inventory?low=true"}
          className={cn(
            "border px-3 py-1.5 text-xs uppercase tracking-widest transition-colors",
            lowOnly ? "border-accent text-accent" : "border-stone-300 text-stone-500 hover:border-ink"
          )}
        >
          {lowOnly ? "Showing low stock only — view all" : "Low stock only"}
        </Link>
      </header>

      {notice && <Notice tone="success">{notice}</Notice>}

      <div className="overflow-x-auto border border-stone-200">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-stone-200 text-left text-xs uppercase tracking-widest text-stone-500">
              <th className="px-5 py-3">Product</th>
              <th className="px-5 py-3">Colour / Size</th>
              <th className="px-5 py-3">SKU</th>
              <th className="px-5 py-3">Stock</th>
              <th className="px-5 py-3">Waitlist</th>
              <th className="px-5 py-3">Status</th>
            </tr>
          </thead>
          <tbody>
            {isError ? (
              <tr>
                <td colSpan={6} className="p-6">
                  <ErrorState
                    title="Inventory sync failed"
                    message="Unable to load SKU inventory quantities."
                    onRetry={() => refetch()}
                    isRetrying={isFetching}
                    compact
                  />
                </td>
              </tr>
            ) : isLoading ? (
              <TableSkeleton rows={6} cols={6} />
            ) : !rows || rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-5 py-12 text-center text-stone-400">
                  <p className="text-sm font-medium text-stone-600">
                    {lowOnly ? "No low-stock items detected" : "No inventory recorded"}
                  </p>
                  <p className="mt-1 text-xs text-stone-400">
                    {lowOnly
                      ? "All variant SKUs meet or exceed healthy stock thresholds."
                      : "Register product variants to track quantities."}
                  </p>
                </td>
              </tr>
            ) : (
              rows.map((r) => {
                const activeCount = r.active_waitlist_count ?? 0;
                const notifiedCount = r.notified_waitlist_count ?? 0;
                return (
                  <tr key={r.variant_id} className={cn("border-b border-stone-100 last:border-0", r.low && "bg-accent/5")}>
                    <td className="px-5 py-3">
                      <Link to={`/admin/products/${r.product_id}/edit`} className="hover:underline">
                        {r.product_name}
                      </Link>
                    </td>
                    <td className="px-5 py-3 text-stone-500">
                      {r.color_name} / {r.size_name}
                    </td>
                    <td className="px-5 py-3 font-mono text-xs">{r.sku}</td>
                    <td className="px-5 py-3">
                      {editing === r.variant_id ? (
                        <form
                          className="flex items-center gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            save.mutate({ id: r.variant_id, stock: Math.max(0, Number(draft) || 0) });
                          }}
                        >
                          <Input
                            autoFocus
                            type="number"
                            min="0"
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            className="!w-24 !px-2 !py-1.5 text-xs"
                          />
                          <button type="submit" className="text-xs uppercase tracking-widest text-ink underline underline-offset-2">
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditing(null)}
                            className="text-xs uppercase tracking-widest text-stone-400 underline underline-offset-2"
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <button
                          onClick={() => {
                            setEditing(r.variant_id);
                            setDraft(String(r.stock));
                          }}
                          className={cn("font-medium hover:underline", r.stock === 0 ? "text-accent" : "")}
                        >
                          {r.stock}
                        </button>
                      )}
                    </td>
                    <td className="px-5 py-3 font-mono text-xs">
                      {activeCount > 0 ? (
                        <span className="inline-flex items-center gap-1 border border-ink/20 bg-stone-100 px-2 py-0.5 text-ink">
                          <Bell size={10} /> {activeCount} waiting
                        </span>
                      ) : notifiedCount > 0 ? (
                        <span className="text-stone-400">{notifiedCount} notified</span>
                      ) : (
                        <span className="text-stone-300">—</span>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      <span className={cn("text-xs uppercase tracking-widest", r.low ? "text-accent" : "text-stone-400")}>
                        {r.stock === 0 ? "Out" : r.low ? `Low (≤ ${r.threshold})` : "Ok"}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Back-in-Stock Waitlist Visibility */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xs uppercase tracking-widest text-stone-500 flex items-center gap-2">
              <Bell size={13} /> Back-in-Stock Subscriptions
            </h2>
            <p className="mt-1 text-xs text-stone-400 font-mono">
              {waitlistCounts.active} active · {waitlistCounts.notified} notified · {waitlistCounts.cancelled} cancelled
            </p>
          </div>
          <div className="flex gap-1.5">
            {(["active", "notified", "all"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setWaitlistFilter(tab)}
                className={cn(
                  "border px-3 py-1 text-xs uppercase tracking-widest transition-colors",
                  waitlistFilter === tab ? "border-ink bg-ink text-paper" : "border-stone-300 text-stone-500 hover:border-ink"
                )}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto border border-stone-200">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-stone-200 text-left text-xs uppercase tracking-widest text-stone-500">
                <th className="px-5 py-3">Subscriber</th>
                <th className="px-5 py-3">Product / Variant</th>
                <th className="px-5 py-3">SKU</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Requested</th>
                <th className="px-5 py-3">Notified</th>
              </tr>
            </thead>
            <tbody>
              {waitlistQuery.isLoading ? (
                <TableSkeleton rows={3} cols={6} />
              ) : waitlistSubs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-xs text-stone-400">
                    No {waitlistFilter === "all" ? "" : `${waitlistFilter} `}back-in-stock subscriptions found.
                  </td>
                </tr>
              ) : (
                waitlistSubs.map((s) => (
                  <tr key={s.id} className="border-b border-stone-100 last:border-0">
                    <td className="px-5 py-3 font-mono text-xs text-ink">{s.email}</td>
                    <td className="px-5 py-3">
                      <Link to={`/admin/products/${s.product_id}/edit`} className="hover:underline text-ink">
                        {s.product_name}
                      </Link>
                      <span className="block text-xs text-stone-500">
                        {s.color_name} / {s.size_name}
                      </span>
                    </td>
                    <td className="px-5 py-3 font-mono text-xs text-stone-500">{s.sku}</td>
                    <td className="px-5 py-3">
                      <span
                        className={cn(
                          "inline-block border px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider",
                          s.status === "active"
                            ? "border-ink text-ink bg-stone-50"
                            : s.status === "notified"
                              ? "border-stone-300 text-stone-600 bg-stone-100"
                              : "border-stone-200 text-stone-400"
                        )}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="px-5 py-3 font-mono text-xs text-stone-500 whitespace-nowrap">
                      {formatDateTime(s.created_at)}
                    </td>
                    <td className="px-5 py-3 font-mono text-xs text-stone-500 whitespace-nowrap">
                      {s.notified_at ? formatDateTime(s.notified_at) : "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
