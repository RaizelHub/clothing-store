import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ArrowUpDown, Bell, ChevronLeft, ChevronRight, Download, RefreshCw, Search } from "lucide-react";
import {
  exportInventoryCsv,
  getAdminBackInStock,
  getInventoryAnalytics,
  getInventoryPage,
  updateInventory,
  updateStoreSettings,
} from "@/api/admin";
import { getCategories, getColors, getSizes } from "@/api/products";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/fields";
import { Notice } from "@/components/ui/misc";
import { ErrorState, TableSkeleton } from "@/components/ui/StateViews";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { getApiErrorMessage } from "@/lib/errors";
import { formatCount, formatDateTime, formatMoney } from "@/lib/format";
import { STOCK_STATUS_LABELS } from "@/lib/inventory";
import type { BackInStockStatus, Category, StockStatus } from "@/types/api";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 20;

type SortField = "product" | "sku" | "category" | "size" | "color" | "price" | "stock" | "status";

const STATUS_TABS: { value: StockStatus | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "in_stock", label: "In stock" },
  { value: "low_stock", label: "Low stock" },
  { value: "out_of_stock", label: "Out of stock" },
];

function flattenCategories(categories: Category[]): Category[] {
  const out: Category[] = [];
  for (const cat of categories) {
    out.push(cat);
    if (cat.children && cat.children.length > 0) {
      out.push(...flattenCategories(cat.children));
    }
  }
  return out;
}

