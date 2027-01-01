import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronLeft, ChevronRight, RefreshCw, Search } from "lucide-react";
import { listAdminProducts, listInventoryMovements } from "@/api/admin";
import { Input } from "@/components/ui/fields";
import { ErrorState, TableSkeleton } from "@/components/ui/StateViews";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { formatCount, formatDateTime } from "@/lib/format";
import { MOVEMENT_TYPE_LABELS, MOVEMENT_TYPE_OPTIONS } from "@/lib/inventory";
import type { InventoryMovementType } from "@/types/api";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 20;

export function InventoryHistoryPage() {
  const [searchInput, setSearchInput] = useState("");
  const debouncedSearch = useDebouncedValue(searchInput, 250);
  const [productFilter, setProductFilter] = useState("all");
  const [movementType, setMovementType] = useState<InventoryMovementType | "all">("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);

  const productsQuery = useQuery({
    queryKey: ["admin", "products", "filter-list"],
    queryFn: () => listAdminProducts(),
    staleTime: 5 * 60 * 1000,
  });

  const queryParams = useMemo(
    () => ({
      q: debouncedSearch.trim() || undefined,
      product: productFilter !== "all" ? productFilter : undefined,
      movement_type: movementType !== "all" ? movementType : undefined,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      page,
      page_size: PAGE_SIZE,
    }),
    [debouncedSearch, productFilter, movementType, dateFrom, dateTo, page]
  );

  const movementsQuery = useQuery({
    queryKey: ["admin", "inventory", "movements", queryParams],
    queryFn: () => listInventoryMovements(queryParams),
  });

  const hasActiveFilters =
    Boolean(debouncedSearch.trim()) ||
    productFilter !== "all" ||
    movementType !== "all" ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  function resetFilters() {
    setSearchInput("");
    setProductFilter("all");
    setMovementType("all");
    setDateFrom("");
    setDateTo("");
    setPage(1);
  }

  const rows = movementsQuery.data?.results ?? [];
  const totalCount = movementsQuery.data?.count ?? 0;
  const currentPage = movementsQuery.data?.page ?? page;
  const numPages = movementsQuery.data?.num_pages ?? 1;
  const startIdx = totalCount === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const endIdx = Math.min(totalCount, currentPage * PAGE_SIZE);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-stone-200 pb-4">
        <div>
          <Link
            to="/admin/inventory"
            className="mb-1.5 inline-flex items-center gap-1 text-[11px] uppercase tracking-widest text-stone-500 hover:text-ink"
          >
            <ArrowLeft size={12} aria-hidden="true" /> Inventory
          </Link>
          <h1 className="font-display text-3xl text-ink">Inventory Movement History</h1>
          <p className="mt-1 text-xs text-stone-500">
            Immutable audit trail of stock changes from purchases, cancellations, restocking, and manual adjustments.
          </p>
        </div>
        <button
          type="button"
          onClick={() => movementsQuery.refetch()}
          disabled={movementsQuery.isFetching}
          className="inline-flex items-center gap-1.5 border border-stone-300 bg-paper px-3 py-2 text-xs uppercase tracking-widest text-ink hover:border-ink disabled:opacity-50 transition-colors"
        >
          <RefreshCw size={12} className={cn(movementsQuery.isFetching && "animate-spin")} />
          Refresh
        </button>
      </header>

      {/* Filters */}
      <section aria-label="Filter inventory movements" className="space-y-3 border border-stone-200 bg-paper p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Movement type">
            {([{ value: "all", label: "All" }, ...MOVEMENT_TYPE_OPTIONS] as const).map((tab) => (
              <button
                key={tab.value}
                type="button"
                onClick={() => {
                  setMovementType(tab.value);
                  setPage(1);
                }}
                className={cn(
                  "border px-2.5 py-1 text-[11px] uppercase tracking-widest transition-colors",
                  movementType === tab.value
                    ? "border-ink bg-ink text-paper"
                    : "border-stone-300 text-stone-600 hover:border-ink hover:text-ink"
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-[11px] uppercase tracking-widest text-stone-500 underline underline-offset-2 hover:text-ink"
            >
              Reset
            </button>
          )}
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative">
            <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" aria-hidden="true" />
            <Input
              aria-label="Search SKU, product, order number, note, or user"
              placeholder="Search SKU, order, note, user…"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                setPage(1);
              }}
              className="!pl-8 !py-1.5 text-xs"
            />
          </div>

          <select
            aria-label="Filter by product"
            value={productFilter}
            onChange={(e) => {
              setProductFilter(e.target.value);
              setPage(1);
            }}
            className="border border-stone-300 bg-paper px-2.5 py-1.5 text-xs text-ink focus:border-ink focus:outline-none"
          >
            <option value="all">All products</option>
            {(productsQuery.data ?? []).map((p) => (
              <option key={p.id} value={String(p.id)}>
                {p.name}
              </option>
            ))}
          </select>

          <Input
            type="date"
            aria-label="From date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            className="!py-1.5 text-xs font-mono"
          />

          <Input
            type="date"
            aria-label="To date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
            className="!py-1.5 text-xs font-mono"
          />
        </div>
      </section>

      {/* Movements Table */}
      <div className="overflow-x-auto border border-stone-200">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-stone-200 bg-stone-50/60 text-left text-[11px] uppercase tracking-widest text-stone-500">
              <th className="px-4 py-2.5">Timestamp</th>
              <th className="px-4 py-2.5">Product / Variant</th>
              <th className="px-4 py-2.5">SKU</th>
              <th className="px-4 py-2.5">Movement</th>
              <th className="px-4 py-2.5 text-right">Change</th>
              <th className="px-4 py-2.5">Reference / Note</th>
              <th className="px-4 py-2.5">Responsible User</th>
            </tr>
          </thead>
          <tbody>
            {movementsQuery.isError ? (
              <tr>
                <td colSpan={7} className="p-6">
                  <ErrorState
                    title="Movement history unavailable"
                    message="Unable to load inventory movement records."
                    onRetry={() => movementsQuery.refetch()}
                    isRetrying={movementsQuery.isFetching}
                    compact
                  />
                </td>
              </tr>
            ) : movementsQuery.isLoading ? (
              <TableSkeleton rows={8} cols={7} />
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-5 py-12 text-center text-stone-400">
                  <p className="text-sm font-medium text-stone-700">
                    {hasActiveFilters ? "No matching movements found" : "No inventory movements recorded yet"}
                  </p>
                  <p className="mt-1 text-xs text-stone-400">
                    {hasActiveFilters
                      ? "Try adjusting the product, movement type, search term, or date range."
                      : "Stock changes from orders, cancellations, restocks, and adjustments will appear here."}
                  </p>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="mt-3 text-xs uppercase tracking-widest text-ink underline underline-offset-4"
                    >
                      Clear all filters
                    </button>
                  )}
                </td>
              </tr>
            ) : (
              rows.map((m) => {
                const mvType = m.movement_type ?? "adjustment";
                const mvLabel = m.movement_type_label ?? MOVEMENT_TYPE_LABELS[mvType] ?? mvType;
                return (
                  <tr key={m.id} className="border-b border-stone-100 last:border-0 hover:bg-stone-50/70 transition-colors">
                    <td className="px-4 py-2.5 font-mono text-xs text-stone-500 whitespace-nowrap">
                      {formatDateTime(m.created_at)}
                    </td>
                    <td className="px-4 py-2.5">
                      <Link to={`/admin/products/${m.product_id}/edit`} className="font-medium text-ink hover:underline">
                        {m.product_name}
                      </Link>
                      <span className="block text-xs text-stone-500">
                        {m.color_name} / {m.size_name}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-stone-600 whitespace-nowrap">{m.sku}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span className="inline-block border border-stone-200 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-stone-700">
                        {mvLabel}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs whitespace-nowrap">
                      <span className="text-stone-500">{m.previous_quantity}</span>
                      <span className="mx-1 text-stone-400">→</span>
                      <span className="font-medium text-ink">{m.new_quantity}</span>
                      <span
                        className={cn(
                          "ml-1.5",
                          m.delta > 0 ? "text-stone-700" : m.delta < 0 ? "text-accent" : "text-stone-400"
                        )}
                      >
                        ({m.delta > 0 ? `+${m.delta}` : m.delta})
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      {m.order_number ? (
                        <Link
                          to={`/admin/orders/${m.order_number}`}
                          className="font-mono font-medium text-ink hover:underline"
                        >
                          {m.order_number}
                        </Link>
                      ) : (
                        <span className="font-medium text-stone-700">{m.reason_label}</span>
                      )}
                      {m.note && <span className="block text-stone-500">{m.note}</span>}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-stone-600 whitespace-nowrap">
                      {m.adjusted_by_name || m.adjusted_by_email || "System"}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-stone-500">
          <p className="font-mono">
            Showing {formatCount(startIdx)}–{formatCount(endIdx)} of {formatCount(totalCount)} movements
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={currentPage <= 1 || movementsQuery.isFetching}
              className="inline-flex items-center gap-1 border border-stone-300 px-2.5 py-1 uppercase tracking-widest text-ink hover:border-ink disabled:opacity-40"
            >
              <ChevronLeft size={12} aria-hidden="true" /> Prev
            </button>
            <span className="font-mono px-1">
              {currentPage} / {numPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(numPages, p + 1))}
              disabled={currentPage >= numPages || movementsQuery.isFetching}
              className="inline-flex items-center gap-1 border border-stone-300 px-2.5 py-1 uppercase tracking-widest text-ink hover:border-ink disabled:opacity-40"
            >
              Next <ChevronRight size={12} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
