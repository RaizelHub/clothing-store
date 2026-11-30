import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { cancelOrder, getMyOrder } from "@/api/orders";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/ui/OrderStatusBadge";
import { OrderTimelineTracker } from "@/components/orders/OrderTimelineTracker";
import { Button } from "@/components/ui/Button";
import { Notice, Skeleton } from "@/components/ui/misc";
import { ErrorState } from "@/components/ui/StateViews";
import { formatDateTime, formatMoney } from "@/lib/format";
import { getApiErrorMessage } from "@/lib/errors";
import { useState } from "react";

export function OrderDetailPage() {
  const { orderNumber = "" } = useParams();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const { data: order, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ["orders", orderNumber],
    queryFn: () => getMyOrder(orderNumber),
    enabled: Boolean(orderNumber),
  });

  const cancel = useMutation({
    mutationFn: () => cancelOrder(orderNumber),
    onSuccess: (updated) => {
      setMessage({ ok: true, text: "Order cancelled." });
      queryClient.setQueryData(["orders", orderNumber], updated);
      queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (e) => setMessage({ ok: false, text: getApiErrorMessage(e) }),
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (isError || !order) {
    return (
      <ErrorState
        title="Order details unavailable"
        message="We were unable to load the details for this order. It may have expired or is temporarily inaccessible."
        onRetry={() => refetch()}
        isRetrying={isFetching}
        secondaryAction={{ label: "Return to Orders", href: "/account/orders" }}
      />
    );
  }

  const canCancel = order.status === "pending" || order.status === "paid";

  return (
    <div className="space-y-8">
      <div>
        <Link
          to="/account/orders"
          className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-widest text-stone-500 hover:text-ink transition-colors mb-4"
        >
          <ArrowLeft size={12} /> Back to order history
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-4">
          <div>
            <h2 className="font-mono text-2xl font-medium text-ink">{order.order_number}</h2>
            <p className="mt-1 text-[11px] text-stone-500 font-mono">
              Placed {formatDateTime(order.created_at)} · {order.items.reduce((s, i) => s + i.quantity, 0)} items
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <OrderStatusBadge status={order.status} />
            {order.payment_status && order.payment_status !== "paid" && (
              <PaymentStatusBadge status={order.payment_status} />
            )}
          </div>
        </div>
      </div>

      {message && (
        <div>
          <Notice tone={message.ok ? "success" : "error"}>{message.text}</Notice>
        </div>
      )}

      {/* Visual Timeline & Courier Tracking */}
      <OrderTimelineTracker order={order} />

      {/* Order Items */}
      <div className="border border-stone-200/80">
        <div className="bg-stone-50 px-5 py-3 border-b border-stone-200/80 text-[11px] uppercase tracking-widest font-mono text-stone-500">
          Ensemble Items ({order.items.length})
        </div>
        <ul className="divide-y divide-stone-100">
          {order.items.map((item) => (
            <li key={item.id} className="flex items-center gap-4 p-5">
              {item.image && (
                <img
                  src={item.image}
                  alt={item.product_name}
                  className="aspect-[4/5] w-14 object-cover border border-stone-200"
                />
              )}
              <div className="flex-1">
                <p className="text-xs font-medium text-ink">{item.product_name}</p>
                <p className="mt-1 text-[11px] text-stone-500 font-mono">
                  {item.color_name} · {item.size_name} · Qty {item.quantity}
                </p>
              </div>
              <span className="font-mono text-xs text-ink font-medium">
                {formatMoney(String(Number(item.unit_price) * item.quantity))}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {/* Totals & Addresses Grid */}
      <div className="grid gap-6 sm:grid-cols-2 pt-2">
        {/* Addresses */}
        <div className="space-y-4">
          <AddressBlock title="Delivery Address" a={order.shipping_address} />
          {!order.billing_same_as_shipping && (
            <AddressBlock title="Billing Address" a={order.billing_address} />
          )}
        </div>

        {/* Order Totals Summary */}
        <div className="border border-stone-200/80 p-5 space-y-2.5 h-fit text-xs font-mono">
          <div className="flex justify-between text-stone-500">
            <span>Subtotal</span>
            <span>{formatMoney(order.subtotal)}</span>
          </div>
          <div className="flex justify-between text-stone-500">
            <span>Shipping</span>
            <span>{order.shipping === "0.00" ? "Complimentary" : formatMoney(order.shipping)}</span>
          </div>
          {Number(order.discount) > 0 && (
            <div className="flex justify-between text-accent">
              <span>Discount {order.coupon_code && `(${order.coupon_code})`}</span>
              <span>−{formatMoney(order.discount)}</span>
            </div>
          )}
          <div className="flex justify-between text-stone-500">
            <span>Tax</span>
            <span>{formatMoney(order.tax)}</span>
          </div>
          <div className="flex justify-between border-t border-stone-200 pt-3 text-sm font-medium text-ink">
            <span>Total Paid</span>
            <span>{formatMoney(order.total)}</span>
          </div>
        </div>
      </div>

      {canCancel && (
        <div className="pt-4 border-t border-stone-200">
          <Button variant="outline" size="sm" onClick={() => cancel.mutate()} loading={cancel.isPending}>
            Cancel Order
          </Button>
          <p className="mt-2 text-[10.5px] text-stone-400">
            Orders may be cancelled while status is pending or paid before fulfillment.
          </p>
        </div>
      )}
    </div>
  );
}

function AddressBlock({
  title,
  a,
}: {
  title: string;
  a: {
    recipient: string;
    line1: string;
    line2: string;
    city: string;
    state: string;
    postal_code: string;
    country: string;
    phone: string;
  };
}) {
  return (
    <div className="border border-stone-200/80 p-5 text-xs">
      <h3 className="text-[10.5px] uppercase tracking-widest text-stone-500 font-mono mb-2">{title}</h3>
      <p className="font-medium text-ink">{a.recipient}</p>
      <p className="text-stone-600 mt-1">{a.line1}</p>
      {a.line2 && <p className="text-stone-600">{a.line2}</p>}
      <p className="text-stone-600">
        {a.city}
        {a.state && `, ${a.state}`} {a.postal_code}
      </p>
      <p className="text-stone-600">{a.country}</p>
      <p className="mt-2 text-[11px] font-mono text-stone-400">{a.phone}</p>
    </div>
  );
}