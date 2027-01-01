import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ArrowUpDown, Bell, ChevronLeft, ChevronRight, Download, History, RefreshCw, Search } from "lucide-react";
import {
  exportInventoryCsv,
  getAdminBackInStock,
  getInventoryAnalytics,
  getInventoryPage,
  listInventoryAdjustments,
  updateInventory,
  updateStoreSettings,
  type InventoryRow,
} from "@/api/admin";
import { getCategories, getColors, getSizes } from "@/api/products";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/fields";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/misc";
import { ErrorState, TableSkeleton } from "@/components/ui/StateViews";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { getApiErrorMessage } from "@/lib/errors";
import { formatCount, formatDateTime, formatMoney } from "@/lib/format";
import { ADJUSTMENT_REASON_OPTIONS, STOCK_STATUS_LABELS } from "@/lib/inventory";
import type { BackInStockStatus, Category, InventoryAdjustmentReason, StockStatus } from "@/types/api";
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

  const [adjustingRow, setAdjustingRow] = useState<InventoryRow | null>(null);
  const [draftStock, setDraftStock] = useState("");
  const [draftVariantThreshold, setDraftVariantThreshold] = useState("");
  const [draftReason, setDraftReason] = useState<InventoryAdjustmentReason>("correction");
  const [draftNote, setDraftNote] = useState("");
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const [adjustmentReasonFilter, setAdjustmentReasonFilter] = useState<InventoryAdjustmentReason | "all">("all");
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

  const adjustmentsQuery = useQuery({
    queryKey: ["admin", "inventory", "adjustments", adjustmentReasonFilter],
    queryFn: () => listInventoryAdjustments({ reason: adjustmentReasonFilter, limit: 50 }),
  });

  const saveStock = useMutation({
    mutationFn: (payload: {
      id: number;
      stock: number;
      low_stock_threshold: number | null;
      expected_stock: number;
      reason: InventoryAdjustmentReason;
      note: string;
    }) =>
      updateInventory(payload.id, {
        stock: payload.stock,
        low_stock_threshold: payload.low_stock_threshold,
        expected_stock: payload.expected_stock,
        reason: payload.reason,
        note: payload.note,
      }),
    onSuccess: (res) => {
      setAdjustingRow(null);
      setAdjustError(null);
      if (res.notified_count && res.notified_count > 0) {
        setNotice({
          tone: "success",
          text: `Stock updated to ${res.stock}. Back-in-stock notifications sent to ${res.notified_count} subscriber${res.notified_count === 1 ? "" : "s"}.`,
        });
      } else if (res.adjustment) {
        setNotice({
          tone: "success",
          text: `Stock adjusted from ${res.adjustment.previous_quantity} to ${res.stock} (${res.adjustment.reason_label}).`,
        });
      } else {
        setNotice({
          tone: "success",
          text: `Variant threshold saved (${res.low_stock_threshold !== null && res.low_stock_threshold !== undefined ? `custom ≤ ${res.low_stock_threshold}` : `default ≤ ${res.threshold ?? activeThreshold}`}).`,
        });
      }
      queryClient.invalidateQueries({ queryKey: ["admin", "inventory"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "stats"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "back-in-stock"] });
    },
    onError: (err) => {
      setAdjustError(getApiErrorMessage(err));
      queryClient.invalidateQueries({ queryKey: ["admin", "inventory"] });
    },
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
          <Link
            to="/admin/inventory/history"
            className="inline-flex items-center gap-1.5 border border-stone-300 bg-paper px-3 py-2 text-xs uppercase tracking-widest text-ink hover:border-ink transition-colors"
          >
            <History size={12} aria-hidden="true" />
            History
          </Link>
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
                      <button
                        type="button"
                        onClick={() => {
                          setAdjustingRow(r);
                          setDraftStock(String(r.stock));
                          setDraftVariantThreshold(
                            r.low_stock_threshold !== null && r.low_stock_threshold !== undefined
                              ? String(r.low_stock_threshold)
                              : ""
                          );
                          setDraftReason(r.stock === 0 ? "restock" : "correction");
                          setDraftNote("");
                          setAdjustError(null);
                        }}
                        title="Adjust stock quantity with audit reason"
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
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <StockStatusLabel status={r.status} />
                        {r.low_stock_threshold !== null && r.low_stock_threshold !== undefined && (
                          <span
                            className="font-mono text-[10px] text-stone-400"
                            title={`Custom low-stock threshold: ≤ ${r.low_stock_threshold}`}
                          >
                            ≤{r.low_stock_threshold}
                          </span>
                        )}
                      </div>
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

      {/* Inventory Adjustment Audit Log */}
      <section className="space-y-4 pt-4 border-t border-stone-200" aria-label="Inventory adjustment history">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xs uppercase tracking-widest text-stone-500 flex items-center gap-2">
              <History size={13} aria-hidden="true" /> Recent Inventory Adjustments
            </h2>
            <p className="mt-1 text-xs text-stone-400">
              Immutable audit log of administrator stock updates with previous quantity, new quantity, and reason.
            </p>
          </div>
          <select
            aria-label="Filter adjustments by reason"
            value={adjustmentReasonFilter}
            onChange={(e) => setAdjustmentReasonFilter(e.target.value as InventoryAdjustmentReason | "all")}
            className="border border-stone-300 bg-paper px-2.5 py-1 text-xs text-ink focus:border-ink focus:outline-none"
          >
            <option value="all">All reasons</option>
            {ADJUSTMENT_REASON_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto border border-stone-200">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-stone-200 text-left text-[11px] uppercase tracking-widest text-stone-500">
                <th className="px-4 py-2.5">Timestamp</th>
                <th className="px-4 py-2.5">Product / Variant</th>
                <th className="px-4 py-2.5">SKU</th>
                <th className="px-4 py-2.5 text-right">Change</th>
                <th className="px-4 py-2.5">Reason / Note</th>
                <th className="px-4 py-2.5">Administrator</th>
              </tr>
            </thead>
            <tbody>
              {adjustmentsQuery.isError ? (
                <tr>
                  <td colSpan={6} className="p-6">
                    <ErrorState
                      title="Adjustment log unavailable"
                      message="Unable to load recent inventory adjustments."
                      onRetry={() => adjustmentsQuery.refetch()}
                      isRetrying={adjustmentsQuery.isFetching}
                      compact
                    />
                  </td>
                </tr>
              ) : adjustmentsQuery.isLoading ? (
                <TableSkeleton rows={3} cols={6} />
              ) : (adjustmentsQuery.data ?? []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-xs text-stone-400">
                    No inventory adjustments recorded yet. Click any quantity above to adjust stock and record a reason.
                  </td>
                </tr>
              ) : (
                (adjustmentsQuery.data ?? []).map((adj) => (
                  <tr key={adj.id} className="border-b border-stone-100 last:border-0">
                    <td className="px-4 py-2.5 font-mono text-xs text-stone-500 whitespace-nowrap">
                      {formatDateTime(adj.created_at)}
                    </td>
                    <td className="px-4 py-2.5">
                      <Link to={`/admin/products/${adj.product_id}/edit`} className="hover:underline text-ink">
                        {adj.product_name}
                      </Link>
                      <span className="block text-xs text-stone-500">
                        {adj.color_name} / {adj.size_name}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-stone-500 whitespace-nowrap">{adj.sku}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs whitespace-nowrap">
                      <span className="text-stone-500">{adj.previous_quantity}</span>
                      <span className="mx-1 text-stone-400">→</span>
                      <span className="font-medium text-ink">{adj.new_quantity}</span>
                      <span
                        className={cn(
                          "ml-1.5",
                          adj.delta > 0 ? "text-stone-700" : adj.delta < 0 ? "text-accent" : "text-stone-400"
                        )}
                      >
                        ({adj.delta > 0 ? `+${adj.delta}` : adj.delta})
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      <span className="font-medium text-ink">{adj.reason_label}</span>
                      {adj.note && <span className="block text-stone-500">{adj.note}</span>}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-stone-600 whitespace-nowrap">
                      {adj.adjusted_by_name || adj.adjusted_by_email || "System"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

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
      <Modal
        open={Boolean(adjustingRow)}
        onClose={() => {
          if (!saveStock.isPending) {
            setAdjustingRow(null);
            setAdjustError(null);
          }
        }}
        title="Adjust stock quantity"
        size="sm"
      >
        {adjustingRow && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              setAdjustError(null);
              const parsed = Number(draftStock);
              if (!Number.isInteger(parsed) || draftStock.trim() === "" || parsed < 0) {
                setAdjustError("Enter a valid non-negative whole number.");
                return;
              }
              let parsedThreshold: number | null = null;
              if (draftVariantThreshold.trim() !== "") {
                const t = Number(draftVariantThreshold);
                if (!Number.isInteger(t) || t < 0) {
                  setAdjustError("Custom low-stock threshold must be a non-negative whole number (or blank for default).");
                  return;
                }
                parsedThreshold = t;
              }
              saveStock.mutate({
                id: adjustingRow.variant_id,
                stock: parsed,
                low_stock_threshold: parsedThreshold,
                expected_stock: adjustingRow.stock,
                reason: draftReason,
                note: draftNote.trim(),
              });
            }}
          >
            <div className="border border-stone-200 bg-stone-50/60 px-3.5 py-2.5 text-xs">
              <p className="font-medium text-ink">{adjustingRow.product_name}</p>
              <p className="mt-0.5 font-mono text-stone-500">
                {adjustingRow.color_name} / {adjustingRow.size_name} · {adjustingRow.sku}
              </p>
              <p className="mt-1 font-mono text-stone-600">
                Current quantity: <span className="font-medium text-ink">{formatCount(adjustingRow.stock)}</span>
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Field label="New quantity">
                <Input
                  autoFocus
                  type="number"
                  min="0"
                  step="1"
                  value={draftStock}
                  onChange={(e) => setDraftStock(e.target.value)}
                  className="font-mono"
                />
              </Field>

              <Field label="Low-stock ≤" optional>
                <Input
                  type="number"
                  min="0"
                  step="1"
                  placeholder={`Default (${activeThreshold})`}
                  value={draftVariantThreshold}
                  onChange={(e) => setDraftVariantThreshold(e.target.value)}
                  className="font-mono"
                />
              </Field>
            </div>

            <Field label="Reason">
              <select
                value={draftReason}
                onChange={(e) => setDraftReason(e.target.value as InventoryAdjustmentReason)}
                className="w-full border border-stone-300 bg-paper px-3 py-2 text-sm text-ink focus:border-ink focus:outline-none"
              >
                {ADJUSTMENT_REASON_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Note" optional>
              <Input
                maxLength={300}
                placeholder="e.g. PO-2026-014, physical count, damaged seam"
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
              />
            </Field>

            {adjustError && <Notice tone="error">{adjustError}</Notice>}

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setAdjustingRow(null);
                  setAdjustError(null);
                }}
                disabled={saveStock.isPending}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" loading={saveStock.isPending}>
                Save adjustment
              </Button>
            </div>
          </form>
        )}
      </Modal>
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
