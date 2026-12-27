import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, ArrowRight, CheckCircle2, AlertTriangle } from "lucide-react";
import { getStats } from "@/api/admin";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/ui/OrderStatusBadge";
import { ErrorState, TableSkeleton } from "@/components/ui/StateViews";
import { formatCount, formatDateTime, formatMoney } from "@/lib/format";
import type { OrderStatus } from "@/types/api";
import { cn } from "@/lib/utils";

export function Dashboard() {
  const {
    data: stats,
    isLoading,
    isError,
    refetch,
    isFetching,
    dataUpdatedAt,
  } = useQuery({
    queryKey: ["admin", "stats"],
    queryFn: getStats,
  });

  if (isLoading) {
    return (
      <div className="space-y-10" aria-busy="true" aria-label="Loading dashboard">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="h-8 w-40 animate-pulse bg-stone-200" />
            <div className="h-3 w-56 animate-pulse bg-stone-200/70" />
          </div>
          <div className="h-8 w-24 animate-pulse bg-stone-200" />
        </header>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="border border-stone-200 p-5 space-y-3">
              <div className="h-3 w-24 animate-pulse bg-stone-200" />
              <div className="h-7 w-28 animate-pulse bg-stone-200" />
              <div className="h-2.5 w-36 animate-pulse bg-stone-200/70" />
            </div>
          ))}
        </div>

        <div className="grid gap-10 lg:grid-cols-2">
          <div className="h-64 animate-pulse border border-stone-200 bg-stone-100/50" />
          <div className="h-64 animate-pulse border border-stone-200 bg-stone-100/50" />
        </div>

        <div className="border border-stone-200">
          <table className="w-full text-sm">
            <tbody>
              <TableSkeleton rows={5} cols={6} />
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (isError || !stats) {
    return (
      <ErrorState
        title="Dashboard metrics unavailable"
        message="Unable to load administrative statistics and sales analytics. Please check your connection."
        onRetry={() => refetch()}
        isRetrying={isFetching}
      />
    );
  }

  const currency = stats.currency || "PHP";
  const requiresActionCount = stats.orders_by_status.requires_action ?? 0;
  const totalAlertsCount = stats.out_of_stock_variants_count + stats.low_stock_variants_count;

  const pendingDetail =
    requiresActionCount > 0
      ? `${requiresActionCount} manual review · ${stats.awaiting_fulfillment_orders} to pack/ship`
      : `${stats.awaiting_fulfillment_orders} paid awaiting shipment`;

  return (
    <div className="space-y-10">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-stone-200 pb-5">
        <div>
          <h1 className="font-display text-3xl text-ink">Dashboard</h1>
          <p className="mt-1 text-xs text-stone-500">
            Store performance, order pipeline, and inventory health · Currency: {currency}
            {dataUpdatedAt ? ` · Updated ${new Date(dataUpdatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={() => refetch()}
          disabled={isFetching}
          className="inline-flex items-center gap-2 border border-stone-300 bg-paper px-3.5 py-2 text-xs uppercase tracking-widest text-ink hover:border-ink disabled:opacity-50 transition-colors"
        >
          <RefreshCw size={12} className={cn(isFetching && "animate-spin")} />
          {isFetching ? "Refreshing…" : "Refresh"}
        </button>
      </header>

      {/* Primary Revenue & Order KPIs */}
      <section aria-label="Sales and order metrics" className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Total Revenue"
            value={formatMoney(stats.revenue_total, currency)}
            hint={`${formatCount(stats.paid_orders_count)} paid orders · excludes pending & cancelled`}
          />
          <StatCard
            label="Revenue (30 Days)"
            value={formatMoney(stats.revenue_30d, currency)}
            hint={`${formatCount(stats.orders_30d)} paid orders in last 30 days`}
          />
          <StatCard
            label="Total Orders"
            value={formatCount(stats.total_orders)}
            hint={`${formatCount(stats.completed_orders)} delivered · ${formatCount(stats.cancelled_orders)} cancelled/void`}
            href="/admin/orders"
          />
          <StatCard
            label="Customers"
            value={formatCount(stats.customer_count)}
            hint="Registered non-staff accounts"
            href="/admin/customers"
          />
        </div>

        {/* Fulfillment & Stock Health KPIs */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Pending Orders"
            value={formatCount(stats.pending_orders)}
            hint={pendingDetail}
            accent={requiresActionCount > 0}
            href="/admin/orders?status=pending"
          />
          <StatCard
            label="Completed Orders"
            value={formatCount(stats.completed_orders)}
            hint="Fulfilled and delivered"
            href="/admin/orders?status=delivered"
          />
          <StatCard
            label="Low-Stock SKUs"
            value={formatCount(stats.low_stock_variants_count)}
            hint={`${formatCount(stats.low_stock_products_count)} products with 1–${stats.low_stock_threshold} units`}
            accent={stats.low_stock_variants_count > 0}
            href="/admin/inventory?low=true"
          />
          <StatCard
            label="Out-of-Stock SKUs"
            value={formatCount(stats.out_of_stock_variants_count)}
            hint={`${formatCount(stats.out_of_stock_products_count)} products completely out of stock`}
            accent={stats.out_of_stock_variants_count > 0}
            href="/admin/inventory?low=true"
          />
        </div>
      </section>

      <div className="grid gap-10 lg:grid-cols-2">
        {/* Top products */}
        <section>
          <div className="mb-4 flex items-baseline justify-between">
            <h2 className="text-xs uppercase tracking-widest text-stone-500">Top products</h2>
            <span className="text-[11px] font-mono text-stone-400">Gross item sales (paid orders)</span>
          </div>
          <div className="border border-stone-200">
            {stats.top_products.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm text-stone-500">No confirmed product sales yet.</p>
                <p className="mt-1 text-xs text-stone-400">Top-selling garments will appear once paid orders are recorded.</p>
              </div>
            ) : (
              <ul className="divide-y divide-stone-100">
                {stats.top_products.map((p, i) => (
                  <li key={p.name} className="flex items-center gap-4 px-5 py-4 text-sm">
                    <span className="font-display text-lg text-stone-300 w-5">{i + 1}</span>
                    <span className="flex-1 truncate font-medium text-ink">{p.name}</span>
                    <span className="font-mono text-xs text-stone-500">{formatCount(p.units)} sold</span>
                    <span className="w-24 text-right font-mono text-sm font-medium text-ink">
                      {formatMoney(p.revenue, currency)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* Orders by status */}
        <section>
          <div className="mb-4 flex items-baseline justify-between">
            <h2 className="text-xs uppercase tracking-widest text-stone-500">Orders by status</h2>
            <span className="text-[11px] font-mono text-stone-400">Click status to filter</span>
          </div>
          <div className="border border-stone-200">
            <ul className="divide-y divide-stone-100">
              {Object.entries(stats.orders_by_status).map(([status, count]) => (
                <li key={status}>
                  <Link
                    to={`/admin/orders?status=${status}`}
                    className="flex items-center justify-between px-5 py-3 hover:bg-stone-50 transition-colors"
                  >
                    <OrderStatusBadge status={status as OrderStatus} />
                    <span className={cn("font-mono text-sm", count > 0 ? "font-medium text-ink" : "text-stone-400")}>
                      {formatCount(count)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>

      {/* Inventory alerts (Out of stock & Low stock) */}
      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2
              className={cn(
                "text-xs uppercase tracking-widest",
                totalAlertsCount > 0 ? "text-accent font-medium" : "text-stone-500"
              )}
            >
              Inventory alerts
            </h2>
            <span className="text-[11px] font-mono text-stone-400">
              {stats.total_products !== undefined && stats.total_variants !== undefined && stats.total_available_stock !== undefined
                ? `${formatCount(stats.total_products)} products · ${formatCount(stats.total_variants)} variants · ${formatCount(stats.total_available_stock)} units · `
                : ""}
              {stats.estimated_inventory_value ? `Est. ${formatMoney(stats.estimated_inventory_value, currency)} · ` : ""}
              Default threshold ≤ {stats.low_stock_threshold} · {stats.out_of_stock_variants_count} out ·{" "}
              {stats.low_stock_variants_count} low
            </span>
          </div>
          <Link to="/admin/inventory?low=true" className="text-xs uppercase tracking-widest text-stone-500 hover:text-ink">
            Manage inventory →
          </Link>
        </div>

        {stats.low_stock.length === 0 ? (
          <div className="flex items-center gap-3 border border-stone-200 bg-stone-50/40 px-5 py-5 text-xs text-stone-600">
            <CheckCircle2 size={16} className="text-stone-500 shrink-0" />
            <span>All product variants currently exceed the low-stock alert threshold (&gt; {stats.low_stock_threshold} units).</span>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {stats.low_stock.slice(0, 6).map((v) => (
                <Link
                  key={v.sku}
                  to={v.product_id ? `/admin/products/${v.product_id}/edit` : "/admin/inventory?low=true"}
                  className={cn(
                    "group flex items-center justify-between border px-4 py-3 text-sm transition-colors hover:bg-stone-50",
                    v.is_out_of_stock || v.stock === 0 ? "border-accent/50 bg-accent/5" : "border-stone-300"
                  )}
                >
                  <span className="min-w-0 pr-3">
                    <span className="block truncate font-medium text-ink group-hover:underline">{v.product_name}</span>
                    <span className="mt-0.5 block truncate font-mono text-[11px] text-stone-500">
                      {v.color_name} / {v.size_name} · {v.sku}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "shrink-0 font-mono text-xs uppercase tracking-wider px-2 py-0.5 border",
                      v.is_out_of_stock || v.stock === 0
                        ? "border-accent bg-accent text-paper font-medium"
                        : "border-amber-600/30 bg-amber-50 text-amber-800"
                    )}
                  >
                    {v.stock === 0 ? "Out of stock" : `${v.stock} left`}
                  </span>
                </Link>
              ))}
            </div>
            {totalAlertsCount > 6 && (
              <p className="flex items-center gap-1.5 text-xs text-stone-500">
                <AlertTriangle size={12} className="text-accent" />
                Showing top 6 urgent variant alerts out of {formatCount(totalAlertsCount)} total.{" "}
                <Link to="/admin/inventory?low=true" className="underline hover:text-ink">
                  View all in Inventory
                </Link>
              </p>
            )}
          </div>
        )}
      </section>

      {/* Recent orders */}
      <section>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xs uppercase tracking-widest text-stone-500">Recent orders</h2>
          <Link to="/admin/orders" className="text-xs uppercase tracking-widest text-stone-500 hover:text-ink">
            All orders →
          </Link>
        </div>
        <div className="overflow-x-auto border border-stone-200">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-stone-200 text-left text-xs uppercase tracking-widest text-stone-500">
                <th className="px-5 py-3">Order</th>
                <th className="px-5 py-3">Customer</th>
                <th className="px-5 py-3">Date</th>
                <th className="px-5 py-3">Payment</th>
                <th className="px-5 py-3">Fulfillment</th>
                <th className="px-5 py-3 text-right">Total</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {stats.recent_orders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-stone-400">
                    <p className="text-sm font-medium text-stone-600">No orders placed yet</p>
                    <p className="mt-1 text-xs text-stone-400">
                      Recent customer orders will appear here as soon as checkout activity begins.
                    </p>
                  </td>
                </tr>
              ) : (
                stats.recent_orders.map((o) => {
                  const displayName = o.customer_name?.trim() || o.customer_email?.trim() || "Guest";
                  const showEmailSub =
                    o.customer_email && o.customer_name?.trim() && o.customer_email.trim() !== o.customer_name.trim();
                  return (
                    <tr key={o.id} className="border-b border-stone-100 last:border-0 hover:bg-stone-50">
                      <td className="px-5 py-3 font-mono font-medium">
                        <Link to={`/admin/orders/${o.order_number}`} className="hover:underline">
                          {o.order_number}
                        </Link>
                      </td>
                      <td className="px-5 py-3">
                        <span className="block text-ink">{displayName}</span>
                        {showEmailSub && <span className="block text-xs text-stone-400">{o.customer_email}</span>}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-stone-500 whitespace-nowrap">
                        {formatDateTime(o.created_at)}
                      </td>
                      <td className="px-5 py-3">
                        <PaymentStatusBadge status={o.payment_status} />
                      </td>
                      <td className="px-5 py-3">
                        <OrderStatusBadge status={o.status} short />
                      </td>
                      <td className="px-5 py-3 text-right font-mono font-medium text-ink">
                        {formatMoney(o.total, currency)}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <Link
                          to={`/admin/orders/${o.order_number}`}
                          className="inline-flex items-center gap-1 text-xs uppercase tracking-widest text-stone-500 hover:text-ink"
                        >
                          View <ArrowRight size={11} />
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function StatCard({
  label,
  value,
  hint,
  accent = false,
  href,
}: {
  label: string;
  value: string;
  hint?: string;
  accent?: boolean;
  href?: string;
}) {
  const inner = (
    <div
      className={cn(
        "border p-5 transition-colors h-full",
        accent ? "border-accent/40 bg-accent/5" : "border-stone-200",
        href && "hover:border-ink"
      )}
    >
      <p className="text-xs uppercase tracking-widest text-stone-500">{label}</p>
      <p className={cn("mt-2 font-display text-2xl", accent ? "text-accent" : "text-ink")}>{value}</p>
      {hint && <p className="mt-1.5 text-[11px] text-stone-500 leading-snug">{hint}</p>}
    </div>
  );

  if (href) {
    return (
      <Link to={href} className="block">
        {inner}
      </Link>
    );
  }
  return inner;
}
