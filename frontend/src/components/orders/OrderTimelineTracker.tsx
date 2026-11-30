import { Check, Clock, Package, Truck, XCircle, AlertCircle, RefreshCw } from "lucide-react";
import type { Order, OrderStatus } from "@/types/api";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

interface OrderTimelineTrackerProps {
  order: Order;
}

interface StepDefinition {
  id: string;
  label: string;
  description: string;
  matchingStatuses: OrderStatus[];
}

const FULFILLMENT_STEPS: StepDefinition[] = [
  {
    id: "placed",
    label: "Order Placed",
    description: "Order received in atelier",
    matchingStatuses: ["pending", "paid", "processing", "shipped", "delivered"],
  },
  {
    id: "confirmed",
    label: "Order Confirmed",
    description: "Payment and items verified",
    matchingStatuses: ["paid", "processing", "shipped", "delivered"],
  },
  {
    id: "processing",
    label: "Atelier Preparation",
    description: "Inspecting, tailored folding & packaging",
    matchingStatuses: ["processing", "shipped", "delivered"],
  },
  {
    id: "shipped",
    label: "Dispatched",
    description: "In transit with courier",
    matchingStatuses: ["shipped", "delivered"],
  },
  {
    id: "delivered",
    label: "Delivered",
    description: "Safely received at destination",
    matchingStatuses: ["delivered"],
  },
];

