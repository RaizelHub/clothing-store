import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCircle2, X } from "lucide-react";
import {
  cancelBackInStockSubscription,
  checkBackInStockSubscription,
  subscribeBackInStock,
} from "@/api/products";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/fields";
import { Notice } from "@/components/ui/misc";
import { useSession } from "@/hooks/auth";
import { getApiErrorMessage } from "@/lib/errors";
import type { VariantSummary } from "@/types/api";

const EMAIL_STORAGE_KEY = "studio_bis_email";
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

interface BackInStockBoxProps {
  productName: string;
  variant: VariantSummary;
}

export function BackInStockBox({ productName, variant }: BackInStockBoxProps) {
  const { data: me } = useSession();
  const queryClient = useQueryClient();

  const [email, setEmail] = useState<string>(() => {
    try {
      return localStorage.getItem(EMAIL_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  });
  const [formOpen, setFormOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (me?.email) {
      setEmail(me.email);
    }
  }, [me?.email]);

  useEffect(() => {
    setFeedback(null);
  }, [variant.id]);

  const effectiveEmail = (me?.email || email).trim().toLowerCase();
  const canQueryStatus = Boolean(variant.id && effectiveEmail && EMAIL_RE.test(effectiveEmail));

  const statusQuery = useQuery({
    queryKey: ["back-in-stock", variant.id, effectiveEmail],
    queryFn: () => checkBackInStockSubscription(variant.id, effectiveEmail),
    enabled: canQueryStatus,
    staleTime: 30_000,
  });

  const isSubscribed = Boolean(statusQuery.data?.subscribed);

  const subscribe = useMutation({
    mutationFn: (targetEmail: string) => subscribeBackInStock(variant.id, targetEmail),
    onSuccess: (sub) => {
      try {
        localStorage.setItem(EMAIL_STORAGE_KEY, sub.email);
      } catch {
        // ignore storage restrictions
      }
      setEmail(sub.email);
      setFormOpen(false);
      setFeedback({
        tone: "success",
        text: `You're on the waitlist. We will email ${sub.email} as soon as ${variant.color.name} / ${variant.size.name} returns to stock.`,
      });
      queryClient.setQueryData(["back-in-stock", variant.id, sub.email], {
        subscribed: true,
        subscription: sub,
      });
    },
    onError: (err) => {
      setFeedback({ tone: "error", text: getApiErrorMessage(err) });
    },
  });

  const cancel = useMutation({
    mutationFn: () =>
      cancelBackInStockSubscription({
        subscription_id: statusQuery.data?.subscription?.id,
        variant_id: variant.id,
        email: effectiveEmail,
      }),
    onSuccess: () => {
      setFeedback({
        tone: "success",
        text: "Back-in-stock notification cancelled for this variant.",
      });
      queryClient.setQueryData(["back-in-stock", variant.id, effectiveEmail], {
        subscribed: false,
        subscription: null,
      });
    },
    onError: (err) => {
      setFeedback({ tone: "error", text: getApiErrorMessage(err) });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = effectiveEmail;
    if (!cleaned || !EMAIL_RE.test(cleaned)) {
      setFeedback({ tone: "error", text: "Please enter a valid email address." });
      return;
    }
    setFeedback(null);
    subscribe.mutate(cleaned);
  };

  return (
    <div
      id="back-in-stock-panel"
      className="border border-stone-200 bg-stone-50/70 p-4 sm:p-5 space-y-3 animate-fade-in"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-ink font-medium flex items-center gap-1.5">
            <Bell size={13} strokeWidth={1.5} />
            Back-in-Stock Alert
          </p>
          <p className="mt-1 text-xs text-stone-600">
            {productName} · <span className="font-mono">{variant.color.name} / {variant.size.name}</span> is currently sold out.
          </p>
        </div>
      </div>

      {isSubscribed ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-stone-300 bg-paper px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-ink">
            <CheckCircle2 size={14} className="text-stone-700 shrink-0" />
            <span>
              Alert active for <strong className="font-mono font-medium">{effectiveEmail}</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={() => cancel.mutate()}
            disabled={cancel.isPending}
            className="inline-flex items-center gap-1 text-[10.5px] uppercase tracking-widest font-mono text-stone-500 hover:text-accent disabled:opacity-50 transition-colors"
          >
            <X size={11} />
            {cancel.isPending ? "Cancelling…" : "Cancel alert"}
          </button>
        </div>
      ) : !formOpen && !me?.email ? (
        <Button
          type="button"
          variant="outline"
          size="md"
          className="w-full justify-center gap-2"
          onClick={() => setFormOpen(true)}
        >
          <Bell size={13} strokeWidth={1.5} />
          Notify Me When Available
        </Button>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-2.5">
          {!me?.email ? (
            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                type="email"
                required
                aria-label="Email address for back-in-stock notification"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="flex-1 bg-paper text-xs"
              />
              <Button type="submit" size="md" loading={subscribe.isPending} className="shrink-0">
                Notify Me When Available
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-[11px] text-stone-500">
                Notification will be sent to <span className="font-mono text-ink">{me.email}</span>.
              </p>
              <Button
                type="submit"
                variant="outline"
                size="md"
                loading={subscribe.isPending}
                className="w-full justify-center gap-2"
              >
                <Bell size={13} strokeWidth={1.5} />
                Notify Me When Available
              </Button>
            </div>
          )}
        </form>
      )}

      {feedback && (
        <Notice tone={feedback.tone}>{feedback.text}</Notice>
      )}
    </div>
  );
}
