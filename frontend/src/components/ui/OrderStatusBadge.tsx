import type { OrderStatus } from "@/types/api";
import { cn } from "@/lib/utils";

const FULFILLMENT_LABELS: Record<OrderStatus, string> = {
  pending: "Awaiting Confirmation",
  paid: "Confirmed",
  processing: "Processing in Atelier",
  shipped: "Dispatched",
  delivered: "Delivered",
  cancelled: "Cancelled",
  refunded: "Refunded",
  failed: "Failed",
  expired: "Expired",
  requires_action: "Action Required",
};

const STYLES: Record<OrderStatus, string> = {
  pending: "border-stone-300 text-stone-600 bg-stone-50",
  paid: "border-stone-400 text-ink bg-stone-100 font-medium",
  processing: "border-stone-700 text-stone-800 bg-stone-50 font-medium",
  shipped: "border-stone-800 text-ink bg-stone-100 font-medium",
  delivered: "bg-ink text-paper border-ink font-medium",
  cancelled: "border-accent/40 text-accent bg-accent-subtle",
  refunded: "border-accent/40 text-accent bg-accent-subtle",
  failed: "border-accent text-accent bg-accent-subtle",
  expired: "border-stone-300 text-stone-400 bg-stone-50",
  requires_action: "border-amber-600 text-amber-700 bg-amber-50",
};

export function OrderStatusBadge({
  status,
  short = false,
  className,
}: {
  status: OrderStatus;
  short?: boolean;
  className?: string;
}) {
  const label = short ? (status === "paid" ? "Confirmed" : status) : (FULFILLMENT_LABELS[status] ?? status);

  return (
    <span
      className={cn(
        "inline-flex items-center border px-2.5 py-0.5 text-[10.5px] uppercase tracking-wider font-mono",
        STYLES[status] ?? "border-stone-300 text-stone-500",
        className
      )}
    >
      {label}
    </span>
  );
}

export function PaymentStatusBadge({
  status,
  className,
}: {
  status?: string;
  className?: string;
}) {
  const s = (status ?? "unpaid").toLowerCase();
  const isPaid = s === "paid";
  const isCancelled = s === "cancelled";
  const isRefunded = s === "refunded";

  return (
    <span
      className={cn(
        "inline-flex items-center border px-2 py-0.5 text-[10px] uppercase tracking-wider font-mono",
        isPaid
          ? "border-stone-400 text-stone-800 bg-stone-50"
          : isRefunded || isCancelled
            ? "border-stone-300 text-stone-400 bg-stone-50"
            : "border-amber-600/30 text-amber-700 bg-amber-50/50",
        className
      )}
    >
      Payment · {s}
    </span>
  );
}