export function InventoryPage() {
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();

  const urlLow = params.get("low") === "true";
  const urlStatus = (params.get("status") as StockStatus | "all" | null) ?? "all";
  const effectiveStatus: StockStatus | "all" =
    urlStatus !== "all" ? urlStatus : "all";

  const [searchInput, setSearchInput] = useState(params.get("q") ?? "");
  const debouncedSearch = useDebouncedValue(searchInput, 250);
  const [category, setCategory] = useState(params.get("category") ?? "all");
  const [size, setSize] = useState(params.get("size") ?? "all");
  const [color, setColor] = useState(params.get("color") ?? "all");
  const [sort, setSort] = useState(params.get("sort") ?? "stock_asc");
  const [page, setPage] = useState(Math.max(1, Number(params.get("page") ?? 1) || 1));

  const [editing, setEditing] = useState<number | null>(null);
  const [draftStock, setDraftStock] = useState("");
  const [thresholdDraft, setThresholdDraft] = useState<string>("");
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const [waitlistFilter, setWaitlistFilter] = useState<BackInStockStatus | "all">("active");

  // Lookup data for filter dropdowns
  const categoriesQuery = useQuery({ queryKey: ["catalog", "categories"], queryFn: getCategories, staleTime: 5 * 60 * 1000 });
  const colorsQuery = useQuery({ queryKey: ["catalog", "colors"], queryFn: getColors, staleTime: 5 * 60 * 1000 });
  const sizesQuery = useQuery({ queryKey: ["catalog", "sizes"], queryFn: getSizes, staleTime: 5 * 60 * 1000 });
  const flatCategories = useMemo(() => flattenCategories(categoriesQuery.data ?? []), [categoriesQuery.data]);

  const analyticsQuery = useQuery({
    queryKey: ["admin", "inventory", "analytics"],
    queryFn: () => getInventoryAnalytics(),
  });

  const activeThreshold = analyticsQuery.data?.low_stock_threshold ?? 10;
  useEffect(() => {
    if (analyticsQuery.data) {
      setThresholdDraft(String(analyticsQuery.data.low_stock_threshold));
    }
  }, [analyticsQuery.data]);

  const queryParams = useMemo(
    () => ({
      q: debouncedSearch.trim() || undefined,
      status: effectiveStatus !== "all" ? effectiveStatus : undefined,
      low: effectiveStatus === "all" && urlLow ? true : undefined,
      category: category !== "all" ? category : undefined,
      color: color !== "all" ? color : undefined,
      size: size !== "all" ? size : undefined,
      sort,
      page,
      page_size: PAGE_SIZE,
    }),
    [debouncedSearch, effectiveStatus, urlLow, category, color, size, sort, page]
  );

  const inventoryQuery = useQuery({
    queryKey: ["admin", "inventory", "list", queryParams],
    queryFn: () => getInventoryPage(queryParams),
  });

  const waitlistQuery = useQuery({
    queryKey: ["admin", "back-in-stock", waitlistFilter],
    queryFn: () => getAdminBackInStock({ status: waitlistFilter }),
  });

  const saveStock = useMutation({
    mutationFn: ({ id, stock }: { id: number; stock: number }) => updateInventory(id, stock),
    onSuccess: (res) => {
      setEditing(null);
      if (res.notified_count && res.notified_count > 0) {
        setNotice({
          tone: "success",
          text: `Stock updated to ${res.stock}. Back-in-stock notifications sent to ${res.notified_count} subscriber${res.notified_count === 1 ? "" : "s"}.`,
        });
      } else {
        setNotice({ tone: "success", text: `Stock updated to ${res.stock}.` });
      }
      queryClient.invalidateQueries({ queryKey: ["admin", "inventory"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "stats"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "back-in-stock"] });
    },
    onError: (err) => setNotice({ tone: "error", text: getApiErrorMessage(err) }),
  });

  const saveThreshold = useMutation({
    mutationFn: (value: number) => updateStoreSettings({ low_stock_threshold: value }),
    onSuccess: (s) => {
      setThresholdDraft(String(s.low_stock_threshold));
      setNotice({
        tone: "success",
        text: `Low-stock threshold updated to ${s.low_stock_threshold} unit${s.low_stock_threshold === 1 ? "" : "s"}.`,
      });
      queryClient.invalidateQueries({ queryKey: ["admin", "inventory"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "stats"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "settings"] });
    },
    onError: (err) => setNotice({ tone: "error", text: getApiErrorMessage(err) }),
  });

  function updateStatusFilter(next: StockStatus | "all") {
    const nextParams = new URLSearchParams(params);
    nextParams.delete("low");
    if (next === "all") {
      nextParams.delete("status");
    } else {
      nextParams.set("status", next);
    }
    nextParams.delete("page");
    setPage(1);
    setParams(nextParams, { replace: true });
  }

  function resetFilters() {
    setSearchInput("");
    setCategory("all");
    setSize("all");
    setColor("all");
    setSort("stock_asc");
    setPage(1);
    setParams({}, { replace: true });
  }

  function toggleSort(field: SortField) {
    const asc = `${field}_asc`;
    const desc = `${field}_desc`;
    setSort((prev) => (prev === asc ? desc : asc));
    setPage(1);
  }

  function renderSortIcon(field: SortField) {
    if (sort === `${field}_asc`) return <ArrowUp size={12} aria-hidden="true" className="text-ink" />;
    if (sort === `${field}_desc`) return <ArrowDown size={12} aria-hidden="true" className="text-ink" />;
    return <ArrowUpDown size={11} aria-hidden="true" className="text-stone-300" />;
  }

  function getAriaSort(field: SortField): "ascending" | "descending" | "none" {
    if (sort === `${field}_asc`) return "ascending";
    if (sort === `${field}_desc`) return "descending";
    return "none";
  }

  async function handleExportCsv() {
    setIsExporting(true);
    setNotice(null);
    try {
      const { blob, filename } = await exportInventoryCsv({
        q: queryParams.q,
        status: queryParams.status,
        low: queryParams.low,
        category: queryParams.category,
        color: queryParams.color,
        size: queryParams.size,
        sort: queryParams.sort,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice({ tone: "success", text: `Exported inventory report (${filename}).` });
    } catch (err) {
      setNotice({ tone: "error", text: getApiErrorMessage(err) });
    } finally {
      setIsExporting(false);
    }
  }

  const hasActiveFilters =
    Boolean(debouncedSearch.trim()) ||
    effectiveStatus !== "all" ||
    urlLow ||
    category !== "all" ||
    size !== "all" ||
    color !== "all";

  const analytics = analyticsQuery.data;
  const currency = analytics?.currency ?? inventoryQuery.data?.currency ?? "PHP";
  const rows = inventoryQuery.data?.results ?? [];
  const totalCount = inventoryQuery.data?.count ?? 0;
  const currentPage = inventoryQuery.data?.page ?? page;
  const numPages = inventoryQuery.data?.num_pages ?? 1;
  const startIdx = totalCount === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const endIdx = Math.min(totalCount, currentPage * PAGE_SIZE);

  const waitlistCounts = waitlistQuery.data?.counts ?? { active: 0, notified: 0, cancelled: 0 };
  const waitlistSubs = waitlistQuery.data?.subscriptions ?? [];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-stone-200 pb-4">
        <div>
          <h1 className="font-display text-3xl text-ink">Inventory</h1>
          <p className="mt-1 text-xs text-stone-500">
            Variant-level stock monitoring, valuation, and CSV reporting · Currency: {currency}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              analyticsQuery.refetch();
              inventoryQuery.refetch();
            }}
            disabled={inventoryQuery.isFetching || analyticsQuery.isFetching}
            className="inline-flex items-center gap-1.5 border border-stone-300 bg-paper px-3 py-2 text-xs uppercase tracking-widest text-ink hover:border-ink disabled:opacity-50 transition-colors"
          >
            <RefreshCw size={12} className={cn((inventoryQuery.isFetching || analyticsQuery.isFetching) && "animate-spin")} />
            Refresh
          </button>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleExportCsv}
            loading={isExporting}
            className="gap-1.5"
          >
            <Download size={12} />
            Export CSV
          </Button>
        </div>
      </header>

      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}

      {/* Compact Inventory Analytics */}
      <section aria-label="Inventory analytics">
        {analyticsQuery.isError ? (
          <ErrorState
            title="Analytics unavailable"
            message="Unable to calculate inventory metrics right now."
            onRetry={() => analyticsQuery.refetch()}
            isRetrying={analyticsQuery.isFetching}
            compact
          />
        ) : analyticsQuery.isLoading || !analytics ? (
          <div className="grid gap-3 grid-cols-2 md:grid-cols-3 lg:grid-cols-5" aria-busy="true">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="border border-stone-200 px-4 py-3.5 space-y-2">
                <div className="h-2.5 w-20 animate-pulse bg-stone-200" />
                <div className="h-6 w-16 animate-pulse bg-stone-200" />
                <div className="h-2.5 w-24 animate-pulse bg-stone-200/70" />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid gap-3 grid-cols-2 md:grid-cols-3 lg:grid-cols-5">
            <MetricCell
              label="Products"
              value={formatCount(analytics.total_products)}
              hint={`${formatCount(analytics.total_variants)} variants tracked`}
            />
            <MetricCell
              label="Available Stock"
              value={formatCount(analytics.total_available_stock)}
              hint={`${formatCount(analytics.in_stock_variants_count)} SKUs > ${analytics.low_stock_threshold}`}
            />
            <MetricCell
              label="Low Stock"
              value={formatCount(analytics.low_stock_variants_count)}
              hint={
                analytics.low_stock_threshold > 0
                  ? `1–${analytics.low_stock_threshold} units · ${formatCount(analytics.low_stock_products_count)} products`
                  : "Threshold set to 0"
              }
              accent={analytics.low_stock_variants_count > 0}
              active={effectiveStatus === "low_stock"}
              onClick={() => updateStatusFilter(effectiveStatus === "low_stock" ? "all" : "low_stock")}
            />
            <MetricCell
              label="Out of Stock"
              value={formatCount(analytics.out_of_stock_variants_count)}
              hint={`0 units · ${formatCount(analytics.out_of_stock_products_count)} products empty`}
              accent={analytics.out_of_stock_variants_count > 0}
              active={effectiveStatus === "out_of_stock"}
              onClick={() => updateStatusFilter(effectiveStatus === "out_of_stock" ? "all" : "out_of_stock")}
            />
            <MetricCell
              label="Est. Value"
              value={formatMoney(analytics.estimated_inventory_value, analytics.currency)}
              hint="Retail value of stock on hand"
            />
          </div>
        )}
      </section>

      {/* Filters & Threshold Control */}
      <section aria-label="Inventory filters" className="space-y-3 border border-stone-200 bg-paper p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by stock status">
            {STATUS_TABS.map((tab) => {
              const active = effectiveStatus === tab.value && !(tab.value === "all" && urlLow);
              return (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => updateStatusFilter(tab.value)}
                  className={cn(
                    "border px-2.5 py-1 text-[11px] uppercase tracking-widest transition-colors",
                    active
                      ? "border-ink bg-ink text-paper"
                      : "border-stone-300 text-stone-600 hover:border-ink hover:text-ink"
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
            {urlLow && effectiveStatus === "all" && (
              <span className="border border-accent bg-accent/10 px-2.5 py-1 text-[11px] uppercase tracking-widest text-accent">
                Alerts (Low &amp; Out)
              </span>
            )}
          </div>

          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = Number(thresholdDraft);
              if (!Number.isInteger(parsed) || parsed < 0) {
                setNotice({ tone: "error", text: "Threshold must be a non-negative whole number." });
                return;
              }
              saveThreshold.mutate(parsed);
            }}
          >
            <label htmlFor="low-stock-threshold-input" className="text-[11px] uppercase tracking-widest text-stone-500 whitespace-nowrap">
              Low-stock ≤
            </label>
            <Input
              id="low-stock-threshold-input"
              type="number"
              min="0"
              step="1"
              value={thresholdDraft}
              onChange={(e) => setThresholdDraft(e.target.value)}
              className="!w-16 !px-2 !py-1 text-xs font-mono"
            />
            <button
              type="submit"
              disabled={saveThreshold.isPending || thresholdDraft === String(activeThreshold)}
              className="border border-stone-300 px-2.5 py-1 text-[11px] uppercase tracking-widest text-ink hover:border-ink disabled:opacity-40 transition-colors"
            >
              {saveThreshold.isPending ? "…" : "Apply"}
            </button>
          </form>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative lg:col-span-2">
            <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" aria-hidden="true" />
            <Input
              aria-label="Search inventory by product, SKU, category, color, or size"
              placeholder="Search product, SKU, category, color…"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                setPage(1);
              }}
              className="!pl-8 !py-1.5 text-xs"
            />
          </div>

          <select
            aria-label="Filter by category"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setPage(1);
            }}
            className="border border-stone-300 bg-paper px-2.5 py-1.5 text-xs text-ink focus:border-ink focus:outline-none"
          >
            <option value="all">All categories</option>
            {flatCategories.map((c) => (
              <option key={c.id} value={c.slug}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by size"
            value={size}
            onChange={(e) => {
              setSize(e.target.value);
              setPage(1);
            }}
            className="border border-stone-300 bg-paper px-2.5 py-1.5 text-xs text-ink focus:border-ink focus:outline-none"
          >
            <option value="all">All sizes</option>
            {(sizesQuery.data ?? []).map((s) => (
              <option key={s.id} value={String(s.id)}>
                {s.name}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2">
            <select
              aria-label="Filter by color"
              value={color}
              onChange={(e) => {
                setColor(e.target.value);
                setPage(1);
              }}
              className="flex-1 min-w-0 border border-stone-300 bg-paper px-2.5 py-1.5 text-xs text-ink focus:border-ink focus:outline-none"
            >
              <option value="all">All colors</option>
              {(colorsQuery.data ?? []).map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name}
                </option>
              ))}
            </select>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="shrink-0 text-[11px] uppercase tracking-widest text-stone-500 underline underline-offset-2 hover:text-ink"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Inventory Table */}
      <div className="overflow-x-auto border border-stone-200">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-stone-200 bg-stone-50/60 text-left text-[11px] uppercase tracking-widest text-stone-500">
              <th className="px-4 py-2.5" aria-sort={getAriaSort("product")}>
                <button type="button" onClick={() => toggleSort("product")} className="inline-flex items-center gap-1 hover:text-ink">
                  Product {renderSortIcon("product")}
                </button>
              </th>
              <th className="px-4 py-2.5" aria-sort={getAriaSort("sku")}>
                <button type="button" onClick={() => toggleSort("sku")} className="inline-flex items-center gap-1 hover:text-ink">
                  SKU {renderSortIcon("sku")}
                </button>
              </th>
              <th className="px-4 py-2.5" aria-sort={getAriaSort("category")}>
                <button type="button" onClick={() => toggleSort("category")} className="inline-flex items-center gap-1 hover:text-ink">
                  Category {renderSortIcon("category")}
                </button>
              </th>
              <th className="px-4 py-2.5" aria-sort={getAriaSort("size")}>
                <button type="button" onClick={() => toggleSort("size")} className="inline-flex items-center gap-1 hover:text-ink">
                  Size {renderSortIcon("size")}
                </button>
              </th>
              <th className="px-4 py-2.5" aria-sort={getAriaSort("color")}>
                <button type="button" onClick={() => toggleSort("color")} className="inline-flex items-center gap-1 hover:text-ink">
                  Color {renderSortIcon("color")}
                </button>
              </th>
              <th className="px-4 py-2.5 text-right" aria-sort={getAriaSort("price")}>
                <button type="button" onClick={() => toggleSort("price")} className="inline-flex items-center gap-1 hover:text-ink">
                  Price {renderSortIcon("price")}
                </button>
              </th>
              <th className="px-4 py-2.5 text-right" aria-sort={getAriaSort("stock")}>
                <button type="button" onClick={() => toggleSort("stock")} className="inline-flex items-center gap-1 hover:text-ink">
                  Qty {renderSortIcon("stock")}
                </button>
              </th>
              <th className="px-4 py-2.5" aria-sort={getAriaSort("status")}>
                <button type="button" onClick={() => toggleSort("status")} className="inline-flex items-center gap-1 hover:text-ink">
                  Status {renderSortIcon("status")}
                </button>
              </th>
              <th className="px-4 py-2.5">Waitlist</th>
            </tr>
          </thead>
          <tbody>
            {inventoryQuery.isError ? (
              <tr>
                <td colSpan={9} className="p-6">
                  <ErrorState
                    title="Inventory sync failed"
                    message="Unable to load SKU inventory quantities."
                    onRetry={() => inventoryQuery.refetch()}
                    isRetrying={inventoryQuery.isFetching}
                    compact
                  />
                </td>
              </tr>
            ) : inventoryQuery.isLoading ? (
              <TableSkeleton rows={8} cols={9} />
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-5 py-12 text-center text-stone-400">
                  <p className="text-sm font-medium text-stone-700">
                    {hasActiveFilters ? "No matching variants found" : "No inventory recorded"}
                  </p>
                  <p className="mt-1 text-xs text-stone-400">
                    {hasActiveFilters
                      ? "Try adjusting your search query, status tab, or category/size/color filters."
                      : "Register product variants to track quantities and valuation."}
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
              rows.map((r) => {
                const activeCount = r.active_waitlist_count ?? 0;
                const notifiedCount = r.notified_waitlist_count ?? 0;
                return (
                  <tr
                    key={r.variant_id}
                    className={cn(
                      "border-b border-stone-100 last:border-0 hover:bg-stone-50/70 transition-colors",
                      r.status === "out_of_stock" && "bg-accent/5"
                    )}
                  >
                    <td className="px-4 py-2.5 font-medium text-ink">
                      <Link to={`/admin/products/${r.product_id}/edit`} className="hover:underline">
                        {r.product_name}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-stone-600 whitespace-nowrap">{r.sku}</td>
                    <td className="px-4 py-2.5 text-xs text-stone-600 whitespace-nowrap">{r.category_name}</td>
                    <td className="px-4 py-2.5 text-xs font-mono text-stone-600 whitespace-nowrap">{r.size_name}</td>
                    <td className="px-4 py-2.5 text-xs text-stone-600 whitespace-nowrap">{r.color_name}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs text-ink whitespace-nowrap">
                      {formatMoney(r.price, currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {editing === r.variant_id ? (
                        <form
                          className="inline-flex items-center justify-end gap-1.5"
                          onSubmit={(e) => {
                            e.preventDefault();
                            saveStock.mutate({ id: r.variant_id, stock: Math.max(0, Number(draftStock) || 0) });
                          }}
                        >
                          <Input
                            autoFocus
                            aria-label={`Quantity for ${r.sku}`}
                            type="number"
                            min="0"
                            value={draftStock}
                            onChange={(e) => setDraftStock(e.target.value)}
                            className="!w-16 !px-1.5 !py-1 text-right text-xs font-mono"
                          />
                          <button type="submit" className="text-[11px] uppercase tracking-wider text-ink underline underline-offset-2">
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditing(null)}
                            className="text-[11px] uppercase tracking-wider text-stone-400 underline underline-offset-2"
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(r.variant_id);
                            setDraftStock(String(r.stock));
                          }}
                          title="Click to update quantity"
                          className={cn(
                            "font-mono text-xs font-medium underline-offset-2 hover:underline",
                            r.status === "out_of_stock"
                              ? "text-accent"
                              : r.status === "low_stock"
                                ? "text-amber-800"
                                : "text-ink"
                          )}
                        >
                          {formatCount(r.stock)}
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <StockStatusLabel status={r.status} />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">
                      {activeCount > 0 ? (
                        <span className="inline-flex items-center gap-1 border border-stone-300 bg-stone-50 px-1.5 py-0.5 text-[10px] text-ink">
                          <Bell size={9} aria-hidden="true" /> {activeCount}
                        </span>
                      ) : notifiedCount > 0 ? (
                        <span className="text-[11px] text-stone-400">{notifiedCount} sent</span>
                      ) : (
                        <span className="text-stone-300">—</span>
                      )}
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
            Showing {formatCount(startIdx)}–{formatCount(endIdx)} of {formatCount(totalCount)} variants
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={currentPage <= 1 || inventoryQuery.isFetching}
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
              disabled={currentPage >= numPages || inventoryQuery.isFetching}
              className="inline-flex items-center gap-1 border border-stone-300 px-2.5 py-1 uppercase tracking-widest text-ink hover:border-ink disabled:opacity-40"
            >
              Next <ChevronRight size={12} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Back-in-Stock Waitlist Visibility */}
      <section className="space-y-4 pt-4 border-t border-stone-200">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xs uppercase tracking-widest text-stone-500 flex items-center gap-2">
              <Bell size={13} aria-hidden="true" /> Back-in-Stock Subscriptions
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
              <tr className="border-b border-stone-200 text-left text-[11px] uppercase tracking-widest text-stone-500">
                <th className="px-4 py-2.5">Subscriber</th>
                <th className="px-4 py-2.5">Product / Variant</th>
                <th className="px-4 py-2.5">SKU</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Requested</th>
                <th className="px-4 py-2.5">Notified</th>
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
                    <td className="px-4 py-2.5 font-mono text-xs text-ink">{s.email}</td>
                    <td className="px-4 py-2.5">
                      <Link to={`/admin/products/${s.product_id}/edit`} className="hover:underline text-ink">
                        {s.product_name}
                      </Link>
                      <span className="block text-xs text-stone-500">
                        {s.color_name} / {s.size_name}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-stone-500">{s.sku}</td>
                    <td className="px-4 py-2.5">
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
                    <td className="px-4 py-2.5 font-mono text-xs text-stone-500 whitespace-nowrap">
                      {formatDateTime(s.created_at)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-stone-500 whitespace-nowrap">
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

function MetricCell({
  label,
  value,
  hint,
  accent = false,
  active = false,
  onClick,
}: {
  label: string;
  value: string;
  hint: string;
  accent?: boolean;
  active?: boolean;
  onClick?: () => void;
}) {
  const cls = cn(
    "w-full border px-4 py-3 text-left transition-colors",
    active
      ? "border-ink bg-stone-50"
      : accent
        ? "border-accent/40 bg-accent/5"
        : "border-stone-200 bg-paper",
    onClick && "hover:border-ink cursor-pointer"
  );

  const content = (
    <>
      <p className="text-[11px] uppercase tracking-widest text-stone-500">{label}</p>
      <p className={cn("mt-1 font-display text-2xl leading-tight", accent ? "text-accent" : "text-ink")}>{value}</p>
      <p className="mt-1 text-[11px] text-stone-500 leading-snug">{hint}</p>
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-pressed={active} className={cls}>
        {content}
      </button>
    );
  }
  return <div className={cls}>{content}</div>;
}

function StockStatusLabel({ status }: { status: StockStatus }) {
  const label = STOCK_STATUS_LABELS[status] ?? status;
  if (status === "out_of_stock") {
    return (
      <span className="inline-block border border-accent/60 bg-accent/10 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-accent">
        {label}
      </span>
    );
  }
  if (status === "low_stock") {
    return (
      <span className="inline-block border border-amber-700/30 bg-amber-50 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-amber-800">
        {label}
      </span>
    );
  }
  return (
    <span className="inline-block border border-stone-200 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-stone-600">
      {label}
    </span>
  );
}