export function OrderTimelineTracker({ order }: OrderTimelineTrackerProps) {
  const isCancelled = order.status === "cancelled";
  const isRefunded = order.status === "refunded";
  const isFailed = order.status === "failed" || order.status === "expired";
  const isAbnormal = isCancelled || isRefunded || isFailed;

  // Helper to find actual timestamp from order timeline
  const findTimelineTimestamp = (stepId: string): string | null => {
    if (stepId === "placed") return order.created_at;
    if (stepId === "confirmed") {
      const match = order.timeline.find((t) => t.status === "paid");
      return match ? match.at : order.status !== "pending" ? order.created_at : null;
    }
    if (stepId === "processing") {
      const match = order.timeline.find((t) => t.status === "processing");
      return match ? match.at : null;
    }
    if (stepId === "shipped") {
      const match = order.timeline.find((t) => t.status === "shipped");
      return match ? match.at : null;
    }
    if (stepId === "delivered") {
      const match = order.timeline.find((t) => t.status === "delivered");
      return match ? match.at : null;
    }
    return null;
  };

  // Determine active step index
  const getStepState = (step: StepDefinition) => {
    const isCompleted = step.matchingStatuses.includes(order.status);
    const isCurrent =
      (step.id === "placed" && order.status === "pending") ||
      (step.id === "confirmed" && order.status === "paid") ||
      (step.id === "processing" && order.status === "processing") ||
      (step.id === "shipped" && order.status === "shipped") ||
      (step.id === "delivered" && order.status === "delivered");

    return { isCompleted, isCurrent };
  };

  return (
    <div className="space-y-6">
      {/* 1. Terminal / Non-linear state alerts */}
      {isCancelled && (
        <div className="border border-accent/40 bg-accent-subtle/50 p-6 space-y-2">
          <div className="flex items-center gap-2.5 text-accent">
            <XCircle size={18} strokeWidth={1.5} />
            <h3 className="text-xs uppercase tracking-widest font-mono font-medium">
              Order Cancelled
            </h3>
          </div>
          <p className="text-xs text-stone-600 leading-relaxed pl-7">
            This order has been cancelled and fulfillment stopped. Any captured payments have been scheduled for release to your original payment method, and reserved inventory has been returned to stock.
          </p>
          {order.timeline.find((t) => t.status === "cancelled")?.note && (
            <p className="text-[11px] font-mono text-stone-500 pl-7">
              Note: {order.timeline.find((t) => t.status === "cancelled")?.note}
            </p>
          )}
        </div>
      )}

      {isRefunded && (
        <div className="border border-stone-300 bg-stone-50 p-6 space-y-2">
          <div className="flex items-center gap-2.5 text-stone-700">
            <RefreshCw size={18} strokeWidth={1.5} />
            <h3 className="text-xs uppercase tracking-widest font-mono font-medium">
              Order Refunded
            </h3>
          </div>
          <p className="text-xs text-stone-600 leading-relaxed pl-7">
            A refund has been processed for this order. It typically reflects on your payment account statement within 5–10 business days depending on your bank.
          </p>
        </div>
      )}

      {isFailed && (
        <div className="border border-amber-300 bg-amber-50/50 p-6 space-y-2">
          <div className="flex items-center gap-2.5 text-amber-800">
            <AlertCircle size={18} strokeWidth={1.5} />
            <h3 className="text-xs uppercase tracking-widest font-mono font-medium">
              Payment Incomplete
            </h3>
          </div>
          <p className="text-xs text-stone-600 leading-relaxed pl-7">
            The checkout session for this order was not completed or expired. No payment was charged.
          </p>
        </div>
      )}

      {/* 2. Standard Progressive Fulfillment Stepper (hidden if cancelled/failed) */}
      {!isAbnormal && (
        <div className="border border-stone-200/80 bg-paper p-6 sm:p-8">
          <div className="flex items-center justify-between border-b border-stone-200 pb-4 mb-6">
            <div className="flex items-center gap-2">
              <Package size={16} strokeWidth={1.5} className="text-stone-500" />
              <h3 className="text-xs uppercase tracking-widest font-mono font-medium text-ink">
                Fulfillment Progress
              </h3>
            </div>
            <span className="text-[11px] font-mono text-stone-400 uppercase tracking-wider">
              {order.status === "delivered"
                ? "Delivery Complete"
                : order.status === "shipped"
                  ? "In Transit"
                  : "Order In Progress"}
            </span>
          </div>

          {/* Stepper container */}
          <div className="relative">
            {/* Desktop Horizontal Stepper */}
            <ol className="hidden md:grid md:grid-cols-5 gap-3">
              {FULFILLMENT_STEPS.map((step, idx) => {
                const { isCompleted, isCurrent } = getStepState(step);
                const timestamp = findTimelineTimestamp(step.id);

                return (
                  <li key={step.id} className="relative flex flex-col items-center text-center">
                    {/* Connecting line */}
                    {idx < FULFILLMENT_STEPS.length - 1 && (
                      <div
                        className={cn(
                          "absolute top-3.5 left-1/2 w-full h-[1.5px] -z-0",
                          isCompleted && !isCurrent
                            ? "bg-ink"
                            : "bg-stone-200"
                        )}
                        aria-hidden="true"
                      />
                    )}

                    {/* Step Icon / Dot */}
                    <div
                      className={cn(
                        "relative z-10 size-7 rounded-full flex items-center justify-center border transition-colors",
                        isCompleted
                          ? "bg-ink border-ink text-paper"
                          : isCurrent
                            ? "bg-paper border-ink text-ink ring-4 ring-stone-100"
                            : "bg-paper border-stone-300 text-stone-300"
                      )}
                    >
                      {isCompleted ? (
                        <Check size={14} strokeWidth={2.5} />
                      ) : (
                        <span className="text-[11px] font-mono">{idx + 1}</span>
                      )}
                    </div>

                    {/* Label & Details */}
                    <div className="mt-3 space-y-1">
                      <p
                        className={cn(
                          "text-xs font-sans uppercase tracking-wider",
                          isCompleted || isCurrent ? "font-medium text-ink" : "text-stone-400"
                        )}
                      >
                        {step.label}
                      </p>
                      {isCurrent && (
                        <span className="inline-block text-[9px] uppercase tracking-widest font-mono px-1.5 py-0.5 bg-stone-100 text-ink rounded-xs font-medium">
                          Current Stage
                        </span>
                      )}
                      {timestamp && (
                        <p className="text-[10px] font-mono text-stone-500">
                          {formatDateTime(timestamp)}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>

            {/* Mobile Vertical Stepper */}
            <ol className="md:hidden space-y-6 relative border-l border-stone-200 ml-3.5 pl-6">
              {FULFILLMENT_STEPS.map((step, idx) => {
                const { isCompleted, isCurrent } = getStepState(step);
                const timestamp = findTimelineTimestamp(step.id);

                return (
                  <li key={step.id} className="relative">
                    <span
                      className={cn(
                        "absolute -left-[31px] top-0.5 size-5 rounded-full border flex items-center justify-center",
                        isCompleted
                          ? "bg-ink border-ink text-paper"
                          : isCurrent
                            ? "bg-paper border-ink text-ink ring-4 ring-stone-100"
                            : "bg-paper border-stone-300 text-stone-300"
                      )}
                    >
                      {isCompleted ? (
                        <Check size={11} strokeWidth={2.5} />
                      ) : (
                        <span className="text-[9.5px] font-mono">{idx + 1}</span>
                      )}
                    </span>

                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            "text-xs uppercase tracking-wider font-sans",
                            isCompleted || isCurrent ? "font-medium text-ink" : "text-stone-400"
                          )}
                        >
                          {step.label}
                        </span>
                        {isCurrent && (
                          <span className="text-[9px] uppercase tracking-widest font-mono px-1.5 py-0.5 bg-stone-100 text-ink rounded-xs font-medium">
                            Current Stage
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-stone-500">{step.description}</p>
                      {timestamp && (
                        <p className="text-[10px] font-mono text-stone-400">
                          {formatDateTime(timestamp)}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      )}

      {/* 3. Courier Dispatch Information */}
      <div className="border border-stone-200/80 p-5 bg-stone-50/30">
        <div className="flex items-start gap-3.5">
          <Truck size={18} strokeWidth={1.5} className="text-stone-500 shrink-0 mt-0.5" />
          <div className="flex-1 space-y-1">
            <span className="text-[10px] uppercase tracking-widest text-stone-500 font-mono block">
              Shipping & Carrier Details
            </span>
            {order.tracking_number ? (
              <div className="flex flex-wrap items-baseline justify-between gap-2 pt-0.5">
                <div>
                  <p className="text-xs font-medium text-ink font-sans">
                    Carrier: {order.carrier || "Courier Express"}
                  </p>
                  <p className="font-mono text-xs text-stone-700 mt-0.5">
                    Waybill / Tracking: <span className="font-medium text-ink select-all">{order.tracking_number}</span>
                  </p>
                </div>
                <span className="text-[10.5px] uppercase tracking-widest font-mono text-stone-600 bg-paper border border-stone-200 px-2.5 py-1">
                  {order.status === "delivered" ? "Delivered" : "In Transit"}
                </span>
              </div>
            ) : (
              <p className="text-xs text-stone-600 leading-relaxed">
                {order.status === "cancelled"
                  ? "No shipment will be dispatched for this order."
                  : "Tracking details will be posted as soon as your parcel is collected by our express courier."}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* 4. Complete Audit Event History Log */}
      {order.timeline && order.timeline.length > 0 && (
        <div className="border border-stone-200/80 p-5 space-y-3">
          <div className="flex items-center gap-2 border-b border-stone-200/60 pb-2">
            <Clock size={14} strokeWidth={1.5} className="text-stone-500" />
            <h4 className="text-[11px] uppercase tracking-widest text-stone-500 font-mono font-medium">
              Order Event Log ({order.timeline.length})
            </h4>
          </div>
          <ol className="divide-y divide-stone-100 text-xs">
            {order.timeline.map((entry, idx) => (
              <li key={idx} className="py-2.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
                <div>
                  <span className="font-mono uppercase text-[11px] text-ink font-medium">
                    {entry.status === "paid" ? "Payment Confirmed" : entry.status}
                  </span>
                  {entry.note && (
                    <span className="text-stone-500 ml-2 font-sans">
                      — {entry.note}
                    </span>
                  )}
                </div>
                <span className="font-mono text-[10.5px] text-stone-400 shrink-0">
                  {formatDateTime(entry.at)}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
